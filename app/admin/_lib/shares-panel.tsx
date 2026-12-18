'use client';

import { useCallback, useEffect, useState } from 'react';
import { Ban } from 'lucide-react';
import { api, ago } from './ui';

type S = {
  token: string; name: string | null; media: string; mode: 'once' | 'open'; by: string;
  at: string; views: number; openedAt: string | null; status: 'ready' | 'opened' | 'expired' | 'revoked';
};

const LABEL: Record<S['status'], { text: string; cls: string }> = {
  ready: { text: 'Live', cls: 'pill pill-active' },
  opened: { text: 'Opened', cls: 'pill pill-vo' },
  expired: { text: 'Expired', cls: 'pill' },
  revoked: { text: 'Switched off', cls: 'pill pill-suspended' }
};

export default function SharesPanel() {
  const [items, setItems] = useState<S[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');

  const refresh = useCallback(async () => {
    try {
      const d = await api<{ shares: S[] }>('/api/admin/shares');
      setItems(d.shares);
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 20_000);
    return () => clearInterval(t);
  }, [refresh]);

  async function revoke(s: S) {
    try {
      await api('/api/admin/shares', { method: 'POST', body: JSON.stringify({ op: 'revoke', token: s.token }) });
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  if (loading) return <p className="muted">Loading…</p>;

  const live = items.filter(s => s.status === 'ready' || (s.status === 'opened' && s.mode === 'open'));

  return (
    <>
      <div className="tools">
        <span className="muted">{items.length} links · {live.length} still working · links last 10 minutes</span>
        <button className="btn" style={{ marginLeft: 'auto' }} onClick={() => void refresh()}>Refresh</button>
      </div>
      {err && <p className="gm-err">{err}</p>}
      {items.length === 0 ? (
        <p className="muted">Nothing shared yet. In the viewer, the share button makes a 10-minute link.</p>
      ) : (
        <div className="ulist">
          {items.map(s => {
            const canRevoke = s.status === 'ready' || (s.status === 'opened' && s.mode === 'open');
            return (
              <div className="urow" key={s.token}>
                <div className="umain">
                  <div className="uname" style={{ fontSize: 14 }}>
                    {s.name || 'file'} <span className={LABEL[s.status].cls}>{LABEL[s.status].text}</span>
                  </div>
                  <div className="umeta">
                    by {s.by} · {ago(s.at)} · {s.mode === 'once' ? 'one person' : 'anyone'}
                    {s.views ? ` · opened ${s.views}×` : ' · not opened'}
                  </div>
                </div>
                <div className="uacts">
                  {canRevoke && <button className="btn btn-danger btn-ic" onClick={() => void revoke(s)}><Ban size={13} /> Switch off</button>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}