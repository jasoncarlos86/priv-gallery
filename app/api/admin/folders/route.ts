import { ensureGroupTables } from '@/lib/groups';
import { ensureArchiveTables } from '@/lib/archive';
import { signupSettings, setSetting } from '@/lib/settings';
import { isUnder } from '@/lib/access-policy';
import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { getViewer, parseFolders } from '@/lib/users';
import { ikClient, ikx, cleanPath, isTrashPath, errMsg, type IKFile } from '@/lib/imagekit';
import { isConnectedPath, isValidFolderName, isValidFolderPath, safeFolderName } from '@/lib/folder-names';
import { invalidateCounts } from '@/lib/counts';
import { ensureLockTables, allLocks, upcoming } from '@/lib/locks';
import { ensureTagTables } from '@/lib/tags';
import { recordFolder } from '@/lib/recent';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STEP = 15;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function adminName(req: NextRequest): Promise<string | null> {
  const v = await getViewer(req);
  return v?.role === 'admin' ? v.username : null;
}

async function pool<T>(items: T[], n: number, fn: (t: T) => Promise<void>) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    })
  );
}

export async function GET(req: NextRequest) {
  try {
    if (!(await adminName(req))) return fail('forbidden', 403);
    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);

    const root = cleanPath(process.env.IMAGEKIT_FOLDER || '/');
    const raw = (await ik.listFiles({
      path: root || '/', type: 'folder', limit: 100, sort: 'ASC_NAME'
    } as never)) as unknown as IKFile[];
    const db = !!process.env.DATABASE_URL;
    const locked = new Set(db ? await allLocks().catch(() => []) : []);
    const waits = new Map((db ? await upcoming().catch(() => []) : []).map(w => [w.path, w]));

    const folders = raw
      .filter(f => f.type === 'folder')
      .map(f => {
        const path = cleanPath(f.folderPath || `${root}/${f.name}`);
        const w = waits.get(path);
        return {
          name: f.name,
          path,
          valid: isValidFolderPath(path),
          suggestion: safeFolderName(f.name),
          locked: locked.has(path),
          opensAt: w?.opensAt ?? null,
          hiddenUntil: !!w?.hidden
        };
      })
      .filter(f => !isTrashPath(f.path));

    return NextResponse.json({ folders }, noStore);
  } catch (e) {
    console.error('[folders list]', e);
    return fail(`Could not list folders: ${errMsg(e)}`, 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await adminName(req);
    if (!admin) return fail('forbidden', 403);
    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);
    const x = ikx(ik);

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const op = String(body?.op ?? '');
    const root = cleanPath(process.env.IMAGEKIT_FOLDER || '/');

    /* ---- a new, empty folder ---- */
    if (op === 'create') {
      const name = String(body?.name ?? '').trim();
      if (!isValidFolderName(name)) return fail('Folder names may only use letters, numbers, "-" and "_"');
      const parent = cleanPath(String(body?.parent ?? '')) || root;
      if (parent && (!isUnder(parent, root) || isTrashPath(parent))) return fail('Bad parent folder');
      const path = `${parent}/${name}`;
      if (isTrashPath(path)) return fail('That name is reserved');
      await x.createFolder({ folderName: name, parentFolderPath: parent || '/' });
      await recordFolder(path).catch(() => {});
      await invalidateCounts();
      await logEvent({ actor: admin, action: 'folder_create', target: name, ip: clientIp(req) });
      return NextResponse.json({ ok: true, path }, noStore);
    }

    /* ---- rename (start / step / finish) ---- */
    const from = cleanPath(String(body?.from ?? ''));
    if (isConnectedPath(from)) return fail('This folder is a friend’s own ImageKit account. It can’t be renamed or changed here');
    if (!from || !isUnder(from, root) || isTrashPath(from)) return fail('Bad folder');

    const toName = String(body?.to ?? '').trim();
    if (!isValidFolderName(toName)) return fail('New name may only use letters, numbers, "-" and "_"');

    const parent = from.slice(0, from.lastIndexOf('/'));
    const toPath = `${parent}/${toName}`;
    if (toPath === from) return fail('That is already the name');

    if (op === 'start') {
      const subs = (await ik.listFiles({ path: from, type: 'folder', limit: 5 } as never)) as unknown as IKFile[];
      if (subs.some(s => s.type === 'folder')) {
        return fail('This folder has subfolders. Move them out in ImageKit first, then rename.');
      }
      // Protect the new folder BEFORE anything moves into it. Moving takes several requests and can be
      // interrupted; without this, a locked folder's files sat in an open one until the last step.
      if (process.env.DATABASE_URL) {
        await ensureLockTables();
        await q`
          INSERT INTO folder_locks (path, salt, hash, created_by, created_at, changed_at)
          SELECT ${toPath}, salt, hash, created_by, created_at, changed_at FROM folder_locks WHERE path = ${from}
          ON CONFLICT (path) DO NOTHING`;
        await q`
          INSERT INTO folder_grants (path, username, via, granted_by, at)
          SELECT ${toPath}, username, via, granted_by, at FROM folder_grants WHERE path = ${from}
          ON CONFLICT (path, username) DO NOTHING`;
        await q`
          INSERT INTO folder_schedules (path, opens_at, hidden, created_by, created_at)
          SELECT ${toPath}, opens_at, hidden, created_by, created_at FROM folder_schedules WHERE path = ${from}
          ON CONFLICT (path) DO UPDATE SET opens_at = greatest(folder_schedules.opens_at, EXCLUDED.opens_at)`;
      }
      await x.createFolder({ folderName: toName, parentFolderPath: parent || '/' }).catch(() => {});
      return NextResponse.json({ ok: true, to: toPath }, noStore);
    }

    if (op === 'step') {
      const batch = ((await ik.listFiles({ path: from, type: 'file', limit: STEP } as never)) as unknown as IKFile[])
        .filter(f => f.type !== 'folder');
      let moved = 0;
      const failed: { name: string; error: string }[] = [];
      await pool(batch, 5, async f => {
        try {
          await x.moveFile({ sourceFilePath: f.filePath, destinationPath: toPath });
          moved++;
        } catch (e) {
          failed.push({ name: f.name, error: errMsg(e) });
        }
      });
      return NextResponse.json({ moved, failed, more: batch.length === STEP }, noStore);
    }

    if (op === 'finish') {
      const left = (await ik.listFiles({ path: from, limit: 1 } as never)) as unknown as IKFile[];
      if (left.length) return fail('Some files are still in the old folder — try again', 409);

      await x.deleteFolder(`${from}/`).catch(() => {});

      if (process.env.DATABASE_URL) {
        await ensureSchema();
        const users = await q<{ id: number; allowed_folders: string | null }>`
          SELECT id, allowed_folders FROM gallery_users WHERE allowed_folders IS NOT NULL`;
        for (const u of users) {
          const list = parseFolders(u.allowed_folders);
          if (list && list.includes(from)) {
            const next = [...new Set(list.map(p => (p === from ? toPath : p)))];
            await q`UPDATE gallery_users SET allowed_folders = ${JSON.stringify(next)} WHERE id = ${u.id}`;
          }
        }
        await q`UPDATE trash SET original_path = ${toPath} WHERE original_path = ${from}`;
        await q`
          UPDATE reports
             SET file_path = ${toPath}::text || substr(file_path, ${from.length + 1}::int)
           WHERE starts_with(file_path, ${from + '/'}::text)`;
        await q`
          UPDATE fav_items
             SET file_path = ${toPath}::text || substr(file_path, ${from.length + 1}::int)
           WHERE starts_with(file_path, ${from + '/'}::text)`;
        // locks, schedules and tags follow the new name
        await ensureLockTables();
        await q`DELETE FROM folder_locks WHERE path = ${from}`;      // copied to the new name at the start
        await q`DELETE FROM folder_grants WHERE path = ${from}`;
        await q`DELETE FROM folder_schedules WHERE path = ${from}`;
        // groups, covers, archived files and guest folders follow the new name too
        await ensureGroupTables();
        await q`UPDATE file_groups SET folder = ${toPath} WHERE rtrim(folder, '/') = ${from}`;
        await ensureArchiveTables();
        await q`UPDATE archive SET original_path = ${toPath} WHERE original_path = ${from}`;
        await q`DELETE FROM folder_covers WHERE path = ${from}`.catch(() => []);
        const sg = await signupSettings();
        if (sg.guestFolders.includes(from)) {
          await setSetting('signups', { ...sg, guestFolders: sg.guestFolders.map(p => (p === from ? toPath : p)) });
        }
        await ensureTagTables();
        await q`
          UPDATE file_tags
             SET file_path = ${toPath}::text || substr(file_path, ${from.length + 1}::int)
           WHERE starts_with(file_path, ${from + '/'}::text)`;
      }

      await invalidateCounts();
      await logEvent({
        actor: admin,
        action: 'folder_rename',
        target: toName,
        ip: clientIp(req),
        detail: `was "${from.split('/').pop()}"`
      });
      return NextResponse.json({ ok: true, to: toPath }, noStore);
    }

    return fail('Unknown operation');
  } catch (e) {
    console.error('[folders action]', e);
    return fail(errMsg(e), 500);
  }
}