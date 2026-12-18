'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import '../gallery/account.css';

const inputStyle: React.CSSProperties = {
  padding: '9px 11px',
  borderRadius: 8,
  border: '1px solid #444',
  background: '#1b1b1b',
  color: '#eee',
  font: '14px system-ui'
};
const linkStyle: React.CSSProperties = {
  background: 'none', border: 0, padding: 0, color: '#8ab4f8', font: '13px system-ui', cursor: 'pointer', justifySelf: 'start'
};
const noteStyle: React.CSSProperties = { margin: '0 0 4px', padding: '9px 11px', borderRadius: 8, fontSize: 13 };
const goodNote = { ...noteStyle, background: '#2ea04320', border: '1px solid #2ea04355', color: '#7ee787' };
const warnNote = { ...noteStyle, background: '#d2992220', border: '1px solid #d2992255', color: '#e3b341' };
const button = { ...inputStyle, cursor: 'pointer', background: '#2f2f2f' };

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

function LoginForm({ signups }: { signups: boolean }) {
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get('next') || '/gallery';
  const ended = params.get('ended') === '1';

  const [mode, setMode] = useState<'login' | 'forgot' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);

  // forgot password
  const [questions, setQuestions] = useState<string[] | null>(null);
  const [noQuestions, setNoQuestions] = useState(false);
  const [answers, setAnswers] = useState(['', '', '']);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');

  // sign up
  const [note, setNote] = useState('');
  const [trap, setTrap] = useState('');

  function toLogin(message = '') {
    setMode('login');
    setErr('');
    setInfo(message);
    setQuestions(null);
    setNoQuestions(false);
    setAnswers(['', '', '']);
    setPw(''); setPw2(''); setNote('');
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true); setErr(''); setInfo('');
    const fd = new FormData(e.currentTarget);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: String(fd.get('username') || ''), password: String(fd.get('password') || '') })
      });
      if (res.ok) {
        router.replace(next.startsWith('/') ? next : '/gallery');
        return;
      }
      const data = await res.json().catch(() => ({} as { error?: string }));
      setErr(data.error || 'Sign in failed');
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
      toLogin('Your password has been changed. Sign in with the new one.');
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function register(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    if (pw.length < 8) return setErr('Use at least 8 characters for your password');
    if (pw !== pw2) return setErr('The two passwords are different');
    setBusy(true);
    try {
      const d = await call('/api/auth/register', { username, password: pw, note, website: trap });
      if (d.guest) { router.replace('/gallery'); return; }
      toLogin('Thanks! Your request was sent. You can sign in once the admin approves it.');
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const back = <button type="button" onClick={() => toLogin()} style={linkStyle}>← Back to sign in</button>;

  if (mode === 'register') {
    return (
      <form onSubmit={register} style={{ display: 'grid', gap: 10 }}>
        <h1 style={{ fontSize: 18, margin: '0 0 6px' }}>Create an account</h1>
        <p style={{ margin: 0, fontSize: 13, color: '#aaa' }}>The admin looks at every request before letting you in.</p>
        <input value={username} onChange={e => setUsername(e.target.value)} placeholder="Choose a username" autoComplete="username" autoFocus required style={inputStyle} />
        <input type="password" value={pw} onChange={e => setPw(e.target.value)} placeholder="Password (8+ characters)" autoComplete="new-password" required style={inputStyle} />
        <input type="password" value={pw2} onChange={e => setPw2(e.target.value)} placeholder="Password again" autoComplete="new-password" required style={inputStyle} />
        <textarea
          value={note}
          onChange={e => setNote(e.target.value.slice(0, 300))}
          placeholder="Who are you, and how do you know the admin? (helps them say yes)"
          rows={3}
          style={{ ...inputStyle, resize: 'vertical' }}
        />
        {/* only bots fill this in */}
        <input
          value={trap}
          onChange={e => setTrap(e.target.value)}
          name="website"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden
          style={{ position: 'absolute', left: -9999, width: 1, height: 1, opacity: 0 }}
        />
        <button type="submit" disabled={busy} style={button}>{busy ? 'Sending…' : 'Ask to join'}</button>
        {err && <p style={{ color: '#ff7b72', fontSize: 13, margin: 0 }}>{err}</p>}
        {back}
      </form>
    );
  }

  if (mode === 'forgot') {
    return (
      <form onSubmit={questions ? reset : findQuestions} style={{ display: 'grid', gap: 10 }}>
        <h1 style={{ fontSize: 18, margin: '0 0 6px' }}>Forgot your password?</h1>
        {!questions && (
          <>
            <p style={{ margin: 0, fontSize: 13, color: '#aaa' }}>
              Enter your username. If you set security questions, you can choose a new password here.
            </p>
            <input
              value={username}
              onChange={e => { setUsername(e.target.value); setNoQuestions(false); }}
              placeholder="Username"
              autoComplete="username"
              autoFocus
              required
              style={inputStyle}
            />
            {noQuestions && <p style={warnNote}>There are no security questions for this account. Ask the admin to reset your password.</p>}
            <button type="submit" disabled={busy || !username.trim()} style={button}>{busy ? 'Checking…' : 'Continue'}</button>
          </>
        )}
        {questions && (
          <>
            {questions.map((qn, i) => (
              <label key={i} style={{ display: 'grid', gap: 5, fontSize: 13, color: '#ccc' }}>
                {qn}
                <input
                  value={answers[i]}
                  onChange={e => setAnswers(a => a.map((x, j) => (j === i ? e.target.value : x)))}
                  autoComplete="off"
                  spellCheck={false}
                  autoFocus={i === 0}
                  style={inputStyle}
                />
              </label>
            ))}
            <input type="password" value={pw} onChange={e => setPw(e.target.value)} placeholder="New password" autoComplete="new-password" style={inputStyle} />
            <input type="password" value={pw2} onChange={e => setPw2(e.target.value)} placeholder="New password again" autoComplete="new-password" style={inputStyle} />
            <button type="submit" disabled={busy} style={button}>{busy ? 'Checking…' : 'Set new password'}</button>
          </>
        )}
        {err && <p style={{ color: '#ff7b72', fontSize: 13, margin: 0 }}>{err}</p>}
        {back}
      </form>
    );
  }

  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 10 }}>
      <h1 style={{ fontSize: 18, margin: '0 0 6px' }}>Sign in</h1>
      {ended && <p style={warnNote}>Your access has ended. Contact the admin if you think this is a mistake.</p>}
      {info && <p style={goodNote}>{info}</p>}

      <input name="username" placeholder="Username" autoComplete="username" required value={username} onChange={e => setUsername(e.target.value)} style={inputStyle} />
      <input name="password" type="password" placeholder="Password" autoComplete="current-password" required style={inputStyle} />
      <button type="submit" disabled={busy} style={button}>{busy ? 'Checking…' : 'Enter'}</button>
      {err && <p style={{ color: '#ff7b72', fontSize: 13, margin: 0 }}>{err}</p>}

      {signups && (
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, marginTop: 2 }}>
          <button type="button" onClick={() => { setMode('forgot'); setErr(''); setInfo(''); }} style={linkStyle}>Forgot password?</button>
          <button type="button" onClick={() => { setMode('register'); setErr(''); setInfo(''); setPw(''); setPw2(''); }} style={linkStyle}>Create account</button>
        </div>
      )}
    </form>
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

  const hasPhotos = cfg.photos.length > 0;

  return (
    <main
      style={{
        minHeight: '100dvh',
        display: 'grid',
        placeItems: 'center',
        background: hasPhotos ? '#0b0b0b' : '#111',
        color: '#eee',
        fontFamily: 'system-ui',
        padding: 16
      }}
    >
      <Backdrop photos={cfg.photos} />
      <div
        className={hasPhotos ? 'wl-card' : undefined}
        style={{ position: 'relative', zIndex: 1, width: hasPhotos ? 'min(360px, calc(100vw - 32px))' : 320 }}
      >
        <Suspense fallback={null}>
          <LoginForm signups={cfg.signups} />
        </Suspense>
      </div>
    </main>
  );
}