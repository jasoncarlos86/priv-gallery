'use client';

import { useCallback, useEffect, useState } from 'react';
import { CircleAlert, CloudMoon, RefreshCw } from 'lucide-react';
import { amount, levelOf, part, type Account, type Meter, type Pause } from '@/lib/guard-rules';
import { api, ago } from './ui';

type Usage = {
  at: number; accounts: Account[]; blind: string; dbBytes: number | null; dbLimitBytes: number;
  closed: { until: string; status: number } | null;
  rescue: { state: 'idle' | 'on' | 'off'; left: number | null; moved: number; note: string; wait?: number } | null;
  hold: { writes: string; reads: string; pause: Pause } | null;
};
const WORD = ['', 'Keep an eye on it', 'Nearly full', 'At the limit'];

export function MeterBar({ m }: { m: Meter }) {
  const p = part(m), level = levelOf(p);
  return (
    <div className={`limit l${level}`}>
      <div><b>{m.label}</b><span>{m.used === null ? 'not known' : `${amount(m.used, m.unit)} of ${amount(m.limit, m.unit)}`}</span></div>
      <div className="limit-bar" role="meter" aria-label={m.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round(p * 100))}><i style={{ width: `${Math.min(100, p * 100)}%` }} /></div>
      <small>{level > 0 && <b>{WORD[level]}. </b>}{m.does}.</small>
    </div>
  );
}

/** Admin: every storage account, how much of its free plan is used, and the brake on R2. */
export default function UsagePanel() {
  const [d, setD] = useState<Usage | null>(null);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState('');

  const run = useCallback(async (body?: unknown) => {
    setBusy(true); setErr('');
    try { setD(await api<Usage>('/api/admin/usage', body ? { method: 'POST', body: JSON.stringify(body) } : undefined)); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { void run(); void api('/api/admin/usage', { method: 'POST', body: JSON.stringify({ op: 'seen' }) }).then(() => window.dispatchEvent(new Event('admin:live-refresh'))).catch(() => {}); }, [run]);

  if (!d) return err ? <p role="alert" className="gm-err">{err}</p> : <p className="muted">Asking every account…</p>;
  const pause = (p: Pause, title: string, text: string) => (
    <label className="r2-pick"><input type="radio" name="r2pause" disabled={busy} checked={d.hold?.pause === p} onChange={() => void run({ op: 'pause', pause: p })} /> <span><b>{title}</b><small className="muted">{text}</small></span></label>
  );
  return (
    <div className="r2">
      <div className="r2-row">
        <span className="muted">Checked {d.at ? ago(new Date(d.at).toISOString()) : 'never'}. This happens by itself while people use the gallery, and every night.</span>
        <button className="btn push" disabled={busy} onClick={() => void run({ op: 'check' })}><RefreshCw size={16} /> {busy ? 'Checking…' : 'Check now'}</button>
      </div>
      {err && <p role="alert" className="gm-err">{err}</p>}
      {d.closed && (
        <div className="usage-held" role="alert"><CloudMoon size={20} /> <div>
          <b>ImageKit has stopped showing files.</b> This month’s free amount is used up. It opens again on {new Date(d.closed.until).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}. Nothing is lost.
          {d.rescue?.state === 'on' && ' Then everything moves to R2 by itself, so this doesn’t happen again.'}
        </div></div>
      )}
      {d.rescue && (d.rescue.state !== 'idle' || d.closed) && (
        <label className="r2-pick rescue"><input type="checkbox" disabled={busy} checked={d.rescue.state === 'on'} onChange={e => void run({ op: 'rescue', on: e.target.checked })} />
          <span><b>Move everything to R2 by itself</b><small className="muted">
            {d.rescue.state !== 'on' ? 'Off. Files stay in ImageKit.'
              : d.closed ? `Starts when ImageKit opens.${d.rescue.left ? ` ${d.rescue.left} files to go.` : ''}`
              : d.rescue.left === 0 ? `Done. ${d.rescue.moved} files moved.`
              : `${d.rescue.moved} files moved${d.rescue.left ? `, ${d.rescue.left} to go` : ''}. It carries on while someone has the gallery open.${d.rescue.note ? ` Last stop: ${d.rescue.note}.` : ''}${(d.rescue.wait ?? 0) > Date.now() ? ` Tries again at ${new Date(d.rescue.wait!).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}. If it keeps stopping here, bring the files from your computer: Settings, Cloudflare R2.` : ''}`}
            {' '}Boards, likes, tags and locks stay as they are.
          </small></span>
        </label>
      )}
      {d.hold?.reads ? <p className="usage-held" role="alert"><CircleAlert size={20} /> <span><b>Files in R2 don’t open right now.</b> {d.hold.reads}.</span></p>
        : d.hold?.writes && <p className="usage-held" role="alert"><CircleAlert size={20} /> <span><b>No new files go to R2 right now.</b> {d.hold.writes}.</span></p>}

      <div className="ucards">
        {d.accounts.map(a => (
          <section className="ucard" key={a.id}>
            <div className="uc-title">{a.name}</div>
            {a.error && <p className="gm-err">{a.kind === 'r2' ? a.error : `Could not read it: ${a.error}`}</p>}
            {a.meters.map(m => <MeterBar key={m.id} m={m} />)}
          </section>
        ))}
        <section className="ucard">
          <div className="uc-title">Database (Neon)</div>
          <MeterBar m={{ id: 'db', label: 'Storage', unit: 'bytes', used: d.dbBytes, limit: d.dbLimitBytes, does: 'Old activity is trimmed every night' }} />
        </section>
      </div>
      <p className="muted">ImageKit updates its own numbers a few times a day. Cloudflare is usually minutes behind.</p>

      {d.hold && <>
        <h3>Cloudflare R2</h3>
        {pause('none', 'On, with the brake', 'It stops by itself at 95% of the free amount')}
        {pause('writes', 'No new files', 'What is in R2 still opens')}
        {pause('all', 'Paused', 'Nothing goes in and nothing opens. Links already opened run out within a day')}
      </>}

      <div className="uc-links">
        <a className="btn" href="https://imagekit.io/dashboard" target="_blank" rel="noopener noreferrer">ImageKit</a>
        <a className="btn" href="https://dash.cloudflare.com/?to=/:account/r2/overview" target="_blank" rel="noopener noreferrer">Cloudflare</a>
        <a className="btn" href="https://console.neon.tech" target="_blank" rel="noopener noreferrer">Neon</a>
        <a className="btn" href="https://vercel.com/dashboard" target="_blank" rel="noopener noreferrer">Vercel</a>
      </div>
    </div>
  );
}
