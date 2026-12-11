export const DURATIONS = [
  { key: '10m', label: '10 minutes', sec: 600 },
  { key: '30m', label: '30 minutes', sec: 1800 },
  { key: '1h', label: '1 hour', sec: 3600 },
  { key: '2h', label: '2 hours', sec: 7200 },
  { key: '6h', label: '6 hours', sec: 21600 },
  { key: '12h', label: '12 hours', sec: 43200 },
  { key: '24h', label: '24 hours', sec: 86400 },
  { key: '2d', label: '2 days', sec: 172800 },
  { key: '1w', label: '1 week', sec: 604800 },
  { key: '2w', label: '2 weeks', sec: 1209600 },
  { key: 'never', label: 'Unlimited', sec: 0 }
] as const;

export type DurationKey = (typeof DURATIONS)[number]['key'];
export type ExpireAction = 'delete' | 'suspend';

export function expiryFrom(key: string): { ok: true; at: string | null } | { ok: false } {
  const d = DURATIONS.find(x => x.key === key);
  if (!d) return { ok: false };
  return { ok: true, at: d.sec ? new Date(Date.now() + d.sec * 1000).toISOString() : null };
}