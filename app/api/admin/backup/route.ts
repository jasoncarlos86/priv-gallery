import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MAX_BYTES = 4_000_000; // Vercel caps a function's response a little above this

type Read = () => Promise<unknown[]>;

/** Everything people did and set up — the things that exist only in the database. */
const CORE: Record<string, Read> = {
  gallery_users: () => q`SELECT * FROM gallery_users`,
  fav_lists: () => q`SELECT * FROM fav_lists`,
  fav_items: () => q`SELECT * FROM fav_items`,
  comments: () => q`SELECT * FROM comments`,
  dislikes: () => q`SELECT * FROM dislikes`,
  comment_mutes: () => q`SELECT * FROM comment_mutes`,
  reports: () => q`SELECT * FROM reports`,
  trash: () => q`SELECT * FROM trash`,
  archive: () => q`SELECT * FROM archive`,
  versions: () => q`SELECT * FROM versions`,
  dup_ignores: () => q`SELECT * FROM dup_ignores`,
  folder_locks: () => q`SELECT * FROM folder_locks`,
  folder_grants: () => q`SELECT * FROM folder_grants`,
  user_seen: () => q`SELECT * FROM user_seen`,
  seen_items: () => q`SELECT * FROM seen_items`,
  taste_rollup: () => q`SELECT * FROM taste_rollup`,
  user_devices: () => q`SELECT * FROM user_devices`,
  autoclean_state: () => q`SELECT mode, last_clean, pending FROM autoclean_state`
};

/** Large, detailed history — optional. */
const HISTORY: Record<string, Read> = {
  file_views: () => q`SELECT * FROM file_views`,
  dwell: () => q`SELECT * FROM dwell`,
  activity_log: () => q`SELECT * FROM activity_log`
};

export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return NextResponse.json({ error: 'forbidden' }, { status: 403 });
    if (!process.env.DATABASE_URL) return NextResponse.json({ error: 'No database configured' }, { status: 500 });
    await ensureSchema();

    const withHistory = new URL(req.url).searchParams.get('history') === '1';
    const sources = withHistory ? { ...CORE, ...HISTORY } : CORE;

    const tables: Record<string, unknown[]> = {};
    const skipped: string[] = [];
    for (const [name, read] of Object.entries(sources)) {
      try { tables[name] = await read(); }
      catch { skipped.push(name); } // a feature not used yet has no table
    }

    const now = new Date();
    const body = JSON.stringify({
      app: 'priv-gallery',
      format: 1,
      createdAt: now.toISOString(),
      history: withHistory,
      counts: Object.fromEntries(Object.entries(tables).map(([k, rows]) => [k, rows.length])),
      skipped,
      tables
    });

    if (body.length > MAX_BYTES) {
      return NextResponse.json({
        error: withHistory
          ? 'The backup with history is too big to download in one go — download it without history.'
          : 'The backup is too big to download in one go.'
      }, { status: 413 });
    }

    await logEvent({
      actor: v.username, action: 'backup_download', target: withHistory ? 'with history' : 'core data', ip: clientIp(req)
    });

    const day = now.toISOString().slice(0, 10);
    return new NextResponse(body, {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="gallery-backup-${day}${withHistory ? '-full' : ''}.json"`,
        'Cache-Control': 'private, no-store'
      }
    });
  } catch (e) {
    console.error('[backup]', e);
    return NextResponse.json({ error: 'Backup failed' }, { status: 500 });
  }
}