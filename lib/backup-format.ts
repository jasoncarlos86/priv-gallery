/** Fixed export catalog. Rebuildable caches and detailed history are separate. */
export const BACKUP_GROUPS = {
  core: ["gallery_users", "gallery_usernames", "gallery_schema_migrations", "security_answers", "app_settings", "fav_lists", "fav_items", "comments", "dislikes", "comment_mutes", "notifications", "file_meta", "reports", "trash", "archive", "versions", "dup_ignores", "folder_locks", "folder_grants", "folder_schedules", "lock_groups", "file_locks", "lock_group_users", "file_groups", "file_group_items", "user_seen", "seen_items", "taste_rollup", "user_devices", "autoclean_state", "folder_covers", "signin_showcase", "shares", "tags", "file_tags", "autotag_config", "autotag_rejects", "inbox_items", "file_prompts", "file_places", "gallery_folders", "boards", "board_assets", "board_items", "board_members", "board_upload_usage", "board_upload_sessions", "board_reports", "board_follows", "board_profiles", "board_reactions", "board_comments"],
  history: ["file_views", "dwell", "activity_log", "login_attempts", "signup_ips", "lock_attempts", "reset_attempts", "autoclean_runs", "hash_failures"],
  derived: ["image_hashes", "video_sums", "image_embeds", "autotag_done", "recent_files", "recent_folders", "count_cache"]
} as const;

export type BackupGroup = keyof typeof BACKUP_GROUPS;
export const BACKUP_TABLES = [...BACKUP_GROUPS.core, ...BACKUP_GROUPS.history, ...BACKUP_GROUPS.derived] as readonly string[];

export type BackupPayload = {
  app: 'priv-gallery';
  format: 2 | 3 | 4 | 5 | 6 | 7;
  createdAt: string;
  scope: string;
  counts: Record<string, number>;
  absent: string[];
  tables: Record<string, unknown[]>;
};

/** Detect incomplete or malformed exports before any attempted restore. This does not authorize importing data. */
export function validateBackupShape(value: unknown): value is BackupPayload & { sha256: string } {
  if (!value || typeof value !== 'object') return false;
  const d = value as BackupPayload & { sha256: string };
  if (d.app !== 'priv-gallery' || (d.format !== 2 && d.format !== 3 && d.format !== 4 && d.format !== 5 && d.format !== 6 && d.format !== 7) || typeof d.createdAt !== 'string' || !Number.isFinite(Date.parse(d.createdAt)) ||
      typeof d.scope !== 'string' || !/^[a-f0-9]{64}$/.test(d.sha256 || '') || !d.tables || !d.counts || !Array.isArray(d.absent)) return false;
  if (typeof d.tables !== 'object' || Array.isArray(d.tables) || typeof d.counts !== 'object' || Array.isArray(d.counts)) return false;
  const chosen = d.scope === 'all' ? [...BACKUP_GROUPS.core, ...BACKUP_GROUPS.history] :
    d.scope === 'core' || d.scope === 'history' || d.scope === 'derived' ? BACKUP_GROUPS[d.scope] :
    BACKUP_TABLES.includes(d.scope) ? [d.scope] : [];
  const boardTables = new Set(["boards","board_assets","board_items","board_members","board_upload_usage","board_upload_sessions","board_reports"]);
  const expected = chosen.filter(x => (d.format!==2 || !boardTables.has(x)) && (d.format>=4 || x!=="board_follows") && (d.format>=5 || x!=="board_profiles") && (d.format>=6 || (x!=="board_reactions" && x!=="board_comments")) && (d.format>=7 || (x!=="file_places" && x!=="gallery_folders")));
  if (!expected.length || d.absent.some(x => !expected.includes(x as never)) || new Set(d.absent).size !== d.absent.length) return false;
  const entries = Object.entries(d.tables);
  return Object.keys(d.counts).length === entries.length && entries.every(([key, rows]) =>
    expected.includes(key as never) && Array.isArray(rows) && rows.every(r => !!r && typeof r === 'object' && !Array.isArray(r)) &&
    d.counts[key] === rows.length && !d.absent.includes(key)) &&
    expected.every(key => d.absent.includes(key) || Object.prototype.hasOwnProperty.call(d.tables, key));
}

/** Same ordered serialization in the browser and the server. */
export function backupDigestInput(d: BackupPayload): string {
  return JSON.stringify({app:d.app, format:d.format, createdAt:d.createdAt, scope:d.scope, counts:d.counts, absent:d.absent, tables:d.tables});
}