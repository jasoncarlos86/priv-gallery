import { q, ensureSchema } from './db';

export type LogEvent = {
  actor?: string | null;
  action: string;
  target?: string | null;
  ip?: string | null;
  detail?: string | null;
};

/** Never throws: a logging failure must not break the action being logged. */
export async function logEvent(e: LogEvent): Promise<void> {
  if (!process.env.DATABASE_URL) return;
  try {
    await ensureSchema();
    await q`
      INSERT INTO activity_log (actor, action, target, ip, detail)
      VALUES (${e.actor ?? null}, ${e.action}, ${e.target ?? null}, ${e.ip ?? null},
              ${e.detail ? e.detail.slice(0, 500) : null})`;
  } catch (err) {
    console.warn('[log]', err);
  }
}

/** Keep the free database small. */
export async function pruneLogs(): Promise<void> {
  await q`DELETE FROM activity_log WHERE at < now() - interval '90 days'`;
  await q`DELETE FROM login_attempts WHERE at < now() - interval '2 days'`;
}