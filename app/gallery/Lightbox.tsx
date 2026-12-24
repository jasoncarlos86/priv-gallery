'use client';

import { useEffect, useRef, useState, type AudioHTMLAttributes, type SyntheticEvent } from 'react';
import {
  Heart, ThumbsDown, MessageCircle, BookmarkPlus, Flag, Trash2, X, ChevronLeft, ChevronRight,
  Share2, Layers, Play, Pause, Music, FileText, Info, Images, ZoomIn, ZoomOut, RefreshCw
} from 'lucide-react';
import { fmtSize, LOCKED_MEDIA, type Item, type VItem, type Media } from './types';
import Comments, { CommentsHead, type C } from './Comments';
import FileStats from './FileStats';
import { TagStrip } from './TagSheets';
import CoverButton from './CoverButton';
import SigninButton from './SigninButton';
import ShareSheet from './ShareSheet';
import PromptBox from './PromptBox';
import './comments.css';
import './viewer.css';

type Engage = { comments: C[]; disliked: boolean; muted: boolean; canModerate: boolean };
type Playback = { played: number; last: number | null; dur: number };

const DOCK_KEY = 'g.commentsDocked';
const SPEEDS = [3, 5, 10];
const wide = () => typeof window !== 'undefined' && window.matchMedia('(min-width: 900px)').matches;

/** Report one look at a file. keepalive lets it finish even as the page closes. */
function sendDwell(id: string, ms: number, media: Media, pb: Playback | null) {
  const hasMedia = !!pb && pb.dur > 0;
  if (ms < 500 && !(hasMedia && (pb?.played ?? 0) > 0)) return;
  fetch('/api/track', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      op: 'dwell',
      items: [{
        id,
        ms: Math.round(ms),
        media,
        played: hasMedia && pb ? Math.round(pb.played * 1000) : undefined,
        duration: hasMedia && pb ? Math.round(pb.dur * 1000) : undefined
      }]
    }),
    keepalive: true
  }).catch(() => {});
}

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
  onTag: (t: { id: string; name: string }) => void;
  onSimilar?: (it: Item) => void;
}) {
  const { current, shown, alt, vItems, isAdmin, restricted } = p;
  const hasV = vItems.length > 1;
  const shownIsPrimary = !!vItems.find(v => v.id === shown.id)?.primary;
  const canCopy = !restricted && !!shown.original;
  const playable = shown.media === 'video' || shown.media === 'audio';

  /* ---- panels: on big screens comments start open unless you closed them ---- */
  const [commentsOpen, setCommentsOpen] = useState<boolean>(() => {
    if (!wide()) return false;
    try { return localStorage.getItem(DOCK_KEY) !== '0'; } catch { return true; }
  });
  const [statsOpen, setStatsOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { setZoom(false); setFailed(false); setAttempt(0); }, [shown.id, shown.view]);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus({ preventScroll: true });
    return () => { if (before?.isConnected) before.focus({ preventScroll: true }); };
  }, []);
  useEffect(() => {
    const trap = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || document.querySelector('.gm')) return;
      const nodes = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled),a[href],input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]'
      ) ?? []).filter(n => n.getClientRects().length > 0);
      if (!nodes.length) return;
      if (e.shiftKey && document.activeElement === nodes[0]) { e.preventDefault(); nodes.at(-1)?.focus(); }
      else if (!e.shiftKey && document.activeElement === nodes.at(-1)) { e.preventDefault(); nodes[0].focus(); }
    };
    document.addEventListener('keydown', trap);
    return () => document.removeEventListener('keydown', trap);
  }, []);

  const setComments = (open: boolean) => {
    setCommentsOpen(open);
    setStatsOpen(false);
    if (wide()) { try { localStorage.setItem(DOCK_KEY, open ? '1' : '0'); } catch {} }
  };

  /* ---- slideshow: pictures move on by timer, videos when they finish ---- */
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(5);
  const stepRef = useRef(p.onStep);
  stepRef.current = p.onStep;

  useEffect(() => {
    if (!playing || playable) return;
    const t = setTimeout(() => {
      if (p.hasNext) stepRef.current(1);
      else setPlaying(false);
    }, speed * 1000);
    return () => clearTimeout(t);
  }, [playing, speed, shown.id, playable, p.hasNext]);

  const onEnded = () => {
    if (!playing) return;
    if (p.hasNext) stepRef.current(1);
    else setPlaying(false);
  };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('.gm') || (e.target as HTMLElement | null)?.closest('input,textarea,select,video,audio,[contenteditable]')) return;
      if (e.key.toLowerCase() !== 'p' || e.metaKey || e.ctrlKey || e.altKey) return;
      setPlaying(x => !x);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  /* ---- how much of a video/audio actually played (skips and pauses don't count) ---- */
  const playback = useRef<Playback>({ played: 0, last: null, dur: 0 });
  const onMediaMeta = (e: SyntheticEvent<HTMLMediaElement>) => {
    const d = e.currentTarget.duration;
    if (Number.isFinite(d) && d > 0) playback.current.dur = d;
  };
  const onMediaTime = (e: SyntheticEvent<HTMLMediaElement>) => {
    const el = e.currentTarget;
    const t = el.currentTime;
    const pb = playback.current;
    if (!el.paused && !el.seeking && pb.last !== null && t > pb.last && t - pb.last < 1.5) pb.played += t - pb.last;
    pb.last = t;
  };
  const onMediaSeek = (e: SyntheticEvent<HTMLMediaElement>) => { playback.current.last = e.currentTarget.currentTime; };
  const mediaHandlers = {
    onEnded,
    ...(isAdmin ? {} : {
      onLoadedMetadata: onMediaMeta,
      onTimeUpdate: onMediaTime,
      onSeeking: onMediaSeek,
      onSeeked: onMediaSeek
    })
  };

  /* ---- time on screen: counts only while the tab is visible and the window focused ---- */
  useEffect(() => {
    if (isAdmin) return;
    const id = shown.id;
    const media = shown.media;
    playback.current = { played: 0, last: null, dur: 0 };

    const active = () => !document.hidden && document.hasFocus();
    let since: number | null = active() ? Date.now() : null;
    let total = 0;

    const pause = () => { if (since !== null) { total += Date.now() - since; since = null; } };
    const resume = () => { if (since === null && active()) since = Date.now(); };
    const onVis = () => (document.hidden ? pause() : resume());
    const onLeave = () => {
      pause();
      sendDwell(id, total, media, { ...playback.current });
      total = 0;
      playback.current = { ...playback.current, played: 0 };
    };

    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('blur', pause);
    window.addEventListener('focus', resume);
    window.addEventListener('pagehide', onLeave);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('blur', pause);
      window.removeEventListener('focus', resume);
      window.removeEventListener('pagehide', onLeave);
      pause();
      sendDwell(id, total, media, { ...playback.current });
    };
  }, [shown.id, shown.media, isAdmin]);

  /* ---- comments + dislike for the file on screen ---- */
  const [eng, setEng] = useState<Engage | null>(null);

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
    if (t.closest('video, audio, button, a, input, select, textarea, .vbar, .cmts, .lb-tags')) { touch.current = null; return; }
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
  const showStats = statsOpen && isAdmin;
  const showComments = !showStats && commentsOpen;
  const panelOpen = showStats || showComments;

  // admin only: the prompt sits at the top of the comments panel (nothing at all when there's none)
  const promptTop = isAdmin ? <PromptBox fileId={shown.id} versionIds={vItems.map(v => v.id)} /> : null;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={shown.name || "Media viewer"}
      className={`lb lb2${hasV ? ' has-v' : ''}${panelOpen ? ' has-p' : ''}`}
      onClick={p.onClose}
      onTouchStart={zoom ? undefined : onTouchStart}
      onTouchEnd={zoom ? undefined : onTouchEnd}
    >
      <div className="lb-bar" onClick={e => e.stopPropagation()}>
        <span className="lb-count">
          {p.position}
          {shown.size != null && <span className="meta"> · {fmtSize(shown.size)}</span>}
          {alt && <span className="meta"> · another version</span>}
        </span>
        <span className="lb-spacer" />
        <button
          className={`lb-icon${playing ? ' on' : ''}`}
          onClick={() => setPlaying(x => !x)}
          title={playing ? 'Pause slideshow (P)' : 'Slideshow (P)'}
          aria-pressed={playing}
        >
          {playing ? <Pause size={17} /> : <Play size={17} />}
        </button>
        {playing && (
          <button
            className="lb-icon with-cnt"
            onClick={() => setSpeed(s => SPEEDS[(SPEEDS.indexOf(s) + 1) % SPEEDS.length])}
            title="Seconds per picture"
          >
            <span className="cnt lb-speed">{speed}s</span>
          </button>
        )}
        {canCopy && (
          <button className="lb-icon" onClick={() => setSharing(true)} title="Share a link that works for 10 minutes">
            <Share2 size={17} />
          </button>
        )}
        <button className={`lb-icon${p.fav ? ' lb-fav-on' : ''}`} onClick={onHeart} aria-label={p.fav ? "Remove favourite" : "Add favourite"} aria-pressed={p.fav} title="Like (F)">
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
          className={`lb-icon${nComments ? ' with-cnt' : ''}${showComments ? ' on' : ''}`}
          onClick={() => setComments(!showComments)}
          title={showComments ? 'Hide comments' : 'Comments'}
          aria-pressed={showComments}
        >
          <MessageCircle size={17} />
          {nComments > 0 && <span className="cnt">{nComments}</span>}
        </button>
        {p.onSimilar && (shown.media === 'image' || shown.media === 'video') && (
          <button className="lb-icon" onClick={() => p.onSimilar?.(shown)} title="Pictures like this one">
            <Images size={17} />
          </button>
        )}
        <button className="lb-icon" onClick={p.onCollections} title="Add to other collections">
          <BookmarkPlus size={18} />
        </button>
        {isAdmin && (shown.media === 'image' || shown.media === 'video') && <CoverButton fileId={shown.id} />}
        {isAdmin && shown.media === 'image' && <SigninButton fileId={shown.id} />}
        {isAdmin && (
          <button
            className={`lb-icon${showStats ? ' on' : ''}`}
            onClick={() => setStatsOpen(s => !s)}
            title="Stats — who viewed, liked and disliked this"
            aria-pressed={showStats}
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
        {shown.media === 'image' && <button className="lb-icon" aria-pressed={zoom} aria-label={zoom ? 'Fit image' : 'Zoom image'} title={zoom ? 'Fit image' : 'Zoom image'} onClick={() => setZoom(x => !x)}>{zoom ? <ZoomOut size={18} /> : <ZoomIn size={18} />}</button>}
        <button ref={closeRef} className="lb-icon" onClick={p.onClose} aria-label="Close viewer" title="Close (Esc)"><X size={19} /></button>
      </div>

      <div className={`lb-media${zoom ? ' lb-zoomed' : ''}`} onClick={e => e.stopPropagation()}>
        {failed ? <div className="viewer-failed" role="alert"><p>Could not load this file.</p><button className="btn btn-ic" onClick={() => { setFailed(false); setAttempt(a => a + 1); }}><RefreshCw size={15} /> Retry</button><button className="btn" onClick={p.onClose}>Close viewer</button></div> : (
        shown.media === 'video' ? (
          <video
            key={`${shown.id}:${attempt}`}
            onError={() => setFailed(true)}
            src={shown.view}
            poster={shown.thumb || undefined}
            controls
            autoPlay
            playsInline
            {...mediaHandlers}
            {...(restricted ? LOCKED_MEDIA : {})}
          />
        ) : shown.media === 'audio' ? (
          <div className="lb-audio">
            <div className="lb-audio-ico"><Music size={40} /></div>
            <div className="lb-audio-name">{shown.name}</div>
            <audio
              key={`${shown.id}:${attempt}`}
              onError={() => setFailed(true)}
              src={shown.view}
              controls
              autoPlay
              {...mediaHandlers}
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
          <img key={`${shown.id}:${attempt}`} src={shown.view} alt={shown.name} draggable={false} onError={() => setFailed(true)} />
        ))}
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

      <TagStrip fileId={shown.id} isAdmin={isAdmin} onTag={p.onTag} />

      {showComments && (eng ? (
        <Comments
          fileId={shown.id}
          comments={eng.comments}
          muted={eng.muted}
          canModerate={eng.canModerate}
          onChange={list => setEng(e => (e ? { ...e, comments: list } : e))}
          onClose={() => setComments(false)}
          top={promptTop}
        />
      ) : (
        <div className="cmts" onClick={e => e.stopPropagation()}>
          <CommentsHead onClose={() => setComments(false)} />
          {promptTop && <div className="cmts-top">{promptTop}</div>}
          <div className="cmts-list"><p className="cmts-empty">Loading…</p></div>
        </div>
      ))}

      {showStats && <FileStats fileId={shown.id} onClose={() => setStatsOpen(false)} />}
      {sharing && <ShareSheet item={shown} onClose={() => setSharing(false)} />}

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