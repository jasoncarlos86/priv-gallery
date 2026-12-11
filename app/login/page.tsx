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

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get('next') || '/gallery';
  const ended = params.get('ended') === '1';

  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setErr('');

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

  return (
    <form onSubmit={submit} style={{ width: 300, display: 'grid', gap: 10 }}>
      <h1 style={{ fontSize: 18, margin: '0 0 6px' }}>Sign in</h1>

      {ended && (
        <p style={{
          margin: '0 0 4px', padding: '9px 11px', borderRadius: 8, fontSize: 13,
          background: '#d2992220', border: '1px solid #d2992255', color: '#e3b341'
        }}>
          Your access has ended. Contact the admin if you think this is a mistake.
        </p>
      )}

      <input name="username" placeholder="Username" autoComplete="username" required style={inputStyle} />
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