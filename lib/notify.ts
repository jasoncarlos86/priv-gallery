import { q } from './db';
import { canSee, parseFolders, isEnvAdmin } from './users';
import { lockStateFor, under } from './locks';
import { folderOf } from './imagekit';

const MENTION_RE = /@([A-Za-z0-9_.-]{2,40})/g;

/** Lower-case names after an @, at most 10. */
export function mentionsIn(text: string): string[] {
  return [...new Set([...text.matchAll(MENTION_RE)].map(m => m[1].toLowerCase()))].slice(0, 10);
}

/** The admin account name(s) from the USERS setting. */
export function adminNames(): string[] {
  return (process.env.USERS || '')
    .split(';')
    .map(r => r.trim().split(':')[0])
    .filter(Boolean);
}

/** Whether this person may open files in this folder right now (access, locks, suspended…). */
export async function userCanSee(username: string, folderPath: string): Promise<boolean> {
  if (isEnvAdmin(username)) return true;
  const [u] = await q<{ username: string; status: string; allowed_folders: string | null }>`
    SELECT username, status, allowed_folders FROM gallery_users WHERE lower(username) = lower(${username})`;
  if (!u || u.status !== 'active') return false;
  if (!canSee(parseFolders(u.allowed_folders), folderPath)) return false;
  const { lockedOut } = await lockStateFor(u.username);
  return !lockedOut.some(l => under(folderPath, l));
}

/**
 * Tell the person replied to, and anyone @mentioned, about a new comment —
 * but only people who can see the file, and never the writer themselves.
 */
export async function notifyComment(o: {
  actor: string;
  fileId: string;
  filePath: string;
  media: string;
  commentId: string;
  text: string;
  replyTo: string | null;
}): Promise<void> {
  const me = o.actor.toLowerCase();
  const targets = new Map<string, 'reply' | 'mention'>();
  if (o.replyTo && o.replyTo.toLowerCase() !== me) targets.set(o.replyTo.toLowerCase(), 'reply');
  for (const m of mentionsIn(o.text)) if (m !== me && !targets.has(m)) targets.set(m, 'mention');
  if (!targets.size) return;

  const folder = folderOf(o.filePath);
  const snippet = o.text.replace(/\s+/g, ' ').slice(0, 140);
  for (const [name, kind] of targets) {
    if (!(await userCanSee(name, folder))) continue;
    await q`
      INSERT INTO notifications (username, kind, actor, file_id, file_path, media, comment_id, snippet)
      VALUES (${name}, ${kind}, ${o.actor}, ${o.fileId}, ${o.filePath}, ${o.media}, ${o.commentId}::bigint, ${snippet})`;
  }
}