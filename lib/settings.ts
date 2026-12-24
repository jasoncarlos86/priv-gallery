import { q, ensureSchema } from './db';

/* Small app-wide settings (sign-ups, sign-in page), with a short cache per server instance. */

let ready = false;
async function ensureSettingsTable() {
  if (ready) return;
  await ensureSchema();
  await q`
    CREATE TABLE IF NOT EXISTS app_settings (
      key        TEXT PRIMARY KEY,
      value      JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  ready = true;
}

const TTL = 30_000;
const cache = new Map<string, { at: number; v: unknown }>();

export async function getSetting<T>(key: string, fallback: T, fresh = false): Promise<T> {
  const hit = cache.get(key);
  if (!fresh && hit && Date.now() - hit.at < TTL) return hit.v as T;
  if (!process.env.DATABASE_URL) return fallback;
  try {
    await ensureSettingsTable();
    const [r] = await q<{ value: T }>`SELECT value FROM app_settings WHERE key = ${key}`;
    const v = r ? { ...fallback, ...r.value } : fallback;
    cache.set(key, { at: Date.now(), v });
    return v;
  } catch {
    return fallback;
  }
}

export async function setSetting<T>(key: string, value: T): Promise<void> {
  await ensureSettingsTable();
  await q`
    INSERT INTO app_settings (key, value, updated_at) VALUES (${key}, ${JSON.stringify(value)}::jsonb, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
  cache.delete(key);
}

/* ---------- sign-ups ---------- */

export type Signups = { enabled: boolean; guestFolders: string[] };
export const signupSettings = () => getSetting<Signups>('signups', { enabled: false, guestFolders: [] }, true);
export const signupsEnabled = async () => (await signupSettings()).enabled;

let signupReady = false;
/** Columns and tables that sign-ups need; also lets the status column hold 'pending'. */
export async function ensureSignupSchema() {
  if (signupReady) return;
  await ensureSchema();
  await q`ALTER TABLE gallery_users DROP CONSTRAINT IF EXISTS gallery_users_status_check`;
  await q`ALTER TABLE gallery_users ADD COLUMN IF NOT EXISTS signup_note TEXT`;
  await q`ALTER TABLE gallery_users ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ`;
  await q`ALTER TABLE gallery_users ADD COLUMN IF NOT EXISTS approved_seen_at TIMESTAMPTZ`;
  await q`
    CREATE TABLE IF NOT EXISTS signup_ips (
      id BIGSERIAL PRIMARY KEY,
      ip TEXT,
      at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await q`CREATE INDEX IF NOT EXISTS signup_ips_ip_at ON signup_ips (ip, at)`;
  signupReady = true;
}

/* ---------- sign-in page pictures ---------- */

export type Signin = { blur: boolean };
export const signinSettings = () => getSetting<Signin>('signin', { blur: false });

let showcaseReady = false;
export async function ensureShowcaseTable() {
  if (showcaseReady) return;
  await ensureSchema();
  await q`
    CREATE TABLE IF NOT EXISTS signin_showcase (
      file_id   TEXT PRIMARY KEY,
      file_path TEXT NOT NULL,
      at        TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  showcaseReady = true;
}