'use client';

import { Heart, Play, Music, Layers, Lock } from 'lucide-react';
import Thumb from './Thumb';
import type { Item } from './types';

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
  const style = ratio !== undefined ? { aspectRatio: `1 / ${ratio}` } : undefined;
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
        className="cell"
        style={{ ...style, overflow: 'hidden', background: '#1a1a1a' }}
        onClick={onActivate}
        onKeyDown={keys}
        title="Locked — tap to unlock"
        aria-label="Locked file. Tap to unlock"
      >
        {it.thumb && (
          <img
            src={it.thumb}
            alt=""
            draggable={false}
            loading="lazy"
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', filter: 'blur(10px) saturate(1.2)', transform: 'scale(1.15)' }}
          />
        )}
        <span
          style={{
            position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', alignContent: 'center', gap: 6,
            background: 'rgba(0,0,0,.28)', color: '#fff', textAlign: 'center', pointerEvents: 'none'
          }}
        >
          <span style={{ width: 54, height: 54, borderRadius: '50%', display: 'grid', placeItems: 'center', background: 'rgba(0,0,0,.55)', backdropFilter: 'blur(4px)' }}>
            <Lock size={26} />
          </span>
          <span style={{ font: '600 12px system-ui', textShadow: '0 1px 4px #000' }}>Locked</span>
          <span style={{ font: '11px system-ui', opacity: 0.85, textShadow: '0 1px 4px #000' }}>Tap to unlock</span>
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
        <span
          title="Locked for others"
          style={{ position: 'absolute', left: 6, top: !selecting && isNew ? 30 : 6, display: 'grid', placeItems: 'center', width: 22, height: 22, borderRadius: 6, background: '#000b', color: '#ffd76a', pointerEvents: 'none', zIndex: 2 }}
        >
          <Lock size={12} />
        </span>
      )}
      {!selecting && it.reason && (
        <span
          style={{
            position: 'absolute', left: 6, bottom: 6, maxWidth: 'calc(100% - 46px)',
            padding: '2px 7px', borderRadius: 999, background: '#000b', color: '#ddd',
            font: '600 10px system-ui', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
            pointerEvents: 'none', backdropFilter: 'blur(4px)'
          }}
        >
          {it.reason}
        </span>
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