import { q, ensureSchema } from './db';

const FIRST_VISIT_DAYS = 7;

/* files someone has opened since their "seen" mark — no longer new for them */
let seenTableReady = false;
export async function ensureSeenTable() {
  if (seenTableReady) return;
  await ensureSchema();
  await q`
    CREATE TABLE IF NOT EXISTS seen_items (
      username TEXT NOT NULL,
      file_id  TEXT NOT NULL,
      seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (username, file_id)
    )`;
  seenTableReady = true;
}

/** What came before this moment is not new for this person. */
export async function sinceFor(username: string): Promise<Date> {
  const fallback = new Date(Date.now() - FIRST_VISIT_DAYS * 86_400_000);
  if (!process.env.DATABASE_URL) return fallback;
  await ensureSchema();
  const r = await q<{ seen_at: string | Date }>`SELECT seen_at FROM user_seen WHERE username = ${username}`;
  if (r[0]) return new Date(r[0].seen_at);
  await q`
    INSERT INTO user_seen (username, seen_at) VALUES (${username}, ${fallback.toISOString()}::timestamptz)
    ON CONFLICT (username) DO NOTHING`;
  return fallback;
}
