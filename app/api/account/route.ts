import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer, canSee, type UserRow, type Viewer } from '@/lib/users';
import { COOKIE, createSession, cookieOptions } from '@/lib/auth';
import { hashPassword, checkPassword } from '@/lib/hash';
import {
  ensureAccountTables, passwordProblem, questionsProblem, normAnswer, NAG_DAYS, type QA
} from '@/lib/account';
import { signupsEnabled, ensureSignupSchema } from '@/lib/settings';
import { ikClient, mediaOf, signedUrl, folderOf } from '@/lib/imagekit';
import { allFiles } from '@/lib/library';
import { versionInfo } from '@/lib/versions';
import { lockedIdsFor } from '@/lib/filelocks';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

type Row = UserRow & {
  welcome_seen_at: string | Date | null;
  password_set_at: string | Date | null;
  sq_set_at: string | Date | null;
  sq_nag_closed_at: string | Date | null;
  approved_at?: string | Date | null;
  approved_seen_at?: string | Date | null;
};

const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());

/** The gallery's best-loved pictures this person may see — for the welcome collage. */
async function photos(v: Viewer): Promise<string[]> {
  const ik = ikClient();
  if (!ik) return [];
  const vinfo = await versionInfo();
  // fail closed: if the locks can't be read, show no pictures rather than possibly locked ones
  const locked = await lockedIdsFor(v).catch(() => null);
  if (!locked) return [];
  const files = (await allFiles(ik)).filter(f =>
    mediaOf(f) === 'image' && !vinfo.hidden.has(f.fileId) && !locked.has(f.fileId) &&
    canSee(v.folders ?? null, folderOf(f.filePath))
  );

  const score = new Map<string, number>();
  try {
    const likes = await q<{ file_id: string; n: number }>`
      SELECT i.file_id, count(DISTINCT l.owner)::int AS n
        FROM fav_items i JOIN fav_lists l ON l.id = i.list_id GROUP BY i.file_id`;
    for (const r of likes) score.set(r.file_id, r.n * 3);
    const views = await q<{ file_id: string; n: number }>`
      SELECT file_id, count(DISTINCT username)::int AS n FROM file_views
       WHERE viewed_at > now() - interval '60 days' GROUP BY file_id`;
    for (const r of views) score.set(r.file_id, (score.get(r.file_id) ?? 0) + r.n);
  } catch { /* no activity yet — newest pictures instead */ }

  return files
    .map((f, i) => ({ f, s: (score.get(f.fileId) ?? 0) * 1000 - i })) // files are newest-first
    .sort((a, b) => b.s - a.s)
    .slice(0, 96)
    .map(({ f }) => signedUrl(ik, f.filePath, [{ width: '240', quality: '55' }]));
}

async function loadRow(id: number): Promise<Row | null> {
  const [row] = await q<Row>`SELECT * FROM gallery_users WHERE id = ${id}`;
  return row ?? null;
}

/** A fresh cookie for this device after the session version moved on. */
async function withNewSession(body: unknown, username: string, id: number, v: number) {
  const res = NextResponse.json(body, noStore);
  res.cookies.set(COOKIE, await createSession({ u: username, r: 'user', id, v }), cookieOptions);
  return res;
}

export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return fail('unauthorized', 401);
    if (new URL(req.url).searchParams.get('photos') === '1') {
      return NextResponse.json({ photos: await photos(v).catch(() => []) }, noStore);
    }
    if (v.role === 'admin' || typeof v.id !== 'number') {
      return NextResponse.json({ role: 'admin', username: v.username }, noStore);
    }

    await ensureAccountTables();
    const row = await loadRow(v.id);
    if (!row) return fail('unauthorized', 401);
    const qs = await q<{ question: string }>`
      SELECT question FROM security_answers WHERE user_id = ${row.id} ORDER BY slot`;

    const signups = await signupsEnabled();
    const closed = row.sq_nag_closed_at ? new Date(row.sq_nag_closed_at).getTime() : 0;
    const showNag = signups && !row.sq_set_at && (!closed || Date.now() - closed > NAG_DAYS * 86_400_000);

    return NextResponse.json({
      role: 'user',
      username: row.username,
      createdAt: iso(row.created_at),
      expiresAt: iso(row.expires_at),
      restricted: !!row.restricted,
      pending: row.status === 'pending',
      signups,
      passwordSetAt: iso(row.password_set_at),
      sqSetAt: iso(row.sq_set_at),
      questions: qs.map(x => x.question),
      welcomeSeen: !!row.welcome_seen_at,
      showNag,
      justApproved: row.status === 'active' && !!row.approved_at && !row.approved_seen_at
    }, noStore);
  } catch (e) {
    console.error('[account get]', e);
    return fail('Could not load your account', 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (!v) return fail('unauthorized', 401);
    if (v.role === 'admin' || typeof v.id !== 'number') {
      return fail("The admin account's password is set in the Vercel settings, not here", 400);
    }
    await ensureAccountTables();
    const row = await loadRow(v.id);
    if (!row) return fail('unauthorized', 401);

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const op = String(body?.op ?? '');
    const ip = clientIp(req);

    // once someone has set their own password, changes need it; before that, being signed in is enough
    const needsCurrent = !!row.password_set_at;
    const currentOk = async () =>
      checkPassword(String(body?.current ?? ''), row.salt, row.hash);

    if (op === 'welcome_seen') {
      await q`UPDATE gallery_users SET welcome_seen_at = now() WHERE id = ${row.id}`;
      return NextResponse.json({ ok: true }, noStore);
    }

    if (op === 'approved_seen') {
      await ensureSignupSchema();
      await q`UPDATE gallery_users SET approved_seen_at = now() WHERE id = ${row.id}`;
      return NextResponse.json({ ok: true }, noStore);
    }

    if (op === 'nag_close') {
      await q`UPDATE gallery_users SET sq_nag_closed_at = now() WHERE id = ${row.id}`;
      return NextResponse.json({ ok: true }, noStore);
    }

    if (op === 'password') {
      const next = String(body?.next ?? '');
      const problem = passwordProblem(next, row.username);
      if (problem) return fail(problem);
      if (needsCurrent && !(await currentOk())) return fail('Your current password is wrong', 403);
      if (await checkPassword(next, row.salt, row.hash)) return fail('That is already your password');

      const { salt, hash } = await hashPassword(next);
      const [u] = await q<{ session_version: number }>`
        UPDATE gallery_users
           SET salt = ${salt}, hash = ${hash}, password_set_at = now(), session_version = session_version + 1
         WHERE id = ${row.id}
        RETURNING session_version`;
      await logEvent({ actor: row.username, action: 'password_change_self', ip });
      return withNewSession({ ok: true }, row.username, row.id, u.session_version);
    }

    if (op === 'questions') {
      if (!(await signupsEnabled())) return fail('Security questions are turned off', 403);
      const items: QA[] = (Array.isArray(body?.items) ? body!.items : [])
        .map(x => ({
          question: String((x as { question?: unknown })?.question ?? ''),
          answer: String((x as { answer?: unknown })?.answer ?? '')
        }));
      const problem = questionsProblem(items);
      if (problem) return fail(problem);
      if (needsCurrent && !(await currentOk())) return fail('Your current password is wrong', 403);

      const hashed = await Promise.all(items.map(it => hashPassword(normAnswer(it.answer))));
      await q`DELETE FROM security_answers WHERE user_id = ${row.id}`;
      for (let i = 0; i < 3; i++) {
        await q`
          INSERT INTO security_answers (user_id, slot, question, salt, hash)
          VALUES (${row.id}, ${i + 1}, ${items[i].question.trim()}, ${hashed[i].salt}, ${hashed[i].hash})`;
      }
      await q`UPDATE gallery_users SET sq_set_at = now() WHERE id = ${row.id}`;
      await logEvent({ actor: row.username, action: 'security_questions_set', ip });
      return NextResponse.json({ ok: true }, noStore);
    }

    if (op === 'signout_others') {
      const [u] = await q<{ session_version: number }>`
        UPDATE gallery_users SET session_version = session_version + 1 WHERE id = ${row.id}
        RETURNING session_version`;
      await logEvent({ actor: row.username, action: 'sessions_signout_others', ip });
      return withNewSession({ ok: true }, row.username, row.id, u.session_version);
    }

    return fail('Unknown operation');
  } catch (e) {
    console.error('[account post]', e);
    return fail('Could not save', 500);
  }
}