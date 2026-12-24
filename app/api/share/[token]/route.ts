import { takeRateLimit, limited } from '@/lib/rate-limit';
import { randomBytes } from 'crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { redeemableFile, remainingShareSeconds } from '@/lib/share-policy';
import { ikClient, mediaOf } from '@/lib/imagekit';
import {
  ensureShareTable, stateFor, hashDevice, TOKEN_RE, DEVICE_COOKIE, type ShareRow
} from '@/lib/shares';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ token: string }> };
const noStore = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' };

async function load(token: string): Promise<ShareRow | null> {
  if (!TOKEN_RE.test(token) || !process.env.DATABASE_URL) return null;
  await ensureShareTable();
  const [r] = await q<ShareRow>`SELECT * FROM shares WHERE token = ${token}`;
  return r ?? null;
}

/** Public: what state is this link in? (Never the file itself — that needs a tap.) */
export async function GET(req: NextRequest, ctx: Ctx) {
  const quota = await takeRateLimit('share-state', clientIp(req), 120, 60).catch(() => ({ allowed: true, retryAfter: 0 }));
  if (!quota.allowed) return limited(quota.retryAfter);
  const { token } = await ctx.params;
  const r = await load(token).catch(() => null);

  // a random id for this browser, so a "once" link keeps working on the device that opened it
  let device = req.cookies.get(DEVICE_COOKIE)?.value || '';
  const fresh = !/^[0-9a-f]{32}$/.test(device);
  if (fresh) device = randomBytes(16).toString('hex');

  const body = r
    ? { state: stateFor(r, hashDevice(device)), media: r.media, mode: r.mode, expiresAt: new Date(r.expires_at).toISOString() }
    : { state: 'missing' };
  const res = NextResponse.json(body, { headers: noStore });
  if (fresh) {
    res.cookies.set(DEVICE_COOKIE, device, {
      httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 86_400
    });
  }
  return res;
}

/** Public: the tap. Claims a "once" link for this device and hands back a short-lived address. */
export async function POST(req: NextRequest, ctx: Ctx) {
  try {
    const quota = await takeRateLimit('share-open', clientIp(req), 60, 60);
    if (!quota.allowed) return limited(quota.retryAfter);
    const { token } = await ctx.params;
    const r = await load(token);
    if (!r) return NextResponse.json({ state: 'missing' }, { status: 404, headers: noStore });

    const raw = req.cookies.get(DEVICE_COOKIE)?.value || '';
    if (!/^[0-9a-f]{32}$/.test(raw)) return NextResponse.json({ state: 'used' }, { status: 403, headers: noStore });
    const device = hashDevice(raw);

    const state = stateFor(r, device);
    if (state !== 'ready' && state !== 'mine') {
      return NextResponse.json({ state }, { status: 410, headers: noStore });
    }

    const ik = ikClient();
    if (!ik) return NextResponse.json({ error: 'Not available' }, { status: 500, headers: noStore });
    const file = await redeemableFile(ik, r);
    if (!file) return NextResponse.json({ state: 'revoked' }, { status: 410, headers: noStore });

    if (r.mode === 'once' && state === 'ready') {
      // claim it — only one device wins, even if two tap at the same moment
      const won = await q`
        UPDATE shares SET opened_at = now(), opened_device = ${device}, views = views + 1
         WHERE token = ${token} AND opened_at IS NULL AND revoked_at IS NULL AND expires_at > now()
        RETURNING 1`;
      if (!won.length) return NextResponse.json({ state: 'used' }, { status: 410, headers: noStore });
      await logEvent({ actor: 'visitor', action: 'share_open', target: r.name, ip: clientIp(req), detail: `shared by ${r.created_by}` });
    } else {
      const updated = await q`
        UPDATE shares SET views = views + 1, opened_at = COALESCE(opened_at, now())
        WHERE token = ${token} AND revoked_at IS NULL AND expires_at > now()
        AND (mode = 'open' OR opened_device = ${device}) RETURNING 1`;
      if (!updated.length) return NextResponse.json({ state: 'revoked' }, { status: 410, headers: noStore });
      if (r.views === 0) {
        await logEvent({ actor: 'visitor', action: 'share_open', target: r.name, ip: clientIp(req), detail: `shared by ${r.created_by}` });
      }
    }

    const left = remainingShareSeconds(r.expires_at);
    if (!left) return NextResponse.json({ state: 'expired' }, { status: 410, headers: noStore });
    const media = mediaOf(file);
    const isImage = media === 'image';
    const url = ik.url({
      path: file.filePath,
      // the stored file as it is for video and audio: ImageKit would re-compress it otherwise
      transformation: isImage ? [{ width: '2048', quality: '90', crop: 'at_max' }] : [{ original: 'true' }],
      signed: true,
      expireSeconds: left
    } as never);

    return NextResponse.json({
      state: 'open',
      url,
      media,
      name: file.name,
      expiresAt: new Date(r.expires_at).toISOString()
    }, { headers: noStore });
  } catch (e) {
    console.error('[share open]', e);
    return NextResponse.json({ error: 'Something went wrong' }, { status: 500, headers: noStore });
  }
}