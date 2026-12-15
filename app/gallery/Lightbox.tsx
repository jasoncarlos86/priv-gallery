'use client';

import { useEffect, useRef, useState, type AudioHTMLAttributes } from 'react';
import {
  Heart, ThumbsDown, MessageCircle, BookmarkPlus, Flag, Trash2, X, ChevronLeft, ChevronRight,
  Copy, Check, Layers, Play, Music, FileText, Info
} from 'lucide-react';
import { fmtSize, LOCKED_MEDIA, type Item, type VItem } from './types';
import Comments, { type C } from './Comments';
import FileStats from './FileStats';

type Engage = { comments: C[]; disliked: boolean; muted: boolean; canModerate: boolean };
type Panel = 'comments' | 'stats' | null;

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

  /* ---- comments + dislike for the file on screen ---- */
  const [eng, setEng] = useState<Engage | null>(null);
  const [panel, setPanel] = useState<Panel>(null);
  const toggle = (which: Exclude<Panel, null>) => setPanel(cur => (cur === which ? null : which));

  useEffect(() => {
    setEng(null);
    let alive = true;
    fetch(`/api/engage?fileId=${encodeURIComponent(shown.id)}`)
      .then(r => (r.ok ? r.json() : null))
      .then((d: Engage | null) => { if (alive && d) setEng(d); })
      .catch(() => {});
    return () => { alive = false; };
  }, [shown.id]);

  async function setDislike(on: boolean) {
    setEng(e => (e ? { ...e, disliked: on } : e));
    try {
      const r = await fetch('/api/engage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'dislike', fileId: shown.id, on })
      });
      if (!r.ok) throw new Error();
    } catch {
      setEng(e => (e ? { ...e, disliked: !on } : e));
    }
  }

  // a like and a dislike can't both be on
  const onHeart = () => {
    if (!p.fav && eng?.disliked) void setDislike(false);
    p.onFav();
  };
  const onDislike = () => {
    const on = !eng?.disliked;
    if (on && p.fav) p.onFav();
    void setDislike(on);
  };

  /* ---- swipe left / right ---- */
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest('video, audio, button, a, input, select, textarea, .vbar, .cmts')) { touch.current = null; return; }
    touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    if (!touch.current) return;
    const dx = e.changedTouches[0].clientX - touch.current.x;
    const dy = e.changedTouches[0].clientY - touch.current.y;
    touch.current = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) p.onStep(dx < 0 ? 1 : -1);
  };

  const nComments = eng?.comments.length ?? 0;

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
        <button className={`lb-icon${p.fav ? ' lb-fav-on' : ''}`} onClick={onHeart} title="Like (F)">
          <Heart size={18} fill={p.fav ? 'currentColor' : 'none'} />
        </button>
        <button
          className={`lb-icon${eng?.disliked ? ' lb-dis-on' : ''}`}
          onClick={onDislike}
          title="Not for me — only the admin sees this"
          disabled={!eng}
        >
          <ThumbsDown size={17} fill={eng?.disliked ? 'currentColor' : 'none'} />
        </button>
        <button
          className={`lb-icon${nComments ? ' with-cnt' : ''}`}
          onClick={() => toggle('comments')}
          title="Comments"
          aria-pressed={panel === 'comments'}
        >
          <MessageCircle size={17} />
          {nComments > 0 && <span className="cnt">{nComments}</span>}
        </button>
        <button className="lb-icon" onClick={p.onCollections} title="Add to other collections">
          <BookmarkPlus size={18} />
        </button>
        {isAdmin && (
          <button
            className="lb-icon"
            onClick={() => toggle('stats')}
            title="Stats — who viewed, liked and disliked this"
            aria-pressed={panel === 'stats'}
            style={panel === 'stats' ? { background: '#1f6feb' } : undefined}
          >
            <Info size={17} />
          </button>
        )}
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

      {panel === 'comments' && eng && (
        <Comments
          fileId={shown.id}
          comments={eng.comments}
          muted={eng.muted}
          canModerate={eng.canModerate}
          onChange={list => setEng(e => (e ? { ...e, comments: list } : e))}
          onClose={() => setPanel(null)}
        />
      )}

      {panel === 'stats' && isAdmin && (
        <FileStats fileId={shown.id} onClose={() => setPanel(null)} />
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

      <span hidden data-main={current.id} />
    </div>
  );
}