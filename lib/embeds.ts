import { q, ensureSchema } from './db';

export const EMBED_DIM = 512;
export const EMBED_MODELS = ['Xenova/clip-vit-base-patch32', 'Xenova/clip-vit-base-patch16'];

let ready = false;

/** One CLIP direction per picture, searchable by closeness (pgvector). */
export async function ensureEmbedTable(): Promise<void> {
  if (ready) return;
  await ensureSchema();
  await q`CREATE EXTENSION IF NOT EXISTS vector`;
  await q`
    CREATE TABLE IF NOT EXISTS image_embeds (
      file_id TEXT PRIMARY KEY,
      model   TEXT NOT NULL,
      vec     vector(512) NOT NULL,
      at      TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await q`CREATE INDEX IF NOT EXISTS image_embeds_hnsw ON image_embeds USING hnsw (vec vector_cosine_ops)`;
  ready = true;
}

/** The model the auto-tagger uses — directions from different models can't be compared. */
export async function currentModel(): Promise<string> {
  try {
    const [r] = await q<{ model: string }>`SELECT model FROM autotag_config WHERE id = 1`;
    return r?.model && EMBED_MODELS.includes(r.model) ? r.model : EMBED_MODELS[0];
  } catch {
    return EMBED_MODELS[0];
  }
}

/** Numbers → pgvector text, scaled to length 1. Null if it isn't a proper direction. */
export function toVector(v: number[]): string | null {
  if (v.length !== EMBED_DIM || !v.every(x => typeof x === 'number' && Number.isFinite(x))) return null;
  const len = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  if (!len) return null;
  return `[${v.map(x => (x / len).toFixed(5)).join(',')}]`;
}

/** The 512-byte direction the browser sends for smart search. */
export function decodeQuery(packed: string): string | null {
  try {
    const buf = Buffer.from(packed, 'base64url');
    if (buf.length !== EMBED_DIM) return null;
    const arr = Array.from(new Int8Array(buf.buffer, buf.byteOffset, buf.length), x => x / 127);
    return toVector(arr);
  } catch {
    return null;
  }
}