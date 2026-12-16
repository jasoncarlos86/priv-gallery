import { randomUUID } from 'crypto';
import type { NextRequest, NextResponse } from 'next/server';
import { q, ensureSchema } from './db';
import { clientIp } from './ip';

export const DEVICE_COOKIE = 'gdev';
const ID_RE = /^[0-9a-f-]{36}$/;

let ready = false;

/** Devices, viewing history and time-on-file. Created on first use. */
export async function ensureTrackingTables(): Promise<void> {
  if (ready) return;
  await ensureSchema();
  await q`
    CREATE TABLE IF NOT EXISTS user_devices (
      username   TEXT NOT NULL,
      device_id  TEXT NOT NULL,
      first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_seen  TIMESTAMPTZ NOT NULL DEFAULT now(),
      hits       INT NOT NULL DEFAULT 1,
      user_agent TEXT,
      browser    TEXT,
      os         TEXT,
      kind       TEXT,
      ip         TEXT,
      country    TEXT,
      city       TEXT,
      info       TEXT,
      PRIMARY KEY (username, device_id)
    )`;
  await q`
    CREATE TABLE IF NOT EXISTS file_views (
      id        BIGSERIAL PRIMARY KEY,
      username  TEXT NOT NULL,
      file_id   TEXT NOT NULL,
      device_id TEXT,
      viewed_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await q`CREATE INDEX IF NOT EXISTS file_views_user_at ON file_views (username, viewed_at DESC)`;
  await q`CREATE INDEX IF NOT EXISTS file_views_file ON file_views (file_id)`;
  // one row each time someone looks at a file: how many milliseconds it was on screen
  await q`
    CREATE TABLE IF NOT EXISTS dwell (
      id        BIGSERIAL PRIMARY KEY,
      username  TEXT NOT NULL,
      file_id   TEXT NOT NULL,
      ms        INT NOT NULL,
      device_id TEXT,
      at        TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await q`CREATE INDEX IF NOT EXISTS dwell_user_at ON dwell (username, at DESC)`;
  await q`CREATE INDEX IF NOT EXISTS dwell_file ON dwell (file_id)`;
  ready = true;
}

export type Kind = 'phone' | 'tablet' | 'desktop';

/** Readable browser / OS / device type from a user-agent string. */
export function parseUA(ua: string): { browser: string; os: string; kind: Kind } {
  const kind: Kind =
    /iPad|Tablet|PlayBook|Silk/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))
      ? 'tablet'
      : /Mobi|iPhone|iPod|Android/i.test(ua)
        ? 'phone'
        : 'desktop';

  let os = 'Unknown';
  let m: RegExpMatchArray | null;
  if ((m = ua.match(/(?:iPhone|iPad|iPod).*? OS (\d+)[_.](\d+)/))) os = `iOS ${m[1]}.${m[2]}`;
  else if ((m = ua.match(/Android (\d+(?:\.\d+)?)/))) os = `Android ${m[1]}`;
  else if (/Windows NT 10/.test(ua)) os = 'Windows 10/11';
  else if ((m = ua.match(/Windows NT ([\d.]+)/))) os = `Windows NT ${m[1]}`;
  else if (/Mac OS X/.test(ua)) os = 'macOS';
  else if (/CrOS/.test(ua)) os = 'ChromeOS';
  else if (/Linux/.test(ua)) os = 'Linux';

  const tests: [RegExp, string][] = [
    [/Edg(?:A|iOS)?\/(\d+)/, 'Edge'],
    [/OPR\/(\d+)/, 'Opera'],
    [/SamsungBrowser\/(\d+)/, 'Samsung Internet'],
    [/(?:Firefox|FxiOS)\/(\d+)/, 'Firefox'],
    [/(?:CriOS|Chrome)\/(\d+)/, 'Chrome'],
    [/Version\/(\d+).*Safari/, 'Safari']
  ];
  let browser = 'Unknown';
  for (const [re, name] of tests) {
    const b = ua.match(re);
    if (b) { browser = `${name} ${b[1]}`; break; }
  }
  return { browser, os, kind };
}

export function deviceIdOf(req: NextRequest): string | null {
  const v = req.cookies.get(DEVICE_COOKIE)?.value;
  return v && ID_RE.test(v) ? v : null;
}

/**
 * Remember which device this request came from. Gives the browser a long-lived,
 * first-party id the first time; refreshes the row at most every 5 minutes.
 */
export async function touchDevice(req: NextRequest, res: NextResponse, username: string): Promise<void> {
  if (!process.env.DATABASE_URL) return;

  let id = deviceIdOf(req);
  if (!id) {
    id = randomUUID();
    res.cookies.set(DEVICE_COOKIE, id, {
      httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 400 * 86400
    });
  }

  await ensureTrackingTables();
  const ua = (req.headers.get('user-agent') || '').slice(0, 400);
  const p = parseUA(ua);
  const ip = clientIp(req);
  const country = req.headers.get('x-vercel-ip-country') || null;
  let city: string | null = req.headers.get('x-vercel-ip-city');
  try { city = city ? decodeURIComponent(city) : null; } catch { /* keep raw */ }

  await q`
    INSERT INTO user_devices (username, device_id, user_agent, browser, os, kind, ip, country, city)
    VALUES (${username}, ${id}, ${ua}, ${p.browser}, ${p.os}, ${p.kind}, ${ip}, ${country}, ${city})
    ON CONFLICT (username, device_id) DO UPDATE
       SET last_seen = now(), hits = user_devices.hits + 1,
           user_agent = EXCLUDED.user_agent, browser = EXCLUDED.browser, os = EXCLUDED.os,
           kind = EXCLUDED.kind, ip = EXCLUDED.ip, country = EXCLUDED.country, city = EXCLUDED.city
     WHERE user_devices.last_seen < now() - interval '5 minutes'`;
}