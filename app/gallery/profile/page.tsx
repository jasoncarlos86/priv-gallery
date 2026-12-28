'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { KeyRound, ShieldQuestion, MonitorSmartphone, Route, SunMoon, ShieldCheck, Eye } from 'lucide-react';
import Rail from '../../components/Rail';
import { useStep } from '../../components/useStep';
import { ThemePicker } from '../../components/ThemeSwitch';
import './profile.css';
import { SecurityFields, emptyQA, qaItems, qaProblem, QUESTIONS, CUSTOM, type QAState } from '../SecurityFields';

type Acc = {
  role: 'user' | 'admin';
  username: string;
  createdAt?: string | null;
  expiresAt?: string | null;
  restricted?: boolean;
  passwordSetAt?: string | null;
  sqSetAt?: string | null;
  questions?: string[];
  signups?: boolean;
  /** The server wants the current password before any change. */
  needsCurrent?: boolean;
};

const day = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

async function post(body: Record<string, unknown>) {
  const r = await fetch('/api/account', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as { error?: string }).error || `Could not save (${r.status})`);
  return d;
}

export default function ProfilePage() {
  const [acc, setAcc] = useState<Acc | null>(null);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/account', { cache: 'no-store' });
      if (r.status === 401) { window.location.href = '/login'; return; }
      setAcc(await r.json());
    } catch {
      setErr('Could not load your account');
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useStep(acc?.role === 'user' ? 'profile' : null);

  return (
    <div className="with-rail">
    <Rail spot="profile" onTour={() => { window.location.href = '/gallery?tour=1'; }} />
    <main className="you">
      <header className="you-head">
        <span className="profile-face">{(acc?.username?.[0] ?? '').toUpperCase()}</span>
        <div>
          <h1>{acc?.username ?? 'Your account'}</h1>
          {acc?.role === 'user' && <p className="muted">
            Member since {day(acc.createdAt)}
            {acc.expiresAt ? ` · access until ${day(acc.expiresAt)}` : ''}
            {acc.restricted ? ' · can look, not save' : ''}
          </p>}
          {acc?.role === 'admin' && <p className="muted">You run this gallery</p>}
        </div>
      </header>

      {err && <p className="gm-err">{err}</p>}
      {!acc ? <p className="muted">Loading…</p> : acc.role === 'admin' ? (
        <div className="you-grid">
          <section className="you-card">
            <h2><ShieldCheck size={21} /> Admin password</h2>
            <p className="muted">It lives in Vercel, in the <code>USERS</code> value, so it can’t be changed or stolen from here. Changing it there signs out every admin session.</p>
            <div><Link className="btn" href="/admin">Open admin</Link></div>
          </section>
          <Look />
        </div>
      ) : (
        <div className="you-grid">
          <PasswordCard acc={acc} onDone={load} />
          {acc.signups && <QuestionsCard acc={acc} onDone={load} />}

          <section className="you-card">
            <h2><MonitorSmartphone size={21} /> Other devices</h2>
            <p className="muted">Signed in on a phone or computer you don’t use any more? This signs out all of them except this one.</p>
            <SignOutOthers />
          </section>
          <section className="you-card">
            <h2><Eye size={21} /> What the admin can see</h2>
            <p className="muted">When you visit and from which device, the boards and pictures you open and for how long, and what you search for. It is deleted after 90 days. The names of your own collections and private boards are not recorded with your visits.</p>
          </section>
          <Look />
        </div>
      )}
    </main>
    </div>
  );
}

/** Light, dark or automatic, and the way back to the tour. */
function Look() {
  return (
    <>
      <section className="you-card">
        <h2><SunMoon size={21} /> Light table or darkroom</h2>
        <p className="muted">Auto follows your device.</p>
        <div><ThemePicker /></div>
      </section>
      <section className="you-card">
        <h2><Route size={21} /> The tour</h2>
        <p className="muted">Two minutes, and you get to try things.</p>
        <div><a className="btn" href="/gallery?tour=1">Show me around again</a></div>
      </section>
    </>
  );
}

function PasswordCard({ acc, onDone }: { acc: Acc; onDone: () => void }) {
  const [cur, setCur] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const needsCurrent = acc.needsCurrent ?? !!acc.passwordSetAt;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setErr(''); setOk('');
    if (pw.length < 8) return setErr('Use at least 8 characters');
    if (pw !== pw2) return setErr('The two new passwords are different');
    setBusy(true);
    try {
      await post({ op: 'password', current: cur, next: pw });
      setCur(''); setPw(''); setPw2('');
      setOk('Password changed. Your other devices have been signed out.');
      onDone();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="you-card" onSubmit={save}>
      <h2><KeyRound size={21} /> Password</h2>
      <span className="muted">
        {acc.passwordSetAt ? `You set your own password on ${day(acc.passwordSetAt)}.` : 'You’re still using the password you were given.'}
      </span>
      {needsCurrent && (
        <label className="field">
          <span>Current password</span>
          <input type="password" value={cur} onChange={e => setCur(e.target.value)} autoComplete="current-password" disabled={busy} />
        </label>
      )}
      <label className="field">
        <span>New password</span>
        <input type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password" disabled={busy} />
      </label>
      <label className="field">
        <span>Type it again</span>
        <input type="password" value={pw2} onChange={e => setPw2(e.target.value)} autoComplete="new-password" disabled={busy} />
      </label>
      {err && <p className="gm-err" style={{ margin: 0 }}>{err}</p>}
      {ok && <p className="okmsg" style={{ margin: 0 }}>{ok}</p>}
      <div><button className="btn btn-primary" disabled={busy || !pw || (needsCurrent && !cur)}>{busy ? 'Saving…' : 'Change password'}</button></div>
    </form>
  );
}

function QuestionsCard({ acc, onDone }: { acc: Acc; onDone: () => void }) {
  const [editing, setEditing] = useState(!acc.sqSetAt);
  const [qa, setQa] = useState<QAState>(() => {
    // start from the questions already chosen (answers are never shown — they're stored hashed)
    if (!acc.questions?.length) return emptyQA();
    return acc.questions.map(qn => QUESTIONS.includes(qn)
      ? { choice: qn, custom: '', answer: '' }
      : { choice: CUSTOM, custom: qn, answer: '' });
  });
  const [cur, setCur] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const needsCurrent = acc.needsCurrent ?? !!acc.passwordSetAt;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setErr(''); setOk('');
    const p = qaProblem(qa);
    if (p) return setErr(p);
    setBusy(true);
    try {
      await post({ op: 'questions', current: cur, items: qaItems(qa) });
      setCur('');
      setQa(q0 => q0.map(x => ({ ...x, answer: '' })));
      setOk('Saved. If you forget your password, use “Forgot password?” on the sign-in page.');
      setEditing(false);
      onDone();
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="you-card" onSubmit={save}>
      <h2><ShieldQuestion size={21} /> Security questions</h2>
      {acc.sqSetAt && !editing ? (
        <>
          <span className="muted">Set on {day(acc.sqSetAt)}. Your answers are stored so that nobody can read them — not even the admin.</span>
          <ol style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4, fontSize: 15 }}>
            {acc.questions?.map(qn => <li key={qn}>{qn}</li>)}
          </ol>
          {ok && <p className="okmsg" style={{ margin: 0 }}>{ok}</p>}
          <div><button type="button" className="btn" onClick={() => { setEditing(true); setOk(''); }}>Change questions or answers</button></div>
        </>
      ) : (
        <>
          <span className="muted">If you forget your password, answering these lets you choose a new one yourself.</span>
          <SecurityFields value={qa} onChange={setQa} disabled={busy} />
          {needsCurrent && (
            <label className="field">
              <span>Your current password</span>
              <input type="password" value={cur} onChange={e => setCur(e.target.value)} autoComplete="current-password" disabled={busy} />
            </label>
          )}
          {err && <p className="gm-err" style={{ margin: 0 }}>{err}</p>}
          <div style={{ display: 'flex', gap: 8 }}>
            {acc.sqSetAt && <button type="button" className="btn" onClick={() => setEditing(false)} disabled={busy}>Cancel</button>}
            <button className="btn btn-primary" disabled={busy || (needsCurrent && !cur)}>{busy ? 'Saving…' : 'Save questions'}</button>
          </div>
        </>
      )}
    </form>
  );
}

function SignOutOthers() {
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  return (
    <div>
      <button
        className="btn"
        disabled={state === 'busy'}
        onClick={async () => {
          setState('busy');
          try { await post({ op: 'signout_others' }); setState('done'); } catch { setState('idle'); }
        }}
      >
        {state === 'done' ? 'Done — other devices are signed out' : state === 'busy' ? 'Signing out…' : 'Sign out everywhere else'}
      </button>
    </div>
  );
}