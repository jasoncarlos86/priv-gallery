/** At most this much per request: a server function should not carry a whole video. The browser asks for the next piece itself. */
export const PIECE = 3 * 1024 * 1024;

/** "bytes=a-b" or "bytes=a-" or nothing. Null: not a range we answer. */
export function pieceOf(range: string | null): { from: number; to: number } | null {
  if (!range) return { from: 0, to: PIECE - 1 };
  const m = /^bytes=(\d{1,13})-(\d{0,13})$/.exec(range.trim());
  if (!m) return null;
  const from = Number(m[1]), end = m[2] ? Number(m[2]) : Infinity;
  return end < from ? null : { from, to: Math.min(end, from + PIECE - 1) };
}
