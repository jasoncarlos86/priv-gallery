'use client';

import { useCallback, useEffect, useState } from 'react';
import { KeyRound, Copy, Check, Power, Inbox } from 'lucide-react';
import { api, when } from './ui';

export default function InboxPanel() {
  const [info, setInfo] = useState<{ on: boolean; createdAt: string | null } | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [key, setKey] = useState('');
  const [copied, setCopied] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const refresh = useCallback(async () => {
    try {
      setInfo(await api<{ on: boolean; createdAt: string | null }>('/api/admin/inbox?key=1'));
      const c = await api<{ total: number }>('/api/admin/inbox?count=1');
      setCount(c.total);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function make() {
    if (info?.on && !window.confirm('Make a new key? The script will stop working until you paste the new one.')) return;
    setBusy(true); setErr('');
    try {
      const d = await api<{ key: string }>('/api/admin/inbox', { method: 'POST', body: JSON.stringify({ op: 'key' }) });
      setKey(d.key);
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function off() {
    if (!window.confirm('Turn the inbox key off? The script can’t send anything until you make a new key.')) return;
    setBusy(true);
    try {
      await api('/api/admin/inbox', { method: 'POST', body: JSON.stringify({ op: 'key_off' }) });
      setKey('');
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string, which: string) {
    try { await navigator.clipboard.writeText(text); setCopied(which); setTimeout(() => setCopied(''), 1500); } catch {}
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <>
      <p className="hint" style={{ background: '#1f6feb14', borderColor: '#1f6feb40', color: '#a5c8ff' }}>
        The Grok script (v8) can send pictures and videos straight into a hidden <b>Inbox</b> here. Only you see it —
        open <b>📥 Inbox</b> in the gallery, select files, and <b>File them</b> into a folder.
      </p>

      <div className="tools">
        <span className="muted">
          {info ? (info.on ? `Key is on · made ${info.createdAt ? when(info.createdAt) : ''}` : 'No key — the script can’t send') : 'Loading…'}
          {count !== null ? ` · ${count} waiting in the inbox` : ''}
        </span>
        <span className="grow" />
        {count ? <a className="btn btn-ic" href="/gallery?f=inbox"><Inbox size={14} /> Open the inbox</a> : null}
      </div>

      <div className="gm-acts" style={{ justifyContent: 'flex-start' }}>
        <button className="btn btn-primary btn-ic" disabled={busy} onClick={() => void make()}>
          <KeyRound size={14} /> {info?.on ? 'Replace key' : 'Make a key'}
        </button>
        {info?.on && <button className="btn btn-danger btn-ic" disabled={busy} onClick={() => void off()}><Power size={14} /> Turn off</button>}
      </div>

      {key && (
        <div className="ucard" style={{ marginTop: 12 }}>
          <div className="uc-title">Paste these into the script (⚙ on the Grok panel)</div>
          <div className="field">
            <label>Gallery address</label>
            <div className="field-row">
              <input readOnly value={origin} onFocus={e => e.currentTarget.select()} />
              <button className="btn btn-ic" onClick={() => void copy(origin, 'url')}>{copied === 'url' ? <Check size={14} /> : <Copy size={14} />}</button>
            </div>
          </div>
          <div className="field">
            <label>Inbox key — shown only now</label>
            <div className="field-row">
              <input readOnly value={key} onFocus={e => e.currentTarget.select()} />
              <button className="btn btn-ic" onClick={() => void copy(key, 'key')}>{copied === 'key' ? <Check size={14} /> : <Copy size={14} />}</button>
            </div>
            <span className="muted">This key can only put files into the inbox. Keep it to yourself; replace it here any time.</span>
          </div>
        </div>
      )}

      {err && <p className="gm-err">{err}</p>}
    </>
  );
}