import { NextResponse } from 'next/server';
import { ikClient, ikx, INBOX } from '@/lib/imagekit';
import { takeRateLimit, limited } from '@/lib/rate-limit';
import { clientIp } from '@/lib/ip';
import { poolEnabled } from '@/lib/pool-config';
import { prepareInboxPool } from '@/lib/inbox-pool';
import { chooseVersion, placeFile, refusedFile } from '@/lib/inbox-place';
import { keyOk } from '@/lib/inbox';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The Grok script asks for permission to upload one file into the inbox. */
export async function POST(req: Request) {
  try {
    const ipLimit = await takeRateLimit('inbox-auth-ip', clientIp(req), 180, 60);
    if (!ipLimit.allowed) return limited(ipLimit.retryAfter);
    if (!(await keyOk(req))) return NextResponse.json({ error: 'Wrong or missing inbox key' }, { status: 401 });
    const quota = await takeRateLimit('inbox-auth', 'active-key', 120, 60);
    if (!quota.allowed) return limited(quota.retryAfter);
    const body = await req.json().catch(() => null) as Record<string, unknown> | null;
    if (body?.protocol === 3) {
      const run = body.op === 'choose' ? chooseVersion(body) : body.op === 'place' ? placeFile(req, body) : body.op === 'refused' ? refusedFile(req, body) : { protocol: 3 };
      return NextResponse.json(await run, { headers: { 'Cache-Control': 'no-store' } });
    }
    // scripts before 11.0 pick the storage themselves
    if (body?.protocol === 2 && body.probe === true) return NextResponse.json({protocol:2,poolEnabled:poolEnabled()}, {headers:{'Cache-Control':'no-store'}});
    if (body?.protocol === 2 && poolEnabled()) {
      return NextResponse.json(await prepareInboxPool(req,body), {headers:{'Cache-Control':'no-store'}});
    }
    const ik = ikClient();
    if (!ik) return NextResponse.json({ error: 'ImageKit is not configured' }, { status: 500 });
    // one use only, but long enough for a big video on a slow line (ImageKit allows under an hour)
    const a = ikx(ik).getAuthenticationParameters(undefined, Math.floor(Date.now() / 1000) + 50 * 60);
    return NextResponse.json(
      { ...a, poolEnabled:false, publicKey: process.env.IMAGEKIT_PUBLIC_KEY, folder: INBOX },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (e) {
    const status = (e as {status?:number}).status;
    if (status && [400,403,404,413,503,507].includes(status)) return NextResponse.json({error:(e as Error).message,missing:!!(e as {missing?:boolean}).missing},{status,headers:{'Cache-Control':'no-store'}});
    console.error('[inbox auth]', e);
    return NextResponse.json({ error: 'Could not authorize upload' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}