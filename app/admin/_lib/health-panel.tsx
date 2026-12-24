'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, HeartPulse, RefreshCw, Wrench, XCircle } from 'lucide-react';
import { ago, api } from './ui';

type Care = { at: string; trigger: 'cron' | 'visit' | 'admin'; jobs: { name: string; ok: boolean; ms: number; note?: string }[] };
type Result = {
  checkedAt: string;
  checks: { name: string; ok: boolean; ms: number; value: string | number | null }[];
  advice: string[];
  care: Care | null;
};
const BY = { cron: 'by the nightly job', visit: 'by a visit, because the nightly job had not run', admin: 'by you' };

/** Is everything connected, and is the gallery looking after itself? */
export default function HealthPanel() {
  const [r, setR] = useState<Result | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const check = useCallback(async () => {
    setBusy('check'); setError('');
    try { setR(await api<Result>('/api/admin/health')); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(''); }
  }, []);
  useEffect(() => { void check(); }, [check]);

  async function tidy() {
    setBusy('care'); setError('');
    try {
      const d = await api<{ care: Care }>('/api/admin/health', { method: 'POST', body: '{}' });
      setR(x => (x ? { ...x, care: d.care } : x));
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(''); }
  }

  const care = r?.care;
  return (
    <>
      <section className="panel">
        <h2><HeartPulse size={20} /> Connections <button className="btn" style={{ marginLeft: 'auto' }} disabled={!!busy} onClick={() => void check()}><RefreshCw size={16} /> {busy === 'check' ? 'Checking…' : 'Check again'}</button></h2>
        {error && <p role="alert" className="gm-err">{error}</p>}
        {r && (
          <div className="stats" style={{ margin: 0 }}>
            {r.checks.map(c => (
              <div className={`stat${c.ok ? '' : ' warn'}`} key={c.name}>
                <span className="k">{c.ok ? <CheckCircle2 size={16} color="var(--ok)" /> : <XCircle size={16} color="var(--destructive)" />} {c.name}</span>
                <span className="v">{c.ok ? c.value : 'Not reachable'}</span>
                <span className="s">answered in {c.ms} ms</span>
              </div>
            ))}
          </div>
        )}
        {r?.advice.map(a => <p key={a} className="hint" style={{ margin: 0, display: 'flex', gap: 10 }}><AlertTriangle size={18} style={{ flex: 'none' }} /> {a}</p>)}
      </section>

      <section className="panel" style={{ marginTop: 14 }}>
        <h2><Wrench size={20} /> Housekeeping <button className="btn" style={{ marginLeft: 'auto' }} disabled={!!busy} onClick={() => void tidy()}>{busy === 'care' ? 'Tidying…' : 'Tidy up now'}</button></h2>
        <p className="muted" style={{ margin: 0 }}>
          Every night the gallery closes expired accounts, removes sign-ups nobody answered for 60 days, permanently deletes files that have been in the trash for 30 days, gives back space from uploads that never finished and trims old records. If a night is missed, the next visit does it.
        </p>
        {care ? (
          <>
            <p style={{ margin: 0 }}><b>Last done {ago(care.at)}</b> {BY[care.trigger]}.</p>
            <ul className="care">{care.jobs.map(j => <li key={j.name} className={j.ok ? '' : 'bad'}>{j.ok ? <CheckCircle2 size={16} /> : <XCircle size={16} />} {j.name}{j.note && <small>{j.note}</small>}</li>)}</ul>
          </>
        ) : r && <p className="muted" style={{ margin: 0 }}>It hasn’t run yet. It will tonight, or press “Tidy up now”.</p>}
      </section>
    </>
  );
}
