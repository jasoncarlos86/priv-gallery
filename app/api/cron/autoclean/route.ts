import { NextResponse, type NextRequest } from 'next/server';
import { cronAllowed } from '@/lib/cron';
import { runCaretaker } from '@/lib/caretaker';
import { ikClient, errMsg } from '@/lib/imagekit';
import { runAutoClean } from '@/lib/autoclean';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Called by Vercel Cron every night. Vercel sends "Bearer <CRON_SECRET>". */
export async function GET(req: NextRequest) {
  if (!cronAllowed(req.headers.get('authorization'))) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const ik = ikClient();
  if (!ik || !process.env.DATABASE_URL) return NextResponse.json({ error: 'not configured' }, { status: 500 });
  try {
    // housekeeping first and on its own, so one failing job never stops the other
    const care = await runCaretaker(ik, 'cron').catch(e => ({ error: errMsg(e) }));
    const clean = await runAutoClean(ik, { trigger: 'cron' }).catch(e => {
      console.error('[cron autoclean]', e);
      return { error: errMsg(e) };
    });
    return NextResponse.json({ care, clean }, { status: 'error' in care || 'error' in clean ? 500 : 200 });
  } catch (e) {
    console.error('[cron]', e);
    return NextResponse.json({ error: 'failed' }, { status: 500 });
  }
}