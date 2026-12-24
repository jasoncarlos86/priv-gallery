'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Heart, Bookmark, Check, Folder as FolderIcon, Lock, Plus, Users, Globe } from 'lucide-react';
import { prettyName, type Item } from './types';
import { boardPost, request, type BoardInfo } from './boards/client';
import { lastBoard, setLastBoard, type LastBoard } from './lastBoard';
import './save.css';

export type SaveResult = { itemId: string; removedFrom: string[]; board?: LastBoard };
type L = { id: string; name: string; n: number; has: boolean; isDefault?: boolean };

const SEEN = { private: Lock, shared: Users, community: Globe };

/** Your boards, newest first: one press saves. A new board takes a name and nothing else. */
function Boards({ fileId, onSaved }: { fileId: string; onSaved: (b: LastBoard) => void }) {
  const [boards, setBoards] = useState<BoardInfo[] | null>(null);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState('');
  const [name, setName] = useState('');
  const [making, setMaking] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    const c = new AbortController();
    request<{ boards: BoardInfo[] }>('/api/boards?mode=mine', undefined, c.signal)
      .then(d => {
        const last = lastBoard()?.id;
        setBoards([...d.boards].sort((a, b) => Number(b.id === last) - Number(a.id === last)));
        if (!d.boards.length) setMaking(true);
      })
      .catch(e => { if (!c.signal.aborted) { setErr((e as Error).message); setBoards([]); } });
    return () => c.abort();
  }, []);

  async function save(b: BoardInfo) {
    setBusy(b.id); setErr('');
    try {
      await boardPost({ op: 'add', id: b.id, fileId });
      setDone(s => new Set(s).add(b.id));
      setLastBoard(b);
      onSaved(b);
      window.dispatchEvent(new Event('gallery:boards'));
    } catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  }
  async function make(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy('new'); setErr('');
    try {
      const d = await boardPost<{ board: BoardInfo }>({ op: 'create', name: name.trim(), visibility: 'private' });
      setBoards(x => [d.board, ...(x ?? [])]);
      setName(''); setMaking(false);
      await save(d.board);
    } catch (x) { setErr((x as Error).message); setBusy(''); }
  }

  if (!boards) return <div className="sb-list" aria-busy="true"><span className="sb-ghost" /><span className="sb-ghost" /></div>;
  return (
    <>
      <div className="sb-list">
        {boards.map(b => {
          const Seen = SEEN[b.visibility];
          return (
            <button key={b.id} type="button" className="sb-row" disabled={!!busy || done.has(b.id)} onClick={() => void save(b)}>
              <span className="sb-pic">{b.cover ? <img src={b.cover} alt="" /> : <FolderIcon size={20} />}</span>
              <span className="sb-name">{b.name}<small><Seen size={12} /> {b.visibility === 'private' ? 'Only you' : b.visibility === 'shared' ? 'People you invited' : 'Community'}</small></span>
              <span className={`sb-go${done.has(b.id) ? ' done' : ''}`}>{done.has(b.id) ? <><Check size={16} /> Saved</> : busy === b.id ? 'Saving…' : 'Save'}</span>
            </button>
          );
        })}
      </div>
      {making ? (
        <form className="field-row sb-new" onSubmit={e => void make(e)}>
          <input autoFocus value={name} onChange={e => setName(e.target.value.slice(0, 100))} placeholder="Name your board" aria-label="Name your board" />
          <button className="btn btn-primary" disabled={!name.trim() || !!busy}>Create and save</button>
        </form>
      ) : <button type="button" className="sb-row sb-add" onClick={() => setMaking(true)}><span className="sb-pic"><Plus size={22} /></span><span className="sb-name">New board</span></button>}
      {err && <p className="gm-err" role="alert">{err}</p>}
    </>
  );
}

export default function SaveSheet({ item, boards = true, onClose }: { item: Item; boards?: boolean; onClose: (r: SaveResult) => void }) {
  const [savedTo, setSavedTo] = useState<LastBoard | undefined>();
  const [lists, setLists] = useState<L[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  const removed = useRef<Set<string>>(new Set());

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/favorites?fileId=${encodeURIComponent(item.id)}`);
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((d as { error?: string }).error || 'Could not load your lists');
      setLists((d as { lists?: L[] }).lists || []);
    } catch (e) {
      setErr((e as Error).message);
      setLists([]);
    }
  }, [item.id]);

  useEffect(() => { void load(); }, [load]);

  const finish = useCallback(() => {
    onClose({ itemId: item.id, removedFrom: [...removed.current], board: savedTo });
  }, [item.id, onClose, savedTo]);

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
      <div className="gm-sheet save-sheet" role="dialog" aria-modal="true" aria-label="Save" onClick={e => e.stopPropagation()}>
        <div className="save-head">{item.thumb && <img src={item.thumb} alt="" />}<h3>Save “{prettyName(item.name)}”</h3></div>
        {boards && <Boards fileId={item.id} onSaved={setSavedTo} />}
        <h4>Quick lists</h4>

        {lists === null ? (
          <p className="muted">Loading…</p>
        ) : lists.length === 0 ? (
          <p className="muted">No lists yet. The heart makes one called Favourites for you.</p>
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

        <div className="field" style={{ marginTop: 10 }}>
          <label className="sr" htmlFor="new-list">New list</label>
          <div className="field-row">
            <input
              id="new-list"
              value={name}
              onChange={e => setName(e.target.value.slice(0, 60))}
              placeholder="New list, e.g. Best of 2026"
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void create(); } }}
            />
            <button className="btn" onClick={() => void create()} disabled={!name.trim() || busy !== null}>
              {busy === 'new' ? '…' : 'Add'}
            </button>
          </div>
        </div>

        {err && <p className="gm-err">{err}</p>}
        <div className="gm-acts">
          <button className="btn btn-primary" onClick={finish} disabled={busy !== null}>Done</button>
        </div>
      </div>
    </div>
  );
}