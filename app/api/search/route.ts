import { NextResponse, type NextRequest } from 'next/server';
import { getViewer, canSee } from '@/lib/users';
import { ikClient, mediaOf, folderOf } from '@/lib/imagekit';
import { allFiles, toItem } from '@/lib/library';
import { versionInfo } from '@/lib/versions';
import { lockShaper, lockedIdsFor } from '@/lib/filelocks';
import { promptsMap } from '@/lib/inbox';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** Files whose name or folder (and, for the admin, prompt) contains every word, in folders this viewer may open. */
export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return fail('unauthorized', 401);
    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);

    const sp = new URL(req.url).searchParams;
    const words = (sp.get('q') || '').toLowerCase().trim().slice(0, 80).split(/\s+/).filter(Boolean);
    const k = sp.get('kind');
    const kind = k === 'image' || k === 'video' || k === 'audio' ? k : 'all';

    if (!words.length || words.join('').length < 2) {
      return NextResponse.json(sp.get('count') === '1' ? { total: 0 } : { items: [], nextSkip: null }, noStore);
    }

    const isAdmin = v.role === 'admin';
    const folders = v.folders ?? null;
    const vinfo = await versionInfo();
    const [files, prompts] = await Promise.all([
      allFiles(ik),
      isAdmin ? promptsMap().catch(() => new Map<string, string>()) : Promise.resolve(new Map<string, string>())
    ]);

    // a locked file's name is secret, so it must not be findable by it
    const locked = await lockedIdsFor(v);
    const hits = files.filter(f => {
      if (locked.has(f.fileId)) return false;
      if (vinfo.hidden.has(f.fileId)) return false;
      if (!canSee(folders, folderOf(f.filePath))) return false;
      if (kind !== 'all' && mediaOf(f) !== kind) return false;
      const hay = `${f.name} ${folderOf(f.filePath)} ${prompts.get(f.fileId) ?? ''}`.toLowerCase();
      return words.every(w => hay.includes(w));
    });

    if (sp.get('count') === '1') return NextResponse.json({ total: hits.length }, noStore);

    const skip = Math.max(0, parseInt(sp.get('skip') || '0', 10) || 0);
    const limit = Math.min(100, Math.max(1, parseInt(sp.get('limit') || '40', 10) || 40));
    const restricted = !!v.restricted;
    const lockIt = await lockShaper(ik, v);
    return NextResponse.json({
      items: hits.slice(skip, skip + limit).map(f => {
        const p = prompts.get(f.fileId);
        return lockIt({ ...toItem(ik, f, vinfo, restricted), ...(p ? { prompt: p } : {}) }, f.filePath);
      }),
      nextSkip: skip + limit < hits.length ? skip + limit : null
    }, noStore);
  } catch (e) {
    console.error('[search]', e);
    return fail('Search failed', 500);
  }
}