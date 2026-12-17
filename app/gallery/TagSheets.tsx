'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, X, Hash, Tags } from 'lucide-react';
import type { Tag } from './types';

type T = { id: string; name: string; source?: string };

async function post<R = Record<string, unknown>>(body: Record<string, unknown>): Promise<R> {
  const r = await fetch('/api/tags', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as { error?: string }).error || `Request failed (${r.status})`);
  return d as R;
}

/** Same rule as the server: "#Outdoor Shoot" -> "outdoor-shoot". */
export const cleanTag = (s: string) =>
  s.toLowerCase().trim().replace(/^#+/, '').replace(/[^a-z0-9 _-]/g, '').trim().replace(/\s+/g, '-').slice(0, 30);

// every tag, shared by the strip and the sheet; refreshed after changes
let allOnce: Promise<Tag[]> | null = null;
export function loadAllTags(fresh = false): Promise<Tag[]> {
  if (fresh || !allOnce) {
    allOnce = fetch('/api/tags', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : { tags: [] }))
      .then((d: { tags?: Tag[] }) => d.tags ?? [])
      .catch(() => []);
  }
  return allOnce;
}

/** Let the gallery know the tag list changed. */
const announce = () => {
  void loadAllTags(true);
  window.dispatchEvent(new Event('gallery:tags'));
};

/* ---------- the tags on one file, at the bottom of the viewer ---------- */
export function TagStrip({ fileId, isAdmin, onTag }: {
  fileId: string;
  isAdmin: boolean;
  onTag: (t: T) => void;
}) {
  const [tags, setTags] = useState<T[]>([]);
  const [all, setAll] = useState<Tag[]>([]);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(() => {
    fetch(`/api/tags?fileId=${encodeURIComponent(fileId)}`)
      .then(r => (r.ok ? r.json() : { tags: [] }))
      .then((d: { tags?: T[] }) => setTags(d.tags ?? []))
      .catch(() => setTags([]));
  }, [fileId]);

  useEffect(() => { setTags([]); setAdding(false); setText(''); setErr(''); load(); }, [load]);
  useEffect(() => { if (isAdmin && adding) void loadAllTags().then(setAll); }, [isAdmin, adding]);

  const q = cleanTag(text);
  const suggest = useMemo(
    () => all.filter(t => (!q || t.name.startsWith(q)) && !tags.some(x => x.id === t.id)).slice(0, 6),
    [all, q, tags]
  );

  async function add(name: string) {
    const n = cleanTag(name);
    if (!n) return;
    setBusy(true); setErr('');
    try {
      await post({ op: 'add', fileIds: [fileId], names: [n] });
      setText('');
      load();
      announce();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(t: T) {
    setTags(list => list.filter(x => x.id !== t.id));
    try {
      await post({ op: 'remove', tagId: t.id, fileIds: [fileId] });
      announce();
    } catch {
      load();
    }
  }

  if (!tags.length && !isAdmin) return null;

  return (
    <div className="lb-tags" onClick={e => e.stopPropagation()}>
      {tags.map(t => (
        <span
          key={t.id}
          className="tagchip"
          style={t.source === 'auto' ? { borderStyle: 'dashed', opacity: 0.85 } : undefined}
          title={t.source === 'auto' ? 'Added automatically' : undefined}
        >
          <button className="tc-name" onClick={() => onTag(t)} title={`Everything tagged #${t.name}`}>
            <Hash size={11} />{t.name}
          </button>
          {isAdmin && (
            <button className="tc-x" onClick={() => void remove(t)} aria-label={`Remove #${t.name}`}><X size={11} /></button>
          )}
        </span>
      ))}

      {isAdmin && (adding ? (
        <span className="tag-add">
          <input
            autoFocus
            value={text}
            placeholder="tag name"
            disabled={busy}
            onChange={e => setText(e.target.value)}
            onKeyDown={e => {
              e.stopPropagation(); // keep the viewer's keys (arrows, F, P, Esc) out of the box
              if (e.key === 'Enter') { e.preventDefault(); void add(text); }
              if (e.key === 'Escape') { setAdding(false); setText(''); }
            }}
          />
          {suggest.length > 0 && (
            <span className="tag-sug">
              {suggest.map(t => (
                <button key={t.id} onMouseDown={e => { e.preventDefault(); void add(t.name); }}>#{t.name}</button>
              ))}
            </span>
          )}
          <button className="tc-x" onClick={() => { setAdding(false); setText(''); }} aria-label="Done"><X size={12} /></button>
        </span>
      ) : (
        <button className="tagchip add" onClick={() => setAdding(true)}><Plus size={11} /> Tag</button>
      ))}

      {err && <span className="tag-err">{err}</span>}
    </div>
  );
}

/* ---------- admin: tag many files at once ---------- */
export function BulkTagSheet({ ids, onClose, onDone }: {
  ids: string[];
  onClose: () => void;
  onDone: (names: string[]) => void;
}) {
  const [all, setAll] = useState<Tag[]>([]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => { void loadAllTags().then(setAll); }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [busy, onClose]);

  const pick = (name: string) => {
    const n = cleanTag(name);
    if (n && !chosen.includes(n)) setChosen(c => [...c, n]);
    setText('');
  };

  async function save() {
    const names = [...chosen, ...(cleanTag(text) ? [cleanTag(text)] : [])];
    if (!names.length) return;
    setBusy(true); setErr('');
    try {
      await post({ op: 'add', fileIds: ids, names });
      announce();
      onDone(names);
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  const q = cleanTag(text);
  const others = all.filter(t => !chosen.includes(t.name) && (!q || t.name.startsWith(q))).slice(0, 20);

  return (
    <div className="gm" onClick={() => { if (!busy) onClose(); }}>
      <div className="gm-sheet" onClick={e => e.stopPropagation()}>
        <h3 style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <Tags size={18} /> Tag {ids.length} {ids.length === 1 ? 'file' : 'files'}
        </h3>

        <div className="field">
          <label>Tags</label>
          <div className="field-row">
            <input
              value={text}
              autoFocus
              disabled={busy}
              placeholder="type a tag and press Enter"
              onChange={e => setText(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); pick(text); } }}
            />
          </div>
        </div>

        {chosen.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
            {chosen.map(n => (
              <span key={n} className="chip tagc" aria-pressed="true">
                #{n}
                <button
                  onClick={() => setChosen(c => c.filter(x => x !== n))}
                  style={{ background: 'none', border: 0, color: 'inherit', cursor: 'pointer', padding: 0, marginLeft: 4 }}
                  aria-label={`Remove ${n}`}
                ><X size={11} /></button>
              </span>
            ))}
          </div>
        )}

        {others.length > 0 && (
          <>
            <span className="muted">Existing tags</span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '6px 0 10px' }}>
              {others.map(t => (
                <button key={t.id} className="chip tagc" onClick={() => pick(t.name)}>#{t.name}</button>
              ))}
            </div>
          </>
        )}

        {err && <p className="gm-err">{err}</p>}
        <div className="gm-acts">
          <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button
            className="btn btn-primary"
            disabled={busy || (!chosen.length && !cleanTag(text))}
            onClick={() => void save()}
          >
            {busy ? 'Tagging…' : 'Add tags'}
          </button>
        </div>
      </div>
    </div>
  );
}