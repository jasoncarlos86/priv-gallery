'use client';

import { useEffect, useState } from 'react';
import { REASONS, type Item } from './types';

export default function ReportSheet({ item, onClose }: { item: Item; onClose: () => void }) {
  const [reason, setReason] = useState('broken');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [busy, onClose]);

  async function submit() {
    setBusy(true); setErr('');
    try {
      const r = await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileId: item.id, reason, note })
      });
      const d = (await r.json().catch(() => ({}))) as { error?: string; already?: boolean };
      if (!r.ok) throw new Error(d.error || 'Could not send report');
      setMsg(d.already ? 'You already reported this one — the admin has it.' : 'Thanks — the admin will take a look.');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="gm" onClick={() => { if (!busy) onClose(); }}>
      <div className="gm-sheet" onClick={e => e.stopPropagation()}>
        <h3>Report this {item.media === 'video' ? 'video' : item.media === 'audio' ? 'audio' : 'file'}</h3>
        {msg ? (
          <>
            <p className="okmsg">{msg}</p>
            <div className="gm-acts"><button className="btn btn-primary" onClick={onClose}>Close</button></div>
          </>
        ) : (
          <>
            <div className="ropts">
              {REASONS.map(r => (
                <label key={r.key} className={`ropt${reason === r.key ? ' on' : ''}`}>
                  <input type="radio" name="reason" checked={reason === r.key} onChange={() => setReason(r.key)} />
                  <span>{r.label}</span>
                </label>
              ))}
            </div>
            <div className="field">
              <label>Anything to add? (optional)</label>
              <textarea value={note} onChange={e => setNote(e.target.value.slice(0, 300))} maxLength={300} />
            </div>
            {err && <p className="gm-err">{err}</p>}
            <div className="gm-acts">
              <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
              <button className="btn btn-primary" onClick={() => void submit()} disabled={busy}>
                {busy ? 'Sending…' : 'Send report'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}