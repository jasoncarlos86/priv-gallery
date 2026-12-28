'use client';

import type { Item } from './types';

export default function TrashConfirm({ count, items, err, busy, forever, progress, onCancel, onConfirm }: {
  count: number;
  items: Item[];
  err: string;
  busy: boolean;
  /** Inbox files don't go to the trash: they are deleted for good. */
  forever?: boolean;
  progress?: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="gm" onClick={() => { if (!busy) onCancel(); }}>
      <div className="gm-sheet" onClick={e => e.stopPropagation()}>
        <h3>{forever ? `Delete ${count} ${count === 1 ? 'file' : 'files'} from the inbox?` : `Move ${count} ${count === 1 ? 'file' : 'files'} to Trash?`}</h3>
        <p className="muted" style={{ margin: 0 }}>
          {forever ? 'They are deleted for good and can’t be restored.' : 'They leave the gallery now. You can restore them from Settings → Trash for 30 days.'}
        </p>
        <div className="thumbs-preview">
          {items.slice(0, 8).map(it =>
            it.thumb
              ? <img key={it.id} src={it.thumb} alt="" />
              : <span key={it.id} className="tp">{it.media === 'audio' ? '♪' : '📄'}</span>
          )}
          {items.length > 8 && (
            <span className="muted" style={{ alignSelf: 'center' }}>+{items.length - 8} more</span>
          )}
        </div>
        {err && <p className="gm-err" role="alert">{err}</p>}
        <div className="gm-acts">
          <button className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
          <button className="btn btn-danger" onClick={onConfirm} disabled={busy}>
            {busy ? progress || (forever ? 'Deleting…' : 'Moving…') : forever ? 'Delete' : 'Move to Trash'}
          </button>
        </div>
      </div>
    </div>
  );
}