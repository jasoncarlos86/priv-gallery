'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api, when, folderName, MiniThumb, Sheet, type Media } from './ui';

type Rep = {
  fileId: string; name: string; path: string; media: Media; thumb: string; view: string;
  n: number; last: string;
  items: { by: string; reason: string; note: string | null; at: string }[];
};

const REASON_LABEL: Record<string, string> = {
  broken: "Won't load / broken",
  duplicate: 'Duplicate',
  wrong_folder: 'Wrong folder',
  remove: 'Please remove this',
  other: 'Other'
};

export default function ReportsPanel() {
  const [reports, setReports] = useState<Rep[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [confirm, setConfirm] = useState<Rep | null>(null);

  const refresh = useCallback(async () => {
    try {
      const d = await api<{ reports: Rep[] }>('/api/admin/reports');
      setReports(d.reports);
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function act(op: 'dismiss' | 'trash', r: Rep) {
    setBusy(r.fileId);
    try {
      await api('/api/admin/reports', { method: 'POST', body: JSON.stringify({ op, fileId: r.fileId }) });
      await refresh();
      window.dispatchEvent(new Event('admin:reports')); // refresh the badge in the menu
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  }

  return (
    <>
      <div className="tools">
        <span className="muted">{reports.length} file{reports.length === 1 ? '' : 's'} reported</span>
        <button className="btn" style={{ marginLeft: 'auto' }} onClick={() => void refresh()}>Refresh</button>
      </div>

      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}

      {loading ? (
        <p className="muted">Loading…</p>
      ) : reports.length === 0 ? (
        <p className="muted">No open reports. 🎉</p>
      ) : (
        <div className="rlist">
          {reports.map(r => (
            <div className="rcard" key={r.fileId}>
              <div className="rmedia"><MiniThumb media={r.media} thumb={r.thumb} view={r.view} /></div>
              <div className="rbody">
                <span className="rname">{r.name} {r.n > 1 && <span className="dot">{r.n}</span>}</span>
                <span className="muted">in {folderName(r.path.slice(0, r.path.lastIndexOf('/')) || '/')}</span>
                <div className="reasons">
                  {r.items.map((i, k) => (
                    <div className="r" key={k}>
                      <b>{REASON_LABEL[i.reason] || i.reason}</b> —{' '}
                      <Link href={`/admin/users/${encodeURIComponent(i.by)}`} style={{ color: 'inherit' }}>{i.by}</Link>
                      <span className="muted"> · {when(i.at)}</span>
                      {i.note && <div style={{ marginTop: 3, opacity: .85 }}>“{i.note}”</div>}
                    </div>
                  ))}
                </div>
                <div className="racts">
                  {r.view && <a className="btn" href={r.view} target="_blank" rel="noopener noreferrer">Open</a>}
                  <button className="btn" disabled={busy === r.fileId} onClick={() => void act('dismiss', r)}>Dismiss</button>
                  <button className="btn btn-danger" disabled={busy === r.fileId} onClick={() => setConfirm(r)}>Move to Trash</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {confirm && (
        <Sheet title="Move this file to Trash?" onClose={() => { if (!busy) setConfirm(null); }}>
          <p className="muted" style={{ margin: 0 }}>
            “{confirm.name}” leaves the gallery. You can restore it from Settings → Trash for 30 days.
          </p>
          <div className="gm-acts">
            <button className="btn" onClick={() => setConfirm(null)} disabled={!!busy}>Cancel</button>
            <button className="btn btn-danger" disabled={!!busy} onClick={() => void act('trash', confirm)}>
              {busy ? 'Moving…' : 'Move to Trash'}
            </button>
          </div>
        </Sheet>
      )}
    </>
  );
}