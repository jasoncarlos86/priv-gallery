import { createHash } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { q, ensureSchema } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';
import { BACKUP_GROUPS, BACKUP_TABLES, backupDigestInput, type BackupPayload } from '@/lib/backup-format';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
const MAX_BYTES = 4_000_000;
const MAX_ROWS = 25_000;
const headers = { 'Cache-Control': 'private, no-store' };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, headers });

/** Each SQL identifier is hardcoded. Never interpolate a request's table name. */
const READ: Record<string, () => Promise<unknown[]>> = {
  gallery_users: () => q`SELECT * FROM gallery_users LIMIT 25001`,
  gallery_usernames: () => q`SELECT * FROM gallery_usernames LIMIT 25001`,
  gallery_schema_migrations: () => q`SELECT * FROM gallery_schema_migrations LIMIT 25001`,
  security_answers: () => q`SELECT * FROM security_answers LIMIT 25001`,
  app_settings: () => q`SELECT * FROM app_settings LIMIT 25001`,
  fav_lists: () => q`SELECT * FROM fav_lists LIMIT 25001`,
  fav_items: () => q`SELECT * FROM fav_items LIMIT 25001`,
  comments: () => q`SELECT * FROM comments LIMIT 25001`,
  dislikes: () => q`SELECT * FROM dislikes LIMIT 25001`,
  comment_mutes: () => q`SELECT * FROM comment_mutes LIMIT 25001`,
  notifications: () => q`SELECT * FROM notifications LIMIT 25001`,
  file_meta: () => q`SELECT * FROM file_meta LIMIT 25001`,
  reports: () => q`SELECT * FROM reports LIMIT 25001`,
  trash: () => q`SELECT * FROM trash LIMIT 25001`,
  archive: () => q`SELECT * FROM archive LIMIT 25001`,
  versions: () => q`SELECT * FROM versions LIMIT 25001`,
  dup_ignores: () => q`SELECT * FROM dup_ignores LIMIT 25001`,
  folder_locks: () => q`SELECT * FROM folder_locks LIMIT 25001`,
  folder_grants: () => q`SELECT * FROM folder_grants LIMIT 25001`,
  folder_schedules: () => q`SELECT * FROM folder_schedules LIMIT 25001`,
  lock_groups: () => q`SELECT * FROM lock_groups LIMIT 25001`,
  file_locks: () => q`SELECT * FROM file_locks LIMIT 25001`,
  lock_group_users: () => q`SELECT * FROM lock_group_users LIMIT 25001`,
  file_groups: () => q`SELECT * FROM file_groups LIMIT 25001`,
  file_group_items: () => q`SELECT * FROM file_group_items LIMIT 25001`,
  user_seen: () => q`SELECT * FROM user_seen LIMIT 25001`,
  seen_items: () => q`SELECT * FROM seen_items LIMIT 25001`,
  taste_rollup: () => q`SELECT * FROM taste_rollup LIMIT 25001`,
  user_devices: () => q`SELECT * FROM user_devices LIMIT 25001`,
  autoclean_state: () => q`SELECT * FROM autoclean_state LIMIT 25001`,
  folder_covers: () => q`SELECT * FROM folder_covers LIMIT 25001`,
  signin_showcase: () => q`SELECT * FROM signin_showcase LIMIT 25001`,
  shares: () => q`SELECT * FROM shares LIMIT 25001`,
  tags: () => q`SELECT * FROM tags LIMIT 25001`,
  file_tags: () => q`SELECT * FROM file_tags LIMIT 25001`,
  autotag_config: () => q`SELECT * FROM autotag_config LIMIT 25001`,
  autotag_rejects: () => q`SELECT * FROM autotag_rejects LIMIT 25001`,
  inbox_items: () => q`SELECT * FROM inbox_items LIMIT 25001`,
  file_prompts: () => q`SELECT * FROM file_prompts LIMIT 25001`,
  file_places: () => q`SELECT * FROM file_places LIMIT 25001`,
  gallery_folders: () => q`SELECT * FROM gallery_folders LIMIT 25001`,
  boards: () => q`SELECT * FROM boards LIMIT 25001`,
  board_assets: () => q`SELECT * FROM board_assets LIMIT 25001`,
  board_items: () => q`SELECT * FROM board_items LIMIT 25001`,
  board_members: () => q`SELECT * FROM board_members LIMIT 25001`,
  board_upload_usage: () => q`SELECT * FROM board_upload_usage LIMIT 25001`,
  board_upload_sessions: () => q`SELECT * FROM board_upload_sessions LIMIT 25001`,
  board_reports: () => q`SELECT * FROM board_reports LIMIT 25001`,
  board_follows: () => q`SELECT * FROM board_follows LIMIT 25001`,
  board_profiles: () => q`SELECT * FROM board_profiles LIMIT 25001`,
  board_reactions: () => q`SELECT * FROM board_reactions LIMIT 25001`,
  board_comments: () => q`SELECT * FROM board_comments LIMIT 25001`,

  file_views: () => q`SELECT * FROM file_views LIMIT 25001`,
  dwell: () => q`SELECT * FROM dwell LIMIT 25001`,
  activity_log: () => q`SELECT * FROM activity_log LIMIT 25001`,
  login_attempts: () => q`SELECT * FROM login_attempts LIMIT 25001`,
  signup_ips: () => q`SELECT * FROM signup_ips LIMIT 25001`,
  lock_attempts: () => q`SELECT * FROM lock_attempts LIMIT 25001`,
  reset_attempts: () => q`SELECT * FROM reset_attempts LIMIT 25001`,
  autoclean_runs: () => q`SELECT * FROM autoclean_runs LIMIT 25001`,
  hash_failures: () => q`SELECT * FROM hash_failures LIMIT 25001`,
  image_hashes: () => q`SELECT * FROM image_hashes LIMIT 25001`,
  video_sums: () => q`SELECT * FROM video_sums LIMIT 25001`,
  image_embeds: () => q`SELECT * FROM image_embeds LIMIT 25001`,
  autotag_done: () => q`SELECT * FROM autotag_done LIMIT 25001`,
  recent_files: () => q`SELECT * FROM recent_files LIMIT 25001`,
  recent_folders: () => q`SELECT * FROM recent_folders LIMIT 25001`,
  count_cache: () => q`SELECT * FROM count_cache LIMIT 25001`,
};

export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('No database configured', 500);
    await ensureSchema();
    const sp = new URL(req.url).searchParams;
    const scope = sp.get('table') || sp.get('scope') || (sp.get('history') === '1' ? 'all' : 'core');
    const names = scope === 'all' ? [...BACKUP_GROUPS.core, ...BACKUP_GROUPS.history] :
      scope === 'core' || scope === 'history' || scope === 'derived' ? BACKUP_GROUPS[scope] :
      BACKUP_TABLES.includes(scope) ? [scope] : [];
    if (!names.length) return fail('Unknown backup scope');
    const present = new Set((await q<{ table_name: string }>`SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()`).map(r => r.table_name));
    const tables: Record<string, unknown[]> = {};
    const absent: string[] = [];
    let bytes = 0;
    for (const name of names) {
      if (!present.has(name)) { absent.push(name); continue; }
      // Fail explicitly on read errors instead of presenting a silently incomplete backup.
      const rows = await READ[name]();
      bytes += Buffer.byteLength(JSON.stringify(rows), 'utf8');
      if (rows.length > MAX_ROWS || bytes > MAX_BYTES - 20_000)
        return fail(scope === name ? 'This table exceeds the web export limit. Use your Neon database export.' : 'Backup is too large. Download individual tables or use Neon export.', 413);
      tables[name] = rows;
    }
    const payload: BackupPayload = {
      app: 'priv-gallery', format: 7, createdAt: new Date().toISOString(), scope,
      counts: Object.fromEntries(Object.entries(tables).map(([k, rows]) => [k, rows.length])),
      absent, tables
    };
    const sha256 = createHash('sha256').update(backupDigestInput(payload)).digest('hex');
    const body = JSON.stringify({ ...payload, sha256 });
    if (Buffer.byteLength(body, 'utf8') > MAX_BYTES) return fail('Backup exceeds the web export limit', 413);
    await logEvent({ actor: v.username, action: 'backup_download', target: scope, ip: clientIp(req) });
    return new NextResponse(body, { headers: {
      ...headers, 'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="gallery-backup-${payload.createdAt.slice(0,10)}-${scope}.json"`
    } });
  } catch (e) {
    console.error('[backup]', e);
    return fail('Backup failed. No complete export was produced.', 500);
  }
}