import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { ikClient, urlsFor, errMsg, type Media } from '@/lib/imagekit';
import { ensureArchiveTables, restoreFromArchive, trashFromArchive, type ArchiveRow } from '@/lib/archive';
import { isValidFolderPath } from '@/lib/folder-names';
import { invalidateCounts } from '@/lib/counts';
import { pool } from '@/lib/walk';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const asMedia = (m: string | null): Media => (['image', 'video', 'audio', 'other'].includes(m || '') ? m : 'other') as Media;

async function adminName(req: NextRequest): Promise<string | null> {
  const v = await getViewer(req);
  return v?.role === 'admin' ? v.username : null;
}

export async function GET(req: NextRequest) {
  try {
    if (!(await adminName(req))) return fail('forbidden', 403);
    const ik = ikClient();
    if (!ik || !process.env.DATABASE_URL) return fail('Not configured', 500);
    await ensureArchiveTables();

    const rows = await q<ArchiveRow & { kept_path: string | null; kept_media: string | null }>`
      SELECT a.*, h.file_path AS kept_path, h.media AS kept_media
        FROM archive a LEFT JOIN image_hashes h ON h.file_id = a.kept_id
       ORDER BY a.archived_at DESC LIMIT 1000`;

    return NextResponse.json({
      items: rows.map(r => {
        const media = asMedia(r.media);
        const u = urlsFor(ik, r.archive_path, media);
        const k = r.kept_path ? urlsFor(ik, r.kept_path, asMedia(r.kept_media)) : null;
        return {
          id: r.file_id,
          name: r.name,
          from: r.original_path,
          media,
          thumb: u.thumb,
          view: u.view,
          keptThumb: k?.thumb ?? '',
          keptView: k?.view ?? '',
          similarity: r.similarity,
          reason: r.reason,
          by: r.archived_by,
          at: new Date(r.archived_at).toISOString(),
          restorable: (r.original_path || '/') === '/' || isValidFolderPath(r.original_path)
        };
      })
    }, noStore);
  } catch (e) {
    console.error('[archive list]', e);
    return fail(errMsg(e), 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await adminName(req);
    if (!admin) return fail('forbidden', 403);
    const ik = ikClient();
    if (!ik || !process.env.DATABASE_URL) return fail('Not configured', 500);
    await ensureArchiveTables();

    const body = (await req.json().catch(() => null)) as { op?: unknown; ids?: unknown } | null;
    const op = String(body?.op ?? '');
    if (op !== 'restore' && op !== 'trash') return fail('Unknown operation');
    const ids = [...new Set((Array.isArray(body?.ids) ? body.ids : [])
      .filter((x): x is string => typeof x === 'string' && ID_RE.test(x)))].slice(0, 200);
    if (!ids.length) return fail('Nothing selected');

    const rows = await q<ArchiveRow>`SELECT * FROM archive WHERE file_id = ANY(${ids}::text[])`;
    const done: string[] = [];
    const failed: { id: string; error: string }[] = [];

    await pool(rows, 3, async r => {
      try {
        if (op === 'restore') await restoreFromArchive(ik, r);
        else await trashFromArchive(ik, r, admin);
        done.push(r.file_id);
      } catch (e) {
        failed.push({ id: r.file_id, error: errMsg(e) });
      }
    });

    if (done.length) {
      if (op === 'restore') await invalidateCounts();
      await logEvent({
        actor: admin,
        action: op === 'restore' ? 'archive_restore' : 'archive_trash',
        target: `${done.length} file${done.length === 1 ? '' : 's'}`,
        ip: clientIp(req)
      });
    }
    return NextResponse.json({ done, failed }, noStore);
  } catch (e) {
    console.error('[archive action]', e);
    return fail('Archive action failed', 500);
  }
}