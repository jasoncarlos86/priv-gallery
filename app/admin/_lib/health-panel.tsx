'use client';
import { useState } from 'react';
import { Activity, CheckCircle2, AlertCircle, RefreshCw } from 'lucide-react';
import { api } from './ui';

type Result = { checkedAt: string; checks: { name: string; ok: boolean; ms: number; value: string | number | null }[] };

export default function HealthPanel() {
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function check() {
    setBusy(true); setError('');
    try { setResult(await api<Result>('/api/admin/health')); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <section className="panel">
    <h2><Activity size={17} /> System diagnostics</h2>
    <p className="muted">On-demand checks of the database, ImageKit connectivity and inbox metadata. No files are moved or deleted.</p>
    <div className="tools"><button className="btn btn-ic" disabled={busy} onClick={() => void check()}><RefreshCw size={14} /> {busy ? 'Checking…' : 'Run checks'}</button>
      {result && <span className="muted">Checked {new Date(result.checkedAt).toLocaleString()}</span>}</div>
    {error && <p role="alert" className="gm-err">{error}</p>}
    {result && <div className="stats">{result.checks.map(c => <div className="stat" key={c.name}>
      <span className="k">{c.ok ? <CheckCircle2 size={16} color="#7ee787"/> : <AlertCircle size={16} color="#ff9b93"/>}{c.name}</span>
      <span className="v">{c.ok ? c.value : 'Unavailable'}</span><span className="s">{c.ms} ms response</span>
    </div>)}</div>}
    <p className="muted">Inbox records count is metadata, not an exact provider file count. This is a manual diagnostic, not continuous uptime monitoring.</p>
  </section>;
}