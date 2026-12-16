import { NextResponse, type NextRequest } from 'next/server';
import { ikClient, errMsg } from '@/lib/imagekit';
import { runAutoClean } from '@/lib/autoclean';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Called by Vercel Cron every night. Vercel sends "Bearer <CRON_SECRET>". */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const ik = ikClient();
  if (!ik || !process.env.DATABASE_URL) return NextResponse.json({ error: 'not configured' }, { status: 500 });
  try {
    return NextResponse.json(await runAutoClean(ik, { trigger: 'cron' }));
  } catch (e) {
    console.error('[cron autoclean]', e);
    return NextResponse.json({ error: errMsg(e) }, { status: 500 });
  }
}