'use client';

import { useCallback, useEffect, useState } from 'react';
import { Hash, Pencil, Trash2, ExternalLink } from 'lucide-react';
import { api } from './ui';

type Tag = { id: string; name: string; n: number };

export default function TagsPanel() {
  const [tags, setTags] = useState<Tag[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState('');

  const refresh = useCallback(async () => {
    try {
      const d = await api<{ tags: Tag[] }>('/api/tags');
      setTags([...d.tags].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)));
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function rename(t: Tag) {
    const name = window.prompt(`Rename #${t.name}`, t.name);
    if (!name || name.trim() === t.name) return;
    setBusy(t.id); setErr('');
    try {
      await api('/api/tags', { method: 'POST', body: JSON.stringify({ op: 'rename_tag', tagId: t.id, name }) });
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function remove(t: Tag) {
    if (!window.confirm(`Delete #${t.name}? It comes off all ${t.n} file${t.n === 1 ? '' : 's'}. The files stay.`)) return;
    setBusy(t.id); setErr('');
    try {
      await api('/api/tags', { method: 'POST', body: JSON.stringify({ op: 'delete_tag', tagId: t.id }) });
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <div className="tools">
        <span className="muted">{tags.length} tag{tags.length === 1 ? '' : 's'} · add them from the viewer or with Select → Tag… in the gallery</span>
        <button className="btn" style={{ marginLeft: 'auto' }} onClick={() => void refresh()}>Refresh</button>
      </div>

      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}

      {loading ? (
        <p className="muted">Loading…</p>
      ) : tags.length === 0 ? (
        <p className="muted">No tags yet. Open any picture in the gallery and use “+ Tag” at the bottom left.</p>
      ) : (
        <div className="ulist">
          {tags.map(t => (
            <div className="urow" key={t.id}>
              <div className="umain">
                <div className="uname"><Hash size={14} /> {t.name}</div>
                <div className="umeta">{t.n} file{t.n === 1 ? '' : 's'}</div>
              </div>
              <div className="uacts">
                <a className="btn btn-ic" href={`/gallery?f=tag:${t.id}`}><ExternalLink size={13} /> Open</a>
                <button className="btn btn-ic" disabled={busy === t.id} onClick={() => void rename(t)}><Pencil size={13} /> Rename</button>
                <button className="btn btn-danger btn-ic" disabled={busy === t.id} onClick={() => void remove(t)}><Trash2 size={13} /> Delete</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}