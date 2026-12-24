import { isUnder } from './access-policy';

/** Explicit null means all folders; missing/malformed data is never an unrestricted grant. */
export function parsePermissionInput(value: unknown): { ok: true; folders: string[] | null } | { ok: false } {
  if (value === null) return { ok: true, folders: null };
  if (!Array.isArray(value) || value.length > 200) return { ok: false };
  const folders: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || item.length > 1000 || !item.startsWith('/') || !isUnder(item, '/') || /[\u0000-\u001f\\]/.test(item)) return { ok: false };
    const path = item.replace(/\/+$/, '') || '/';
    if (!folders.includes(path)) folders.push(path);
  }
  return { ok: true, folders };
}