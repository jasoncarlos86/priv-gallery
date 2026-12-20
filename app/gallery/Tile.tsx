'use client';

import { useState } from 'react';
import { Heart, Play, Music, Layers, Lock, FileText, Check } from 'lucide-react';
import Thumb from './Thumb';
import type { Item } from './types';
import './tile.css';

export default function Tile({ it, ratio, selecting, selected, fav, isNew, onActivate, onFav }: {
  it: Item;
  ratio?: number;
  selecting: boolean;
  selected: boolean;
  fav: boolean;
  isNew: boolean;
  onActivate: () => void;
  onFav: () => void;
}) {
  const [copied, setCopied] = useState(false);
  // the aspect ratio is per tile, so it stays inline
  const style = ratio !== undefined ? { aspectRatio: `1 / ${ratio}` } : undefined;
  const prompt = (it as Item & { prompt?: string }).prompt;

  const keys = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onActivate(); }
  };

  async function copyPrompt(e: React.MouseEvent) {
    e.stopPropagation();
    if (!prompt) return;
    try { await navigator.clipboard.writeText(prompt); } catch { /* the tooltip still shows it */ }
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  }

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
      role="button"
      tabIndex={0}
      className={`cell${selected ? ' sel' : ''}`}
      style={style}
      onClick={onActivate}
      onKeyDown={keys}
      title={it.reason ? `${it.name} — ${it.reason}` : it.name}
      aria-label={it.name}
      aria-pressed={selecting ? selected : undefined}
    >
      <Thumb it={it} />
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
      {!selecting && prompt && (
        <button
          type="button"
          className={`t-prompt${it.reason ? ' raised' : ''}${copied ? ' copied' : ''}`}
          title={prompt}
          aria-label="Copy the prompt"
          onClick={e => void copyPrompt(e)}
        >
          {copied ? <Check size={11} /> : <FileText size={11} />} {copied ? 'Copied' : 'Prompt'}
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
      {selecting && <span className="check">{selected ? '✓' : ''}</span>}
    </div>
  );
}