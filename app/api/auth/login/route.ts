import { NextResponse } from 'next/server';
import { createSession, COOKIE, cookieOptions, type Session } from '../../../../lib/auth';
import { checkPassword } from '../../../../lib/hash';
import { q, ensureSchema } from '../../../../lib/db';
import { findEnvAdmin, settle, type UserRow } from '../../../../lib/users';

export const runtime = 'nodejs';

const bad = () => NextResponse.json({ error: 'Wrong username or password' }, { status: 401 });

async function withSession(s: Session) {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, await createSession(s), cookieOptions);
  return res;
}

export async function POST(req: Request) {
  let username = '';
  let password = '';
  try {
    const b = await req.json();
    username = typeof b?.username === 'string' ? b.username.trim() : '';
    password = typeof b?.password === 'string' ? b.password : '';
  } catch {
    return NextResponse.json({ error: 'bad request' }, { status: 400 });
  }
  if (!username || !password) {
    return NextResponse.json({ error: 'Enter username and password' }, { status: 400 });
  }

  try {
    // 1. the admin, from env
    const admin = findEnvAdmin(username);
    if (admin) {
      if (!(await checkPassword(password, admin.salt, admin.hash))) return bad();
      return withSession({ u: admin.username, r: 'admin' });
    }

    // 2. regular users, from the database
    if (!process.env.DATABASE_URL) { await checkPassword(password, '', ''); return bad(); }
    await ensureSchema();
    const rows = await q<UserRow>`SELECT * FROM gallery_users WHERE username = ${username.toLowerCase()}`;
    const row = rows[0];
    if (!row) { await checkPassword(password, '', ''); return bad(); }
    if (!(await checkPassword(password, row.salt, row.hash))) return bad();

    const live = await settle(row);
    if (!live) return bad(); // expired and deleted
    if (live.status !== 'active') {
      return NextResponse.json({ error: 'This account is suspended' }, { status: 403 });
    }

    await q`UPDATE gallery_users SET last_login = now() WHERE id = ${live.id}`;
    return withSession({ u: live.username, r: 'user', id: live.id, v: live.session_version });
  } catch (e) {
    console.error('[login]', e);
    return NextResponse.json({ error: 'Server error, try again' }, { status: 500 });
  }
}