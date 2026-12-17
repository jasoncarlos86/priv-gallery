import { q, ensureSchema } from './db';

let ready = false;

/** Tags, which files carry them, and the auto-tagger's bookkeeping. */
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
  // 'manual' (a person added it) or 'auto' (the auto-tagger did), and how sure it was
  await q`ALTER TABLE file_tags ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual'`;
  await q`ALTER TABLE file_tags ADD COLUMN IF NOT EXISTS score REAL`;
  // pictures already looked at with the current label groups
  await q`
    CREATE TABLE IF NOT EXISTS autotag_done (
      file_id TEXT PRIMARY KEY,
      version TEXT NOT NULL,
      at      TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  // auto tags the admin removed — never put back on that picture
  await q`
    CREATE TABLE IF NOT EXISTS autotag_rejects (
      file_id TEXT NOT NULL,
      tag_id  BIGINT NOT NULL,
      PRIMARY KEY (file_id, tag_id)
    )`;
  await q`
    CREATE TABLE IF NOT EXISTS autotag_config (
      id         INT PRIMARY KEY DEFAULT 1,
      groups     TEXT NOT NULL,
      threshold  REAL NOT NULL DEFAULT 0.6,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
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