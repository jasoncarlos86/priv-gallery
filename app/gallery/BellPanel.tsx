'use client';

import { Sparkles, X, Music, FileText, Play, Check } from 'lucide-react';
import type { BellState } from './types';

export default function BellPanel({ bell, sinceLabel, onClose, onPick, onMarkAll, onSeeAll }: {
  bell: BellState;
  sinceLabel: string;
  onClose: () => void;
  onPick: (id: string) => void;
  onMarkAll: () => void;
  onSeeAll: () => void;
}) {
  return (
    <>
      <div className="bell-shade" onClick={onClose} />
      <div className="bell-panel" role="dialog" aria-label="New uploads">
        <div className="bp-head">
          <b><Sparkles size={15} /> New uploads</b>
          {!bell.loading && !bell.err && bell.count > 0 && (
            <span className="muted">{bell.count}{bell.capped ? '+' : ''} unopened since {sinceLabel}</span>
          )}
          <button className="bp-close" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>

        {bell.loading ? (
          <p className="bp-empty">Checking every folder…</p>
        ) : bell.err ? (
          <p className="gm-err" style={{ margin: 0 }}>{bell.err}</p>
        ) : bell.items.length === 0 ? (
          <p className="bp-empty">You're all caught up.</p>
        ) : (
          <div className="bp-grid">
            {bell.items.map(it => (
              <button key={it.id} className="bp-tile" onClick={() => onPick(it.id)} title={it.name}>
                {it.thumb
                  ? <img src={it.thumb} alt="" loading="lazy" draggable={false} />
                  : it.media === 'audio' ? <Music size={20} /> : <FileText size={20} />}
                {it.media === 'video' && <span className="bp-play"><Play size={12} fill="currentColor" /></span>}
              </button>
            ))}
          </div>
        )}

        <p className="muted" style={{ margin: 0 }}>Anything you open stops being new for you.</p>

        <div className="bp-acts">
          <button className="btn btn-ic" disabled={bell.loading || !bell.count} onClick={onMarkAll}>
            <Check size={14} /> Mark all as seen
          </button>
          <button className="btn btn-primary" disabled={bell.loading || !bell.count} onClick={onSeeAll}>
            See all {bell.count > 0 ? bell.count : ''}
          </button>
        </div>
      </div>
    </>
  );
}