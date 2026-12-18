import { NextResponse } from 'next/server';
import { q } from '@/lib/db';
import { ikClient, signedUrl, isTrashPath } from '@/lib/imagekit';
import { allFiles } from '@/lib/library';
import { signupSettings, signinSettings, ensureShowcaseTable } from '@/lib/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Public: whether people can sign up, and the pictures the admin chose for the sign-in page. */
export async function GET() {
  try {
    const sg = await signupSettings();
    let photos: string[] = [];

    const ik = ikClient();
    if (ik && process.env.DATABASE_URL) {
      await ensureShowcaseTable();
      const rows = await q<{ file_id: string }>`SELECT file_id FROM signin_showcase ORDER BY at DESC LIMIT 60`;
      if (rows.length) {
        const { blur } = await signinSettings();
        const byId = new Map((await allFiles(ik)).map(f => [f.fileId, f]));
        photos = rows
          .map(r => byId.get(r.file_id))
          .filter((f): f is NonNullable<typeof f> => !!f && !isTrashPath(f.filePath))
          .map(f => signedUrl(ik, f.filePath, [{ width: '240', quality: '55', ...(blur ? { blur: '25' } : {}) }]));
      }
    }

    return NextResponse.json({ signups: sg.enabled, photos }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('[auth config]', e);
    return NextResponse.json({ signups: false, photos: [] });
  }
}