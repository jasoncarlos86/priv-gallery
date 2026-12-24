import { NextResponse } from 'next/server';
import { q } from '@/lib/db';
import { ikClient, ikx, mediaOf, type IKFile } from '@/lib/imagekit';
import { pool } from '@/lib/walk';
import { allLocked, ensureFileLockTables } from '@/lib/filelocks';
import { allLocks, upcoming } from '@/lib/locks';
import { sharePathAllowed } from '@/lib/share-policy';
import { signupSettings, signinSettings, ensureShowcaseTable } from '@/lib/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Public: whether people can sign up, and the pictures the admin chose for the sign-in page. */
export async function GET() {
  // only when nobody at all could sign in yet: tell the person setting it up what is missing (names, never values)
  const setup = ['SESSION_SECRET', 'USERS'].filter(k => !process.env[k]?.trim());
  if (setup.length) return NextResponse.json({ signups: false, photos: [], setup }, { headers: { 'Cache-Control': 'no-store' } });
  try {
    const sg = await signupSettings();
    let photos: string[] = [];

    const ik = ikClient();
    if (ik && process.env.DATABASE_URL) {
      await ensureShowcaseTable();
      const rows = await q<{ file_id: string }>`SELECT file_id FROM signin_showcase ORDER BY at DESC LIMIT 24`;
      if (rows.length) {
        // Resolve current file paths and all lock rules before returning public images.
        // A former showcase picture may have been moved into a protected folder.
        await ensureFileLockTables();
        const [{ blur }, locked, folders, schedules] = await Promise.all([
          signinSettings(), allLocked(), allLocks(), upcoming()
        ]);
        const ids = new Set(locked.map(r => r.file_id));
        const paths = [...folders, ...schedules.map(s => s.path)];
        const results: Record<string, string> = {};
        await pool(rows, 5, async row => {
          if (ids.has(row.file_id)) return;
          const file = await ikx(ik).getFileDetails(row.file_id).catch(() => null) as IKFile | null;
          if (!file || file.fileId !== row.file_id || mediaOf(file) !== 'image' || !sharePathAllowed(file, paths, false)) return;
          results[row.file_id] = ik.url({
            path: file.filePath, signed: true, expireSeconds: 300,
            transformation: [{ width: '360', quality: '60', ...(blur ? { blur: '25' } : {}) }]
          });
        });
        photos = rows.map(row => results[row.file_id]).filter(Boolean);
      }
    }

    return NextResponse.json({ signups: sg.enabled, photos }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('[auth config]', e);
    return NextResponse.json({ signups: false, photos: [] }, { headers: { 'Cache-Control': 'no-store' } });
  }
}