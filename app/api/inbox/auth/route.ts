import { NextResponse } from 'next/server';
import { ikClient, ikx, INBOX } from '@/lib/imagekit';
import { keyOk } from '@/lib/inbox';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The Grok script asks for permission to upload one file into the inbox. */
export async function POST(req: Request) {
  if (!(await keyOk(req))) return NextResponse.json({ error: 'Wrong or missing inbox key' }, { status: 401 });
  const ik = ikClient();
  if (!ik) return NextResponse.json({ error: 'ImageKit is not configured' }, { status: 500 });
  const a = ikx(ik).getAuthenticationParameters();
  return NextResponse.json(
    { ...a, publicKey: process.env.IMAGEKIT_PUBLIC_KEY, folder: INBOX },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}