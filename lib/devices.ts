import { randomUUID } from 'crypto';
import type { NextRequest, NextResponse } from 'next/server';
import { q, ensureSchema } from './db';
import { clientIp } from './ip';
import { ensureEngageTables } from './engage';

export const DEVICE_COOKIE = 'gdev';
const ID_RE = /^[0-9a-f-]{36}$/;

let ready = false;

/** Devices, viewing history, time-on-file and the long-term taste summary. Created on first use. */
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

  // one row per look: time on screen, plus how much of a video/audio actually played
  await q`
    CREATE TABLE IF NOT EXISTS dwell (
      id        BIGSERIAL PRIMARY KEY,
      username  TEXT NOT NULL,
      file_id   TEXT NOT NULL,
      ms        INT NOT NULL,
      device_id TEXT,
      at        TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await q`ALTER TABLE dwell ADD COLUMN IF NOT EXISTS media TEXT`;
  await q`ALTER TABLE dwell ADD COLUMN IF NOT EXISTS played_ms INT`;
  await q`ALTER TABLE dwell ADD COLUMN IF NOT EXISTS duration_ms INT`;
  await q`CREATE INDEX IF NOT EXISTS dwell_user_at ON dwell (username, at DESC)`;
  await q`CREATE INDEX IF NOT EXISTS dwell_file ON dwell (file_id)`;

  // what's left of a user's history after the detailed rows are pruned
  await q`
    CREATE TABLE IF NOT EXISTS taste_rollup (
      username   TEXT NOT NULL,
      folder     TEXT NOT NULL,
      media      TEXT NOT NULL,
      views      INT NOT NULL DEFAULT 0,
      seconds    BIGINT NOT NULL DEFAULT 0,
      points     INT NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (username, folder, media)
    )`;
  ready = true;
}

/**
 * Remove views and looks older than 90 days, folding them into taste_rollup first
 * so a user's long-term taste survives. Folders we never learned are kept as '?'.
 */
export async function pruneWithRollup(): Promise<void> {
  await ensureTrackingTables();
  await ensureEngageTables();
  await q`
    WITH old AS (
      DELETE FROM file_views WHERE viewed_at < now() - interval '90 days'
      RETURNING username, file_id
    )
    INSERT INTO taste_rollup (username, folder, media, views)
    SELECT o.username, coalesce(m.folder, '?'), coalesce(m.media, '?'), count(*)::int
      FROM old o LEFT JOIN file_meta m ON m.file_id = o.file_id
     GROUP BY 1, 2, 3
    ON CONFLICT (username, folder, media) DO UPDATE
       SET views = taste_rollup.views + EXCLUDED.views, updated_at = now()`;
  await q`
    WITH old AS (
      DELETE FROM dwell WHERE at < now() - interval '90 days'
      RETURNING username, file_id, ms, media, played_ms, duration_ms
    )
    INSERT INTO taste_rollup (username, folder, media, seconds, points)
    SELECT o.username, coalesce(m.folder, '?'), coalesce(o.media, m.media, '?'),
           (sum(o.ms) / 1000)::bigint,
           sum(CASE
                 WHEN o.duration_ms > 0 THEN
                   CASE WHEN o.played_ms::float / o.duration_ms >= 0.8 THEN 3
                        WHEN o.played_ms::float / o.duration_ms >= 0.5 THEN 2
                        WHEN o.played_ms::float / o.duration_ms >= 0.25 THEN 1
                        ELSE 0 END
                 WHEN o.ms >= 30000 THEN 2
                 WHEN o.ms >= 10000 THEN 1
                 ELSE 0 END)::int
      FROM old o LEFT JOIN file_meta m ON m.file_id = o.file_id
     GROUP BY 1, 2, 3
    ON CONFLICT (username, folder, media) DO UPDATE
       SET seconds = taste_rollup.seconds + EXCLUDED.seconds,
           points = taste_rollup.points + EXCLUDED.points,
           updated_at = now()`;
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