import { isUnder } from '@/lib/access-policy';
import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { ikClient, ikx, mediaOf, cleanPath, isTrashPath, folderOf, errMsg, type IKFile } from '@/lib/imagekit';
import { CAMERA_RE, hasBadChars, cleanName, cameraName, withSuffix } from '@/lib/camera-names';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BATCH = 10; // renames are one API call each; keep every request short
type Mode = 'fix' | 'camera';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

function targetFor(f: IKFile, mode: Mode, attempt: number): string | null {
  if (mode === 'fix') {
    if (!hasBadChars(f.name)) return null;
    const t = cleanName(f.name);
    return attempt ? withSuffix(t, attempt + 1) : t;
  }
  if (CAMERA_RE.test(f.name)) return null;
  return cameraName(mediaOf(f), f.createdAt, f.name, attempt);
}

export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    const admin = v.username;

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const op = String(body?.op ?? 'run');
    const mode: Mode = body?.mode === 'camera' ? 'camera' : 'fix';

    const root = cleanPath(process.env.IMAGEKIT_FOLDER || '/');
    const folder = cleanPath(String(body?.folder ?? ''));
    if (folder && (!isUnder(folder, root) || isTrashPath(folder))) return fail('Bad folder');

    if (op === 'done') {
      const renamed = Math.max(0, Number(body?.renamed) || 0);
      if (renamed > 0) {
        await logEvent({
          actor: admin,
          action: 'file_rename',
          target: `${renamed} file${renamed === 1 ? '' : 's'}`,
          ip: clientIp(req),
          detail: `${mode === 'camera' ? 'camera-style' : 'cleaned'} in ${folder || '/'}`
        });
      }
      return NextResponse.json({ ok: true }, noStore);
    }

    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);
    const x = ikx(ik);
    const skip = Math.max(0, Number(body?.skip) || 0);

    // ASC_CREATED + skip is stable: renaming changes neither the count nor the order
    const list = async (s: number) =>
      ((await ik.listFiles({ path: folder || '/', type: 'file', sort: 'ASC_CREATED', skip: s, limit: BATCH } as never)) as unknown as IKFile[])
        .filter(f => f.type !== 'folder' && !isTrashPath(f.filePath));

    /* preview: scan a little and show what would change */
    if (body?.dry === true) {
      const examples: { from: string; to: string }[] = [];
      let s = skip;
      let scanned = 0;
      for (let p = 0; p < 20 && examples.length < 8; p++) {
        const batch = await list(s);
        for (const f of batch) {
          scanned++;
          const t = targetFor(f, mode, 0);
          if (t && t !== f.name && examples.length < 8) examples.push({ from: f.name, to: t });
        }
        if (batch.length < BATCH) break;
        s += batch.length;
      }
      return NextResponse.json({ examples, scanned }, noStore);
    }

    /* one batch */
    const batch = await list(skip);
    if (process.env.DATABASE_URL) await ensureSchema();

    let renamed = 0;
    let skipped = 0;
    const failed: { name: string; error: string }[] = [];
    const reserved = new Set<string>();

    for (const f of batch) {
      const first = targetFor(f, mode, 0);
      if (!first || first === f.name) { skipped++; continue; }

      let done = false;
      let lastErr = '';
      for (let attempt = 0; attempt < 5 && !done; attempt++) {
        const name = targetFor(f, mode, attempt);
        if (!name || reserved.has(name)) continue;
        try {
          await x.renameFile({ filePath: f.filePath, newFileName: name, purgeCache: true });
          reserved.add(name);
          done = true;
          renamed++;

          if (process.env.DATABASE_URL) {
            const dir = folderOf(f.filePath);
            const newPath = dir === '/' ? `/${name}` : `${dir}/${name}`;
            await q`UPDATE fav_items SET file_name = ${name}, file_path = ${newPath} WHERE file_id = ${f.fileId}`;
            await q`UPDATE file_tags SET file_name = ${name}, file_path = ${newPath} WHERE file_id = ${f.fileId}`.catch(() => []);
            await q`UPDATE reports   SET file_name = ${name}, file_path = ${newPath} WHERE file_id = ${f.fileId}`;
          }
        } catch (e) {
          lastErr = errMsg(e); // usually "name already taken" — the next attempt adds _2, _3…
        }
      }
      if (!done) failed.push({ name: f.name, error: lastErr || 'could not find a free name' });
    }

    return NextResponse.json({
      renamed,
      skipped,
      failed,
      scanned: batch.length,
      nextSkip: batch.length === BATCH ? skip + batch.length : null
    }, noStore);
  } catch (e) {
    console.error('[rename files]', e);
    return fail(errMsg(e), 500);
  }
}