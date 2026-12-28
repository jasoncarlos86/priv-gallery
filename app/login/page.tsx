'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { noteArrival } from '../components/useStep';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, Eye, EyeOff } from 'lucide-react';
import Mark from '../components/Mark';
import ThemeSwitch from '../components/ThemeSwitch';
import { safeNext } from '@/lib/safe-next';
import '../gallery/account.css';
import './login.css';

async function call(url: string, body: Record<string, unknown>) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as { error?: string }).error || 'Something went wrong');
  return d as { none?: boolean; questions?: string[]; ok?: boolean; guest?: boolean };
}

/** The pictures the admin picked for this page, moving in columns. */
function Backdrop({ photos }: { photos: string[] }) {
  const cols = useMemo(() => {
    if (!photos.length) return [];
    let pool = photos;
    while (pool.length < 64) pool = [...pool, ...photos];
    const out: string[][] = Array.from({ length: 8 }, () => []);
    pool.forEach((p, i) => out[i % 8].push(p));
    return out;
  }, [photos]);
  if (!cols.length) {
    // no pictures chosen yet: blank prints on the table
    return <div className="lg-backdrop blank" aria-hidden>{Array.from({ length: 18 }, (_, i) => <i key={i} />)}</div>;
  }
  return (
    <div className="lg-backdrop" aria-hidden>
      <div className="wl-cols">
        {cols.map((list, i) => (
          // the one value that differs per column, so it stays inline
          <div key={i} className={`wl-col${i % 2 === 0 ? ' down' : ''}`} style={{ animationDuration: `${40 + (i % 4) * 6 + Math.floor(i / 4) * 4}s` }}>
            {[...list, ...list].map((src, j) => <img key={j} src={src} alt="" draggable={false} loading="lazy" />)}
          </div>
        ))}
      </div>
      <div className="wl-shade" />
    </div>
  );
}

/* ---------- sign in (and forgot password) — the glass side ---------- */

function SignIn({ signups, info, onJoin, show }: { signups: boolean; info: string; onJoin: () => void; show: boolean }) {
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get('next') || '/gallery';
  const ended = params.get('ended') === '1';

  const [mode, setMode] = useState<'login' | 'forgot'>('login');
  const [username, setUsername] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [peek, setPeek] = useState(false);
  const [questions, setQuestions] = useState<string[] | null>(null);
  const [noQuestions, setNoQuestions] = useState(false);
  const [answers, setAnswers] = useState(['', '', '']);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');

  useEffect(noteArrival, []);
  useEffect(() => { if (info) { setMsg(info); setMode('login'); } }, [info]);

  function back(message = '') {
    setMode('login'); setErr(''); setMsg(message);
    setQuestions(null); setNoQuestions(false); setAnswers(['', '', '']); setPw(''); setPw2('');
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true); setErr(''); setMsg('');
    const fd = new FormData(e.currentTarget);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: String(fd.get('username') || ''), password: String(fd.get('password') || '') })
      });
      if (res.ok) { router.replace(safeNext(next, window.location.origin)); return; }
      const d = await res.json().catch(() => ({} as { error?: string }));
      setErr(d.error || 'Sign in failed');
    } catch {
      setErr('Network error');
    } finally {
      setBusy(false);
    }
  }

  async function findQuestions(e: React.FormEvent) {
    e.preventDefault();
    if (!username.trim()) return;
    setBusy(true); setErr(''); setNoQuestions(false);
    try {
      const d = await call('/api/auth/forgot', { op: 'questions', username });
      if (d.none || !d.questions?.length) setNoQuestions(true);
      else setQuestions(d.questions);
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function reset(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    if (answers.some(a => !a.trim())) return setErr('Answer all three questions');
    if (pw.length < 8) return setErr('Use at least 8 characters for the new password');
    if (pw !== pw2) return setErr('The two passwords are different');
    setBusy(true);
    try {
      await call('/api/auth/forgot', { op: 'reset', username, answers, password: pw });
      back('Your password has been changed. Sign in with the new one.');
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const cls = `lg-side glass${show ? ' show' : ''}`;

  if (mode === 'forgot') {
    return (
      <form className={cls} onSubmit={questions ? reset : findQuestions}>
        <h1>Forgot your password?</h1>
        {!questions ? (
          <>
            <p className="sub">Type your username, then answer your three security questions.</p>
            <input className="lg-input" value={username} onChange={e => { setUsername(e.target.value); setNoQuestions(false); }} placeholder="Username" aria-label="Username" autoComplete="username" autoFocus required />
            {noQuestions && <p className="lg-note warn">There are no security questions for this account. Ask the admin to reset your password.</p>}
            <button type="submit" className="lg-btn" disabled={busy || !username.trim()}>{busy ? 'Checking…' : 'Continue'}</button>
          </>
        ) : (
          <>
            {questions.map((qn, i) => (
              <label key={i} className="lg-label">
                {qn}
                <input className="lg-input" value={answers[i]} onChange={e => setAnswers(a => a.map((x, j) => (j === i ? e.target.value : x)))} autoComplete="off" spellCheck={false} autoFocus={i === 0} />
              </label>
            ))}
            <input className="lg-input" type="password" value={pw} onChange={e => setPw(e.target.value)} placeholder="New password" aria-label="New password" autoComplete="new-password" />
            <input className="lg-input" type="password" value={pw2} onChange={e => setPw2(e.target.value)} placeholder="New password again" aria-label="New password again" autoComplete="new-password" />
            <button type="submit" className="lg-btn" disabled={busy}>{busy ? 'Checking…' : 'Set new password'}</button>
          </>
        )}
        {err && <p className="lg-err" role="alert">{err}</p>}
        <button type="button" className="lg-link" onClick={() => back()}>← Back to sign in</button>
      </form>
    );
  }

  return (
    <form className={cls} onSubmit={submit}>
      <Mark size={46} />
      <h1>Welcome back</h1>
      <p className="sub">Your pictures are right where you left them.</p>
      {ended && <p className="lg-note warn">Your access has ended. Contact the admin if you think this is a mistake.</p>}
      {msg && <p className="lg-note good">{msg}</p>}
      <input className="lg-input" name="username" placeholder="Username" aria-label="Username" autoComplete="username" required value={username} onChange={e => setUsername(e.target.value)} />
      <span className="lg-pass">
        <input className="lg-input" name="password" type={peek ? 'text' : 'password'} placeholder="Password" aria-label="Password" autoComplete="current-password" required />
        <button type="button" className="icon-btn" onClick={() => setPeek(x => !x)} aria-label={peek ? 'Hide password' : 'Show password'} aria-pressed={undefined}>{peek ? <EyeOff size={20} /> : <Eye size={20} />}</button>
      </span>
      <button type="submit" className="lg-btn" disabled={busy}>{busy ? 'Checking…' : 'Sign in'}</button>
      {err && <p className="lg-err" role="alert">{err}</p>}
      {signups && (
        <>
          <button type="button" className="lg-link" onClick={() => { setMode('forgot'); setErr(''); setMsg(''); }}>Forgot password?</button>
          <div className="lg-mobile-only">
            <button type="button" className="lg-btn blue full" onClick={onJoin}>New here? Create an account</button>
          </div>
        </>
      )}
    </form>
  );
}

/* ---------- create account — the coloured side ---------- */

function Join({ show, onSent }: { show: boolean; onSent: (message: string) => void }) {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [adult, setAdult] = useState(false);
  const [trap, setTrap] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    if (pw.length < 8) return setErr('Use at least 8 characters for your password');
    if (pw !== pw2) return setErr('The two passwords are different');
    if (!adult) return setErr('Please confirm you are 18 or older');
    setBusy(true);
    try {
      const d = await call('/api/auth/register', { username, password: pw, adult: true, website: trap });
      if (d.guest) { router.replace('/gallery'); return; }
      setUsername(''); setPw(''); setPw2(''); setAdult(false);
      onSent('Thanks! Your account was created. You can sign in once the admin approves it.');
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={`lg-side color${show ? ' show' : ''}`} onSubmit={submit}>
      <h1>New here?</h1>
      <p className="sub">Pick a name and a password. The admin approves new accounts.</p>
      <input className="lg-input" value={username} onChange={e => setUsername(e.target.value)} placeholder="Choose a username" aria-label="Choose a username" autoComplete="username" required />
      <input className="lg-input" type="password" value={pw} onChange={e => setPw(e.target.value)} placeholder="Password (8+ characters)" aria-label="Password, at least 8 characters" autoComplete="new-password" required />
      <input className="lg-input" type="password" value={pw2} onChange={e => setPw2(e.target.value)} placeholder="Confirm password" aria-label="Confirm password" autoComplete="new-password" required />
      <label className="lg-check">
        <input type="checkbox" checked={adult} onChange={e => setAdult(e.target.checked)} required />
        <span>I confirm I am 18 years of age or older.</span>
      </label>
      <input className="lg-trap" value={trap} onChange={e => setTrap(e.target.value)} name="website" tabIndex={-1} autoComplete="off" aria-hidden />
      <button type="submit" className="lg-btn light" disabled={busy || !adult}>{busy ? 'Creating…' : 'Create account'}</button>
      {err && <p className="lg-err" role="alert">{err}</p>}
    </form>
  );
}

/* ---------- page ---------- */

function Panels({ signups }: { signups: boolean }) {
  const [tab, setTab] = useState<'in' | 'join'>('in');
  const [info, setInfo] = useState('');

  if (!signups) {
    return (
      <div className="lg-box one">
        <SignIn signups={false} info="" onJoin={() => {}} show />
      </div>
    );
  }

  return (
    <div className="lg-box">
      <div className="lg-tabs" role="tablist">
        <button aria-pressed={tab === 'in'} onClick={() => setTab('in')}>Sign in</button>
        <button className="join" aria-pressed={tab === 'join'} onClick={() => setTab('join')}>Create account</button>
      </div>
      <SignIn signups info={info} onJoin={() => setTab('join')} show={tab === 'in'} />
      <div className="lg-sep" aria-hidden><span>or</span></div>
      <Join show={tab === 'join'} onSent={m => { setInfo(m); setTab('in'); }} />
    </div>
  );
}

export default function LoginPage() {
  const [cfg, setCfg] = useState<{ signups: boolean; photos: string[]; setup: string[] }>({ signups: false, photos: [], setup: [] });

  useEffect(() => {
    fetch('/api/auth/config', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((d: { signups?: boolean; photos?: string[]; setup?: string[] } | null) => {
        if (d) setCfg({ signups: !!d.signups, photos: d.photos ?? [], setup: d.setup ?? [] });
      })
      .catch(() => {});
  }, []);

  return (
    <main className={`lg-page${cfg.photos.length ? ' has-photos' : ''}`}>
      <Backdrop photos={cfg.photos} />
      <div className="lg-theme"><ThemeSwitch /></div>
      {cfg.setup.length > 0 && (
        <div className="lg-setup" role="alert">
          <AlertTriangle size={22} />
          <div><b>Almost ready.</b> Add {cfg.setup.map((k, i) => <span key={k}>{i > 0 && ', '}<code>{k}</code></span>)} in Vercel, under Settings, Environment Variables. Then redeploy. The readme shows how to make each value.</div>
        </div>
      )}
      <Suspense fallback={null}>
        <Panels signups={cfg.signups} />
      </Suspense>
    </main>
  );
}