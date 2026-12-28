import { q } from './db';
import { ensureTrackingTables } from './devices';

let ready: Promise<void> | null = null;
/** Which places people open, in which order. Kept 90 days, like the viewing history. */
export function ensureFlowTable(): Promise<void> {
  ready ??= (async () => {
    await ensureTrackingTables();
    await q`
      CREATE TABLE IF NOT EXISTS flow_steps (
        id        BIGSERIAL PRIMARY KEY,
        username  TEXT NOT NULL,
        visit     TEXT NOT NULL,
        device_id TEXT,
        at        TIMESTAMPTZ NOT NULL DEFAULT now(),
        until     TIMESTAMPTZ,
        place     TEXT NOT NULL,
        note      TEXT,
        found     INT,
        src       TEXT
      )`;
    await q`CREATE INDEX IF NOT EXISTS flow_steps_at ON flow_steps (at)`;
    await q`CREATE INDEX IF NOT EXISTS flow_steps_visit ON flow_steps (username, visit, id DESC)`;
  })().catch(e => { ready = null; throw e; });
  return ready;
}

export async function pruneFlow(): Promise<void> {
  await ensureFlowTable();
  await q`DELETE FROM flow_steps WHERE at < now() - interval '90 days'`;
}
