'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Heart, Bookmark } from 'lucide-react';
import type { Item } from './types';
import BoardSave from './boards/BoardSave';

export type SaveResult = { itemId: string; removedFrom: string[] };
type L = { id: string; name: string; n: number; has: boolean; isDefault?: boolean };

export default function SaveSheet({ item, onClose }: { item: Item; onClose: (r: SaveResult) => void }) {
  const [lists, setLists] = useState<L[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const removed = useRef<Set<string>>(new Set());

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/favorites?fileId=${encodeURIComponent(item.id)}`);
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((d as { error?: string }).error || 'Could not load collections');
      setLists((d as { lists?: L[] }).lists || []);
    } catch (e) {
      setErr((e as Error).message);
      setLists([]);
    }
  }, [item.id]);

  useEffect(() => { void load(); }, [load]);

  const finish = useCallback(() => {
    onClose({ itemId: item.id, removedFrom: [...removed.current] });
  }, [item.id, onClose]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) finish(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [busy, finish]);

  async function post(body: Record<string, unknown>) {
    const r = await fetch('/api/favorites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((d as { error?: string }).error || 'Request failed');
    return d as Record<string, unknown>;
  }

  async function toggle(l: L) {
    setBusy(l.id); setErr('');
    try {
      await post({ op: l.has ? 'remove' : 'add', listId: l.id, fileId: item.id });
      if (l.has) removed.current.add(l.id); else removed.current.delete(l.id);
      setLists(prev => prev?.map(x => (x.id === l.id ? { ...x, has: !x.has, n: x.n + (x.has ? -1 : 1) } : x)) ?? prev);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function create() {
    const nm = name.trim();
    if (!nm) return;
    setBusy('new'); setErr('');
    try {
      const d = await post({ op: 'create', name: nm });
      const list = d.list as { id: string; name: string };
      await post({ op: 'add', listId: list.id, fileId: item.id });
      setLists(prev => [...(prev || []), { id: list.id, name: list.name, n: 1, has: true }]);
      setName('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="gm" onClick={() => { if (!busy) finish(); }}>
      <div className="gm-sheet" onClick={e => e.stopPropagation()}>
        <h3>Save media</h3>
        <BoardSave fileId={item.id}/>
        <h3 style={{marginTop:16}}>Legacy collections</h3>
        <p className="muted" style={{ margin: '-6px 0 12px' }}>Private to you. The heart button adds to Favourites in one tap.</p>

        {lists === null ? (
          <p className="muted">Loading…</p>
        ) : lists.length === 0 ? (
          <p className="muted">No collections yet — create one below.</p>
        ) : (
          <div className="savelist">
            {lists.map(l => (
              <label key={l.id} className={`saverow${l.has ? ' on' : ''}`}>
                <input type="checkbox" checked={l.has} disabled={busy !== null} onChange={() => void toggle(l)} />
                <span className="sv-name">
                  {l.isDefault ? <Heart size={13} fill="currentColor" /> : <Bookmark size={13} />} {l.name}
                </span>
                <span className="muted">{l.n}</span>
              </label>
            ))}
          </div>
        )}

        <div className="field" style={{ marginTop: 12 }}>
          <label>New collection</label>
          <div className="field-row">
            <input
              value={name}
              onChange={e => setName(e.target.value.slice(0, 60))}
              placeholder="e.g. Best of 2026"
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void create(); } }}
            />
            <button className="btn btn-primary" onClick={() => void create()} disabled={!name.trim() || busy !== null}>
              {busy === 'new' ? '…' : 'Create & add'}
            </button>
          </div>
        </div>

        {err && <p className="gm-err">{err}</p>}
        <div className="gm-acts">
          <button className="btn" onClick={finish} disabled={busy !== null}>Done</button>
        </div>
      </div>
    </div>
  );
}