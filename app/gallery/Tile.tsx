'use client';

import { Heart, Play, Music, Layers } from 'lucide-react';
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
  return (
    <div
      role="button"
      tabIndex={0}
      className={`cell${selected ? ' sel' : ''}`}
      style={ratio !== undefined ? { aspectRatio: `1 / ${ratio}` } : undefined}
      onClick={onActivate}
      onKeyDown={e => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onActivate(); }
      }}
      title={it.reason ? `${it.name} — ${it.reason}` : it.name}
      aria-label={it.name}
      aria-pressed={selecting ? selected : undefined}
    >
      <Thumb it={it} />
      {it.media === 'video' && <span className="badge"><Play size={10} fill="currentColor" /></span>}
      {it.media === 'audio' && <span className="badge"><Music size={10} /></span>}
      {it.versions && it.versions > 1 ? <span className="badge-v"><Layers size={10} /> {it.versions}</span> : null}
      {!selecting && isNew && <span className="badge-new">NEW</span>}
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