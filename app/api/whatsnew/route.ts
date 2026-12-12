import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { getViewer, canSee } from '@/lib/users';
import { ikClient, mediaOf, urlsFor, cleanPath, folderOf, dim, type IKFile } from '@/lib/imagekit';
import { allFolders, filesIn, pool } from '@/lib/walk';
import { versionInfo } from '@/lib/versions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PER_FOLDER_MAX = 1000;  // never walk further back than this in one folder
const TOTAL_MAX = 2000;
const FIRST_VISIT_DAYS = 7;
const CACHE_MS = 60_000;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

// short-lived per-instance cache so paging the "New" view doesn't re-walk every folder
const cache = new Map<string, { at: number; files: IKFile[]; capped: boolean }>();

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

/**
 * New files across every folder this viewer can see, newest first.
 * Each folder is read newest-first and stops at the first file older than the mark.
 */
async function newFiles(
  ik: NonNullable<ReturnType<typeof ikClient>>,
  root: string,
  folders: string[] | null,
  sinceMs: number,
  key: string
): Promise<{ files: IKFile[]; capped: boolean }> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit;

  const all = await allFolders(ik, root);
  const visible = all.filter(p => canSee(folders, p));
  const out: IKFile[] = [];
  let capped = false;

  await pool(visible, 4, async path => {
    for (let skip = 0; skip < PER_FOLDER_MAX; skip += 100) {
      const { files, raw } = await filesIn(ik, path, { sort: 'DESC_CREATED', skip, limit: 100 });
      let stop = false;
      for (const f of files) {
        if (!f.createdAt || Date.parse(f.createdAt) <= sinceMs) { stop = true; break; }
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
    const since = await sinceFor(v.username);
    const vinfo = await versionInfo();

    const { files, capped } = await newFiles(ik, root, folders, since.getTime(), `${v.username}|${since.getTime()}`);
    const visible = files.filter(f =>
      !vinfo.hidden.has(f.fileId) &&
      canSee(folders, folderOf(f.filePath)) &&
      (kind === 'all' || mediaOf(f) === kind)
    );

    /* a page of the "New" view */
    if (sp.get('items') === '1') {
      const skip = Math.max(0, parseInt(sp.get('skip') || '0', 10) || 0);
      const limit = Math.min(100, Math.max(1, parseInt(sp.get('limit') || '40', 10) || 40));
      const page = visible.slice(skip, skip + limit);
      const restricted = !!v.restricted;

      const items = page.map(f => {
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
      });

      return NextResponse.json({
        items,
        nextSkip: skip + limit < visible.length ? skip + limit : null,
        since: since.toISOString()
      }, noStore);
    }

    /* the count, for the bell */
    return NextResponse.json({ count: visible.length, capped, since: since.toISOString() }, noStore);
  } catch (e) {
    console.error('[whatsnew]', e);
    return fail('Could not check for new uploads', 500);
  }
}

/** "Mark all as seen" */
export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return fail('unauthorized', 401);
    if (!process.env.DATABASE_URL) return NextResponse.json({ since: new Date().toISOString() }, noStore);
    await ensureSchema();
    const r = await q<{ seen_at: string | Date }>`
      INSERT INTO user_seen (username, seen_at) VALUES (${v.username}, now())
      ON CONFLICT (username) DO UPDATE SET seen_at = now()
      RETURNING seen_at`;
    return NextResponse.json({ since: new Date(r[0].seen_at).toISOString() }, noStore);
  } catch (e) {
    console.error('[whatsnew seen]', e);
    return fail('Could not save', 500);
  }
}