import { neon } from '@neondatabase/serverless';

type Tag = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;
let fn: Tag | null = null;

function client(): Tag {
  if (!fn) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set');
    fn = neon(url) as unknown as Tag;
  }
  return fn;
}

/** Tagged-template query; values are always sent as parameters, never spliced. */
export async function q<T = Record<string, unknown>>(
  strings: TemplateStringsArray,
  ...values: unknown[]
): Promise<T[]> {
  return (await client()(strings, ...values)) as T[];
}

let ready: Promise<void> | null = null;

export function ensureSchema(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      /* users */
      await q`
        CREATE TABLE IF NOT EXISTS gallery_users (
          id              SERIAL PRIMARY KEY,
          username        TEXT NOT NULL UNIQUE,
          salt            TEXT NOT NULL,
          hash            TEXT NOT NULL,
          status          TEXT NOT NULL DEFAULT 'active',
          expires_at      TIMESTAMPTZ,
          expire_action   TEXT NOT NULL DEFAULT 'suspend',
          session_version INT  NOT NULL DEFAULT 1,
          created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
          last_login      TIMESTAMPTZ
        )`;
      await q`ALTER TABLE gallery_users ADD COLUMN IF NOT EXISTS restricted BOOLEAN NOT NULL DEFAULT false`;
      await q`ALTER TABLE gallery_users ADD COLUMN IF NOT EXISTS allowed_folders TEXT`;

      /* brute-force protection */
      await q`
        CREATE TABLE IF NOT EXISTS login_attempts (
          id       BIGSERIAL PRIMARY KEY,
          username TEXT NOT NULL,
          ip       TEXT NOT NULL,
          ok       BOOLEAN NOT NULL,
          at       TIMESTAMPTZ NOT NULL DEFAULT now()
        )`;
      await q`CREATE INDEX IF NOT EXISTS login_attempts_user_ip_at ON login_attempts (username, ip, at)`;
      await q`CREATE INDEX IF NOT EXISTS login_attempts_ip_at ON login_attempts (ip, at)`;

      /* audit trail */
      await q`
        CREATE TABLE IF NOT EXISTS activity_log (
          id     BIGSERIAL PRIMARY KEY,
          at     TIMESTAMPTZ NOT NULL DEFAULT now(),
          actor  TEXT,
          action TEXT NOT NULL,
          target TEXT,
          ip     TEXT,
          detail TEXT
        )`;
      await q`CREATE INDEX IF NOT EXISTS activity_log_at ON activity_log (at DESC)`;

      /* trash bookkeeping */
      await q`
        CREATE TABLE IF NOT EXISTS trash (
          file_id       TEXT PRIMARY KEY,
          name          TEXT NOT NULL,
          original_path TEXT NOT NULL,
          trash_path    TEXT NOT NULL,
          media         TEXT,
          deleted_by    TEXT,
          deleted_at    TIMESTAMPTZ NOT NULL DEFAULT now()
        )`;

      /* user reports */
      await q`
        CREATE TABLE IF NOT EXISTS reports (
          id          BIGSERIAL PRIMARY KEY,
          file_id     TEXT NOT NULL,
          file_name   TEXT,
          file_path   TEXT,
          media       TEXT,
          reporter    TEXT NOT NULL,
          reason      TEXT NOT NULL,
          note        TEXT,
          status      TEXT NOT NULL DEFAULT 'open',
          created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
          resolved_at TIMESTAMPTZ,
          resolved_by TEXT
        )`;
      await q`CREATE UNIQUE INDEX IF NOT EXISTS reports_one_open ON reports (file_id, reporter) WHERE status = 'open'`;
      await q`CREATE INDEX IF NOT EXISTS reports_status_at ON reports (status, created_at DESC)`;

      /* folder counts */
      await q`
        CREATE TABLE IF NOT EXISTS count_cache (
          key   TEXT PRIMARY KEY,
          total INT  NOT NULL,
          at    TIMESTAMPTZ NOT NULL DEFAULT now()
        )`;

      /* personal collections */
      await q`
        CREATE TABLE IF NOT EXISTS fav_lists (
          id         BIGSERIAL PRIMARY KEY,
          owner      TEXT NOT NULL,
          name       TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          UNIQUE (owner, name)
        )`;
      // the one-tap heart goes into this list
      await q`ALTER TABLE fav_lists ADD COLUMN IF NOT EXISTS is_default BOOLEAN NOT NULL DEFAULT false`;
      await q`
        CREATE TABLE IF NOT EXISTS fav_items (
          list_id   BIGINT NOT NULL REFERENCES fav_lists(id) ON DELETE CASCADE,
          file_id   TEXT NOT NULL,
          file_name TEXT,
          file_path TEXT NOT NULL,
          media     TEXT,
          added_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (list_id, file_id)
        )`;
      await q`CREATE INDEX IF NOT EXISTS fav_items_file ON fav_items (file_id)`;
      await q`ALTER TABLE fav_items ADD COLUMN IF NOT EXISTS width INT`;
      await q`ALTER TABLE fav_items ADD COLUMN IF NOT EXISTS height INT`;

      /* visual fingerprints for duplicate finding */
      await q`
        CREATE TABLE IF NOT EXISTS image_hashes (
          file_id   TEXT PRIMARY KEY,
          name      TEXT,
          file_path TEXT NOT NULL,
          size      BIGINT,
          width     INT,
          height    INT,
          hash      TEXT NOT NULL,
          seen_at   TIMESTAMPTZ NOT NULL DEFAULT now()
        )`;
      await q`ALTER TABLE image_hashes ADD COLUMN IF NOT EXISTS media TEXT`;
      // which fingerprint method made the hash; rows from older methods are redone
      await q`ALTER TABLE image_hashes ADD COLUMN IF NOT EXISTS algo TEXT`;

      await q`
        CREATE TABLE IF NOT EXISTS dup_ignores (
          a TEXT NOT NULL,
          b TEXT NOT NULL,
          PRIMARY KEY (a, b)
        )`;

      await q`
        CREATE TABLE IF NOT EXISTS versions (
          file_id    TEXT PRIMARY KEY,
          group_id   TEXT NOT NULL,
          is_primary BOOLEAN NOT NULL DEFAULT false,
          linked_at  TIMESTAMPTZ NOT NULL DEFAULT now()
        )`;
      await q`CREATE INDEX IF NOT EXISTS versions_group ON versions (group_id)`;

      /* when each person last marked new uploads as seen */
      await q`
        CREATE TABLE IF NOT EXISTS user_seen (
          username TEXT PRIMARY KEY,
          seen_at  TIMESTAMPTZ NOT NULL
        )`;
    })().catch(e => { ready = null; throw e; });
  }
  return ready;
}