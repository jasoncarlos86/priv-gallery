import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { ikClient, urlsFor, errMsg, type Media } from '@/lib/imagekit';
import { getState, setMode, savePlan, runAutoClean, ensureAutoCleanTables, type Entry, type Mode } from '@/lib/autoclean';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function adminName(req: NextRequest): Promise<string | null> {
  const v = await getViewer(req);
  return v?.role === 'admin' ? v.username : null;
}

export async function GET(req: NextRequest) {
  try {
    if (!(await adminName(req))) return fail('forbidden', 403);
    const ik = ikClient();
    if (!ik || !process.env.DATABASE_URL) return fail('Not configured', 500);
    await ensureAutoCleanTables();

    const st = await getState();
    const runs = await q<{
      id: number; at: string | Date; trigger: string; mode: string; hashed: number;
      trashed: number; archived: number; flagged: number; failed: number; note: string | null;
    }>`SELECT * FROM autoclean_runs ORDER BY at DESC LIMIT 15`;
    const [arch] = await q<{ n: number }>`SELECT count(*)::int AS n FROM archive`;

    // files the plan already moved now live in the trash or archive
    const all = st.plan ? [...st.plan.trash, ...st.plan.archive, ...st.plan.flagged] : [];
    const ids = [...new Set(all.flatMap(e => [e.id, e.keep.id]))];
    const moved = new Map<string, string>();
    if (ids.length) {
      for (const r of await q<{ file_id: string; p: string }>`SELECT file_id, trash_path AS p FROM trash WHERE file_id = ANY(${ids}::text[])`) moved.set(r.file_id, r.p);
      for (const r of await q<{ file_id: string; p: string }>`SELECT file_id, archive_path AS p FROM archive WHERE file_id = ANY(${ids}::text[])`) moved.set(r.file_id, r.p);
    }
    const look = (id: string, path: string, media: Media) => {
      const u = urlsFor(ik, moved.get(id) || path, media);
      return { thumb: u.thumb, view: u.view };
    };
    const dress = (e: Entry) => ({ ...e, ...look(e.id, e.path, e.media), keepLook: look(e.keep.id, e.keep.path, e.keep.media) });

    return NextResponse.json({
      mode: st.mode,
      lastClean: st.lastClean,
      pending: st.pending,
      archived: arch?.n ?? 0,
      cronReady: !!process.env.CRON_SECRET,
      plan: st.plan ? {
        ...st.plan,
        trash: st.plan.trash.map(dress),
        archive: st.plan.archive.map(dress),
        flagged: st.plan.flagged.map(dress)
      } : null,
      runs: runs.map(r => ({ ...r, at: new Date(r.at).toISOString() }))
    }, noStore);
  } catch (e) {
    console.error('[autoclean get]', e);
    return fail(errMsg(e), 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const admin = await adminName(req);
    if (!admin) return fail('forbidden', 403);
    const ik = ikClient();
    if (!ik || !process.env.DATABASE_URL) return fail('Not configured', 500);
    await ensureAutoCleanTables();

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const op = String(body?.op ?? '');

    if (op === 'mode') {
      const m = String(body?.mode ?? '');
      if (m !== 'off' && m !== 'report' && m !== 'on') return fail('Bad mode');
      await setMode(m as Mode);
      await logEvent({ actor: admin, action: 'autoclean_mode', target: m, ip: clientIp(req) });
      return NextResponse.json({ ok: true, mode: m }, noStore);
    }

    if (op === 'run') {
      const r = await runAutoClean(ik, { trigger: 'manual', preview: body?.preview === true });
      return NextResponse.json(r, noStore);
    }

    // "these two are not duplicates": never pair them again, and drop them from the report
    if (op === 'notdup') {
      const a = String(body?.a ?? '');
      const b = String(body?.b ?? '');
      if (!ID_RE.test(a) || !ID_RE.test(b) || a === b) return fail('Bad pair');
      const [x, y] = a < b ? [a, b] : [b, a];
      await q`INSERT INTO dup_ignores (a, b) VALUES (${x}, ${y}) ON CONFLICT DO NOTHING`;
      const st = await getState();
      if (st.plan) {
        const keep = (e: Entry) => !((e.id === a && e.keep.id === b) || (e.id === b && e.keep.id === a));
        await savePlan({
          ...st.plan,
          trash: st.plan.trash.filter(keep),
          archive: st.plan.archive.filter(keep),
          flagged: st.plan.flagged.filter(keep)
        });
      }
      return NextResponse.json({ ok: true }, noStore);
    }

    return fail('Unknown operation');
  } catch (e) {
    console.error('[autoclean post]', e);
    return fail(errMsg(e), 500);
  }
}