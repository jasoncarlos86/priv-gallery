/** Vercel sets these headers itself, so the client can't spoof them. */
export function clientIp(req: Request): string {
  const h = req.headers;
  const ip = h.get('x-real-ip') || (h.get('x-forwarded-for') || '').split(',')[0].trim();
  return (ip || 'unknown').slice(0, 64);
}