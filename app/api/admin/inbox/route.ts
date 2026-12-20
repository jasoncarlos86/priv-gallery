import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer } from '@/lib/users';
import {
  ikClient, ikx, mediaOf, urlsFor, signedUrl, cleanPath, isTrashPath, isInboxPath, dim, errMsg, INBOX, type IKFile
} from '@/lib/imagekit';
import { isValidFolderPath, safeFolderName } from '@/lib/folder-names';
import { ensureInboxTable, inboxKeyInfo, newInboxKey, turnOffInboxKey } from '@/lib/inbox';
import { ensureGroupTables, cleanGroupName } from '@/lib/groups';
import { recordFiles, recordFolder, recentMissing } from '@/lib/recent';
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

type IK = NonNullable<ReturnType<typeof ikClient>>;

async function inboxFiles(ik: IK): Promise<IKFile[]> {
  const out: IKFile[] = [];
  for (let skip = 0; skip < 5000; skip += 1000) {
    const batch = ((await ik.listFiles({ path: INBOX, type: 'file', sort: 'DESC_CREATED', skip, limit: 1000 } as never)
      .catch(() => [])) as unknown as IKFile[]).filter(f => f.type !== 'folder');
    out.push(...batch);
    if (batch.length < 1000) break;
  }
  const fresh = await recentMissing(ik, INBOX, new Set(out.map(f => f.fileId))).catch(() => []);
  return [...fresh, ...out];
}

/** IMG_20261220_143022 in the gallery's time zone. */
function stamp(iso?: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: process.env.GALLERY_TZ || 'UTC',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  }).formatToParts(iso ? new Date(iso) : new Date());
  const g = (t: string) => parts.find(p => p.type === t)?.value ?? '00';
  return `${g('year')}${g('month')}${g('day')}_${g('hour') === '24' ? '00' : g('hour')}${g('minute')}${g('second')}`;
}

function cameraName(f: IKFile, n: number): string {
  const m = mediaOf(f);
  const prefix = m === 'video' ? 'VID' : m === 'audio' ? 'AUD' : m === 'image' ? 'IMG' : 'FILE';
  const dot = f.name.lastIndexOf('.');
  let ext = dot > 0 ? f.name.slice(dot + 1).toLowerCase() : 'bin';
  if (ext === 'jpeg') ext = 'jpg';
  return `${prefix}_${stamp(f.createdAt)}${n > 1 ? `_${n}` : ''}.${ext}`;
}

/** ?count=1 → how many waiting · ?key=1 → key status · otherwise one page of the inbox as tiles. */
export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    const sp = new URL(req.url).searchParams;

    if (sp.get('key') === '1') return NextResponse.json(await inboxKeyInfo(), noStore);

    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);
    const files = await inboxFiles(ik);
    if (sp.get('count') === '1') return NextResponse.json({ total: files.length }, noStore);

    let notes = new Map<string, string>();
    if (process.env.DATABASE_URL) {
      await ensureInboxTable();
      const rows = await q<{ file_id: string; note: string | null }>`
        SELECT file_id, note FROM inbox_items WHERE file_id = ANY(${files.map(f => f.fileId)}::text[])`;
      notes = new Map(rows.filter(r => r.note).map(r => [r.file_id, r.note as string]));
    }

    const skip = Math.max(0, parseInt(sp.get('skip') || '0', 10) || 0);
    const limit = Math.min(100, Math.max(1, parseInt(sp.get('limit') || '40', 10) || 40));
    const items = files.slice(skip, skip + limit).map(f => {
      const media = mediaOf(f);
      const u = urlsFor(ik, f.filePath, media);
      return {
        id: f.fileId, name: f.name, media, size: f.size ?? null, created: f.createdAt ?? null,
        width: dim(f.width), height: dim(f.height), versions: null,
        thumb: u.thumb, view: u.view, original: u.original,
        ...(notes.get(f.fileId) ? { reason: notes.get(f.fileId) } : {})
      };
    });
    return NextResponse.json({ items, nextSkip: skip + limit < files.length ? skip + limit : null }, noStore);
  } catch (e) {
    console.error('[inbox get]', e);
    return fail(errMsg(e), 500);
  }
}

/**
 * { op: 'key' }      a new key (shown once) · { op: 'key_off' } turn the key off
 * { op: 'file', ids, to | newFolder, group?, groupName?, rename }   file them into a folder
 * { op: 'discard', ids }                                             delete for good
 */
export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const op = String(body?.op ?? '');
    const ip = clientIp(req);

    if (op === 'key') {
      const key = await newInboxKey();
      await logEvent({ actor: v.username, action: 'inbox_key', ip, detail: 'new key' });
      return NextResponse.json({ key }, noStore);
    }
    if (op === 'key_off') {
      await turnOffInboxKey();
      await logEvent({ actor: v.username, action: 'inbox_key', ip, detail: 'turned off' });
      return NextResponse.json({ ok: true }, noStore);
    }

    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);
    const x = ikx(ik);
    const ids = [...new Set((Array.isArray(body?.ids) ? body!.ids : [])
      .filter((i): i is string => typeof i === 'string' && ID_RE.test(i)))].slice(0, 300);
    if (!ids.length) return fail('Nothing selected');

    if (op === 'discard') {
      let n = 0;
      await pool(ids, 5, async id => {
        try {
          const d = (await x.getFileDetails(id)) as IKFile;
          if (!isInboxPath(d?.filePath)) return;
          await x.deleteFile(id);
          n++;
        } catch { /* already gone */ }
      });
      if (process.env.DATABASE_URL) { await ensureInboxTable(); await q`DELETE FROM inbox_items WHERE file_id = ANY(${ids}::text[])`; }
      await logEvent({ actor: v.username, action: 'inbox_discard', target: `${n} file${n === 1 ? '' : 's'}`, ip });
      return NextResponse.json({ ok: true, discarded: n }, noStore);
    }

    if (op === 'file') {
      const root = cleanPath(process.env.IMAGEKIT_FOLDER || '/');
      let to = cleanPath(String(body?.to ?? ''));
      const newFolder = safeFolderName(String(body?.newFolder ?? ''));
      if (newFolder) {
        to = `${root}/${newFolder}`;
        await x.createFolder({ folderName: newFolder, parentFolderPath: root || '/' }).catch(() => {});
        await recordFolder(to).catch(() => {});
      }
      if (!to || !to.startsWith(root) || isTrashPath(to) || !isValidFolderPath(to)) return fail('Pick a folder');
      const rename = body?.rename !== false;

      const moved: { id: string; path: string; media: string; src: string }[] = [];
      const failed: { id: string; error: string }[] = [];
      await pool(ids, 3, async id => {
        try {
          const d = (await x.getFileDetails(id)) as IKFile;
          if (!d?.filePath || !isInboxPath(d.filePath)) throw new Error('Not in the inbox');
          await x.moveFile({ sourceFilePath: d.filePath, destinationPath: to });
          let path = `${to}/${d.name}`;
          if (rename) {
            for (let n = 1; n <= 8; n++) {
              const name = cameraName(d, n);
              try {
                await x.renameFile({ filePath: path, newFileName: name, purgeCache: false });
                path = `${to}/${name}`;
                break;
              } catch { /* name taken — try the next number */ }
            }
          }
          const media = mediaOf(d);
          moved.push({
            id, path, media,
            src: media === 'image' ? signedUrl(ik, path, [{ width: '512', quality: '80' }]) : signedUrl(ik, path)
          });
        } catch (e) {
          failed.push({ id, error: errMsg(e) });
        }
      });

      if (moved.length && process.env.DATABASE_URL) {
        const movedIds = moved.map(m => m.id);
        await ensureInboxTable();
        await q`DELETE FROM inbox_items WHERE file_id = ANY(${movedIds}::text[])`;

        // into a group of that folder, if one was chosen
        const group = String(body?.group ?? '__main');
        const groupName = cleanGroupName(String(body?.groupName ?? ''));
        if (group !== '__main') {
          await ensureGroupTables();
          let gid = /^\d+$/.test(group) ? group : '';
          if (group === '__new' && groupName) {
            const [g] = await q<{ id: string }>`
              INSERT INTO file_groups (folder, name, position)
              VALUES (${to}, ${groupName}, COALESCE((SELECT max(position) + 1 FROM file_groups WHERE folder = ${to}), 0))
              RETURNING id::text AS id`;
            gid = g.id;
          }
          if (gid) {
            await q`
              INSERT INTO file_group_items (file_id, group_id)
              SELECT f, ${gid}::bigint FROM unnest(${movedIds}::text[]) AS f
               WHERE EXISTS (SELECT 1 FROM file_groups WHERE id = ${gid}::bigint AND folder = ${to})
              ON CONFLICT (file_id) DO UPDATE SET group_id = EXCLUDED.group_id`;
          }
        }
        await recordFiles(ik, movedIds).catch(() => {});
      }

      await invalidateCounts();
      await logEvent({
        actor: v.username, action: 'inbox_file', target: `${moved.length} file${moved.length === 1 ? '' : 's'}`,
        ip, detail: `to ${to.split('/').pop()}`
      });
      return NextResponse.json({ moved, failed, folder: to }, noStore);
    }

    return fail('Unknown operation');
  } catch (e) {
    console.error('[inbox post]', e);
    return fail(errMsg(e), 500);
  }
}