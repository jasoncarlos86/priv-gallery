'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, folderName, MiniThumb, Sheet, type Media } from './ui';

type TItem = {
  id: string; name: string; from: string; media: Media; thumb: string; view: string;
  deletedAt: string; deletedBy: string | null; daysLeft: number; restorable: boolean;
};

export default function TrashPanel() {
  const [items, setItems] = useState<TItem[]>([]);
  const [days, setDays] = useState(30);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [confirm, setConfirm] = useState<{ op: 'purge' | 'empty'; ids: string[] } | null>(null);

  const refresh = useCallback(async () => {
    try {
      const d = await api<{ items: TItem[]; retentionDays: number }>('/api/admin/trash');
      setItems(d.items);
      setDays(d.retentionDays);
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function act(op: 'restore' | 'purge' | 'empty', ids: string[]) {
    setBusy(true);
    try {
      const d = await api<{ done: string[]; failed: { id: string; error: string }[] }>('/api/admin/trash', {
        method: 'POST',
        body: JSON.stringify({ op, ids })
      });
      setErr(d.failed?.length
        ? `${d.failed.length} could not be ${op === 'restore' ? 'restored' : 'deleted'}: ${d.failed[0].error}`
        : '');
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }

  const restorable = items.filter(i => i.restorable);

  return (
    <>
      <div className="tools">
        <span className="muted">{items.length} in trash · removed for good after {days} days</span>
        <span style={{ marginLeft: 'auto' }} />
        <button className="btn" disabled={!restorable.length || busy} onClick={() => void act('restore', restorable.map(i => i.id))}>
          Restore all
        </button>
        <button className="btn btn-danger" disabled={!items.length || busy} onClick={() => setConfirm({ op: 'empty', ids: [] })}>
          Empty trash
        </button>
      </div>

      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}

      {loading ? (
        <p className="muted">Loading…</p>
      ) : items.length === 0 ? (
        <p className="muted">Trash is empty.</p>
      ) : (
        <div className="tgrid">
          {items.map(t => (
            <div className="titem" key={t.id}>
              <div className="tmedia"><MiniThumb media={t.media} thumb={t.thumb} view={t.view} /></div>
              <div className="tbody">
                <span className="tname" title={t.name}>{t.name}</span>
                <span className="muted">from {folderName(t.from)}</span>
                <span className="muted">
                  {t.daysLeft} day{t.daysLeft === 1 ? '' : 's'} left{t.deletedBy ? ` · by ${t.deletedBy}` : ''}
                </span>
                {!t.restorable && (
                  <span className="warn-text">“{folderName(t.from)}” no longer has a valid name — see Folders</span>
                )}
              </div>
              <div className="tacts">
                <button className="btn" disabled={busy || !t.restorable} onClick={() => void act('restore', [t.id])}>Restore</button>
                <button className="btn btn-danger" disabled={busy} onClick={() => setConfirm({ op: 'purge', ids: [t.id] })}>Delete</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {confirm && (
        <Sheet
          title={confirm.op === 'empty' ? `Empty the trash (${items.length})?` : 'Delete this file forever?'}
          onClose={() => { if (!busy) setConfirm(null); }}
        >
          <p className="muted" style={{ margin: 0 }}>
            This removes the files from ImageKit for good, and from everyone's collections. It cannot be undone.
          </p>
          <div className="gm-acts">
            <button className="btn" onClick={() => setConfirm(null)} disabled={busy}>Cancel</button>
            <button className="btn btn-danger" disabled={busy} onClick={() => void act(confirm.op, confirm.ids)}>
              {busy ? 'Deleting…' : 'Delete forever'}
            </button>
          </div>
        </Sheet>
      )}
    </>
  );
}