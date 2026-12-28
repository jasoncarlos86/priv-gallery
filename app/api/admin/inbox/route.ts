import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { isUnder } from '@/lib/access-policy';
import { getViewer } from '@/lib/users';
import { ikClient, ikx, mediaOf, urlsFor, signedUrl, cleanPath, INBOX, isTrashPath, isInboxPath, dim, errMsg, type IKFile, originalUrl } from '@/lib/imagekit';
import { isValidFolderPath, safeFolderName } from '@/lib/folder-names';
import { ensureInboxTable, inboxKeyInfo, leftInbox, newInboxKey, turnOffInboxKey } from '@/lib/inbox';
import { ensureGroupTables, cleanGroupName, groupNamed, addToGroup } from '@/lib/groups';
import { forgetLocks, lockShaper, moveLock, ownLocks } from '@/lib/filelocks';
import { detachVersion, stacksOf, versionMoved } from '@/lib/versions';
import { announce } from '@/lib/arrivals';
import { recordFiles, recordFolder } from '@/lib/recent';
import { carryOver, forgetChecks, inboxFiles } from '@/lib/inbox-dupes';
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
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

type Row = { file_id: string; note: string | null; batch: string | null; batch_label: string | null; prompt: string | null };

async function rowsFor(ids: string[]): Promise<Map<string, Row>> {
  if (!process.env.DATABASE_URL || !ids.length) return new Map();
  await ensureInboxTable();
  const rows = await q<Row>`
    SELECT file_id, note, batch, batch_label, prompt FROM inbox_items WHERE file_id = ANY(${ids}::text[])`;
  return new Map(rows.map(r => [r.file_id, r]));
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

/** The other inbox files that are linked with these. */
async function wholeStacks(ik: NonNullable<ReturnType<typeof ikClient>>, ids: string[]): Promise<string[]> {
  const { members } = await stacksOf((await inboxFiles(ik)).map(f => f.fileId));
  return ids.flatMap(id => members.get(id) ?? []);
}

/** ?count=1 → how many waiting · ?key=1 → key status · otherwise one page of the inbox as tiles, by Grok post. */
export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    const sp = new URL(req.url).searchParams;

    if (sp.get('key') === '1') return NextResponse.json(await inboxKeyInfo(), noStore);

    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);
    const every = await inboxFiles(ik);
    const stacks = await stacksOf(every.map(f => f.fileId));
    const files = every.filter(f => !stacks.behind.has(f.fileId)); // linked versions show as one
    if (sp.get('count') === '1') return NextResponse.json({ total: files.length }, noStore);
    if (sp.get('audit') === '1') {
      await ensureInboxTable();
      const seen = new Set(files.map(f => f.fileId));
      const known = await rowsFor([...seen]);
      const records = await q<{ file_id: string }>`SELECT file_id FROM inbox_items ORDER BY at DESC LIMIT 500`;
      return NextResponse.json({ listed: seen.size, withoutMetadata: [...seen].filter(id => !known.has(id)).length,
        sampledRecords: records.length, notListed: records.filter(row => !seen.has(row.file_id)).length }, noStore);
    }

    const skip = Math.max(0, parseInt(sp.get('skip') || '0', 10) || 0);
    const limit = Math.min(100, Math.max(1, parseInt(sp.get('limit') || '40', 10) || 40));
    const info = await rowsFor(files.map(f => f.fileId));
    // files of one set arrive at different moments: keep them together, where the newest one is
    const setOf = (f: IKFile) => { const r = info.get(f.fileId); return r?.batch ? `${r.batch}:${r.batch_label || ''}` : ''; };
    const first = new Map<string, number>();
    files.forEach((f, i) => { const s = setOf(f); if (s && !first.has(s)) first.set(s, i); });
    const page = files.map((f, i) => ({ f, i, at: first.get(setOf(f)) ?? i })).sort((a, b) => a.at - b.at || a.i - b.i).slice(skip, skip + limit).map(x => x.f);
    const mark = await lockShaper(ik, v);
    const items = page.map(f => {
      const media = mediaOf(f);
      const u = urlsFor(ik, f.filePath, media);
      const r = info.get(f.fileId);
      return mark({
        id: f.fileId, name: f.name, media, size: f.size ?? null, created: f.createdAt ?? null,
        width: dim(f.width), height: dim(f.height), versions: stacks.members.get(f.fileId)?.length ?? null,
        thumb: u.thumb, view: u.view, original: u.original,
        ...(r?.prompt ? { prompt: r.prompt } : {}),
        // one heading per Grok send, named the way it was sent
        ...(r?.batch ? { groupId: `inbox:${r.batch}:${r.batch_label || ''}`, group: r.batch_label || 'Grok post' }
          : r?.note ? { reason: r.note } : {})
      }, f.filePath);
    });
    return NextResponse.json({ items, nextSkip: skip + limit < files.length ? skip + limit : null }, noStore);
  } catch (e) {
    console.error('[inbox get]', e);
    return fail(errMsg(e), 500);
  }
}

/**
 * { op: 'key' }      a new key (shown once) · { op: 'key_off' } turn the key off
 * { op: 'file', ids, to | newFolder, byPost?, group?, groupName?, rename }   file them into a folder
 *   quiet: true  members get no notice
 * { op: 'discard', ids }                                                     delete for good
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
    const asked = [...new Set((Array.isArray(body?.ids) ? body!.ids : [])
      .filter((i): i is string => typeof i === 'string' && ID_RE.test(i)))].slice(0, 300);
    if (!asked.length) return fail('Nothing selected');
    // linked versions go together, whichever of them was picked
    const ids = [...new Set([...asked, ...[...(await stacksOf(asked)).members.keys()].length ? await wholeStacks(ik, asked) : []])];

    if (op === 'discard') {
      const discardedIds: string[] = [];
      const failed: { id: string; error: string }[] = [];
      await pool(ids, 5, async id => {
        try {
          const missing = (e: unknown) => { if ((e as { status?: number }).status !== 404) throw e; return null; }; // gone already is what was asked for
          const d = (await x.getFileDetails(id).catch(missing)) as IKFile | null;
          if (d && !isInboxPath(d.filePath)) throw new Error('This file is on a board by now. Refresh the inbox');
          if (d) await x.deleteFile(id).catch(missing);
          discardedIds.push(id);
        } catch (e) {
          failed.push({ id, error: errMsg(e) });
        }
      });
      if (process.env.DATABASE_URL && discardedIds.length) {
        await leftInbox(discardedIds);
        await q`DELETE FROM inbox_items WHERE file_id = ANY(${discardedIds}::text[])`;
        await forgetChecks(discardedIds).catch(() => {});
        await forgetLocks(discardedIds).catch(() => {});
        for (const id of discardedIds) await detachVersion(id).catch(() => {});
      }
      await invalidateCounts();
      await logEvent({ actor: v.username, action: 'inbox_discard', target: `${discardedIds.length} files`, ip });
      return NextResponse.json({ ok: true, discarded: discardedIds.length, discardedIds, failed }, noStore);
    }

    if (op === 'file') {
      const root = cleanPath(process.env.IMAGEKIT_FOLDER || '/');
      const byPost = body?.byPost === true;
      const group = byPost ? '__main' : String(body?.group ?? '__main');
      const groupName = cleanGroupName(String(body?.groupName ?? ''));

      // where to: a chosen group decides its own folder, so the two can never disagree
      let to = cleanPath(String(body?.to ?? ''));
      if (/^\d+$/.test(group) && process.env.DATABASE_URL) {
        await ensureGroupTables();
        const [g] = await q<{ folder: string }>`SELECT folder FROM file_groups WHERE id = ${group}::bigint`;
        if (!g) return fail('That group is gone');
        to = cleanPath(g.folder);
      }
      const newFolder = safeFolderName(String(body?.newFolder ?? ''));
      if (newFolder) {
        to = `${root}/${newFolder}`;
        await x.createFolder({ folderName: newFolder, parentFolderPath: root || '/' }).catch(() => {});
        await recordFolder(to).catch(() => {});
      }
      if (!to || !isUnder(to, root || '/') || isTrashPath(to) || !isValidFolderPath(to)) return fail('Pick a board');
      const rename = body?.rename !== false;

      // read the Grok details before the inbox rows go
      const info = await rowsFor(ids);
      // locked here means locked there: if this can't be read, nothing leaves the inbox
      const locked = await ownLocks(ids);

      /** After a move, make sure we know the file by its current id (ask ImageKit, by its new path). */
      const idAt = async (oldId: string, path: string): Promise<{ id: string; sure: boolean }> => {
        const d = (await x.getFileDetails(oldId).catch(() => null)) as IKFile | null;
        if (d?.filePath === path) return { id: oldId, sure: true };
        const name = path.split('/').pop() as string;
        const dir = path.slice(0, -(name.length + 1)) || '/';
        for (let a = 0; a < 4; a++) {
          const hits = (await ik.listFiles({ path: dir, type: 'file', searchQuery: `name = "${name}"`, limit: 5 } as never)
            .catch(() => [])) as unknown as IKFile[];
          const h = hits.find(f => f.filePath === path);
          if (h) return { id: h.fileId, sure: true };
          await sleep(700);
        }
        return { id: oldId, sure: !!d };
      };

      const moved: { id: string; was: string; path: string; media: string; src: string }[] = [];
      const failed: { id: string; error: string }[] = [];
      await pool(ids, 3, async id => {
        try {
          const d = (await x.getFileDetails(id)) as IKFile;
          if (!d?.filePath || d.fileId !== id || !isInboxPath(d.filePath)) throw new Error('Not in the inbox');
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
          const { id: now, sure } = await idAt(id, path);
          if (locked.has(id)) {
            // never leave a locked file open on a board: without its lock it goes back
            try {
              if (!sure) throw new Error('new id unknown');
              await moveLock(id, now);
            } catch (e) {
              console.error('[inbox lock]', e);
              await x.moveFile({ sourceFilePath: path, destinationPath: INBOX });
              throw new Error('Its lock could not be kept, so it went back to the inbox. Lock it again there');
            }
          }
          await versionMoved(id, now);
          const media = mediaOf(d);
          moved.push({
            id: now, was: id, path, media,
            src: media === 'image' ? signedUrl(ik, path, [{ width: '512', quality: '80' }]) : originalUrl(ik, path)
          });
        } catch (e) {
          failed.push({ id, error: errMsg(e) });
        }
      });

      let grouped = 0;
      if (moved.length && process.env.DATABASE_URL) {
        const movedIds = moved.map(m => m.id);

        // each file keeps its own prompt
        for (const m of moved) {
          const r = info.get(m.was);
          if (r?.prompt) {
            await q`
              INSERT INTO file_prompts (file_id, prompt, source) VALUES (${m.id}, ${r.prompt}, ${r.batch})
              ON CONFLICT (file_id) DO UPDATE SET prompt = EXCLUDED.prompt`;
          }
        }

        if (byPost) {
          // one group per Grok send, named the way it was sent (same name → same group)
          const byName = new Map<string, string[]>();
          for (const m of moved) {
            const r = info.get(m.was);
            if (!r?.batch) continue;
            const name = cleanGroupName(r.batch_label || '') || `Grok · ${r.batch.slice(0, 8)}`;
            byName.set(name, [...(byName.get(name) ?? []), m.id]);
          }
          for (const [name, list] of byName) grouped += await addToGroup(await groupNamed(to, name), list);
        } else if (group === '__new' && groupName) {
          grouped += await addToGroup(await groupNamed(to, groupName), movedIds);
        } else if (/^\d+$/.test(group)) {
          grouped += await addToGroup(group, movedIds);
        }

        await leftInbox(moved.map(m => m.was));
        await q`DELETE FROM inbox_items WHERE file_id = ANY(${moved.map(m => m.was)}::text[])`;
        await recordFiles(ik, movedIds).catch(() => {});
      }

      await carryOver(moved);
      // a better copy of something that was here, or a version of it, is no news
      if (body?.quiet !== true) await announce(moved.map(m => ({ id: m.id, path: m.path, media: m.media as 'image' | 'video' | 'audio' | 'other' })));
      await invalidateCounts();
      const changed = moved.filter(m => m.id !== m.was).length;
      await logEvent({
        actor: v.username, action: 'inbox_file', target: `${moved.length} file${moved.length === 1 ? '' : 's'}`,
        ip, detail: `to ${to.split('/').pop()}${grouped ? ` · ${grouped} in groups` : ''}${changed ? ` · ${changed} new ids` : ''}`
      });
      return NextResponse.json({ moved, failed, folder: to, grouped, changed }, noStore);
    }

    return fail('Unknown operation');
  } catch (e) {
    console.error('[inbox post]', e);
    return fail(errMsg(e), 500);
  }
}