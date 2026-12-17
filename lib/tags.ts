import { q, ensureSchema } from './db';

let ready = false;

/** Tags, and which files carry them (with enough about each file to show it without asking ImageKit). */
export async function ensureTagTables(): Promise<void> {
  if (ready) return;
  await ensureSchema();
  await q`
    CREATE TABLE IF NOT EXISTS tags (
      id         BIGSERIAL PRIMARY KEY,
      name       TEXT NOT NULL UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await q`
    CREATE TABLE IF NOT EXISTS file_tags (
      tag_id    BIGINT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      file_id   TEXT NOT NULL,
      file_path TEXT NOT NULL,
      file_name TEXT,
      media     TEXT,
      width     INT,
      height    INT,
      size      BIGINT,
      created   TIMESTAMPTZ,
      added_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (tag_id, file_id)
    )`;
  await q`CREATE INDEX IF NOT EXISTS file_tags_file ON file_tags (file_id)`;
  ready = true;
}

/** "#Outdoor Shoot" -> "outdoor-shoot" */
export function cleanTag(s: string): string {
  return s
    .toLowerCase()
    .trim()
    .replace(/^#+/, '')
    .replace(/[^a-z0-9 _-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 30);
}