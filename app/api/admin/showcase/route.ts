import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { ikClient, ikx, mediaOf, signedUrl, isTrashPath, type IKFile } from '@/lib/imagekit';
import { allFiles } from '@/lib/library';
import { ensureShowcaseTable, signinSettings, setSetting } from '@/lib/settings';
import { canShareFile } from '@/lib/share-policy';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** ?fileId= → is it on the sign-in page; otherwise the whole list and the blur setting. */
export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return NextResponse.json({ items: [], blur: false }, noStore);
    await ensureShowcaseTable();

    const fileId = new URL(req.url).searchParams.get('fileId') || '';
    if (fileId) {
      if (!ID_RE.test(fileId)) return fail('Bad file');
      const r = await q`SELECT 1 FROM signin_showcase WHERE file_id = ${fileId}`;
      return NextResponse.json({ on: r.length > 0 }, noStore);
    }

    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);
    const rows = await q<{ file_id: string }>`SELECT file_id FROM signin_showcase ORDER BY at DESC`;
    const byId = new Map((await allFiles(ik)).map(f => [f.fileId, f]));
    const { blur } = await signinSettings();
    return NextResponse.json({
      blur,
      items: rows.map(r => {
        const f = byId.get(r.file_id);
        return {
          fileId: r.file_id,
          name: f?.name ?? 'missing file',
          thumb: f && !isTrashPath(f.filePath) ? signedUrl(ik, f.filePath, [{ width: '240', quality: '60' }]) : ''
        };
      })
    }, noStore);
  } catch (e) {
    console.error('[showcase get]', e);
    return fail('Could not load', 500);
  }
}

/** { op: 'set', fileId, on } · { op: 'blur', on } */
export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Needs the database', 500);
    await ensureShowcaseTable();

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const op = String(body?.op ?? '');

    if (op === 'blur') {
      await setSetting('signin', { blur: body?.on === true });
      return NextResponse.json({ ok: true }, noStore);
    }

    if (op === 'set') {
      const fileId = String(body?.fileId ?? '');
      if (!ID_RE.test(fileId)) return fail('Bad file');
      if (body?.on === true) {
        const ik = ikClient();
        if (!ik) return fail('ImageKit keys are not configured', 500);
        const d = (await ikx(ik).getFileDetails(fileId)) as IKFile;
        if (!d?.filePath || isTrashPath(d.filePath) || mediaOf(d) !== 'image') return fail('Only pictures can go on the sign-in page');
        if (d.fileId !== fileId || !(await canShareFile(d))) return fail('Locked or unavailable pictures cannot be used on the sign-in page', 403);
        await q`
          INSERT INTO signin_showcase (file_id, file_path) VALUES (${fileId}, ${d.filePath})
          ON CONFLICT (file_id) DO NOTHING`;
      } else {
        await q`DELETE FROM signin_showcase WHERE file_id = ${fileId}`;
      }
      await logEvent({
        actor: v.username, action: 'signin_showcase', ip: clientIp(req),
        detail: body?.on === true ? 'added a picture' : 'removed a picture'
      });
      return NextResponse.json({ ok: true, on: body?.on === true }, noStore);
    }

    return fail('Unknown operation');
  } catch (e) {
    console.error('[showcase post]', e);
    return fail('Could not save', 500);
  }
}