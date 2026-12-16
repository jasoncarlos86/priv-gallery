'use client';

import { useCallback, useEffect, useState } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import { api, ago, folderName, MiniThumb, type Media } from './ui';

type AItem = {
  id: string; name: string; from: string; media: Media; thumb: string; view: string;
  keptThumb: string; keptView: string; similarity: number | null; reason: string | null;
  by: string | null; at: string; restorable: boolean;
};

export default function ArchivePanel() {
  const [items, setItems] = useState<AItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const refresh = useCallback(async () => {
    try {
      const d = await api<{ items: AItem[] }>('/api/admin/archive');
      setItems(d.items);
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function act(op: 'restore' | 'trash', ids: string[]) {
    if (!ids.length) return;
    if (op === 'trash' && !window.confirm(`Move ${ids.length} file${ids.length === 1 ? '' : 's'} to Trash? Restorable for 30 days.`)) return;
    setBusy(true);
    try {
      const d = await api<{ done: string[]; failed: { id: string; error: string }[] }>('/api/admin/archive', {
        method: 'POST', body: JSON.stringify({ op, ids })
      });
      setErr(d.failed?.length ? `${d.failed.length} failed: ${d.failed[0].error}` : '');
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="tools">
        <span className="muted">{items.length} archived · hidden from everyone in the gallery, including you</span>
        <span style={{ marginLeft: 'auto' }} />
        <button className="btn btn-danger btn-ic" disabled={busy || !items.length} onClick={() => void act('trash', items.map(i => i.id))}>
          <Trash2 size={13} /> Trash all
        </button>
      </div>

      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}

      {loading ? (
        <p className="muted">Loading…</p>
      ) : items.length === 0 ? (
        <p className="muted">Archive is empty. Auto-clean puts 90%+ look-alikes here.</p>
      ) : (
        <div className="tgrid">
          {items.map(t => (
            <div className="titem" key={t.id}>
              <div className="tmedia"><MiniThumb media={t.media} thumb={t.thumb} view={t.view} /></div>
              <div className="tbody">
                <span className="tname" title={t.name}>{t.name}</span>
                <span className="muted">from {folderName(t.from)} · {ago(t.at)}{t.by ? ` · by ${t.by}` : ''}</span>
                {t.reason && <span className="muted">{t.reason}</span>}
                {t.keptThumb && (
                  <a href={t.keptView} target="_blank" rel="noopener noreferrer" className="muted" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <img src={t.keptThumb} alt="" style={{ width: 28, height: 28, objectFit: 'cover', borderRadius: 4 }} /> the copy that was kept
                  </a>
                )}
                {!t.restorable && <span className="warn-text">“{folderName(t.from)}” needs renaming before restore — see Folders</span>}
              </div>
              <div className="tacts">
                <button className="btn btn-ic" disabled={busy || !t.restorable} onClick={() => void act('restore', [t.id])}>
                  <RotateCcw size={12} /> Restore
                </button>
                <button className="btn btn-danger" disabled={busy} onClick={() => void act('trash', [t.id])}>Trash</button>
              </div>
            </div>
          ))}
        </div>
      )}
      <p className="muted" style={{ marginTop: 12 }}>Restoring puts the file back in its folder and marks the pair as “not duplicates”, so auto-clean leaves it alone.</p>
    </>
  );
}