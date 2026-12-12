import { NextResponse, type NextRequest } from 'next/server';
import sharp from 'sharp';
import { q, ensureSchema } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { ikClient, mediaOf, urlsFor, cleanPath, isTrashPath, dim, errMsg, type Media } from '@/lib/imagekit';
import { allFolders, filesIn, pool } from '@/lib/walk';
import { linkVersions } from '@/lib/versions';
import { invalidateCounts } from '@/lib/counts';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const PAGE = 200;
const ALGO = 'dh2';
const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function adminName(req: NextRequest): Promise<string | null> {
  const v = await getViewer(req);
  return v?.role === 'admin' ? v.username : null;
}

/** Fingerprint from the picture itself: 9×8 greyscale, brighter-than-right-neighbour bits. */
async function fingerprint(url: string): Promise<string> {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(`thumbnail HTTP ${r.status}`);
  const input = Buffer.from(await r.arrayBuffer());
  const { data, info } = await sharp(input)
    .flatten({ background: '#ffffff' })
    .resize(9, 8, { fit: 'fill', kernel: 'lanczos3' })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const ch = info.channels;
  let bits = '';
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      bits += data[(y * 9 + x) * ch] > data[(y * 9 + x + 1) * ch] ? '1' : '0';
    }
  }
  const hi = parseInt(bits.slice(0, 32), 2) >>> 0;
  const lo = parseInt(bits.slice(32), 2) >>> 0;
  return hi.toString(16).padStart(8, '0') + lo.toString(16).padStart(8, '0');
}

type HashRow = {
  file_id: string; name: string | null; file_path: string; media: string | null;
  size: string | number | null; width: number | null; height: number | null; hash: string;
};

export async function GET(req: NextRequest) {
  try {
    if (!(await adminName(req))) return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Duplicate finding needs the database', 500);
    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);
    await ensureSchema();

    const sp = new URL(req.url).searchParams;
    const op = sp.get('op') || '';
    const root = cleanPath(process.env.IMAGEKIT_FOLDER || '/');

    /* step 1 of a scan: every folder to visit, plus the database clock for pruning */
    if (op === 'folders') {
      const folders = await allFolders(ik, root, true);
      const startedAt = (await q<{ t: string }>`SELECT now()::text AS t`)[0]?.t ?? null;
      return NextResponse.json({ folders, startedAt }, noStore);
    }

    /* step 2: one page of one folder — which images/videos still need a fingerprint */
    if (op === 'todo') {
      const folder = cleanPath(sp.get('folder') || '') || '/';
      if ((folder !== '/' && !folder.startsWith(root)) || isTrashPath(folder)) return fail('Bad folder');
      const skip = Math.max(0, parseInt(sp.get('skip') || '0', 10) || 0);

      const { files, raw } = await filesIn(ik, folder, { sort: 'ASC_CREATED', skip, limit: PAGE });
      const media = files.filter(f => {
        const m = mediaOf(f);
        return m === 'image' || m === 'video';
      });
      const ids = media.map(f => f.fileId);

      const known = ids.length
        ? await q<{ file_id: string; file_path: string }>`
            SELECT file_id, file_path FROM image_hashes
             WHERE file_id = ANY(${ids}::text[]) AND algo = ${ALGO}`
        : [];
      const knownMap = new Map(known.map(k => [k.file_id, k.file_path]));

      if (known.length) {
        await q`UPDATE image_hashes SET seen_at = now() WHERE file_id = ANY(${known.map(k => k.file_id)}::text[])`;
      }
      for (const f of media) {
        const p = knownMap.get(f.fileId);
        if (p !== undefined && p !== f.filePath) {
          await q`UPDATE image_hashes SET file_path = ${f.filePath}, name = ${f.name} WHERE file_id = ${f.fileId}`;
        }
      }

      const todo = media
        .filter(f => !knownMap.has(f.fileId))
        .map(f => ({
          id: f.fileId,
          name: f.name,
          path: f.filePath,
          media: mediaOf(f),
          size: f.size ?? null,
          width: dim(f.width),
          height: dim(f.height)
        }));

      return NextResponse.json({
        todo,
        scanned: files.length,
        media: media.length,
        known: known.length,
        nextSkip: raw === PAGE ? skip + PAGE : null
      }, noStore);
    }

    /* everything needed to build the groups in the browser */
    if (op === 'all') {
      const rows = await q<HashRow>`
        SELECT file_id, name, file_path, media, size, width, height, hash
          FROM image_hashes WHERE algo = ${ALGO}`;
      const ignores = await q<{ a: string; b: string }>`SELECT a, b FROM dup_ignores`;
      const vers = await q<{ file_id: string; group_id: string }>`SELECT file_id, group_id FROM versions`;

      const hashes = rows.map(r => {
        const media = (r.media === 'video' ? 'video' : 'image') as Media;
        const u = urlsFor(ik, r.file_path, media);
        return {
          id: r.file_id,
          name: r.name || r.file_path.split('/').pop() || r.file_id,
          path: r.file_path,
          media,
          size: r.size == null ? null : Number(r.size),
          width: r.width,
          height: r.height,
          hash: r.hash,
          thumb: u.thumb,
          view: u.view
        };
      });

      return NextResponse.json({
        hashes,
        ignores: ignores.map(i => [i.a, i.b]),
        versions: vers.map(v => ({ id: v.file_id, group: v.group_id }))
      }, noStore);
    }

    return fail('Unknown operation');
  } catch (e) {
    console.error('[dupes get]', e);
    return fail(errMsg(e), 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await adminName(req);
    if (!admin) return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Duplicate finding needs the database', 500);
    await ensureSchema();

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const op = String(body?.op ?? '');

    if (op === 'hash') {
      const ik = ikClient();
      if (!ik) return fail('ImageKit keys are not configured', 500);
      type In = { id: string; name: string; path: string; media: string; size: number | null; width: number | null; height: number | null };
      const raw = Array.isArray(body?.items) ? (body!.items as In[]) : [];
      const items = raw
        .filter(i => i && ID_RE.test(String(i.id)) && typeof i.path === 'string' && i.path.startsWith('/') && !isTrashPath(i.path))
        .slice(0, 30);

      const done: (In & { hash: string })[] = [];
      const failed: { name: string; error: string }[] = [];

      await pool(items, 6, async it => {
        const media: Media = it.media === 'video' ? 'video' : 'image';
        const url = media === 'video'
          ? ik.url({ path: `${it.path}/ik-thumbnail.jpg`, transformation: [{ width: '128', quality: '80' }] })
          : ik.url({ path: it.path, transformation: [{ width: '128', quality: '80' }] });
        try {
          done.push({ ...it, media, hash: await fingerprint(url) });
        } catch (e) {
          failed.push({ name: String(it.name), error: errMsg(e) });
        }
      });

      if (done.length) {
        await q`
          INSERT INTO image_hashes (file_id, name, file_path, media, size, width, height, hash, algo, seen_at)
          SELECT u.id, u.nm, u.p, u.m, u.s, u.w, u.h, u.hs, ${ALGO}, now()
            FROM unnest(
              ${done.map(i => i.id)}::text[],
              ${done.map(i => String(i.name ?? '').slice(0, 300))}::text[],
              ${done.map(i => i.path)}::text[],
              ${done.map(i => i.media)}::text[],
              ${done.map(i => (typeof i.size === 'number' ? Math.round(i.size) : null))}::bigint[],
              ${done.map(i => (typeof i.width === 'number' ? Math.round(i.width) : null))}::int[],
              ${done.map(i => (typeof i.height === 'number' ? Math.round(i.height) : null))}::int[],
              ${done.map(i => i.hash)}::text[]
            ) AS u(id, nm, p, m, s, w, h, hs)
          ON CONFLICT (file_id) DO UPDATE
             SET name = EXCLUDED.name, file_path = EXCLUDED.file_path, media = EXCLUDED.media,
                 size = EXCLUDED.size, width = EXCLUDED.width, height = EXCLUDED.height,
                 hash = EXCLUDED.hash, algo = EXCLUDED.algo, seen_at = now()`;
      }
      return NextResponse.json({ saved: done.length, failed }, noStore);
    }

    if (op === 'prune') {
      const since = String(body?.since ?? '');
      if (!since) return fail('Missing scan start');
      const r = await q<{ n: number }>`
        WITH d AS (DELETE FROM image_hashes WHERE seen_at < ${since}::timestamptz RETURNING 1)
        SELECT count(*)::int AS n FROM d`;
      return NextResponse.json({ pruned: r[0]?.n ?? 0 }, noStore);
    }

    if (op === 'reset') {
      await q`DELETE FROM image_hashes`;
      return NextResponse.json({ ok: true }, noStore);
    }

    const ids = (Array.isArray(body?.ids) ? body!.ids : [])
      .filter((x): x is string => typeof x === 'string' && ID_RE.test(x));
    const uniq = [...new Set(ids)];

    if (op === 'ignore') {
      if (uniq.length < 2 || uniq.length > 30) return fail('Pick 2 to 30 files');
      const as: string[] = [];
      const bs: string[] = [];
      for (let i = 0; i < uniq.length; i++) {
        for (let j = i + 1; j < uniq.length; j++) {
          const [a, b] = uniq[i] < uniq[j] ? [uniq[i], uniq[j]] : [uniq[j], uniq[i]];
          as.push(a); bs.push(b);
        }
      }
      await q`
        INSERT INTO dup_ignores (a, b)
        SELECT * FROM unnest(${as}::text[], ${bs}::text[])
        ON CONFLICT DO NOTHING`;
      return NextResponse.json({ ok: true }, noStore);
    }

    if (op === 'link') {
      const primary = String(body?.primary ?? '');
      if (uniq.length < 2 || uniq.length > 50) return fail('Pick 2 to 50 files');
      if (!uniq.includes(primary)) return fail('Main image must be one of them');
      const n = await linkVersions(uniq, primary);
      await invalidateCounts();
      await logEvent({ actor: admin, action: 'file_version_link', target: `${n} files`, ip: clientIp(req) });
      return NextResponse.json({ ok: true, linked: n }, noStore);
    }

    return fail('Unknown operation');
  } catch (e) {
    console.error('[dupes post]', e);
    return fail(errMsg(e), 500);
  }
}