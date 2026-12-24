'use client';

import {
  Bookmark, Check, Compass, FolderInput, Hash, Heart, Images, Inbox, Lock, LockOpen, Pencil, Sparkles, Trash2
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
  isForYou: boolean;
  onRefreshPicks: () => void;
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
  onFile: () => void;
  onDiscard: () => void;
  onDoneSelect: () => void;
  isLockedView: boolean;
  lockedGroup: string;
  lockedTotal: number;
  lockGroups: LockGroup[];
  total: number | null;
  onPickLockGroup: (id: string) => void;
  onUnlockAll: () => void;
  tagName: string | null;
  collection: Collection | null;
  onRenameCollection: () => void;
  onDeleteCollection: () => void;
}) {
  return (
    <>
      {p.isNewView && (
        <div className="newbar">
          <span className="nb-title"><Sparkles size={15} /> New since {p.sinceLabel || 'your last visit'}</span>
          <span className="muted">{p.newCount} unopened · from every folder you can see</span>
          <span className="push" />
          <button className="btn btn-ic" onClick={p.onMarkAllSeen}><Check size={14} /> Mark all as seen</button>
        </div>
      )}

      {p.isForYou && (
        <div className="newbar">
          <span className="nb-title"><Compass size={15} /> For you</span>
          <span className="muted">A mix of unseen media, your interests and recent additions.</span>
          <span className="push" /><button className="btn" onClick={p.onRefreshPicks}>Refresh picks</button>
        </div>
      )}

      {p.isSmart && (
        <div className="newbar">
          <span className="nb-title"><Sparkles size={15} /> “{p.searchText}”</span>
          <span className="muted">smart search — pictures that match your description, best first</span>
        </div>
      )}

      {p.isSimView && (
        <div className="newbar">
          {p.simThumb && <img className="nb-thumb" src={p.simThumb} alt="" draggable={false} />}
          <span className="nb-title"><Images size={15} /> Like this picture</span>
          <span className="muted">closest first, from every folder you can see</span>
        </div>
      )}

      {p.isInbox && (
        <div className="newbar">
          <span className="nb-title"><Inbox size={15} /> Inbox</span>
          <span className="muted">sent from Grok, grouped by send · only you see these</span>
          <span className="push" />
          {!p.selecting && <button className="btn" onClick={p.onStartSelect} disabled={!p.itemsCount}>Select</button>}
          {p.selecting && (
            <>
              <button className="btn" onClick={p.onSelectAll}>All {p.itemsCount}</button>
              <button className="btn btn-primary btn-ic" disabled={!p.selectedCount} onClick={p.onFile}>
                <FolderInput size={14} /> File {p.selectedCount || ''} them…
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

      {p.tagName !== null && (
        <div className="newbar">
          <span className="nb-title"><Hash size={15} /> {p.tagName}</span>
          <span className="muted">from every folder you can see</span>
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