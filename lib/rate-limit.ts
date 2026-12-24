import { createHash } from 'node:crypto';
import { q } from './db';

/** Atomic database-backed fixed-window throttling across serverless instances.
 * Only pseudonymous bucket keys are stored. No extra service is required.
 */
let ready: Promise<void> | null = null;
function ensureRateTable() {
  if (!ready) ready = (async () => {
    await q`CREATE TABLE IF NOT EXISTS request_limits (
      scope TEXT NOT NULL, bucket TEXT NOT NULL, window_start BIGINT NOT NULL,
      hits INT NOT NULL, expires_at TIMESTAMPTZ NOT NULL,
      PRIMARY KEY (scope, bucket, window_start)
    )`;
    await q`CREATE INDEX IF NOT EXISTS request_limits_expiry ON request_limits (expires_at)`;
  })().catch(e => { ready = null; throw e; });
  return ready;
}

export function rateWindow(nowMs: number, seconds: number) {
  const span = Math.max(1, seconds) * 1000;
  const start = Math.floor(nowMs / span) * span;
  return { start, retryAfter: Math.max(1, Math.ceil((start + span - nowMs) / 1000)) };
}

export async function takeRateLimit(scope: string, identity: string, max: number, seconds: number) {
  if (!process.env.DATABASE_URL) return { allowed: true, retryAfter: 0 };
  await ensureRateTable();
  const { start, retryAfter } = rateWindow(Date.now(), seconds);
  const bucket = createHash('sha256').update(identity).digest('hex');
  const [row] = await q<{ hits: number }>`
    INSERT INTO request_limits (scope, bucket, window_start, hits, expires_at)
    VALUES (${scope}, ${bucket}, ${start}, 1, to_timestamp(${(start + seconds * 1000) / 1000}))
    ON CONFLICT (scope, bucket, window_start) DO UPDATE
      SET hits = request_limits.hits + 1 WHERE request_limits.hits < ${max}
    RETURNING hits`;
  // Bounded cleanup, occasionally. A failed cleanup never grants access.
  if (Math.random() < 0.02) await q`
    DELETE FROM request_limits WHERE (scope, bucket, window_start) IN (
      SELECT scope, bucket, window_start FROM request_limits WHERE expires_at < now() LIMIT 500
    )`.catch(() => {});
  return { allowed: !!row, retryAfter };
}

export function limited(retryAfter: number): Response {
  return Response.json({ error: 'Too many requests. Please try again shortly.' },
    { status: 429, headers: { 'Retry-After': String(retryAfter), 'Cache-Control': 'no-store' } });
}

/** Per-instance fallback for the moments the database can't be reached. */
const local = new Map<string, { start: number; hits: number }>();
export function takeLocalLimit(key: string, max: number, seconds: number, now = Date.now()) {
  const { start, retryAfter } = rateWindow(now, seconds);
  const cur = local.get(key);
  const hits = cur && cur.start === start ? cur.hits + 1 : 1;
  local.set(key, { start, hits });
  if (local.size > 5000) for (const [k, v] of local) if (v.start !== start) local.delete(k);
  return { allowed: hits <= max, retryAfter };
}
