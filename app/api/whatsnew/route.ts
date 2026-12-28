import { takeRateLimit, limited } from '@/lib/rate-limit';
import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { getViewer, canSee } from '@/lib/users';
import { ikClient, mediaOf, urlsFor, cleanPath, folderOf, dim, type IKFile } from '@/lib/imagekit';
import { allFolders, filesIn, pool } from '@/lib/walk';
import { versionInfo, type VersionInfo } from '@/lib/versions';
import { ensureLockTables, under } from '@/lib/locks';
import { hiddenIdsFor, lockShaper } from '@/lib/filelocks';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PER_FOLDER_MAX = 1000;
const TOTAL_MAX = 2000;
const FIRST_VISIT_DAYS = 7;
const CACHE_MS = 60_000;
const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

type IK = NonNullable<ReturnType<typeof ikClient>>;

const cache = new Map<string, { at: number; files: IKFile[]; capped: boolean }>();

/* files someone has opened since their "seen" mark — no longer new for them */
let seenTableReady = false;
async function ensureSeenTable() {
  if (seenTableReady) return;
  await ensureSchema();
  await q`
    CREATE TABLE IF NOT EXISTS seen_items (
      username TEXT NOT NULL,
      file_id  TEXT NOT NULL,
      seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (username, file_id)
    )`;
  seenTableReady = true;
}

async function sinceFor(username: string): Promise<Date> {
  const fallback = new Date(Date.now() - FIRST_VISIT_DAYS * 86_400_000);
  if (!process.env.DATABASE_URL) return fallback;
  await ensureSchema();
  const r = await q<{ seen_at: string | Date }>`SELECT seen_at FROM user_seen WHERE username = ${username}`;
  if (r[0]) return new Date(r[0].seen_at);
  await q`
    INSERT INTO user_seen (username, seen_at) VALUES (${username}, ${fallback.toISOString()}::timestamptz)
    ON CONFLICT (username) DO NOTHING`;
  return fallback;
}

/** Scheduled folders that opened after this person's mark — everything in them counts as new. */
async function openedSince(since: Date): Promise<string[]> {
  if (!process.env.DATABASE_URL) return [];
  try {
    await ensureLockTables();
    const rows = await q<{ path: string }>`
      SELECT path FROM folder_schedules WHERE opens_at <= now() AND opens_at > ${since.toISOString()}::timestamptz`;
    return rows.map(r => r.path);
  } catch {
    return [];
  }
}

/** Files created after the mark (or anything in a freshly opened folder), newest first. */
async function newFiles(ik: IK, root: string, folders: string[] | null, sinceMs: number, opened: string[], key: string) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit;

  const all = await allFolders(ik, root);
  const visible = all.filter(p => canSee(folders, p));
  const out: IKFile[] = [];
  let capped = false;

  await pool(visible, 4, async path => {
    const cut = opened.some(o => under(path, o)) ? -Infinity : sinceMs;
    for (let skip = 0; skip < PER_FOLDER_MAX; skip += 100) {
      const { files, raw } = await filesIn(ik, path, { sort: 'DESC_CREATED', skip, limit: 100 });
      let stop = false;
      for (const f of files) {
        if (!f.createdAt || Date.parse(f.createdAt) <= cut) { stop = true; break; }
        out.push(f);
      }
      if (stop || raw < 100) return;
    }
    capped = true;
  });

  out.sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));
  if (out.length > TOTAL_MAX) { out.length = TOTAL_MAX; capped = true; }

  const entry = { at: Date.now(), files: out, capped };
  cache.set(key, entry);
  if (cache.size > 200) cache.delete(cache.keys().next().value as string);
  return entry;
}

function toItem(ik: IK, f: IKFile, vinfo: VersionInfo, restricted: boolean) {
  const media = mediaOf(f);
  const u = urlsFor(ik, f.filePath, media);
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
    original: restricted ? '' : u.original
  };
}

export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return fail('unauthorized', 401);
    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);

    const sp = new URL(req.url).searchParams;
    const k = sp.get('kind');
    const kind = k === 'image' || k === 'video' || k === 'audio' ? k : 'all';
    const root = cleanPath(process.env.IMAGEKIT_FOLDER || '/');
    const folders = v.folders ?? null;
    const restricted = !!v.restricted;
    const since = await sinceFor(v.username);
    const opened = await openedSince(since);
    const vinfo = await versionInfo();
    const lockIt = await lockShaper(ik, v);
    const secret = await hiddenIdsFor(v);

    const { files, capped } = await newFiles(
      ik, root, folders, since.getTime(), opened,
      `${v.username}|${since.getTime()}|${opened.join(',')}`
    );
    const visible = files.filter(f =>
      !vinfo.hidden.has(f.fileId) && !secret.has(f.fileId) &&
      canSee(folders, folderOf(f.filePath)) &&
      (kind === 'all' || mediaOf(f) === kind)
    );

    // which of these has this person already opened?
    let seen = new Set<string>();
    if (process.env.DATABASE_URL && visible.length) {
      await ensureSeenTable();
      const rows = await q<{ file_id: string }>`
        SELECT file_id FROM seen_items
         WHERE username = ${v.username} AND file_id = ANY(${visible.map(f => f.fileId)}::text[])`;
      seen = new Set(rows.map(r => r.file_id));
    }
    const unseen = visible.filter(f => !seen.has(f.fileId));

    /* a page of the "New" view — keeps opened ones so paging stays stable */
    if (sp.get('items') === '1') {
      const skip = Math.max(0, parseInt(sp.get('skip') || '0', 10) || 0);
      const limit = Math.min(100, Math.max(1, parseInt(sp.get('limit') || '40', 10) || 40));
      return NextResponse.json({
        items: visible.slice(skip, skip + limit).map(f => lockIt(toItem(ik, f, vinfo, restricted), f.filePath)),
        nextSkip: skip + limit < visible.length ? skip + limit : null,
        since: since.toISOString()
      }, noStore);
    }

    /* the bell: unseen count, which ones are already seen, and a few of the newest unseen */
    const preview = Math.min(24, Math.max(0, parseInt(sp.get('preview') || '0', 10) || 0));
    return NextResponse.json({
      count: unseen.length,
      total: visible.length,
      capped,
      since: since.toISOString(),
      seenIds: [...seen],
      items: preview ? unseen.slice(0, preview).map(f => lockIt(toItem(ik, f, vinfo, restricted), f.filePath)) : []
    }, noStore);
  } catch (e) {
    console.error('[whatsnew]', e);
    return fail('Could not check for new uploads', 500);
  }
}

/**
 * { op: 'seen_items', ids } — these were opened, stop calling them new.
 * Anything else — "Mark all as seen".
 */
export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return fail('unauthorized', 401);
    if (!process.env.DATABASE_URL) return NextResponse.json({ since: new Date().toISOString() }, noStore);
    await ensureSeenTable();
    const quota = await takeRateLimit('seen-write', v.username, 60, 60);
    if (!quota.allowed) return limited(quota.retryAfter);

    const body = (await req.json().catch(() => null)) as { op?: unknown; ids?: unknown } | null;

    if (body?.op === 'seen_items') {
      const ids = [...new Set((Array.isArray(body.ids) ? body.ids : [])
        .filter((x): x is string => typeof x === 'string' && ID_RE.test(x)))].slice(0, 200);
      if (ids.length) {
        await q`
          INSERT INTO seen_items (username, file_id)
          SELECT ${v.username}, f FROM unnest(${ids}::text[]) AS f
          ON CONFLICT DO NOTHING`;
      }
      return NextResponse.json({ ok: true }, noStore);
    }

    const r = await q<{ seen_at: string | Date }>`
      INSERT INTO user_seen (username, seen_at) VALUES (${v.username}, now())
      ON CONFLICT (username) DO UPDATE SET seen_at = now()
      RETURNING seen_at`;
    // everything before the new mark is old anyway
    await q`DELETE FROM seen_items WHERE username = ${v.username}`;
    return NextResponse.json({ since: new Date(r[0].seen_at).toISOString() }, noStore);
  } catch (e) {
    console.error('[whatsnew seen]', e);
    return fail('Could not save', 500);
  }
}