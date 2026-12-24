import { randomInt, createHash } from 'crypto';
import { q, ensureSchema } from './db';

export const SHARE_MINUTES = 10;

let ready = false;
export async function ensureShareTable(): Promise<void> {
  if (ready) return;
  await ensureSchema();
  // mode: 'once' (first device to open it) or 'open' (anyone, until it expires)
  await q`
    CREATE TABLE IF NOT EXISTS shares (
      token         TEXT PRIMARY KEY,
      file_id       TEXT NOT NULL,
      file_path     TEXT NOT NULL,
      media         TEXT NOT NULL,
      name          TEXT,
      mode          TEXT NOT NULL,
      created_by    TEXT NOT NULL,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      expires_at    TIMESTAMPTZ NOT NULL,
      opened_at     TIMESTAMPTZ,
      opened_device TEXT,
      revoked_at    TIMESTAMPTZ,
      views         INT NOT NULL DEFAULT 0
    )`;
  await q`CREATE INDEX IF NOT EXISTS shares_created ON shares (created_at DESC)`;
  ready = true;
}

// no look-alike characters (0/O, 1/l/I)
const ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function newToken(len = 20): string {
  return Array.from({ length: len }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
}

export const hashDevice = (d: string) => createHash('sha256').update(d).digest('hex');

export type ShareRow = {
  token: string;
  file_id: string;
  file_path: string;
  media: string;
  name: string | null;
  mode: 'once' | 'open';
  created_by: string;
  created_at: string | Date;
  expires_at: string | Date;
  opened_at: string | Date | null;
  opened_device: string | null;
  revoked_at: string | Date | null;
  views: number;
};

export type ShareState = 'ready' | 'mine' | 'used' | 'expired' | 'revoked';

/** What this share looks like to the device asking (device = hashed cookie, or null). */
export function stateFor(r: ShareRow, device: string | null): ShareState {
  if (r.revoked_at) return 'revoked';
  if (new Date(r.expires_at).getTime() <= Date.now()) return 'expired';
  if (r.mode === 'once' && r.opened_at) return device && r.opened_device === device ? 'mine' : 'used';
  return 'ready';
}

export const TOKEN_RE = /^[A-Za-z0-9]{8,20}$/;
export const DEVICE_COOKIE = 'share_dev';