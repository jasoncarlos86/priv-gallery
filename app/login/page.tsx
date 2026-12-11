'use client';
import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

export default function Login() {
  const router = useRouter();
  const next = useSearchParams().get('next') || '/gallery';
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true); setErr('');
    const fd = new FormData(e.currentTarget);
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: fd.get('username'), password: fd.get('password') })
    });
    setBusy(false);
    if (res.ok) router.replace(next);
    else setErr((await res.json().catch(() => ({}))).error || 'Sign in failed');
  }

  return (
    <main style={{ minHeight:'100dvh', display:'grid', placeItems:'center',
                   background:'#111', color:'#eee', fontFamily:'system-ui' }}>
      <form onSubmit={submit} style={{ width:300, display:'grid', gap:10 }}>
        <h1 style={{ fontSize:18, margin:'0 0 6px' }}>Sign in</h1>
        <input name="username" placeholder="Username" autoComplete="username" required style={input} />
        <input name="password" type="password" placeholder="Password"
               autoComplete="current-password" required style={input} />
        <button disabled={busy} style={{ ...input, cursor:'pointer', background:'#2f2f2f' }}>
          {busy ? 'Checking…' : 'Enter'}
        </button>
        {err && <p style={{ color:'#ff7b72', fontSize:13, margin:0 }}>{err}</p>}
      </form>
    </main>
  );
}

const input: React.CSSProperties = {
  padding:'9px 11px', borderRadius:8, border:'1px solid #444',
  background:'#1b1b1b', color:'#eee', font:'14px system-ui'
};