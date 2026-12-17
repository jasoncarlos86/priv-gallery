'use client';

import { useState } from 'react';
import { Lock, LockOpen, Folder as FolderIcon, Heart, Bookmark, Sparkles, CalendarClock, Hash } from 'lucide-react';
import { canOpen, isWaiting, fmtOpens, NEW, type Folder, type Collection, type Tag } from './types';

function Cover({ f }: { f: Folder }) {
  const [broken, setBroken] = useState(false);
  if (isWaiting(f)) return <span className="fc-ico"><CalendarClock size={18} /></span>;
  if (!canOpen(f)) return <span className="fc-ico"><Lock size={18} /></span>;
  if (!f.cover || broken) return <span className="fc-ico"><FolderIcon size={18} /></span>;
  return <img src={f.cover} alt="" loading="lazy" draggable={false} onError={() => setBroken(true)} />;
}

/** Folder cards on one row; New, collections and tags on the next. */
export default function FolderBar({ folders, collections, tags, current, newCount, showNew, onPick, onNew }: {
  folders: Folder[];
  collections: Collection[];
  tags: Tag[];
  current: string | null;
  newCount: number;
  showNew: boolean;
  onPick: (key: string) => void;
  onNew: () => void;
}) {
  const hasSecondRow = collections.length > 0 || tags.length > 0 || showNew;

  return (
    <>
      {folders.length > 0 && (
        <div className="fcards" aria-label="Folders">
          <span className="row-label">Folders:</span>
          {folders.map(f => {
            const shut = !canOpen(f);
            const waiting = isWaiting(f);
            const on = current === f.path;
            const meta = waiting
              ? `Opens ${fmtOpens(f.opensAt as string)}`
              : shut ? 'Locked'
              : typeof f.count === 'number' ? `${f.count} item${f.count === 1 ? '' : 's'}` : '\u00a0';
            return (
              <button
                key={f.path}
                className={`fcard${on ? ' on' : ''}${shut ? ' shut' : ''}`}
                aria-pressed={on}
                onClick={() => onPick(f.path)}
                title={waiting ? `${f.name} — opens ${fmtOpens(f.opensAt as string)}` : shut ? `${f.name} — locked, enter the code to open` : f.name}
              >
                <span className="fc-cover">
                  <Cover f={f} />
                  {!shut && f.locked && <span className="fc-badge"><LockOpen size={10} /></span>}
                  {!shut && f.opensAt && <span className="fc-badge" style={{ left: 2, right: 'auto' }}><CalendarClock size={10} /></span>}
                </span>
                <span className="fc-text">
                  <span className="fc-name">{f.name}</span>
                  <span className="fc-meta">{meta}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {hasSecondRow && (
        <div className="crow">
          {showNew && (
            <button className="chip new" aria-pressed={current === NEW} onClick={onNew}>
              <Sparkles size={13} /> New {newCount > 0 && <span className="cnt">{newCount}</span>}
            </button>
          )}
          {collections.length > 0 && (
            <>
              {showNew && <span className="row-sep" aria-hidden />}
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
          {tags.length > 0 && (
            <>
              {(showNew || collections.length > 0) && <span className="row-sep" aria-hidden />}
              <span className="row-label">Tags:</span>
              {tags.map(t => (
                <button
                  key={t.id}
                  className="chip tagc"
                  aria-pressed={current === `tag:${t.id}`}
                  onClick={() => onPick(`tag:${t.id}`)}
                >
                  <Hash size={11} />{t.name} <span className="cnt">{t.n}</span>
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </>
  );
}