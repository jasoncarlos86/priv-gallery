import { q, ensureSchema } from './db';

/* Who has the gallery open right now. Every open, visible page says so every 15 seconds (it asks for new files anyway). */

let ready = false;
async function ensurePresence() {
  if (ready) return;
  await ensureSchema();
  await q`CREATE TABLE IF NOT EXISTS presence (username TEXT PRIMARY KEY, since TIMESTAMPTZ NOT NULL DEFAULT now(), at TIMESTAMPTZ NOT NULL DEFAULT now())`;
  ready = true;
}
/** Two missed messages and a bit: then someone is gone. */
const GONE = 40;

export async function hereNow(username: string): Promise<void> {
  if (!process.env.DATABASE_URL) return;
  await ensurePresence();
  await q`
    INSERT INTO presence (username) VALUES (${username})
    ON CONFLICT (username) DO UPDATE SET at = now(), since = CASE WHEN presence.at < now() - interval '3 minutes' THEN now() ELSE presence.since END`;
}
export type Online = { username: string; since: string };
export async function onlineNow(): Promise<Online[]> {
  if (!process.env.DATABASE_URL) return [];
  await ensurePresence();
  const rows = await q<{ username: string; since: string | Date }>`
    SELECT p.username, p.since FROM presence p JOIN gallery_users u ON u.username = p.username
     WHERE p.at > now() - make_interval(secs => ${GONE}::int) ORDER BY p.since`;
  return rows.map(r => ({ username: r.username, since: new Date(r.since).toISOString() }));
}
