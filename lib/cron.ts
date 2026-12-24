import { createHash, timingSafeEqual } from 'node:crypto';

/** Vercel sends "Bearer <CRON_SECRET>". Compared in constant time; no secret set means no access. */
export function cronAllowed(header: string | null, secret = process.env.CRON_SECRET): boolean {
  if (!secret || !header) return false;
  const digest = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(digest(header), digest(`Bearer ${secret}`));
}
