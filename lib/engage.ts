import { q, ensureSchema } from './db';

let ready = false;

/** Dislikes, comments (with replies), comment mutes, notifications, and a cache of where each file lives. */
export async function ensureEngageTables(): Promise<void> {
  if (ready) return;
  await ensureSchema();
  await q`
    CREATE TABLE IF NOT EXISTS dislikes (
      username   TEXT NOT NULL,
      file_id    TEXT NOT NULL,
      folder     TEXT,
      media      TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (username, file_id)
    )`;
  await q`CREATE INDEX IF NOT EXISTS dislikes_file ON dislikes (file_id)`;
  await q`
    CREATE TABLE IF NOT EXISTS comments (
      id         BIGSERIAL PRIMARY KEY,
      file_id    TEXT NOT NULL,
      username   TEXT NOT NULL,
      body       TEXT NOT NULL,
      folder     TEXT,
      media      TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      deleted_at TIMESTAMPTZ,
      deleted_by TEXT
    )`;
  // a reply points at the first comment of its thread
  await q`ALTER TABLE comments ADD COLUMN IF NOT EXISTS parent_id BIGINT`;
  await q`CREATE INDEX IF NOT EXISTS comments_file ON comments (file_id, created_at)`;
  await q`CREATE INDEX IF NOT EXISTS comments_user ON comments (username, created_at DESC)`;
  await q`
    CREATE TABLE IF NOT EXISTS comment_mutes (
      username TEXT PRIMARY KEY,
      muted_by TEXT,
      muted_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  // replies and @mentions waiting in someone's bell (username stored lower-case)
  await q`
    CREATE TABLE IF NOT EXISTS notifications (
      id         BIGSERIAL PRIMARY KEY,
      username   TEXT NOT NULL,
      kind       TEXT NOT NULL,
      actor      TEXT,
      file_id    TEXT,
      file_path  TEXT,
      media      TEXT,
      comment_id BIGINT,
      snippet    TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      read_at    TIMESTAMPTZ
    )`;
  await q`CREATE INDEX IF NOT EXISTS notifications_user ON notifications (username, created_at DESC)`;
  // folder + kind per file, so taste can be worked out over the whole history
  await q`
    CREATE TABLE IF NOT EXISTS file_meta (
      file_id    TEXT PRIMARY KEY,
      name       TEXT,
      file_path  TEXT,
      folder     TEXT,
      media      TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  ready = true;
}

/** "/12-Dec-2026/IMG_1.jpg" -> "12-Dec-2026", "/IMG_1.jpg" -> "root" */
export function folderLabel(filePath: string): string {
  const parts = filePath.split('/').filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 2] : 'root';
}