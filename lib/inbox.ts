import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { q, ensureSchema } from './db';
import { getSetting, setSetting } from './settings';

/*
 * The inbox: files the Grok script sends in, hidden from everyone until the admin files them.
 * The script proves itself with a key; only its hash is stored.
 * Each file can carry its Grok post (batch), a short label and the prompt; prompts stay with
 * the file after it's filed (file_prompts) and are searchable.
 */

let ready = false;
export async function ensureInboxTable(): Promise<void> {
  if (ready) return;
  await ensureSchema();
  await q`
    CREATE TABLE IF NOT EXISTS inbox_items (
      file_id TEXT PRIMARY KEY,
      note    TEXT,
      source  TEXT,
      at      TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await q`
    ALTER TABLE inbox_items
      ADD COLUMN IF NOT EXISTS batch TEXT,
      ADD COLUMN IF NOT EXISTS batch_label TEXT,
      ADD COLUMN IF NOT EXISTS prompt TEXT`;
  await q`
    CREATE TABLE IF NOT EXISTS file_prompts (
      file_id TEXT PRIMARY KEY,
      prompt  TEXT NOT NULL,
      source  TEXT,
      at      TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await q`CREATE TABLE IF NOT EXISTS inbox_gone (file_id TEXT PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now())`;
  ready = true;
}

/** These were deleted or filed. ImageKit's list can go on showing them for a while; the inbox must not. */
export async function leftInbox(ids: string[]): Promise<void> {
  if (!process.env.DATABASE_URL || !ids.length) return;
  await ensureInboxTable();
  await q`INSERT INTO inbox_gone (file_id) SELECT unnest(${ids}::text[]) ON CONFLICT (file_id) DO UPDATE SET at = now()`;
  if (Math.random() < 0.05) await q`DELETE FROM inbox_gone WHERE at < now() - interval '2 days'`;
}
export async function goneFromInbox(): Promise<Set<string>> {
  if (!process.env.DATABASE_URL) return new Set();
  await ensureInboxTable();
  return new Set((await q<{ file_id: string }>`SELECT file_id FROM inbox_gone WHERE at > now() - interval '1 day'`).map(r => r.file_id));
}

/** Every stored prompt, by file id (for search). */
export async function promptsMap(): Promise<Map<string, string>> {
  if (!process.env.DATABASE_URL) return new Map();
  await ensureInboxTable();
  const rows = await q<{ file_id: string; prompt: string }>`SELECT file_id, prompt FROM file_prompts`;
  return new Map(rows.map(r => [r.file_id, r.prompt]));
}

type KeySetting = { hash: string; createdAt: string };
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export async function inboxKeyInfo(): Promise<{ on: boolean; createdAt: string | null }> {
  const k = await getSetting<KeySetting>('inbox', { hash: '', createdAt: '' }, true);
  return { on: !!k.hash, createdAt: k.createdAt || null };
}

/** A new key — shown once; replaces any old one. */
export async function newInboxKey(): Promise<string> {
  const key = `gk_${randomBytes(24).toString('base64url')}`;
  await setSetting<KeySetting>('inbox', { hash: sha(key), createdAt: new Date().toISOString() });
  return key;
}

export async function turnOffInboxKey(): Promise<void> {
  await setSetting<KeySetting>('inbox', { hash: '', createdAt: '' });
}

/** Does this request carry the current key (header X-Inbox-Key)? */
export async function keyOk(req: Request): Promise<boolean> {
  const given = req.headers.get('x-inbox-key') || '';
  if (!given || given.length > 200) return false;
  const k = await getSetting<KeySetting>('inbox', { hash: '', createdAt: '' }, true);
  if (!k.hash) return false;
  const a = Buffer.from(sha(given), 'hex');
  const b = Buffer.from(k.hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}