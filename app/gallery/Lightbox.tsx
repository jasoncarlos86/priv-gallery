'use client';

import { useRef, type AudioHTMLAttributes } from 'react';
import {
  Heart, BookmarkPlus, Flag, Trash2, X, ChevronLeft, ChevronRight, Copy, Check,
  Layers, Play, Music, FileText
} from 'lucide-react';
import { fmtSize, LOCKED_MEDIA, type Item, type VItem } from './types';

export default function Lightbox(p: {
  current: Item;
  shown: Item;
  alt: Item | null;
  position: string;
  hasPrev: boolean;
  hasNext: boolean;
  vItems: VItem[];
  isAdmin: boolean;
  restricted: boolean;
  wmUrl: string;
  fav: boolean;
  copied: boolean;
  onClose: () => void;
  onStep: (d: number) => void;
  onCopy: () => void;
  onFav: () => void;
  onCollections: () => void;
  onReport: () => void;
  onTrash: () => void;
  onPickVersion: (v: VItem) => void;
  onVersionAction: (op: 'primary' | 'unlink', fileId: string) => void;
}) {
  const { current, shown, alt, vItems, isAdmin, restricted } = p;
  const hasV = vItems.length > 1;
  const shownIsPrimary = !!vItems.find(v => v.id === shown.id)?.primary;
  const canCopy = !restricted && !!shown.original;

  /* ---- swipe left / right ---- */
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest('video, audio, button, a, input, select, textarea, .vbar')) { touch.current = null; return; }
    touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    if (!touch.current) return;
    const dx = e.changedTouches[0].clientX - touch.current.x;
    const dy = e.changedTouches[0].clientY - touch.current.y;
    touch.current = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) p.onStep(dx < 0 ? 1 : -1);
  };

  return (
    <div className={`lb${hasV ? ' has-v' : ''}`} onClick={p.onClose} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      <div className="lb-bar" onClick={e => e.stopPropagation()}>
        <span className="lb-count">
          {p.position}
          {shown.size != null && <span className="meta"> · {fmtSize(shown.size)}</span>}
          {alt && <span className="meta"> · another version</span>}
        </span>
        <span className="lb-spacer" />
        {canCopy && (
          <button className="lb-icon" onClick={p.onCopy} title="Copy link (works for a few hours)">
            {p.copied ? <Check size={17} /> : <Copy size={17} />}
          </button>
        )}
        <button className={`lb-icon${p.fav ? ' lb-fav-on' : ''}`} onClick={p.onFav} title="Favourite (F)">
          <Heart size={18} fill={p.fav ? 'currentColor' : 'none'} />
        </button>
        <button className="lb-icon" onClick={p.onCollections} title="Add to other collections">
          <BookmarkPlus size={18} />
        </button>
        {!isAdmin && (
          <button className="lb-icon" onClick={p.onReport} title="Report">
            <Flag size={17} />
          </button>
        )}
        {isAdmin && (
          <button className="lb-icon lb-del" onClick={p.onTrash} title="Move to Trash (Del)">
            <Trash2 size={17} />
          </button>
        )}
        <button className="lb-icon" onClick={p.onClose} title="Close (Esc)"><X size={19} /></button>
      </div>

      <div className="lb-media" onClick={e => e.stopPropagation()}>
        {shown.media === 'video' ? (
          <video
            key={shown.id}
            src={shown.view}
            poster={shown.thumb || undefined}
            controls
            autoPlay
            playsInline
            {...(restricted ? LOCKED_MEDIA : {})}
          />
        ) : shown.media === 'audio' ? (
          <div className="lb-audio">
            <div className="lb-audio-ico"><Music size={40} /></div>
            <div className="lb-audio-name">{shown.name}</div>
            <audio
              key={shown.id}
              src={shown.view}
              controls
              autoPlay
              {...(restricted ? (LOCKED_MEDIA as unknown as AudioHTMLAttributes<HTMLAudioElement>) : {})}
            />
          </div>
        ) : shown.media === 'other' ? (
          <div className="lb-audio">
            <div className="lb-audio-ico"><FileText size={40} /></div>
            <div className="lb-audio-name">{shown.name}</div>
            {!restricted && shown.original && (
              <a className="btn" href={shown.original} target="_blank" rel="noopener noreferrer">Open file</a>
            )}
          </div>
        ) : (
          <img key={shown.id} src={shown.view} alt={shown.name} draggable={false} />
        )}
      </div>

      {restricted && <div className="wm" style={{ backgroundImage: p.wmUrl }} />}

      {hasV && (
        <div className="vbar" onClick={e => e.stopPropagation()}>
          <div className="vhead"><Layers size={12} /> {vItems.length} versions</div>
          {vItems.map(v => (
            <button
              key={v.id}
              className={`vt${shown.id === v.id ? ' on' : ''}`}
              onClick={() => p.onPickVersion(v)}
              title={v.width && v.height ? `${v.name} · ${v.width}×${v.height}` : v.name}
            >
              {v.thumb
                ? <img src={v.thumb} alt="" draggable={false} />
                : <span className="vt-ph">{v.media === 'audio' ? <Music size={18} /> : v.media === 'video' ? <Play size={18} /> : <FileText size={18} />}</span>}
              {v.primary && <span className="vp">main</span>}
            </button>
          ))}
          {isAdmin && (
            <div className="vadmin">
              {!shownIsPrimary && (
                <button className="btn" onClick={() => p.onVersionAction('primary', shown.id)}>Make main</button>
              )}
              <button className="btn" onClick={() => p.onVersionAction('unlink', shown.id)}>Unlink this</button>
            </div>
          )}
        </div>
      )}

      {p.hasPrev && (
        <button className="lb-nav lb-prev" onClick={e => { e.stopPropagation(); p.onStep(-1); }} title="Previous (←)">
          <ChevronLeft size={30} />
        </button>
      )}
      {p.hasNext && (
        <button className="lb-nav lb-next" onClick={e => { e.stopPropagation(); p.onStep(1); }} title="Next (→)">
          <ChevronRight size={30} />
        </button>
      )}

      <div className="lb-foot" onClick={e => e.stopPropagation()}>
        <button className="lb-fbtn" disabled={!p.hasPrev} onClick={() => p.onStep(-1)}><ChevronLeft size={18} /> Prev</button>
        <span className="lb-count">{p.position}</span>
        <button className="lb-fbtn" disabled={!p.hasNext} onClick={() => p.onStep(1)}>Next <ChevronRight size={18} /></button>
      </div>

      {/* keeps the current main item referenced for versions logic in the parent */}
      <span hidden data-main={current.id} />
    </div>
  );
}