import { NextResponse, type NextRequest } from 'next/server';
import { getViewer } from '@/lib/users';
import { ikClient, ikx, cleanPath, gallery } from '@/lib/imagekit';
import { invalidateCounts } from '@/lib/counts';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';
import { isVideo, VIDEO_NEEDS_R2 } from '@/lib/video-rule';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function adminName(req: NextRequest): Promise<string | null> {
  const v = await getViewer(req);
  return v?.role === 'admin' ? v.username : null;
}

/** Short-lived signatures so the browser can upload straight to ImageKit. */
export async function GET(req: NextRequest) {
  try {
    if (!(await adminName(req))) return fail('forbidden', 403);
    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);

    // no signature without saying what it is for: videos are never uploaded to ImageKit
    const type = req.nextUrl.searchParams.get('type') ?? '';
    if (isVideo(type, req.nextUrl.searchParams.get('name') ?? '')) return fail(VIDEO_NEEDS_R2, 415);
    if (!/^(image|audio)\/[\w.+-]+$/.test(type)) return fail('Reload the page and try again', 400);

    const n = Math.min(20, Math.max(1, parseInt(new URL(req.url).searchParams.get('n') || '1', 10) || 1));
    const x = ikx(ik);
    const auth = Array.from({ length: n }, () => x.getAuthenticationParameters());

    // the camera-style name may already be on that board, although ImageKit has no such file in the folder
    const sp = new URL(req.url).searchParams, name = sp.get('name');
    if (name) {
      const g = gallery();
      await g?.g.places.sync();
      if (g?.g.places.at(`${cleanPath(sp.get('folder') || '')}/${name}`)) return NextResponse.json({ taken: true }, noStore);
    }

    return NextResponse.json({ auth, publicKey: process.env.IMAGEKIT_PUBLIC_KEY }, noStore);
  } catch (e) {
    console.error('[upload auth]', e);
    return fail('Could not authorize upload', 500);
  }
}

/** The browser reports back once a batch finishes. */
export async function POST(req: NextRequest) {
  try {
    const admin = await adminName(req);
    if (!admin) return fail('forbidden', 403);
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const count = Math.max(0, Math.min(10000, Number(body?.count) || 0));
    const failed = Math.max(0, Math.min(10000, Number(body?.failed) || 0));
    const folder = cleanPath(String(body?.folder ?? '')) || '/';

    if (count > 0) {
      await invalidateCounts();
      await logEvent({
        actor: admin,
        action: 'file_upload',
        target: `${count} file${count === 1 ? '' : 's'}`,
        ip: clientIp(req),
        detail: `to ${folder}${failed ? ` · ${failed} failed` : ''}`
      });
    }
    return NextResponse.json({ ok: true }, noStore);
  } catch {
    return NextResponse.json({ ok: true }, noStore);
  }
}