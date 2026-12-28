'use client';

import {
  Bookmark, Check, Copy, FolderInput, Heart, Images, Inbox, Lock, LockOpen, Pencil, ScanSearch, Sparkles, Trash2
} from 'lucide-react';
import type { Collection } from './types';
import './viewbars.css';

type LockGroup = { id: string; name: string; n: number };

/** The bar under the header that explains the current view (New, For you, Inbox, Locked, a tag, a collection…). */
export default function ViewBars(p: {
  isNewView: boolean;
  sinceLabel: string;
  newCount: number;
  onMarkAllSeen: () => void;
  isSmart: boolean;
  searchText: string;
  isSimView: boolean;
  simThumb: string;
  isInbox: boolean;
  selecting: boolean;
  selectedCount: number;
  itemsCount: number;
  onStartSelect: () => void;
  onSelectAll: () => void;
  onClearSelect: () => void;
  onFile: () => void;
  onDiscard: () => void;
  /** Lock, or lock and hide, before filing. */
  onLock: () => void;
  onUnlock: () => void;
  selectedLocked: number;
  /** Looking for files the gallery already has: runs only when the button is pressed. */
  dupes: { found: number; unchecked: number; running: boolean; text: string; onCheck: () => void; onStop: () => void; onReview: () => void };
  onDoneSelect: () => void;
  isLockedView: boolean;
  lockedGroup: string;
  lockedTotal: number;
  lockGroups: LockGroup[];
  total: number | null;
  onPickLockGroup: (id: string) => void;
  onUnlockAll: () => void;
  collection: Collection | null;
  onRenameCollection: () => void;
  onDeleteCollection: () => void;
}) {
  return (
    <>
      {p.isNewView && (
        <div className="newbar">
          <span className="nb-title"><Sparkles size={15} /> New since {p.sinceLabel || 'your last visit'}</span>
          <span className="muted">{p.newCount} unopened · from every board you can see</span>
          <span className="push" />
          <button className="btn btn-ic" onClick={p.onMarkAllSeen}><Check size={14} /> Mark all as seen</button>
        </div>
      )}

      {p.isSmart && (
        <div className="newbar">
          <span className="nb-title"><Sparkles size={15} /> “{p.searchText}”</span>
          <span className="muted">pictures that match your description, best first</span>
        </div>
      )}

      {p.isSimView && (
        <div className="newbar">
          {p.simThumb && <img className="nb-thumb" src={p.simThumb} alt="" draggable={false} />}
          <span className="nb-title"><Images size={15} /> Like this picture</span>
          <span className="muted">closest first, from every board you can see</span>
        </div>
      )}

      {p.isInbox && (
        <div className={`newbar inboxbar${p.selecting ? ' on' : ''}`}>
          <span className="nb-title"><Inbox size={15} /> Inbox</span>
          {p.selecting ? <b className="nb-count" aria-live="polite">{p.selectedCount} selected</b> : <span className="muted" role="status">{p.dupes.text || 'Only you see these. Select files or a whole set, then file them into a board.'}</span>}
          <span className="push" />
          {!p.selecting && !p.dupes.running && p.dupes.found > 0 && <button className="btn btn-dup btn-ic" onClick={p.dupes.onReview}><Copy size={16} /> {p.dupes.found} {p.dupes.found === 1 ? 'duplicate' : 'duplicates'} to decide</button>}
          {!p.selecting && (p.dupes.running
            ? <button className="btn" onClick={p.dupes.onStop}>Stop checking</button>
            : p.dupes.unchecked > 0 && <button className="btn btn-ic" onClick={p.dupes.onCheck} title="Compare what came in with everything in the gallery. Each file is read only once"><ScanSearch size={16} /> Check {p.dupes.unchecked} for duplicates</button>)}
          {!p.selecting && <button className="btn" onClick={p.onStartSelect} disabled={!p.itemsCount}>Select</button>}
          {p.selecting && (
            <>
              <button className="btn" onClick={p.onSelectAll}>All {p.itemsCount}</button>
              {p.selectedCount > 0 && <button className="btn" onClick={p.onClearSelect}>Clear</button>}
              <button className="btn btn-ic" disabled={!p.selectedCount} onClick={p.onLock} title="Lock them with a code, or hide them completely, before they go to a board"><Lock size={16} /> Lock…</button>
              {p.selectedLocked > 0 && <button className="btn btn-ic" onClick={p.onUnlock} title="Take the lock off"><LockOpen size={16} /> Unlock {p.selectedLocked}</button>}
              <button className="btn btn-primary btn-ic" disabled={!p.selectedCount} onClick={p.onFile}>
                <FolderInput size={16} /> File to…
              </button>
              <button className="btn btn-danger btn-ic" disabled={!p.selectedCount} onClick={p.onDiscard}>
                <Trash2 size={14} /> Discard
              </button>
              <button className="btn" onClick={p.onDoneSelect}>Done</button>
            </>
          )}
        </div>
      )}

      {p.isLockedView && (
        <div className="newbar">
          <span className="nb-title"><Lock size={15} /> Locked files</span>
          <select
            className="nb-select"
            value={p.lockedGroup}
            onChange={e => p.onPickLockGroup(e.target.value)}
            aria-label="Which code"
          >
            <option value="all">All codes ({p.lockedTotal})</option>
            {p.lockGroups.map(g => <option key={g.id} value={g.id}>{g.name} ({g.n})</option>)}
          </select>
          <span className="muted">newest locked first · only you see this</span>
          <span className="push" />
          <button className="btn btn-ic" disabled={!p.itemsCount} onClick={p.onUnlockAll}>
            <LockOpen size={14} /> Unlock all {p.total ?? ''}
          </button>
        </div>
      )}

      {p.collection && (
        <div className="colbar">
          <span className="cb-name">
            {p.collection.isDefault ? <Heart size={14} fill="currentColor" /> : <Bookmark size={14} />} {p.collection.name}
          </span>
          <span className="muted">your private collection</span>
          <span className="push" />
          <button className="btn btn-ic" onClick={p.onRenameCollection}><Pencil size={13} /> Rename</button>
          <button className="btn btn-danger btn-ic" onClick={p.onDeleteCollection}><Trash2 size={13} /> Delete</button>
        </div>
      )}
    </>
  );
}