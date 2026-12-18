'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, KeyRound, ShieldQuestion, MonitorSmartphone, Compass } from 'lucide-react';
import '../../features.css';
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

const card: React.CSSProperties = {
  border: '1px solid #ffffff1a', borderRadius: 14, background: '#151515', padding: 16, display: 'grid', gap: 10
};
const head: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, margin: 0, fontSize: 16 };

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

  return (
    <main className="wrap" style={{ maxWidth: 640 }}>
      <div className="top">
        <Link href="/gallery" className="btn btn-ic"><ArrowLeft size={15} /> Gallery</Link>
        <h1 style={{ marginLeft: 6 }}>Your account</h1>
      </div>

      {err && <p className="gm-err">{err}</p>}
      {!acc ? <p className="muted">Loading…</p> : acc.role === 'admin' ? (
        <div style={card}>
          <p style={{ margin: 0 }}>
            You’re signed in as the admin <b>{acc.username}</b>. The admin password lives in the Vercel settings
            (the <code>USERS</code> value), so it isn’t changed here.
          </p>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 14 }}>
          <div style={card}>
            <h2 style={head}>{acc.username}</h2>
            <span className="muted">
              Member since {day(acc.createdAt)}
              {acc.expiresAt ? ` · access until ${day(acc.expiresAt)}` : ''}
              {acc.restricted ? ' · view-only' : ''}
            </span>
          </div>

          <PasswordCard acc={acc} onDone={load} />
          {acc.signups && <QuestionsCard acc={acc} onDone={load} />}

          <div style={card}>
            <h2 style={head}><MonitorSmartphone size={17} /> Other devices</h2>
            <span className="muted">Signed in somewhere you don’t use any more? This signs out every other device. This one stays signed in.</span>
            <SignOutOthers />
          </div>

          <div style={card}>
            <h2 style={head}><Compass size={17} /> The tour</h2>
            <span className="muted">See the one-minute introduction to the gallery again.</span>
            <div>
              <button
                className="btn"
                onClick={() => { try { localStorage.removeItem('g.tour.v1'); } catch {} window.location.href = '/gallery'; }}
              >
                Show the tour again
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

function PasswordCard({ acc, onDone }: { acc: Acc; onDone: () => void }) {
  const [cur, setCur] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const needsCurrent = !!acc.passwordSetAt;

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
    <form style={card} onSubmit={save}>
      <h2 style={head}><KeyRound size={17} /> Password</h2>
      <span className="muted">
        {acc.passwordSetAt ? `You set your own password on ${day(acc.passwordSetAt)}.` : 'You’re still using the password you were given.'}
      </span>
      {needsCurrent && (
        <div className="field" style={{ margin: 0 }}>
          <label>Current password</label>
          <input type="password" value={cur} onChange={e => setCur(e.target.value)} autoComplete="current-password" disabled={busy} />
        </div>
      )}
      <div className="field" style={{ margin: 0 }}>
        <label>New password</label>
        <input type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password" disabled={busy} />
      </div>
      <div className="field" style={{ margin: 0 }}>
        <label>Type it again</label>
        <input type="password" value={pw2} onChange={e => setPw2(e.target.value)} autoComplete="new-password" disabled={busy} />
      </div>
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
  const needsCurrent = !!acc.passwordSetAt;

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
    <form style={card} onSubmit={save}>
      <h2 style={head}><ShieldQuestion size={17} /> Security questions</h2>
      {acc.sqSetAt && !editing ? (
        <>
          <span className="muted">Set on {day(acc.sqSetAt)}. Your answers are stored so that nobody can read them — not even the admin.</span>
          <ol style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4, fontSize: 14 }}>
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
            <div className="field" style={{ margin: 0 }}>
              <label>Your current password</label>
              <input type="password" value={cur} onChange={e => setCur(e.target.value)} autoComplete="current-password" disabled={busy} />
            </div>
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