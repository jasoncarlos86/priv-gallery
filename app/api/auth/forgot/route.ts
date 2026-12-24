import { NextResponse } from 'next/server';
import { q } from '@/lib/db';
import { takeRateLimit, limited } from '@/lib/rate-limit';
import { decoyQuestions } from '@/lib/questions';
import { findEnvAdmin, settle, type UserRow } from '@/lib/users';
import { hashPassword, checkPassword } from '@/lib/hash';
import {
  ensureAccountTables, passwordProblem, normAnswer, RESET_MAX_FAILS, RESET_LOCK_MIN
} from '@/lib/account';
import { clientIp } from '@/lib/ip';
import { logEvent } from '@/lib/log';
import { signupsEnabled } from '@/lib/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { headers: { 'Cache-Control': 'no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { ...noStore, status });
const NO_QUESTIONS = { none: true };

/** Forgotten password: answer your three security questions, choose a new password. */
export async function POST(req: Request) {
  try {
    if (!process.env.DATABASE_URL) return NextResponse.json(NO_QUESTIONS, noStore);
    await ensureAccountTables();

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const op = String(body?.op ?? '');
    const key = typeof body?.username === 'string' ? body.username.trim().toLowerCase() : '';
    if (!key || key.length > 80) return fail('Enter a valid username');
    // security questions are part of sign-ups; with sign-ups off, the admin resets passwords
    if (!(await signupsEnabled())) {
      if (op === 'questions') return NextResponse.json(NO_QUESTIONS, noStore);
      return fail('Password reset is turned off. Ask the admin.', 403);
    }
    const ip = clientIp(req);

    // the admin account is managed in Vercel, never here
    const row = findEnvAdmin(key)
      ? null
      : (await q<UserRow>`SELECT * FROM gallery_users WHERE username = ${key}`)[0] ?? null;
    const answers = row
      ? await q<{ question: string; salt: string; hash: string }>`
          SELECT question, salt, hash FROM security_answers WHERE user_id = ${row.id} ORDER BY slot`
      : [];

    /* step 1: which questions? Names that don't exist, or have none set, get three believable ones,
       so this page can't be used to find out who has an account. */
    if (op === 'questions') {
      const quota = await takeRateLimit('forgot-questions', ip, 20, 15 * 60);
      if (!quota.allowed) return limited(quota.retryAfter);
      if (!row || answers.length !== 3) return NextResponse.json({ questions: decoyQuestions(key) }, noStore);
      return NextResponse.json({ questions: answers.map(a => a.question) }, noStore);
    }

    /* step 2: answers + new password */
    if (op === 'reset') {
      const [byUser] = await q<{ n: number }>`
        SELECT count(*)::int AS n FROM reset_attempts
         WHERE username = ${key} AND NOT ok AND at > now() - make_interval(mins => ${RESET_LOCK_MIN}::int)`;
      const [byIp] = await q<{ n: number }>`
        SELECT count(*)::int AS n FROM reset_attempts
         WHERE ip = ${ip} AND NOT ok AND at > now() - make_interval(mins => ${RESET_LOCK_MIN}::int)`;
      if ((byUser?.n ?? 0) >= RESET_MAX_FAILS || (byIp?.n ?? 0) >= RESET_MAX_FAILS * 4) {
        return fail('Too many wrong answers. Try again in an hour, or ask the admin.', 429);
      }

      // counted before checking, so parallel guesses can't share one try
      const [perUser, perIp] = [
        await takeRateLimit('reset-user', key, RESET_MAX_FAILS, RESET_LOCK_MIN * 60),
        await takeRateLimit('reset-ip', ip, RESET_MAX_FAILS * 4, RESET_LOCK_MIN * 60)
      ];
      if (!perUser.allowed || !perIp.allowed) return fail('Too many tries. Try again in an hour, or ask the admin.', 429);

      const rawAnswers = body?.answers;
      if (!Array.isArray(rawAnswers) || rawAnswers.length !== 3 ||
          !rawAnswers.every(a => typeof a === 'string' && a.length <= 100)) {
        return fail('Enter all three answers (up to 100 characters each)');
      }
      if (typeof body?.password !== 'string' || body.password.length > 200) {
        return fail('Enter a valid new password');
      }
      const given = rawAnswers.map(a => normAnswer(a));
      const next = body.password;

      // always check all three, so the time taken gives nothing away
      const checks = await Promise.all(
        [0, 1, 2].map(i => checkPassword(given[i] ?? '', answers[i]?.salt ?? '', answers[i]?.hash ?? ''))
      );
      const right = !!row && answers.length === 3 && checks.every(Boolean);

      if (!right) {
        await q`INSERT INTO reset_attempts (username, ip, ok) VALUES (${key}, ${ip}, false)`;
        await logEvent({ actor: key, action: 'password_reset_failed', ip });
        const left = RESET_MAX_FAILS - (byUser?.n ?? 0) - 1;
        return fail(left > 0
          ? `Those answers don't match. ${left} ${left === 1 ? 'try' : 'tries'} left. Never set security questions? Ask the admin to reset your password.`
          : 'Those answers don’t match. Try again in an hour, or ask the admin.', 403);
      }

      const problem = passwordProblem(next, row.username);
      if (problem) return fail(problem);

      const live = await settle(row);
      if (!live) return fail('This account has expired', 403);
      if (live.status !== 'active') return fail('This account is suspended', 403);

      const { salt, hash } = await hashPassword(next);
      await q`
        UPDATE gallery_users
           SET salt = ${salt}, hash = ${hash}, password_set_at = now(), session_version = session_version + 1
         WHERE id = ${live.id}`;
      await q`INSERT INTO reset_attempts (username, ip, ok) VALUES (${key}, ${ip}, true)`;
      await logEvent({ actor: live.username, action: 'password_reset_self', ip });
      return NextResponse.json({ ok: true }, noStore);
    }

    return fail('Unknown operation');
  } catch (e) {
    console.error('[forgot]', e);
    return fail('Something went wrong, try again', 500);
  }
}