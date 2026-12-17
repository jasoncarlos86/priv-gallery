'use client';

import { useState } from 'react';
import { Lock, LockOpen, Folder as FolderIcon, Heart, Bookmark, Sparkles } from 'lucide-react';
import { canOpen, NEW, type Folder, type Collection } from './types';

function Cover({ f }: { f: Folder }) {
  const [broken, setBroken] = useState(false);
  if (!canOpen(f)) return <span className="fc-ico"><Lock size={18} /></span>;
  if (!f.cover || broken) return <span className="fc-ico"><FolderIcon size={18} /></span>;
  return <img src={f.cover} alt="" loading="lazy" draggable={false} onError={() => setBroken(true)} />;
}

/** Folder cards on one row; New + collections on the next. */
export default function FolderBar({ folders, collections, current, newCount, showNew, onPick, onNew }: {
  folders: Folder[];
  collections: Collection[];
  current: string | null;
  newCount: number;
  showNew: boolean;
  onPick: (path: string) => void;
  onNew: () => void;
}) {
  return (
    <>
      {folders.length > 0 && (
        <div className="fcards" aria-label="Folders">
          <span className="row-label">Folders:</span>
          {folders.map(f => {
            const shut = !canOpen(f);
            const on = current === f.path;
            return (
              <button
                key={f.path}
                className={`fcard${on ? ' on' : ''}${shut ? ' shut' : ''}`}
                aria-pressed={on}
                onClick={() => onPick(f.path)}
                title={shut ? `${f.name} — locked, enter the code to open` : f.name}
              >
                <span className="fc-cover">
                  <Cover f={f} />
                  {f.locked && !shut && <span className="fc-badge"><LockOpen size={10} /></span>}
                </span>
                <span className="fc-text">
                  <span className="fc-name">{f.name}</span>
                  <span className="fc-meta">
                    {shut ? 'Locked' : typeof f.count === 'number' ? `${f.count} item${f.count === 1 ? '' : 's'}` : '\u00a0'}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {(collections.length > 0 || showNew) && (
        <div className="crow">
          {showNew && (
            <>
              <button className="chip new" aria-pressed={current === NEW} onClick={onNew}>
                <Sparkles size={13} /> New {newCount > 0 && <span className="cnt">{newCount}</span>}
              </button>
              {collections.length > 0 && <span className="row-sep" aria-hidden />}
            </>
          )}
          {collections.length > 0 && (
            <>
              <span className="row-label">Collections:</span>
              {collections.map(c => (
                <button
                  key={c.id}
                  className="chip fav"
                  aria-pressed={current === `fav:${c.id}`}
                  onClick={() => onPick(`fav:${c.id}`)}
                >
                  {c.isDefault ? <Heart size={12} fill="currentColor" /> : <Bookmark size={12} />}
                  {c.name} <span className="cnt">{c.n}</span>
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </>
  );
}