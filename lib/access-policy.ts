/** Folder permissions: null explicitly means all; corrupt stored values deny all. */
export function parseFolderAccess(value: unknown): string[] | null {
  if (value == null || value === '') return null;
  try {
    const parsed: unknown = JSON.parse(String(value));
    return Array.isArray(parsed) && parsed.every(p => typeof p === 'string' && p.startsWith('/'))
      ? parsed : [];
  } catch {
    return [];
  }
}

/** Match a whole path segment, never a similarly named sibling folder. */
export function isUnder(path: string, base: string): boolean {
  const root = base.replace(/\/+$/, '');
  return path.startsWith('/') && !path.split('/').some(p => p === '.' || p === '..') && (root === '' || path === root || path.startsWith(root + '/'));
}

type Access = string[] & { all?: boolean; deny?: string[] };

/** Denials always override an allow, including an unrestricted allow. */
export function folderAllowed(folders: string[] | null | undefined, path: string): boolean {
  const p = path || '/';
  const access = folders as Access | null | undefined;
  if (access?.deny?.some(d => isUnder(p, d))) return false;
  if (!access || access.all) return true;
  return access.some(f => isUnder(p, f));
}