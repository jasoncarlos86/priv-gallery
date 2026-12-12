import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { getViewer, canSee } from '@/lib/users';
import { ikClient, mediaOf, urlsFor, cleanPath, isTrashPath, folderOf, dim, type IKFile } from '@/lib/imagekit';
import { versionInfo } from '@/lib/versions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CHUNK = 200;
const MAX_SCAN = 2000;      // never walk further back than this many files
const FIRST_VISIT_DAYS = 7; // a brand-new viewer sees the last week as new
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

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
 * Newest-first walk over the whole library. ImageKit sorts by created date,
 * so the walk stops at the first file older than the viewer's "seen" mark.
 */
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
    const sinceMs = since.getTime();
    const vinfo = await versionInfo();

    const visible = (f: IKFile) =>
      f.type !== 'folder' &&
      !isTrashPath(f.filePath) &&
      !vinfo.hidden.has(f.fileId) &&
      canSee(folders, folderOf(f.filePath)) &&
      (kind === 'all' || mediaOf(f) === kind);
    const isNew = (f: IKFile) => !!f.createdAt && new Date(f.createdAt).getTime() > sinceMs;
    const list = (skip: number, limit: number) =>
      ik.listFiles({
        path: root || '/', type: 'file', includeFolder: true, sort: 'DESC_CREATED', skip, limit
      } as never) as unknown as Promise<IKFile[]>;

    /* a page of new items for the "New" view */
    if (sp.get('items') === '1') {
      const cursor = Math.max(0, parseInt(sp.get('skip') || '0', 10) || 0);
      const limit = Math.min(100, Math.max(1, parseInt(sp.get('limit') || '40', 10) || 40));
      const out: IKFile[] = [];
      let raw = cursor;
      let exhausted = false;

      for (let guard = 0; guard < 20 && out.length < limit && raw - cursor < MAX_SCAN; guard++) {
        const batch = await list(raw, 100);
        let used = 0;
        for (const f of batch) {
          if (f.type !== 'folder' && !isNew(f)) { exhausted = true; break; }
          used++;
          if (visible(f)) {
            out.push(f);
            if (out.length === limit) break;
          }
        }
        raw += used;
        if (exhausted) break;
        if (batch.length < 100 && used === batch.length) { exhausted = true; break; }
      }

      const restricted = !!v.restricted;
      const items = out.map(f => {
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
      return NextResponse.json({ items, nextSkip: exhausted ? null : raw, since: since.toISOString() }, noStore);
    }

    /* just the count, for the bell */
    let count = 0;
    let scanned = 0;
    let capped = false;
    for (let skip = 0; scanned < MAX_SCAN; skip += CHUNK) {
      const batch = await list(skip, CHUNK);
      let stop = false;
      for (const f of batch) {
        scanned++;
        if (f.type === 'folder') continue;
        if (!isNew(f)) { stop = true; break; }
        if (visible(f)) count++;
      }
      if (stop || batch.length < CHUNK) break;
      if (scanned >= MAX_SCAN) capped = true;
    }

    return NextResponse.json({ count, capped, since: since.toISOString() }, noStore);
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