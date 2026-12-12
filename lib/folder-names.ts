// ImageKit's API only accepts letters, digits (any language), "_" and "-" in folder names.
// The dashboard lets you create other names, but uploads and moves into them are rejected.
const VALID = /^[\p{L}\p{M}\p{N}_-]+$/u;

export const isValidFolderName = (name: string): boolean => VALID.test(name);

export const isValidFolderPath = (path: string): boolean => {
  const parts = path.split('/').filter(Boolean);
  return parts.length === 0 || parts.every(isValidFolderName);
};

/** "12 Dec, 2026" -> "12-Dec-2026" */
export function safeFolderName(name: string): string {
  return name
    .normalize('NFC')
    .trim()
    .replace(/[\s,.]+/g, '-')
    .replace(/[^\p{L}\p{M}\p{N}_-]/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
}