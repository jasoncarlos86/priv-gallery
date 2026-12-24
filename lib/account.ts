import { q, ensureSchema } from './db';

export const NAG_DAYS = 3;
export const PASSWORD_MIN = 8;
export const RESET_MAX_FAILS = 5;
export const RESET_LOCK_MIN = 60;

let ready = false;

/** Account extras: welcome, own password, security questions, reset attempts. */
export async function ensureAccountTables(): Promise<void> {
  if (ready) return;
  await ensureSchema();
  await q`ALTER TABLE gallery_users ADD COLUMN IF NOT EXISTS welcome_seen_at TIMESTAMPTZ`;
  await q`ALTER TABLE gallery_users ADD COLUMN IF NOT EXISTS password_set_at TIMESTAMPTZ`;
  await q`ALTER TABLE gallery_users ADD COLUMN IF NOT EXISTS sq_set_at TIMESTAMPTZ`;
  await q`ALTER TABLE gallery_users ADD COLUMN IF NOT EXISTS sq_nag_closed_at TIMESTAMPTZ`;
  // answers are hashed exactly like passwords — nobody can read them, not even the admin
  await q`
    CREATE TABLE IF NOT EXISTS security_answers (
      user_id  INT NOT NULL,
      slot     INT NOT NULL,
      question TEXT NOT NULL,
      salt     TEXT NOT NULL,
      hash     TEXT NOT NULL,
      PRIMARY KEY (user_id, slot)
    )`;
  await q`
    CREATE TABLE IF NOT EXISTS reset_attempts (
      id       BIGSERIAL PRIMARY KEY,
      username TEXT NOT NULL,
      ip       TEXT,
      ok       BOOLEAN NOT NULL,
      at       TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await q`CREATE INDEX IF NOT EXISTS reset_attempts_user ON reset_attempts (username, at)`;
  ready = true;
}

export function passwordProblem(p: string, username: string): string | null {
  if (p.length < PASSWORD_MIN || !p.trim()) return `Use at least ${PASSWORD_MIN} characters`;
  if (p.length > 200) return 'That password is too long';
  if (p.trim().toLowerCase() === username.trim().toLowerCase()) return "Don't use your username as your password";
  return null;
}

/** "  Lahore! " and "lahore" count as the same answer. */
export function normAnswer(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();
}

export type QA = { question: string; answer: string };

export function questionsProblem(items: QA[]): string | null {
  if (items.length !== 3) return 'Choose three questions';
  const seen = new Set<string>();
  for (const it of items) {
    const qn = it.question.trim();
    if (qn.length < 5 || qn.length > 150) return 'Each question needs 5 to 150 characters';
    if (seen.has(qn.toLowerCase())) return 'Choose three different questions';
    seen.add(qn.toLowerCase());
    if (normAnswer(it.answer).length < 2) return 'Each answer needs at least 2 letters or numbers';
    if (it.answer.length > 100) return 'Keep answers under 100 characters';
  }
  return null;
}