'use client';

import { Heart, Play, Music, Layers, Lock, FileText, BookmarkPlus } from 'lucide-react';
import Thumb from './Thumb';
import { fmtSize, type Item } from './types';
import './tile.css';

export default function Tile({ it, ratio, selecting, selected, fav, isNew, details, onActivate, onFav, onPrompt, onBoard }: {
  it: Item;
  ratio?: number;
  selecting: boolean;
  selected: boolean;
  fav: boolean;
  isNew: boolean;
  details?: boolean;
  onActivate: () => void;
  onFav: () => void;
  onBoard?: () => void;
  /** Admin: open the prompt panel for this file. */
  onPrompt?: () => void;
}) {
  // the aspect ratio is per tile, so it stays inline
  const style = ratio !== undefined ? { aspectRatio: `1 / ${ratio}` } : undefined;
  const hasPrompt = !!(it as Item & { prompt?: string }).prompt;

  const keys = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onActivate(); }
  };

  /* locked for this person: heavy blur, a lock in the middle, tap to unlock */
  if (it.locked) {
    return (
      <div
        role="button"
        tabIndex={0}
        className="cell locked"
        style={style}
        onClick={onActivate}
        onKeyDown={keys}
        title="Locked — tap to unlock"
        aria-label="Locked file. Tap to unlock"
      >
        {it.thumb && <img className="t-blur" src={it.thumb} alt="" draggable={false} loading="lazy" />}
        <span className="t-lockover">
          <span className="ring"><Lock size={26} /></span>
          <b>Locked</b>
          <small>Tap to unlock</small>
        </span>
      </div>
    );
  }

  return (
    <div
      className={`cell${details ? ' with-details' : ''}${selected ? ' sel' : ''}`}
      style={style}
      title={it.reason ? `${it.name} — ${it.reason}` : it.name}
      onClick={e => { if (!(e.target as HTMLElement).closest('button')) onActivate(); }}
    >
      <Thumb it={it} />
      <button type="button" className="tile-activate" aria-label={it.name}
        style={{ position: 'absolute', inset: 0, zIndex: 1, width: '100%', height: '100%', border: 0, padding: 0, background: 'transparent', cursor: 'pointer', borderRadius: 'inherit' }}
        aria-pressed={selecting ? selected : undefined} onClick={onActivate} />
      {it.media === 'video' && <span className="badge"><Play size={10} fill="currentColor" /></span>}
      {it.media === 'audio' && <span className="badge"><Music size={10} /></span>}
      {it.versions && it.versions > 1 ? <span className="badge-v"><Layers size={10} /> {it.versions}</span> : null}
      {!selecting && isNew && <span className="badge-new">NEW</span>}
      {it.lockMark && (
        <span className={`t-lockmark${!selecting && isNew ? ' below-new' : ''}`} title="Locked for others">
          <Lock size={12} />
        </span>
      )}
      {!selecting && it.reason && <span className="t-reason">{it.reason}</span>}
      {!selecting && hasPrompt && onPrompt && (
        <button
          type="button"
          className={`t-prompt${it.reason ? ' raised' : ''}`}
          aria-label="Show the prompt"
          onClick={e => { e.stopPropagation(); onPrompt(); }}
        >
          <FileText size={11} /> Prompt
        </button>
      )}
      {!selecting && (
        <button
          type="button"
          className={`tile-fav${fav ? ' on' : ''}`}
          aria-label={fav ? 'Remove from Favourites' : 'Add to Favourites'}
          aria-pressed={fav}
          onClick={e => { e.stopPropagation(); onFav(); }}
        >
          <Heart size={16} strokeWidth={2.2} fill={fav ? 'currentColor' : 'none'} />
        </button>
      )}
      {!selecting && onBoard && <button type="button" className="tile-board" title="Save to board" aria-label="Save to board" onClick={e=>{e.stopPropagation();onBoard();}}><BookmarkPlus size={16}/></button>}
      {details && !selecting && <span className="tile-info"><strong title={it.name}>{it.name}</strong><small>{[it.media, fmtSize(it.size)].filter(Boolean).join(' · ')}</small></span>}
      {selecting && <span className="check">{selected ? '✓' : ''}</span>}
    </div>
  );
}