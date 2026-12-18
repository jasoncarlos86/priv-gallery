'use client';

import { useEffect, useState } from 'react';
import { Share2, Copy, Check } from 'lucide-react';
import type { Item } from './types';

/** Make a public link to one file that works for 10 minutes — once, or for anyone. */
export default function ShareSheet({ item, onClose }: { item: Item; onClose: () => void }) {
  const [mode, setMode] = useState<'once' | 'open'>('once');
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // keys belong to this window while it's open, not to the viewer behind it
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key.startsWith('Arrow') || e.key.toLowerCase() === 'f' || e.key.toLowerCase() === 'p') {
        e.stopImmediatePropagation();
        if (e.key === 'Escape') onClose();
      }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);

  async function create() {
    setBusy(true); setErr('');
    try {
      const r = await fetch('/api/share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileId: item.id, mode })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((d as { error?: string }).error || 'Could not make a link');
      setLink(d as { url: string; expiresAt: string });
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!link) return;
    try { await navigator.clipboard.writeText(link.url); } catch {
      const ta = document.createElement('textarea');
      ta.value = link.url; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  const secs = link ? Math.max(0, Math.floor((new Date(link.expiresAt).getTime() - now) / 1000)) : 0;

  return (
    <div className="gm" style={{ zIndex: 1700 }} onClick={e => { e.stopPropagation(); if (!busy) onClose(); }}>
      <div className="gm-sheet" onClick={e => e.stopPropagation()}>
        <h3 style={{ display: 'flex', gap: 8, alignItems: 'center' }}><Share2 size={18} /> Share for 10 minutes</h3>

        {!link ? (
          <>
            <div className="radios" style={{ margin: '4px 0 10px' }}>
              <label className="check-row">
                <input type="radio" name="sharemode" checked={mode === 'once'} onChange={() => setMode('once')} />
                <span><b>One person</b><br /><span className="muted">The first device to open it keeps it; for anyone else it’s already used.</span></span>
              </label>
              <label className="check-row">
                <input type="radio" name="sharemode" checked={mode === 'open'} onChange={() => setMode('open')} />
                <span><b>Anyone with the link</b><br /><span className="muted">Anyone can open it until the 10 minutes are up.</span></span>
              </label>
            </div>
            <p className="muted" style={{ margin: 0 }}>No account is needed to open it. After 10 minutes the link stops working.</p>
            {err && <p className="gm-err">{err}</p>}
            <div className="gm-acts">
              <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
              <button className="btn btn-primary" onClick={() => void create()} disabled={busy}>{busy ? 'Making…' : 'Create link'}</button>
            </div>
          </>
        ) : (
          <>
            <div className="field-row">
              <input readOnly value={link.url} onFocus={e => e.currentTarget.select()} style={{ flex: 1 }} />
              <button className="btn btn-primary btn-ic" onClick={() => void copy()}>
                {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <p className="muted" style={{ margin: '8px 0 0' }}>
              {secs > 0
                ? `Works for ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')} more${mode === 'once' ? ', for one person' : ''}.`
                : 'This link has expired.'}
            </p>
            <div className="gm-acts">
              <button className="btn" onClick={() => { setLink(null); setCopied(false); }}>Make another</button>
              <button className="btn btn-primary" onClick={onClose}>Done</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}