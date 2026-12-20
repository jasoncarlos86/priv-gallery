'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import '../gallery/account.css';

const input: React.CSSProperties = {
  padding: '10px 12px', borderRadius: 9, border: '1px solid #444', background: '#1b1b1b',
  color: '#eee', font: '14px system-ui', width: '100%', boxSizing: 'border-box'
};
const btnDark: React.CSSProperties = {
  padding: '11px', borderRadius: 10, border: '1px solid #444', background: '#2a2a2a',
  color: '#eee', font: '600 14px system-ui', cursor: 'pointer'
};
const btnBlue: React.CSSProperties = { ...btnDark, border: 0, background: '#1f6feb', color: '#fff' };
const link: React.CSSProperties = {
  background: 'none', border: 0, padding: 0, color: '#8ab4f8', font: '13px system-ui', cursor: 'pointer', justifySelf: 'start'
};
const note: React.CSSProperties = { margin: 0, padding: '9px 11px', borderRadius: 8, fontSize: 13 };
const good = { ...note, background: '#2ea04320', border: '1px solid #2ea04355', color: '#7ee787' };
const warn = { ...note, background: '#d2992220', border: '1px solid #d2992255', color: '#e3b341' };
const bad: React.CSSProperties = { color: '#ff7b72', fontSize: 13, margin: 0 };

const CSS = `
.lg-wrap { position: relative; z-index: 1; width: 100%; display: grid; gap: 14px; }
.lg-wrap.two { max-width: 780px; grid-template-columns: 1fr 1fr; align-items: stretch; }
.lg-wrap.one { max-width: 360px; }
.lg-card {
  display: grid; gap: 10px; align-content: start; padding: 24px 22px; border-radius: 18px;
  background: rgba(20,20,20,.88); border: 1px solid #ffffff1f;
  backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px); box-shadow: 0 20px 60px #000a;
}
.lg-card h1 { font-size: 20px; margin: 0 0 2px; }
.lg-card .sub { margin: 0 0 6px; font-size: 13px; color: #aaa; }
.lg-card.join {
  border-color: #1f6feb99;
  background: linear-gradient(180deg, rgba(31,111,235,.22), rgba(20,20,20,.92) 50%);
}
.lg-tabs { display: none; grid-column: 1 / -1; padding: 4px; border-radius: 12px; background: rgba(20,20,20,.88); border: 1px solid #ffffff1f; }
.lg-tabs button {
  flex: 1; padding: 10px; border: 0; border-radius: 9px; background: transparent; color: #bbb;
  font: 600 14px system-ui; cursor: pointer;
}
.lg-tabs button[aria-pressed="true"] { background: #2a2a2a; color: #fff; }
.lg-tabs button.join[aria-pressed="true"] { background: #1f6feb; }
.lg-tabs button.join:not([aria-pressed="true"]) { color: #8ab4f8; }
.lg-mobile-only { display: none; }
.lg-check { display: flex; gap: 9px; align-items: flex-start; font-size: 13px; color: #ddd; cursor: pointer; margin: 2px 0; }
.lg-check input { margin-top: 2px; width: 16px; height: 16px; }
@media (max-width: 760px) {
  .lg-wrap.two { grid-template-columns: 1fr; max-width: 420px; }
  .lg-tabs { display: flex; }
  .lg-wrap.two > .lg-card { display: none; }
  .lg-wrap.two > .lg-card.show { display: grid; }
  .lg-mobile-only { display: block; }
}
`;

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
  if (!cols.length) return null;
  return (
    <div style={{ position: 'fixed', inset: 0, overflow: 'hidden' }} aria-hidden>
      <div className="wl-cols">
        {cols.map((list, i) => (
          <div key={i} className={`wl-col${i % 2 === 0 ? ' down' : ''}`} style={{ animationDuration: `${40 + (i % 4) * 6 + Math.floor(i / 4) * 4}s` }}>
            {[...list, ...list].map((src, j) => <img key={j} src={src} alt="" draggable={false} loading="lazy" />)}
          </div>
        ))}
      </div>
      <div className="wl-shade" />
    </div>
  );
}

/* ---------- sign in (and forgot password) ---------- */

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
  const [questions, setQuestions] = useState<string[] | null>(null);
  const [noQuestions, setNoQuestions] = useState(false);
  const [answers, setAnswers] = useState(['', '', '']);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');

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
      if (res.ok) { router.replace(next.startsWith('/') ? next : '/gallery'); return; }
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

  if (mode === 'forgot') {
    return (
      <form className={`lg-card${show ? ' show' : ''}`} onSubmit={questions ? reset : findQuestions}>
        <h1>Forgot your password?</h1>
        {!questions ? (
          <>
            <p className="sub">Enter your username. If you set security questions, you can choose a new password here.</p>
            <input value={username} onChange={e => { setUsername(e.target.value); setNoQuestions(false); }} placeholder="Username" autoComplete="username" autoFocus required style={input} />
            {noQuestions && <p style={warn}>There are no security questions for this account. Ask the admin to reset your password.</p>}
            <button type="submit" disabled={busy || !username.trim()} style={btnDark}>{busy ? 'Checking…' : 'Continue'}</button>
          </>
        ) : (
          <>
            {questions.map((qn, i) => (
              <label key={i} style={{ display: 'grid', gap: 5, fontSize: 13, color: '#ccc' }}>
                {qn}
                <input value={answers[i]} onChange={e => setAnswers(a => a.map((x, j) => (j === i ? e.target.value : x)))} autoComplete="off" spellCheck={false} autoFocus={i === 0} style={input} />
              </label>
            ))}
            <input type="password" value={pw} onChange={e => setPw(e.target.value)} placeholder="New password" autoComplete="new-password" style={input} />
            <input type="password" value={pw2} onChange={e => setPw2(e.target.value)} placeholder="New password again" autoComplete="new-password" style={input} />
            <button type="submit" disabled={busy} style={btnDark}>{busy ? 'Checking…' : 'Set new password'}</button>
          </>
        )}
        {err && <p style={bad}>{err}</p>}
        <button type="button" onClick={() => back()} style={link}>← Back to sign in</button>
      </form>
    );
  }

  return (
    <form className={`lg-card${show ? ' show' : ''}`} onSubmit={submit}>
      <h1>Welcome back</h1>
      <p className="sub">Sign in to your gallery.</p>
      {ended && <p style={warn}>Your access has ended. Contact the admin if you think this is a mistake.</p>}
      {msg && <p style={good}>{msg}</p>}
      <input name="username" placeholder="Username" autoComplete="username" required value={username} onChange={e => setUsername(e.target.value)} style={input} />
      <input name="password" type="password" placeholder="Password" autoComplete="current-password" required style={input} />
      <button type="submit" disabled={busy} style={btnDark}>{busy ? 'Checking…' : 'Sign in'}</button>
      {err && <p style={bad}>{err}</p>}
      {signups && (
        <>
          <button type="button" onClick={() => { setMode('forgot'); setErr(''); setMsg(''); }} style={link}>Forgot password?</button>
          <div className="lg-mobile-only" style={{ marginTop: 6 }}>
            <button type="button" onClick={onJoin} style={{ ...btnBlue, width: '100%' }}>New here? Create an account</button>
          </div>
        </>
      )}
    </form>
  );
}

/* ---------- create account ---------- */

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
    <form className={`lg-card join${show ? ' show' : ''}`} onSubmit={submit}>
      <h1>New here?</h1>
      <p className="sub">Create an account — it only takes a moment. The admin approves new accounts.</p>
      <input value={username} onChange={e => setUsername(e.target.value)} placeholder="Choose a username" autoComplete="username" required style={input} />
      <input type="password" value={pw} onChange={e => setPw(e.target.value)} placeholder="Password (8+ characters)" autoComplete="new-password" required style={input} />
      <input type="password" value={pw2} onChange={e => setPw2(e.target.value)} placeholder="Confirm password" autoComplete="new-password" required style={input} />
      <label className="lg-check">
        <input type="checkbox" checked={adult} onChange={e => setAdult(e.target.checked)} required />
        <span>I confirm I am 18 years of age or older.</span>
      </label>
      {/* only bots fill this in */}
      <input value={trap} onChange={e => setTrap(e.target.value)} name="website" tabIndex={-1} autoComplete="off" aria-hidden
        style={{ position: 'absolute', left: -9999, width: 1, height: 1, opacity: 0 }} />
      <button type="submit" disabled={busy || !adult} style={{ ...btnBlue, opacity: busy || !adult ? 0.6 : 1 }}>
        {busy ? 'Creating…' : 'Create account'}
      </button>
      {err && <p style={bad}>{err}</p>}
    </form>
  );
}

/* ---------- page ---------- */

function Panels({ signups }: { signups: boolean }) {
  const [tab, setTab] = useState<'in' | 'join'>('in');
  const [info, setInfo] = useState('');

  if (!signups) {
    return (
      <div className="lg-wrap one">
        <SignIn signups={false} info="" onJoin={() => {}} show />
      </div>
    );
  }

  return (
    <div className="lg-wrap two">
      <div className="lg-tabs" role="tablist">
        <button aria-pressed={tab === 'in'} onClick={() => setTab('in')}>Sign in</button>
        <button className="join" aria-pressed={tab === 'join'} onClick={() => setTab('join')}>Create account</button>
      </div>
      <SignIn signups info={info} onJoin={() => setTab('join')} show={tab === 'in'} />
      <Join show={tab === 'join'} onSent={m => { setInfo(m); setTab('in'); }} />
    </div>
  );
}

export default function LoginPage() {
  const [cfg, setCfg] = useState<{ signups: boolean; photos: string[] }>({ signups: false, photos: [] });

  useEffect(() => {
    fetch('/api/auth/config', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((d: { signups?: boolean; photos?: string[] } | null) => {
        if (d) setCfg({ signups: !!d.signups, photos: d.photos ?? [] });
      })
      .catch(() => {});
  }, []);

  return (
    <main
      style={{
        minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 16,
        background: cfg.photos.length ? '#0b0b0b' : '#111', color: '#eee', fontFamily: 'system-ui'
      }}
    >
      <style>{CSS}</style>
      <Backdrop photos={cfg.photos} />
      <Suspense fallback={null}>
        <Panels signups={cfg.signups} />
      </Suspense>
    </main>
  );
}