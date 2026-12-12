import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { getViewer } from '@/lib/users';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NEON_FREE_BYTES = 1024 ** 3; // 1 GB per project on Neon's free plan
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };

const ymd = (d: Date) => d.toISOString().slice(0, 10);

export async function GET(req: NextRequest) {
  const v = await getViewer(req).catch(() => null);
  if (v?.role !== 'admin') return NextResponse.json({ error: 'forbidden' }, { status: 403 });

  /* database size + a few counts */
  let dbBytes: number | null = null;
  let counts: { users: number; trash: number; reports: number; activity: number } | null = null;
  if (process.env.DATABASE_URL) {
    try {
      await ensureSchema();
      const s = await q<{ n: string }>`SELECT pg_database_size(current_database())::text AS n`;
      dbBytes = Number(s[0]?.n) || null;
      const c = await q<{ users: number; trash: number; reports: number; activity: number }>`
        SELECT (SELECT count(*) FROM gallery_users)::int AS users,
               (SELECT count(*) FROM trash)::int AS trash,
               (SELECT count(DISTINCT file_id) FROM reports WHERE status = 'open')::int AS reports,
               (SELECT count(*) FROM activity_log)::int AS activity`;
      counts = c[0] ?? null;
    } catch (e) {
      console.warn('[usage db]', e);
    }
  }

  /* ImageKit usage for this month — best effort; shows whatever numbers the API returns */
  let imagekit: Record<string, number> | null = null;
  let imagekitError: string | null = null;
  const pk = process.env.IMAGEKIT_PRIVATE_KEY;
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (end.getTime() <= start.getTime()) start.setUTCMonth(start.getUTCMonth() - 1);

  if (pk) {
    try {
      const r = await fetch(
        `https://api.imagekit.io/v1/accounts/usage?startDate=${ymd(start)}&endDate=${ymd(end)}`,
        { headers: { Authorization: 'Basic ' + Buffer.from(pk + ':').toString('base64') }, cache: 'no-store' }
      );
      const d = (await r.json().catch(() => null)) as Record<string, unknown> | null;
      if (r.ok && d) {
        imagekit = Object.fromEntries(
          Object.entries(d).filter(([, val]) => typeof val === 'number')
        ) as Record<string, number>;
      } else {
        imagekitError = (d && typeof d.message === 'string' ? d.message : null) || `HTTP ${r.status}`;
      }
    } catch (e) {
      imagekitError = e instanceof Error ? e.message : 'request failed';
    }
  }

  return NextResponse.json({
    dbBytes,
    dbLimitBytes: NEON_FREE_BYTES,
    counts,
    imagekit,
    imagekitError,
    period: { start: ymd(start), end: ymd(end) }
  }, noStore);
}