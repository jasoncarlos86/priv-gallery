'use client';

import { useEffect, useMemo, useState } from 'react';
import { FileText, Copy, Check, X } from 'lucide-react';
import type { Item, VItem } from './types';
import './prompts.css';

type Entry = { id: string; name: string; thumb: string };

async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return; } catch { /* fall back below */ }
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
}

function CopyButton({ text, label = 'Copy', primary }: { text: string; label?: string; primary?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className={`pd-copy${primary ? ' primary' : ''}${done ? ' done' : ''}`}
      onClick={async () => { await copyText(text); setDone(true); setTimeout(() => setDone(false), 1400); }}
    >
      {done ? <Check size={13} /> : <Copy size={13} />} {done ? 'Copied' : label}
    </button>
  );
}

/**
 * Admin only. While a picture is open: a "Prompt" button. The panel shows the prompt of the picture —
 * or of every version of it — exactly as written, with Copy for each and Copy all.
 * `request` opens it straight from a tile.
 */
export default function PromptDock({ isAdmin, shown, versions, request, onClearRequest }: {
  isAdmin: boolean;
  shown: Item | null;
  versions: VItem[];
  request: Item | null;
  onClearRequest: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [prompts, setPrompts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  // what the panel is about: a tile's file, or the open picture and its versions
  const entries: Entry[] = useMemo(() => {
    if (request) return [{ id: request.id, name: request.name, thumb: request.thumb }];
    if (!shown) return [];
    if (versions.length > 1) return versions.map(v => ({ id: v.id, name: v.name, thumb: v.thumb }));
    return [{ id: shown.id, name: shown.name, thumb: shown.thumb }];
  }, [request, shown, versions]);

  const showing = isAdmin && (open || !!request) && entries.length > 0;
  const idsKey = entries.map(e => e.id).join(',');

  useEffect(() => {
    if (!showing || !idsKey) return;
    let alive = true;
    setLoading(true); setErr('');
    fetch(`/api/admin/prompts?ids=${encodeURIComponent(idsKey)}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error('Could not load prompts'))))
      .then((d: { prompts?: Record<string, string> }) => { if (alive) setPrompts(d.prompts ?? {}); })
      .catch(e => { if (alive) setErr((e as Error).message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [showing, idsKey]);

  // close the panel (not the picture) on Escape
  useEffect(() => {
    if (!showing) return;
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      setOpen(false);
      onClearRequest();
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [showing, onClearRequest]);

  // the picture closed: the panel goes with it
  useEffect(() => { if (!shown) setOpen(false); }, [shown]);

  if (!isAdmin) return null;

  const close = () => { setOpen(false); onClearRequest(); };
  const withPrompt = entries.filter(e => prompts[e.id]);
  const all = withPrompt
    .map(e => `#${entries.indexOf(e) + 1} · ${e.name}\n${prompts[e.id]}`)
    .join('\n\n');

  return (
    <>
      {shown && !showing && (
        <button className="pd-pill" onClick={() => setOpen(true)} title="Show the prompt">
          <FileText size={15} /> Prompt{versions.length > 1 ? `s (${versions.length})` : ''}
        </button>
      )}

      {showing && (
        <>
          <div className="pd-shade" onClick={close} />
          <aside className="pd-panel" role="dialog" aria-label="Prompts">
            <div className="pd-head">
              <h3><FileText size={17} /> {entries.length > 1 ? `Prompts · ${entries.length} versions` : 'Prompt'}</h3>
              <span className="grow" />
              {withPrompt.length > 1 && <CopyButton text={all} label="Copy all" primary />}
              <button className="pd-x" onClick={close} aria-label="Close"><X size={18} /></button>
            </div>

            <div className="pd-list">
              {loading && <p className="pd-none">Loading…</p>}
              {err && <p className="pd-none">{err}</p>}
              {!loading && !err && entries.map((e, i) => (
                <div className="pd-item" key={e.id}>
                  <div className="pd-meta">
                    {e.thumb && <img src={e.thumb} alt="" draggable={false} />}
                    <span className="nm">
                      {e.name}
                      {entries.length > 1 && <small>{i === 0 ? 'Main' : `Version ${i + 1}`}</small>}
                    </span>
                    {prompts[e.id] && <CopyButton text={prompts[e.id]} />}
                  </div>
                  {prompts[e.id]
                    ? <pre className="pd-text">{prompts[e.id]}</pre>
                    : <p className="pd-none">No prompt saved for this one.</p>}
                </div>
              ))}
            </div>
          </aside>
        </>
      )}
    </>
  );
}