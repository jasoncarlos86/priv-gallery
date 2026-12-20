'use client';

import { FolderInput, FolderTree, Layers, Lock, LockOpen, Tags, Trash2 } from 'lucide-react';

/** Admin's bar at the bottom while selecting files in a folder or view. */
export default function SelectBar(p: {
  count: number;
  itemsCount: number;
  showGroup: boolean;
  onAll: () => void;
  onClear: () => void;
  onGroup: () => void;
  onLock: () => void;
  onUnlock: () => void;
  onTag: () => void;
  onMove: () => void;
  onLink: () => void;
  onTrash: () => void;
  onDone: () => void;
}) {
  const n = p.count;
  return (
    <div className="selbar">
      <span>{n} selected</span>
      <span className="grow" />
      <button className="btn" onClick={p.onAll}>All {p.itemsCount}</button>
      <button className="btn" onClick={p.onClear} disabled={!n}>Clear</button>
      {p.showGroup && (
        <button className="btn btn-ic" disabled={!n} title="Put them in a group inside this folder" onClick={p.onGroup}>
          <FolderTree size={14} /> Group…
        </button>
      )}
      <button
        className="btn btn-ic"
        disabled={!n || n > 500}
        title="Lock — others see them blurred and need a code"
        onClick={p.onLock}
      >
        <Lock size={14} /> Lock…
      </button>
      <button className="btn btn-ic" disabled={!n} title="Take the lock off — no code needed" onClick={p.onUnlock}>
        <LockOpen size={14} /> Unlock
      </button>
      <button
        className="btn btn-ic"
        disabled={!n || n > 200}
        title={n > 200 ? 'Up to 200 at a time' : 'Tag the selected files'}
        onClick={p.onTag}
      >
        <Tags size={14} /> Tag…
      </button>
      <button
        className="btn btn-ic"
        disabled={!n || n > 200}
        title={n > 200 ? 'Up to 200 at a time' : 'Move to another folder'}
        onClick={p.onMove}
      >
        <FolderInput size={14} /> Move to…
      </button>
      <button
        className="btn btn-ic"
        disabled={n < 2 || n > 50}
        title={n > 50 ? 'Up to 50 at a time' : 'Pick 2 or more'}
        onClick={p.onLink}
      >
        <Layers size={14} /> Link as versions
      </button>
      <button className="btn btn-danger btn-ic" disabled={!n} onClick={p.onTrash}>
        <Trash2 size={14} /> Trash {n || ''}
      </button>
      <button className="btn" onClick={p.onDone}>Done</button>
    </div>
  );
}