import type ImageKit from 'imagekit';
import { q, ensureSchema } from './db';
import { getSetting, setSetting } from './settings';
import { dropStoredKeys } from './connected';
import { flatNightly } from './flatten';
import { sweep } from './users';
import { tidyR2 } from './r2-store';
import { checkUsage } from './guard';
import { pruneLogs } from './log';
import { pruneWithRollup } from './devices';
import { pruneFlow } from './flow';
import { pruneArrivals } from './arrivals';
import { takeRateLimit } from './rate-limit';
import { purgeTrashed, TRASH_DAYS } from './trash';
import { ikClient, type IKFile } from './imagekit';
import { PERSONAL_ROOT } from './board-policy';

/*
 * The caretaker keeps the gallery healthy without anyone thinking about it: it closes expired accounts,
 * empties old trash, gives back storage from uploads that never finished, and trims tables so the free
 * database never fills up. It runs with the nightly cron job; if that ever stops running, the first
 * visit after a missed night starts it instead (see maybeCaretake).
 */

export type CareJob = { name: string; ok: boolean; ms: number; note?: string };
export type CareReport = { at: string; trigger: 'cron' | 'visit' | 'admin'; jobs: CareJob[] };

const LATE_MS = 26 * 3600_000;
const CHECK_EVERY_MS = 3600_000;

export const lastCare = () => getSetting<CareReport | { at: '' }>('caretaker', { at: '' }, true) as Promise<CareReport>;

/** Tables made on first use may not exist yet; that isn't a failure. */
const missingTable = (e: unknown) => (e as { code?: string })?.code === '42P01';

export async function runCaretaker(ik: ImageKit | null, trigger: CareReport['trigger']): Promise<CareReport> {
  await ensureSchema();
  const jobs: CareJob[] = [];
  const job = async (name: string, run: () => Promise<string | void>) => {
    const t = Date.now();
    try {
      jobs.push({ name, ok: true, note: (await run()) || undefined, ms: Date.now() - t });
    } catch (e) {
      const fine = missingTable(e);
      if (!fine) console.error(`[caretaker] ${name}`, e);
      jobs.push({ name, ok: fine, ms: Date.now() - t, note: fine ? 'nothing yet' : 'failed, will retry' });
    }
  };

  await job('Expired accounts', sweep);
  await job('Unanswered sign-ups', async () => {
    const r = await q`DELETE FROM gallery_users WHERE status = 'pending' AND created_at < now() - interval '60 days' RETURNING 1`;
    return r.length ? `${r.length} removed` : undefined;
  });
  await job('Unused account keys', async () => { const n = await dropStoredKeys(); return n ? `${n} forgotten` : undefined; });
  await job('Old activity', pruneLogs);
  await job('Viewing history', pruneWithRollup);
  await job('Paths through the gallery', pruneFlow);
  await job('News about new files', pruneArrivals);
  await job('Used-up limits', async () => { await q`DELETE FROM request_limits WHERE expires_at < now()`; });
  await job('Finished links', async () => { await q`DELETE FROM shares WHERE expires_at < now() - interval '30 days'`; });
  await job('Old notifications', async () => { await q`DELETE FROM notifications WHERE created_at < now() - interval '60 days'`; });
  await job('Code attempts', async () => { await q`DELETE FROM lock_attempts WHERE at < now() - interval '7 days'`; });
  await job('Reset attempts', async () => { await q`DELETE FROM reset_attempts WHERE at < now() - interval '7 days'`; });
  await job('Upload notes', async () => { await q`DELETE FROM recent_files WHERE at < now() - interval '1 day'`; });

  if (ik) {
    await job('Old trash', async () => {
      const rows = await q<{ file_id: string }>`
        SELECT file_id FROM trash WHERE deleted_at < now() - make_interval(days => ${TRASH_DAYS}::int) ORDER BY deleted_at LIMIT 40`;
      let n = 0;
      for (const r of rows) { await purgeTrashed(ik, r.file_id); n++; }
      return n ? `${n} deleted for good` : undefined;
    });
    await job('Files into boards', flatNightly);
    await job('Free plan limits', async () => { await checkUsage(); });
    await job('Cloudflare R2', tidyR2);
    await job('Unfinished uploads', () => releaseAbandoned(ik));
  }

  const report: CareReport = { at: new Date().toISOString(), trigger, jobs };
  await setSetting('caretaker', report);
  return report;
}

/**
 * An upload reserves storage before it starts. If the browser was closed half-way, that space stayed
 * taken forever. Give it back once the reservation has been dead for a day AND ImageKit has no such file;
 * files that did arrive are left for the admin's "Recover" button.
 */
async function releaseAbandoned(ik: ImageKit): Promise<string | undefined> {
  const dead = await q<{ id: string; path: string }>`
    SELECT id::text AS id, path FROM board_upload_sessions
     WHERE file_id IS NULL AND expires_at < now() - interval '1 day' ORDER BY expires_at LIMIT 200`;
  if (!dead.length) return;
  const there = new Set<string>();
  for (let skip = 0; ; skip += 1000) {
    if (skip >= 20_000) return 'too many files to check';
    const batch = (await ik.listFiles({ path: PERSONAL_ROOT, type: 'file', skip, limit: 1000 } as never)) as unknown as IKFile[];
    batch.forEach(f => there.add(f.filePath));
    if (batch.length < 1000) break;
  }
  const ids = dead.filter(d => !there.has(d.path)).map(d => d.id);
  if (!ids.length) return;
  await q`
    WITH gone AS (
      DELETE FROM board_upload_sessions WHERE id = ANY(${ids}::uuid[]) AND file_id IS NULL RETURNING owner_key, bytes
    ), back AS (SELECT owner_key, sum(bytes) AS bytes FROM gone GROUP BY owner_key)
    UPDATE board_upload_usage u SET reserved_bytes = greatest(0, u.reserved_bytes - b.bytes)
      FROM back b WHERE b.owner_key = u.owner_key`;
  return `${ids.length} released`;
}

let checkedAt = 0;
/** Cheap to call on any visit: at most one look an hour per server, and one run an hour overall. */
export async function maybeCaretake(): Promise<void> {
  if (!process.env.DATABASE_URL || Date.now() - checkedAt < CHECK_EVERY_MS) return;
  checkedAt = Date.now();
  const last = await lastCare();
  if (last.at && Date.now() - Date.parse(last.at) < LATE_MS) return;
  if (!(await takeRateLimit('caretaker', 'all', 1, 3600)).allowed) return;
  await runCaretaker(ikClient(), 'visit');
}
