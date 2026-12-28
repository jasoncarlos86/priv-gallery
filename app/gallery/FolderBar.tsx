'use client';

import { isConnectedPath } from '@/lib/folder-names';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Lock, LockOpen, Folder as FolderIcon, Heart, Bookmark, Sparkles, CalendarClock, Hash, Compass,
  ChevronLeft, ChevronRight, Hourglass, FolderHeart, Inbox, Play
} from 'lucide-react';
import { canOpen, isWaiting, fmtOpens, NEW, type Folder, type Collection, type Item, type Tag } from './types';
import './scrollrow.css';

export const FORYOU = 'foryou';

/**
 * A row that scrolls sideways, with ‹ › when there's more in that direction.
 * The first time it has more to show in a session, it nudges sideways and back,
 * so people notice there's more.
 */
function ScrollRow({ className, label, tour, children }: { className: string; label: string; tour?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const nudged = useRef(false);
  const [can, setCan] = useState({ l: false, r: false });

  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const l = el.scrollLeft > 4;
    const r = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setCan(c => (c.l === l && c.r === r ? c : { l, r }));
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => { el.removeEventListener('scroll', update); ro.disconnect(); };
  }, [update]);

  useEffect(() => { update(); });

  // the nudge: once per row per session, only when something is actually hidden
  useEffect(() => {
    if (!can.r || nudged.current) return;
    nudged.current = true;
    const key = `g.nudge.${label}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
    } catch { /* private mode — nudge anyway */ }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    setTimeout(() => {
      const el = ref.current;
      if (el) el.scrollTo({ left: Math.min(160, el.scrollWidth - el.clientWidth), behavior: 'smooth' });
    }, 900);
    setTimeout(() => { ref.current?.scrollTo({ left: 0, behavior: 'smooth' }); }, 1800);
  }, [can.r, label]);

  const go = (dir: number) => {
    const el = ref.current;
    if (el) el.scrollBy({ left: dir * Math.max(200, el.clientWidth * 0.8), behavior: 'smooth' });
  };

  return (
    <div data-tour={tour} className={`srow${can.l ? ' fl' : ''}${can.r ? ' fr' : ''}`}>
      {can.l && (
        <button className="srow-btn l" onClick={() => go(-1)} aria-label={`Scroll ${label} left`}>
          <ChevronLeft size={18} />
        </button>
      )}
      <div ref={ref} className={className} aria-label={label}>{children}</div>
      {can.r && (
        <button className="srow-btn r" onClick={() => go(1)} aria-label={`Scroll ${label} right`}>
          <ChevronRight size={18} />
        </button>
      )}
    </div>
  );
}

function Cover({ f }: { f: Folder }) {
  const [broken, setBroken] = useState(false);
  if (f.approval) return <Hourglass size={26} />;
  if (isWaiting(f)) return <CalendarClock size={26} />;
  if (!canOpen(f)) return <Lock size={26} />;
  if (!f.cover || broken) return <FolderIcon size={26} />;
  return <img src={f.cover} alt="" loading="lazy" draggable={false} onError={() => setBroken(true)} />;
}

function metaOf(f: Folder): string {
  if (f.approval) return 'After approval';
  if (isWaiting(f)) return `Opens ${fmtOpens(f.opensAt as string)}`;
  if (!canOpen(f)) return 'Needs a code';
  return typeof f.count === 'number' ? `${f.count} item${f.count === 1 ? '' : 's'}` : 'Open board';
}

const spaced = (name: string) => name.replace(/[-_]+/g, ' ');
const theirs = (f: Folder) => (isConnectedPath(f.path) ? 'From a friend’s own ImageKit account' : undefined);

/** Two rows: the shelf (today's reel, then every folder by its cover) and the filters (For you, New, collections, tags). */
export default function FolderBar({ folders, collections, tags, current, newCount, showNew, lockedCount, inboxCount, reel, reelSeen, hideShelf, onReel, onPick, onNew }: {
  folders: Folder[];
  collections: Collection[];
  tags: Tag[];
  current: string | null;
  newCount: number;
  showNew: boolean;
  /** Admin only: how many files are locked (0 hides the chip). */
  lockedCount?: number;
  /** Admin only: files sent from outside waiting to be filed (0 hides the chip). */
  inboxCount?: number;
  /** Today's ten pictures; fewer than three hides the card. */
  reel: Item[];
  reelSeen: boolean;
  hideShelf: boolean;
  onReel: () => void;
  onPick: (key: string) => void;
  onNew: () => void;
}) {
  return (
    <>
      {!hideShelf && (folders.length > 0 || reel.length > 2) && (
        <ScrollRow className="shelf" label="Boards" tour="shelf">
          {reel.length > 2 && (
            <button className={`reel-card${reelSeen ? ' seen' : ''}`} data-tour="reel" onClick={onReel}>
              <span className="reel-stack">{reel.slice(0, 3).map(it => <img key={it.id} src={it.thumb} alt="" draggable={false} onError={e => { e.currentTarget.style.visibility = 'hidden'; }} />)}<i><Play size={20} fill="currentColor" /></i></span>
              <b>Today’s reel</b>
              <small>{reel.length} you haven’t seen</small>
            </button>
          )}
          {folders.map(f => {
            const shut = !canOpen(f);
            const on = current === f.path;
            return (
              <button key={f.path} title={theirs(f)} className={`fcard${on ? ' on' : ''}${shut ? ' shut' : ''}`} aria-pressed={on} onClick={() => onPick(f.path)}>
                <span className="fc-cover">
                  <Cover f={f} />
                  {!shut && f.locked && <span className="fc-badge" title="You have opened this lock"><LockOpen size={14} /></span>}
                  {!shut && f.opensAt && <span className="fc-badge" title="On a schedule"><CalendarClock size={14} /></span>}
                </span>
                <b>{spaced(f.name)}</b>
                <small>{metaOf(f)}</small>
              </button>
            );
          })}
          <a className="fcard" href="/gallery/boards"><span className="fc-cover"><FolderHeart size={26} /></span><b>My boards</b><small>Make your own</small></a>
        </ScrollRow>
      )}

      <ScrollRow className="crow" label="Filters" tour="chips">
        <button className="chip" aria-pressed={current === FORYOU} onClick={() => onPick(FORYOU)}><Compass size={17} /> For you</button>
        {showNew && (
          <button className="chip new" aria-pressed={current === NEW} onClick={onNew}><Sparkles size={17} /> New {newCount > 0 && <span className="cnt">{newCount}</span>}</button>
        )}
        {inboxCount !== undefined && (
          <button className={`chip${inboxCount > 0 ? ' new' : ''}`} aria-pressed={current === 'inbox'} onClick={() => onPick('inbox')} title="Sent in from outside, waiting to be filed"><Inbox size={17} /> Inbox {inboxCount > 0 && <span className="cnt">{inboxCount}</span>}</button>
        )}
        {!!lockedCount && (
          <button className="chip" aria-pressed={!!current?.startsWith('locked:')} onClick={() => onPick('locked:all')} title="Everything you’ve locked"><Lock size={16} /> Locked <span className="cnt">{lockedCount}</span></button>
        )}
        {collections.map(c => (
          <button key={c.id} className="chip" aria-pressed={current === `fav:${c.id}`} onClick={() => onPick(`fav:${c.id}`)}>
            {c.isDefault ? <Heart size={16} className="red" fill="currentColor" /> : <Bookmark size={16} />} {c.name} <span className="cnt">{c.n}</span>
          </button>
        ))}
        {tags.map(t => (
          <button key={t.id} className="chip" aria-pressed={current === `tag:${t.id}`} onClick={() => onPick(`tag:${t.id}`)}><Hash size={15} />{t.name} <span className="cnt">{t.n}</span></button>
        ))}
      </ScrollRow>
    </>
  );
}
