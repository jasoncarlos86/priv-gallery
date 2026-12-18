'use client';

import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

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
const noteStyle: React.CSSProperties = {
  margin: '0 0 4px', padding: '9px 11px', borderRadius: 8, fontSize: 13
};

async function forgot(body: Record<string, unknown>) {
  const r = await fetch('/api/auth/forgot', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as { error?: string }).error || 'Something went wrong');
  return d as { none?: boolean; questions?: string[]; ok?: boolean };
}

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get('next') || '/gallery';
  const ended = params.get('ended') === '1';

  const [mode, setMode] = useState<'login' | 'forgot'>('login');
  const [username, setUsername] = useState('');
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);

  // forgot-password steps
  const [questions, setQuestions] = useState<string[] | null>(null);
  const [noQuestions, setNoQuestions] = useState(false);
  const [answers, setAnswers] = useState(['', '', '']);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');

  function toLogin(message = '') {
    setMode('login');
    setErr('');
    setInfo(message);
    setQuestions(null);
    setNoQuestions(false);
    setAnswers(['', '', '']);
    setPw(''); setPw2('');
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    setInfo('');

    const fd = new FormData(e.currentTarget);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: String(fd.get('username') || ''),
          password: String(fd.get('password') || '')
        })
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
      const d = await forgot({ op: 'questions', username });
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
      await forgot({ op: 'reset', username, answers, password: pw });
      toLogin('Your password has been changed. Sign in with the new one.');
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (mode === 'forgot') {
    return (
      <form onSubmit={questions ? reset : findQuestions} style={{ width: 320, display: 'grid', gap: 10 }}>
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
            {noQuestions && (
              <p style={{ ...noteStyle, background: '#d2992220', border: '1px solid #d2992255', color: '#e3b341' }}>
                There are no security questions for this account. Ask the admin to reset your password.
              </p>
            )}
            <button type="submit" disabled={busy || !username.trim()} style={{ ...inputStyle, cursor: 'pointer', background: '#2f2f2f' }}>
              {busy ? 'Checking…' : 'Continue'}
            </button>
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
            <button type="submit" disabled={busy} style={{ ...inputStyle, cursor: 'pointer', background: '#2f2f2f' }}>
              {busy ? 'Checking…' : 'Set new password'}
            </button>
          </>
        )}

        {err && <p style={{ color: '#ff7b72', fontSize: 13, margin: 0 }}>{err}</p>}
        <button type="button" onClick={() => toLogin()} style={linkStyle}>← Back to sign in</button>
      </form>
    );
  }

  return (
    <form onSubmit={submit} style={{ width: 300, display: 'grid', gap: 10 }}>
      <h1 style={{ fontSize: 18, margin: '0 0 6px' }}>Sign in</h1>

      {ended && (
        <p style={{ ...noteStyle, background: '#d2992220', border: '1px solid #d2992255', color: '#e3b341' }}>
          Your access has ended. Contact the admin if you think this is a mistake.
        </p>
      )}
      {info && (
        <p style={{ ...noteStyle, background: '#2ea04320', border: '1px solid #2ea04355', color: '#7ee787' }}>{info}</p>
      )}

      <input
        name="username"
        placeholder="Username"
        autoComplete="username"
        required
        value={username}
        onChange={e => setUsername(e.target.value)}
        style={inputStyle}
      />
      <input
        name="password"
        type="password"
        placeholder="Password"
        autoComplete="current-password"
        required
        style={inputStyle}
      />
      <button type="submit" disabled={busy} style={{ ...inputStyle, cursor: 'pointer', background: '#2f2f2f' }}>
        {busy ? 'Checking…' : 'Enter'}
      </button>
      {err && <p style={{ color: '#ff7b72', fontSize: 13, margin: 0 }}>{err}</p>}
      <button type="button" onClick={() => { setMode('forgot'); setErr(''); setInfo(''); }} style={linkStyle}>
        Forgot password?
      </button>
    </form>
  );
}

export default function LoginPage() {
  return (
    <main
      style={{
        minHeight: '100dvh',
        display: 'grid',
        placeItems: 'center',
        background: '#111',
        color: '#eee',
        fontFamily: 'system-ui'
      }}
    >
      <Suspense fallback={null}>
        <LoginForm />
      </Suspense>
    </main>
  );
}