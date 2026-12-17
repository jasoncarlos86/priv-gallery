'use client';

import { useEffect, useState } from 'react';
import { Download, ShieldAlert } from 'lucide-react';

const KEY = 'g.lastBackup';
const EVERY_DAYS = 7;

export default function BackupPanel() {
  const [last, setLast] = useState(0);
  const [busy, setBusy] = useState<'core' | 'full' | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  useEffect(() => {
    try { setLast(Number(localStorage.getItem(KEY) || 0)); } catch {}
  }, []);

  async function download(full: boolean) {
    setBusy(full ? 'full' : 'core'); setErr(''); setMsg('');
    try {
      const r = await fetch(`/api/admin/backup${full ? '?history=1' : ''}`);
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        throw new Error((d as { error?: string }).error || `Backup failed (${r.status})`);
      }
      const blob = await r.blob();
      const name = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '')?.[1] || 'gallery-backup.json';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);

      const t = Date.now();
      try { localStorage.setItem(KEY, String(t)); } catch {}
      setLast(t);
      setMsg(`Saved ${name} (${(blob.size / 1024).toFixed(0)} KB).`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const daysAgo = last ? Math.floor((Date.now() - last) / 86_400_000) : null;
  const overdue = daysAgo === null || daysAgo >= EVERY_DAYS;

  return (
    <>
      <div className="tools">
        <span className="muted">
          {daysAgo === null ? 'No backup downloaded from this browser yet'
            : `Last backup ${daysAgo === 0 ? 'today' : `${daysAgo} day${daysAgo === 1 ? '' : 's'} ago`}`}
        </span>
      </div>

      {overdue && (
        <p className="hint">It's been a while — download a backup. Once a week is plenty.</p>
      )}

      <div className="ucards">
        <div className="ucard">
          <div className="uc-title">Backup</div>
          <span className="muted">
            Users and their settings, collections and likes, comments, dislikes, reports, folder locks,
            versions, the archive list, taste and devices. Small and quick.
          </span>
          <div className="uc-links">
            <button className="btn btn-primary btn-ic" disabled={!!busy} onClick={() => void download(false)}>
              <Download size={14} /> {busy === 'core' ? 'Preparing…' : 'Download backup'}
            </button>
          </div>
        </div>

        <div className="ucard">
          <div className="uc-title">Backup with history</div>
          <span className="muted">
            Everything above plus every view, time spent and the activity log. Larger — if it's too big,
            use the normal backup.
          </span>
          <div className="uc-links">
            <button className="btn btn-ic" disabled={!!busy} onClick={() => void download(true)}>
              <Download size={14} /> {busy === 'full' ? 'Preparing…' : 'Download with history'}
            </button>
          </div>
        </div>
      </div>

      {msg && <p className="okmsg" style={{ marginTop: 10 }}>{msg}</p>}
      {err && <p className="gm-err" style={{ marginTop: 10 }}>{err}</p>}

      <p className="hint" style={{ marginTop: 12, display: 'flex', gap: 8 }}>
        <ShieldAlert size={16} style={{ flex: '0 0 auto', marginTop: 2 }} />
        <span>
          The file includes users' password hashes. Keep it somewhere private and don't share it.
          Your pictures and videos stay in ImageKit — this saves everything around them.
        </span>
      </p>
    </>
  );
}