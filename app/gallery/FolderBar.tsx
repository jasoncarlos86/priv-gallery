'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Lock, LockOpen, Folder as FolderIcon, Heart, Bookmark, Sparkles, CalendarClock, Hash, Compass,
  ChevronLeft, ChevronRight, Hourglass, Inbox
} from 'lucide-react';
import { canOpen, isWaiting, fmtOpens, NEW, type Folder, type Collection, type Tag } from './types';
import './scrollrow.css';

export const FORYOU = 'foryou';

/**
 * A row that scrolls sideways, with ‹ › when there's more in that direction.
 * The first time it has more to show in a session, it nudges sideways and back,
 * so people notice there's more.
 */
function ScrollRow({ className, label, children }: { className: string; label: string; children: ReactNode }) {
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
    <div className={`srow${can.l ? ' fl' : ''}${can.r ? ' fr' : ''}`}>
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
  if (f.approval) return <span className="fc-ico"><Hourglass size={18} /></span>;
  if (isWaiting(f)) return <span className="fc-ico"><CalendarClock size={18} /></span>;
  if (!canOpen(f)) return <span className="fc-ico"><Lock size={18} /></span>;
  if (!f.cover || broken) return <span className="fc-ico"><FolderIcon size={18} /></span>;
  return <img src={f.cover} alt="" loading="lazy" draggable={false} onError={() => setBroken(true)} />;
}

function metaOf(f: Folder): string {
  if (f.approval) return 'After approval';
  if (isWaiting(f)) return `Opens ${fmtOpens(f.opensAt as string)}`;
  if (!canOpen(f)) return 'Locked';
  return typeof f.count === 'number' ? `${f.count} item${f.count === 1 ? '' : 's'}` : '\u00a0';
}

function titleOf(f: Folder): string {
  if (f.approval) return `${f.name} — opens once your account is approved`;
  if (isWaiting(f)) return `${f.name} — opens ${fmtOpens(f.opensAt as string)}`;
  if (!canOpen(f)) return `${f.name} — locked, enter the code to open`;
  return f.name;
}

/** Folder cards on one row; For you, New, Locked (admin), collections and tags on the next. */
export default function FolderBar({ folders, collections, tags, current, newCount, showNew, lockedCount, inboxCount, onPick, onNew }: {
  folders: Folder[];
  collections: Collection[];
  tags: Tag[];
  current: string | null;
  newCount: number;
  showNew: boolean;
  /** Admin only: how many files are locked (0 hides the chip). */
  lockedCount?: number;
  /** Admin only: files sent from Grok waiting to be filed (0 hides the chip). */
  inboxCount?: number;
  onPick: (key: string) => void;
  onNew: () => void;
}) {
  return (
    <>
      <ScrollRow className="crow" label="Discover">
        <span className="row-label">Discover</span>
        <button className="chip new" aria-pressed={current === FORYOU} onClick={() => onPick(FORYOU)} title="Picked for you">
          <Compass size={13} /> For you
        </button>
        {!!inboxCount && (
          <button className="chip new" aria-pressed={current === 'inbox'} onClick={() => onPick('inbox')} title="Sent from Grok, waiting to be filed">
            <Inbox size={13} /> Inbox <span className="cnt">{inboxCount}</span>
          </button>
        )}
        {!!lockedCount && (
          <button
            className="chip"
            aria-pressed={!!current?.startsWith('locked:')}
            onClick={() => onPick('locked:all')}
            title="Everything you’ve locked"
            style={{ color: '#ffd76a' }}
          >
            <Lock size={12} /> Locked <span className="cnt">{lockedCount}</span>
          </button>
        )}
        {showNew && (
          <button className="chip new" aria-pressed={current === NEW} onClick={onNew}>
            <Sparkles size={13} /> New {newCount > 0 && <span className="cnt">{newCount}</span>}
          </button>
        )}
      </ScrollRow>
      <details className="legacy-library" open={!!current && (current.startsWith('/') || current.startsWith('fav:'))}>
        <summary>Original library &amp; collections</summary>
      {folders.length > 0 && (
        <ScrollRow className="fcards" label="Original library">
          <span className="row-label">Original library</span>
          {folders.map(f => {
            const shut = !canOpen(f);
            const on = current === f.path;
            return (
              <button
                key={f.path}
                className={`fcard${on ? ' on' : ''}${shut ? ' shut' : ''}`}
                aria-pressed={on}
                onClick={() => onPick(f.path)}
                title={titleOf(f)}
              >
                <span className="fc-cover">
                  <Cover f={f} />
                  {!shut && f.locked && <span className="fc-badge"><LockOpen size={10} /></span>}
                  {!shut && f.opensAt && <span className="fc-badge" style={{ left: 2, right: 'auto' }}><CalendarClock size={10} /></span>}
                </span>
                <span className="fc-text">
                  <span className="fc-name">{f.name}</span>
                  <span className="fc-meta">{metaOf(f)}</span>
                </span>
              </button>
            );
          })}
        </ScrollRow>
      )}

      {(collections.length > 0 || tags.length > 0) && <ScrollRow className="crow" label="collections and tags">
        {collections.length > 0 && (
          <>
            <span className="row-sep" aria-hidden />
            <span className="row-label">Legacy collections</span>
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
            <span className="row-sep" aria-hidden />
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
      </ScrollRow>}
      </details>
    </>
  );
}