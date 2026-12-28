import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer, canSee, type Viewer } from '@/lib/users';
import {
  ikClient, mediaOf, urlsFor, signedUrl, posterPath, cleanPath, isTrashPath, folderOf, dim, type IKFile
} from '@/lib/imagekit';
import { getCachedCount, setCachedCount } from '@/lib/counts';
import { versionInfo } from '@/lib/versions';
import { allLocks, upcoming, under, type Waiting } from '@/lib/locks';
import { coversFor, type Cover } from '@/lib/covers';
import { mediaAccessFor } from '@/lib/media-access';
import { isUnder } from '@/lib/access-policy';
import { pool } from '@/lib/walk';
import { recentFolders, forgetFolders, recentMissing } from '@/lib/recent';
import { hiddenIdsFor, lockShaper } from '@/lib/filelocks';
import { CORNER } from '@/lib/corner';
import { groupsIn, membership } from '@/lib/groups';
import { allFiles } from '@/lib/library';
import { promptsMap } from '@/lib/inbox';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Kind = 'all' | 'image' | 'video' | 'audio';

const SORTS: Record<string, string> = {
  newest: 'DESC_CREATED',
  oldest: 'ASC_CREATED',
  name_az: 'ASC_NAME',
  name_za: 'DESC_NAME',
  largest: 'DESC_SIZE',
  smallest: 'ASC_SIZE'
};

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };

/** A version stack sits in its main file's group — or, failing that, any member's. */
async function stackGroups(member: Map<string, string>): Promise<void> {
  if (!process.env.DATABASE_URL) return;
  const rows = await q<{ file_id: string; vg: string; is_primary: boolean }>`
    SELECT file_id, group_id::text AS vg, is_primary FROM versions`.catch(() => []);
  const stacks = new Map<string, { id: string; main: boolean }[]>();
  for (const r of rows) stacks.set(r.vg, [...(stacks.get(r.vg) ?? []), { id: r.file_id, main: r.is_primary }]);
  for (const list of stacks.values()) {
    const main = list.find(m => m.main);
    const g = (main && member.get(main.id)) || list.map(m => member.get(m.id)).find(Boolean);
    if (g) for (const m of list) member.set(m.id, g);
  }
}

export async function GET(req: NextRequest) {
  let viewer: Viewer | null = null;
  let restricted = false;
  let isAdmin = false;
  let pending = false;
  let folders: string[] | null = null;
  let baseFolders: string[] | null = null;
  let lockPaths: string[] = [];
  let lockedOut: string[] = [];
  let waiting: Waiting[] = [];
  try {
    viewer = await getViewer(req);
    if (!viewer) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    isAdmin = viewer.role === 'admin';
    pending = !!viewer.pending;
    restricted = !!viewer.restricted;
    folders = viewer.folders ?? null;
    baseFolders = viewer.baseFolders ?? null;
    lockedOut = viewer.lockedOut ?? [];
    if (isAdmin && process.env.DATABASE_URL) {
      lockPaths = await allLocks().catch(() => []);
      waiting = await upcoming().catch(() => []);
    } else {
      lockPaths = viewer.lockPaths ?? [];
      waiting = viewer.waiting ?? [];
    }
  } catch (e) {
    console.error('[images auth]', e);
    return NextResponse.json({ error: 'Server error' }, { status: 500 });
  }

  const ik = ikClient();
  if (!ik) return NextResponse.json({ error: 'ImageKit keys are not configured' }, { status: 500 });

  const root = cleanPath(process.env.IMAGEKIT_FOLDER || '/');
  const { searchParams } = new URL(req.url);

  /* ---- folder list: what this viewer may see — locked and scheduled ones marked, with a cover ---- */
  if (searchParams.get('folders') === '1') {
    try {
      const raw = (await ik.listFiles({
        path: root || '/', type: 'folder', limit: 100, sort: 'ASC_NAME'
      } as never)) as unknown as IKFile[];
      const listed = raw
        .filter(f => f.type === 'folder')
        .map(f => ({ name: f.name, path: cleanPath(f.folderPath || `${root}/${f.name}`) }));

      // folders made a moment ago that ImageKit doesn't list yet
      const fresh = await recentFolders().catch(() => [] as string[]);
      const have = new Set(listed.map(f => f.path));
      void forgetFolders(fresh.filter(p => have.has(p))).catch(() => {});
      for (const p of fresh) {
        if (!have.has(p)) listed.push({ name: p.split('/').pop() || p, path: p });
      }
      listed.sort((a, b) => a.name.localeCompare(b.name));

      // waiting for approval: every folder is listed, but only the guest folders open
      const list = listed
        .filter(f => f.name !== CORNER && !isTrashPath(f.path) && (pending || canSee(baseFolders, f.path)))
        .map(f => {
          const w = waiting.find(x => under(f.path, x.path));
          const approval = pending && !canSee(baseFolders, f.path);
          return {
            ...f,
            approval,
            locked: lockPaths.some(l => under(f.path, l)),
            open: !approval && !lockedOut.some(l => under(f.path, l)),
            opensAt: w?.opensAt ?? null,
            hiddenUntil: !!w?.hidden
          };
        })
        // "hide until it opens": users don't even see the name yet
        .filter(f => isAdmin || !f.hiddenUntil);

      // closed folders get no cover — a picture from inside would give it away
      const openPaths = list.filter(f => f.open).map(f => f.path);
      const covers = await coversFor(ik, openPaths).catch(() => new Map<string, Cover | null>());
      const counts = await Promise.all(
        list.map(f => (f.open ? getCachedCount(`${f.path}|all`).catch(() => null) : Promise.resolve(null)))
      );

      // Old cover rows stored only the delivery path. Recover their asset identity
      // once from the library index, and then verify the live file before signing.
      const legacy = new Map<string, string>();
      if ([...covers.values()].some(c => c && !c.fileId)) {
        for (const file of await allFiles(ik).catch(() => [])) {
          legacy.set(mediaOf(file) === 'video' ? posterPath(file.filePath) : file.filePath, file.fileId);
        }
      }
      // a number that includes hidden files would give them away
      const secret = await hiddenIdsFor(viewer);
      if (secret.size) for (const f of await allFiles(ik)) if (secret.has(f.fileId)) {
        const i = list.findIndex(x => x.path === folderOf(f.filePath)), n = counts[i];
        if (typeof n === 'number') counts[i] = Math.max(0, n - 1);
      }
      const [access, vis] = await Promise.all([mediaAccessFor(viewer, ik), versionInfo()]);
      const safeCovers = new Map<string, string>();
      await pool(openPaths, 4, async path => {
        const cover = covers.get(path);
        const id = cover && (cover.fileId || legacy.get(cover.path));
        let file = id ? await access.resolve(id) : null;
        // the usual cover is locked or hidden for this person: show the newest picture they may see
        if (id && !file) file = (await allFiles(ik)).find(f => mediaOf(f) === 'image' && folderOf(f.filePath) === path && !vis.hidden.has(f.fileId) && access.allows(f)) ?? null;
        if (!file || !isUnder(folderOf(file.filePath), path)) return;
        const media = mediaOf(file);
        if (media !== 'image' && media !== 'video') return;
        const currentPath = media === 'video' ? posterPath(file.filePath) : file.filePath;
        safeCovers.set(path, signedUrl(ik, currentPath, [{ width: '320', height: '380', focus: 'auto', quality: '70' }]));
      });

      const out = list.map((f, i) => ({
        ...f,
        cover: safeCovers.get(f.path) ?? '',
        count: counts[i] ?? null
      }));
      return NextResponse.json({ folders: out }, noStore);
    } catch (e) {
      console.error('[imagekit folders]', e instanceof Error ? e.message : e);
      return NextResponse.json({ folders: [] });
    }
  }

  const asked = cleanPath(searchParams.get('folder') || '');
  const folder = asked && isUnder(asked, root) && !isTrashPath(asked) ? asked : root;

  if (!canSee(folders, folder || '/')) {
    const isLocked = lockedOut.some(l => under(folder || '/', l));
    return NextResponse.json({ error: isLocked ? 'locked' : 'no_access' }, { status: 403 });
  }

  const k = searchParams.get('kind');
  const kind: Kind = k === 'image' || k === 'video' || k === 'audio' ? k : 'all';
  const base = { type: 'file', includeFolder: true, path: folder || '/' };

  // secondary versions live behind their main image
  const vinfo = await versionInfo();
  let secret: Set<string>;
  try { secret = await hiddenIdsFor(viewer); }
  catch (e) { console.error('[images locks]', e); return NextResponse.json({ error: 'Server error' }, { status: 500 }); }
  const counted = (f: IKFile) =>
    f.type !== 'folder' &&
    !isTrashPath(f.filePath) &&
    !vinfo.hidden.has(f.fileId) &&
    (kind === 'all' || mediaOf(f) === kind);
  const matches = (f: IKFile) => counted(f) && !secret.has(f.fileId);
  /** The kept number is for everyone, so take away what this person may not know about. */
  const known = async (n: number) => (secret.size ? Math.max(0, n - (await allFiles(ik)).filter(f => secret.has(f.fileId) && folderOf(f.filePath) === (folder || '/') && counted(f)).length) : n);

  /* ---- total count, cached ---- */
  if (searchParams.get('count') === '1') {
    const cacheKey = `${folder || '/'}|${kind}`;
    const hit = await getCachedCount(cacheKey);
    if (hit !== null) return NextResponse.json({ total: await known(hit), cached: true }, noStore);

    try {
      let total = 0;
      let skip = 0;
      const page = 1000;
      for (let i = 0; i < 50; i++) {
        const batch = (await ik.listFiles({ ...base, skip, limit: page } as never)) as unknown as IKFile[];
        total += batch.filter(counted).length;
        if (batch.length < page) break;
        skip += page;
      }
      await setCachedCount(cacheKey, total);
      return NextResponse.json({ total: await known(total) }, noStore);
    } catch (e) {
      console.error('[imagekit count]', e instanceof Error ? e.message : e);
      return NextResponse.json({ total: null });
    }
  }

  /* ---- one page ---- */
  const cursor = Math.max(0, parseInt(searchParams.get('skip') || '0', 10) || 0);
  const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '40', 10) || 40));
  const sort = SORTS[searchParams.get('sort') || 'newest'] || 'DESC_CREATED';

  // prompts are for the admin only
  const prompts = isAdmin ? await promptsMap().catch(() => new Map<string, string>()) : new Map<string, string>();

  const toItem = (f: IKFile) => {
    const media = mediaOf(f);
    const u = urlsFor(ik, f.filePath, media);
    const p = prompts.get(f.fileId);
    return {
      id: f.fileId,
      name: f.name,
      media,
      size: f.size ?? null,
      created: f.createdAt ?? null,
      width: dim(f.width),
      height: dim(f.height),
      versions: vinfo.sizes.get(f.fileId) ?? null,
      thumb: u.thumb,
      view: u.view,
      original: restricted ? '' : u.original,
      ...(p ? { prompt: p } : {})
    };
  };

  /* a folder with groups, sorted by date: its groups first (admin's order), then everything else */
  const datedSort = sort === 'DESC_CREATED' || sort === 'ASC_CREATED';
  const groups = datedSort && folder ? await groupsIn(folder).catch(() => []) : [];
  if (groups.length) {
    try {
      const member = await membership(folder);
      await stackGroups(member);
      const listed = (await allFiles(ik)).filter(f => folderOf(f.filePath) === folder && matches(f));
      const fresh = (await recentMissing(ik, folder, new Set(listed.map(f => f.fileId))).catch(() => [])).filter(matches);
      const files = [...fresh, ...listed];
      const order = new Map(groups.map((g, i) => [g.id, i]));
      const byId = new Map(groups.map(g => [g.id, g]));
      const rank = (f: IKFile) => {
        const g = member.get(f.fileId);
        return g !== undefined && order.has(g) ? (order.get(g) as number) : groups.length;
      };
      const asc = sort === 'ASC_CREATED';
      files.sort((a, b) => {
        const d = rank(a) - rank(b);
        if (d) return d;
        const ta = Date.parse(a.createdAt || '') || 0;
        const tb = Date.parse(b.createdAt || '') || 0;
        return asc ? ta - tb : tb - ta;
      });

      const lockIt = await lockShaper(ik, viewer);
      const items = files.slice(cursor, cursor + limit).map(f => {
        const gid = member.get(f.fileId);
        const g = gid ? byId.get(gid) : undefined;
        return lockIt({
          ...toItem(f),
          ...(g
            ? {
                groupId: g.id,
                group: g.name,
                ...(isAdmin && g.note ? { groupNote: g.note } : {}),
                ...(isAdmin && g.lock ? { groupLocked: true } : {})
              }
            : {})
        }, f.filePath);
      });
      return NextResponse.json({ items, nextSkip: cursor + limit < files.length ? cursor + limit : null }, noStore);
    } catch (e) {
      console.error('[images groups]', e instanceof Error ? e.message : e);
      // fall through to the plain listing
    }
  }

  try {
    const CHUNK = 100;
    let out: IKFile[] = [];
    let raw = cursor;
    let exhausted = false;

    for (let guard = 0; guard < 20 && out.length < limit; guard++) {
      const batch = (await ik.listFiles({ ...base, sort, skip: raw, limit: CHUNK } as never)) as unknown as IKFile[];
      let used = 0;
      for (const f of batch) {
        used++;
        if (matches(f)) {
          out.push(f);
          if (out.length === limit) break;
        }
      }
      raw += used;
      if (batch.length < CHUNK && used === batch.length) { exhausted = true; break; }
    }

    // newest first, first page: add just-uploaded files ImageKit's list doesn't include yet
    if (cursor === 0 && sort === 'DESC_CREATED') {
      try {
        const extra = (await recentMissing(ik, folder, new Set(out.map(f => f.fileId)))).filter(matches);
        if (extra.length) out = [...extra, ...out];
      } catch { /* the list alone is fine */ }
    }

    const lockIt = await lockShaper(ik, viewer);
    const items = out.map(f => lockIt(toItem(f), f.filePath));
    return NextResponse.json({ items, nextSkip: exhausted ? null : raw }, noStore);
  } catch (e) {
    console.error('[imagekit]', e instanceof Error ? e.message : e);
    return NextResponse.json({ error: 'Could not reach ImageKit' }, { status: 502 });
  }
}