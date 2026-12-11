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
      // added later: view-only users
      await q`ALTER TABLE gallery_users ADD COLUMN IF NOT EXISTS restricted BOOLEAN NOT NULL DEFAULT false`;
    })().catch(e => { ready = null; throw e; });
  }
  return ready;
}