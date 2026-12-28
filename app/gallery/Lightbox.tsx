'use client';

import { useEffect, useRef, useState, type AudioHTMLAttributes, type SyntheticEvent } from 'react';
import * as Menu from '@radix-ui/react-dropdown-menu';
import {
  Heart, ThumbsDown, Flag, Trash2, ArrowLeft, ChevronLeft, ChevronRight, ChevronDown, Check, MoreHorizontal, Link2,
  Share2, Layers, Play, Pause, Music, FileText, Images, ZoomIn, ZoomOut, RefreshCw, X
} from 'lucide-react';
import { fmtSize, prettyName, LOCKED_MEDIA, type Item, type VItem, type Media } from './types';
import Comments, { type C } from './Comments';
import Masonry from './Masonry';
import Tile from './Tile';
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

const SPEEDS = [3, 5, 10];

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
  /** In the inbox: deleted for good, not moved to the trash. */
  forever?: boolean;
  onPickVersion: (v: VItem) => void;
  onVersionAction: (op: 'primary' | 'unlink', fileId: string) => void;
  onTag: (t: { id: string; name: string }) => void;
  onSimilar?: (it: Item) => void;
  /** The pictures followed from "More like this", oldest first. */
  trail: Item[];
  /** Where the trail started. */
  start: Item;
  onFollow: (it: Item) => void;
  /** Go back to a point on the trail (-1 = the start). */
  onRewind: (index: number) => void;
  /** One press: onto the board used last. Missing for view-only accounts. */
  onSave?: (it: Item) => void;
  isSaved: (id: string) => boolean;
  boardName: string;
  isFav: (id: string) => boolean;
  onFavItem: (it: Item) => void;
}) {
  const { current, shown, alt, vItems, isAdmin, restricted } = p;
  const hasV = vItems.length > 1;
  const shownIsPrimary = !!vItems.find(v => v.id === shown.id)?.primary;
  const canCopy = !restricted && !!shown.original;
  const playable = shown.media === 'video' || shown.media === 'audio';

  const [statsOpen, setStatsOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [zoom, setZoom] = useState(false);
  /** Some originals (HEIC, say) don't open in every browser: zoom the converted copy then. */
  const [badOriginal, setBadOriginal] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { setZoom(false); setBadOriginal(false); setFailed(false); setAttempt(0); }, [shown.id, shown.view]);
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

  /* ---- more like this: loaded once the person has settled on a picture ---- */
  const [related, setRelated] = useState<Item[] | null>(null);
  const relatedRef = useRef<Item[]>([]);
  relatedRef.current = related ?? [];
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
    setRelated(null);
    const c = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/related?fileId=${encodeURIComponent(shown.id)}`, { signal: c.signal })
        .then(r => (r.ok ? r.json() : { items: [] }))
        .then((d: { items?: Item[] }) => { if (!c.signal.aborted) setRelated(d.items ?? []); })
        .catch(() => { if (!c.signal.aborted) setRelated([]); });
    }, 350);
    return () => { clearTimeout(t); c.abort(); };
  }, [shown.id]);
  // → while following a trail: on to the closest picture not seen on it yet
  const trailRef = useRef(p.trail);
  trailRef.current = p.trail;
  const followRef = useRef(p.onFollow);
  followRef.current = p.onFollow;
  useEffect(() => {
    const on = () => {
      const seen = new Set([p.start.id, ...trailRef.current.map(x => x.id)]);
      const next = relatedRef.current.find(x => !seen.has(x.id));
      if (next) followRef.current(next);
    };
    window.addEventListener('gallery:follow', on);
    return () => window.removeEventListener('gallery:follow', on);
  }, [p.start.id]);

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

  const saveRef = useRef<(() => void) | undefined>(undefined);
  saveRef.current = p.onSave ? () => p.onSave?.(shown) : undefined;
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('.gm') || (e.target as HTMLElement | null)?.closest('input,textarea,select,video,audio,[contenteditable]')) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'p') setPlaying(x => !x);
      else if (k === 'z') setZoom(x => !x);
      else if (k === 's') saveRef.current?.();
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
    if (!t.closest('.lb-media') || t.closest('video, audio, button, a, input, select, textarea, .vbar')) { touch.current = null; return; }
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
  const title = prettyName(shown.name);
  const facts = [
    shown.width && shown.height ? `${shown.width} × ${shown.height}` : '',
    fmtSize(shown.size),
    shown.created ? new Date(shown.created).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : '',
    alt ? 'another version' : ''
  ].filter(Boolean).join(' · ');
  const visual = shown.media === 'image' || shown.media === 'video';
  const saved = p.isSaved(shown.id);
  const following = p.trail.length > 0;

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className={`lb${playing ? ' theatre' : ''}${zoom ? ' zoomed' : ''}`}
      onTouchStart={zoom ? undefined : onTouchStart}
      onTouchEnd={zoom ? undefined : onTouchEnd}
    >
      <button ref={closeRef} className="icon-btn lb-back" data-tour="viewer-back" onClick={following ? () => p.onRewind(p.trail.length - 2) : p.onClose}
        aria-label={following ? 'Back to the previous picture' : 'Back to the gallery'} title="Back (Esc)"><ArrowLeft size={24} /></button>

      {p.hasPrev && <button className="icon-btn lb-nav lb-prev" onClick={() => p.onStep(-1)} aria-label="Previous" title="Previous (←)"><ChevronLeft size={28} /></button>}
      {p.hasNext && <button className="icon-btn lb-nav lb-next" onClick={() => p.onStep(1)} aria-label="Next" title="Next (→)"><ChevronRight size={28} /></button>}

      <div className="lb-scroll" ref={scroller} onClick={e => { if (e.target === e.currentTarget) p.onClose(); }}>
        {following && (
          <nav className="trail" aria-label="Your trail">
            <button type="button" onClick={() => p.onRewind(-1)} title={prettyName(p.start.name)}>{p.start.thumb && <img src={p.start.thumb} alt="Where you started" />}</button>
            {p.trail.map((x, i) => (
              <button type="button" key={`${x.id}${i}`} aria-current={i === p.trail.length - 1 ? 'step' : undefined} onClick={() => p.onRewind(i)} title={prettyName(x.name)}>
                {x.thumb && <img src={x.thumb} alt={prettyName(x.name)} />}
              </button>
            ))}
            <span>{p.trail.length} {p.trail.length === 1 ? 'step' : 'steps'} away from where you started</span>
            <button type="button" className="trail-x" onClick={p.onClose} aria-label="Leave the trail"><X size={18} /></button>
          </nav>
        )}

        <article className="closeup">
          <div className="lb-stage">
            <div className={`lb-media${zoom ? ' lb-zoomed' : ''}`}>
              {failed ? (
                <div className="viewer-failed" role="alert"><p>This file didn’t load.</p><button className="btn" onClick={() => { setFailed(false); setAttempt(a => a + 1); }}><RefreshCw size={17} /> Try again</button></div>
              ) : shown.media === 'video' ? (
                <video key={`${shown.id}:${attempt}`} onError={() => setFailed(true)} src={shown.view} poster={shown.thumb || undefined} controls autoPlay playsInline {...mediaHandlers} {...(restricted ? LOCKED_MEDIA : {})} />
              ) : shown.media === 'audio' ? (
                <div className="lb-audio">
                  <span className="lb-audio-ico"><Music size={44} /></span>
                  <audio key={`${shown.id}:${attempt}`} onError={() => setFailed(true)} src={shown.view} controls autoPlay {...mediaHandlers} {...(restricted ? (LOCKED_MEDIA as unknown as AudioHTMLAttributes<HTMLAudioElement>) : {})} />
                </div>
              ) : shown.media === 'other' ? (
                <div className="lb-audio">
                  <span className="lb-audio-ico"><FileText size={44} /></span>
                  {!restricted && shown.original && <a className="btn" href={shown.original} target="_blank" rel="noopener noreferrer">Open file</a>}
                </div>
              ) : (
                <img key={`${shown.id}:${attempt}`} src={zoom && shown.original && !badOriginal ? shown.original : shown.view} alt={title} draggable={false} onError={() => (zoom && !badOriginal ? setBadOriginal(true) : setFailed(true))}
                  style={!zoom && shown.width && shown.height ? { aspectRatio: `${shown.width} / ${shown.height}`, backgroundImage: shown.thumb ? `url("${shown.thumb}")` : undefined } : undefined}
                  onClick={() => setZoom(x => !x)} />
              )}
            </div>
            <div className="lb-over">
              {playing && <button type="button" className="btn" onClick={() => setSpeed(s => SPEEDS[(SPEEDS.indexOf(s) + 1) % SPEEDS.length])} title="Seconds per picture">{speed} s each</button>}
              <button type="button" className="icon-btn" onClick={() => setPlaying(x => !x)} aria-pressed={playing} aria-label={playing ? 'Stop the slideshow' : 'Slideshow'} title="Slideshow (P)">{playing ? <Pause size={20} /> : <Play size={20} />}</button>
              {shown.media === 'image' && <button type="button" className="icon-btn" aria-pressed={zoom} aria-label={zoom ? 'Fit to the screen' : 'Zoom in'} title="Zoom (Z)" onClick={() => setZoom(x => !x)}>{zoom ? <ZoomOut size={20} /> : <ZoomIn size={20} />}</button>}
            </div>
            {hasV && !following && (
              <div className="vbar">
                <span className="vhead"><Layers size={15} /> {vItems.length} versions</span>
                {vItems.map(v => (
                  <button key={v.id} type="button" className={`vt${shown.id === v.id ? ' on' : ''}`} onClick={() => p.onPickVersion(v)} title={v.width && v.height ? `${v.name} · ${v.width}×${v.height}` : v.name}>
                    {v.thumb ? <img src={v.thumb} alt="" draggable={false} /> : <span className="vt-ph">{v.media === 'audio' ? <Music size={18} /> : v.media === 'video' ? <Play size={18} /> : <FileText size={18} />}</span>}
                    {v.primary && <span className="vp">main</span>}
                  </button>
                ))}
                {isAdmin && !shownIsPrimary && <button className="btn" onClick={() => p.onVersionAction('primary', shown.id)}>Make main</button>}
                {isAdmin && <button className="btn" onClick={() => p.onVersionAction('unlink', shown.id)}>Unlink this</button>}
              </div>
            )}
          </div>

          <aside className="lb-side">
            <div className="lb-actions" data-tour="viewer-actions">
              <button type="button" className={`icon-btn${p.fav ? ' red' : ''}`} onClick={onHeart} aria-label={p.fav ? 'Remove from Favourites' : 'Add to Favourites'} aria-pressed={undefined} title="Like (F)"><Heart size={23} fill={p.fav ? 'currentColor' : 'none'} /></button>
              <button type="button" className={`icon-btn${eng?.disliked ? ' gold' : ''}`} onClick={onDislike} disabled={!eng} aria-label={eng?.disliked ? 'Undo “not for me”' : 'Not for me'} title="Not for me. Only the admin sees this"><ThumbsDown size={21} fill={eng?.disliked ? 'currentColor' : 'none'} /></button>
              {canCopy && <button type="button" className="icon-btn" onClick={() => setSharing(true)} aria-label="Share" title="Share a link that works for 10 minutes"><Share2 size={21} /></button>}
              <Menu.Root modal={false}>
                <Menu.Trigger asChild><button type="button" className="icon-btn" aria-label="More"><MoreHorizontal size={23} /></button></Menu.Trigger>
                <Menu.Portal>
                  <Menu.Content className="menu" align="start" sideOffset={8} collisionPadding={12}>
                    {canCopy && <Menu.Item className="menu-item" onSelect={p.onCopy}><Link2 size={19} /> {p.copied ? 'Copied' : 'Copy file link'}</Menu.Item>}
                    {p.onSimilar && visual && <Menu.Item className="menu-item" onSelect={() => p.onSimilar?.(shown)}><Images size={19} /> See all lookalikes</Menu.Item>}
                    {!isAdmin && <Menu.Item className="menu-item" onSelect={p.onReport}><Flag size={19} /> Report a problem</Menu.Item>}
                    {isAdmin && <Menu.Item className="menu-item danger" onSelect={p.onTrash}><Trash2 size={19} /> {p.forever ? 'Delete from inbox' : 'Move to Trash'} <kbd>Del</kbd></Menu.Item>}
                  </Menu.Content>
                </Menu.Portal>
              </Menu.Root>
              {isAdmin && visual && <CoverButton fileId={shown.id} />}
              {isAdmin && shown.media === 'image' && <SigninButton fileId={shown.id} />}
              <span className="lb-save">
                {p.onSave ? (
                  <>
                    <button type="button" className="lb-board" onClick={p.onCollections} title="Choose a board"><span>{p.boardName || 'Pick a board'}</span> <ChevronDown size={18} /></button>
                    <button type="button" className={`btn btn-primary${saved ? ' done' : ''}`} onClick={() => p.onSave?.(shown)} title="Save (S)">{saved ? <><Check size={17} /> Saved</> : 'Save'}</button>
                  </>
                ) : <button type="button" className="btn btn-primary" onClick={p.onCollections}>Add to a list</button>}
              </span>
            </div>

            <h2>{title}</h2>
            <p className="lb-facts">{facts}</p>
            <TagStrip fileId={shown.id} isAdmin={isAdmin} onTag={p.onTag} />
            {isAdmin && <PromptBox fileId={shown.id} versionIds={vItems.map(v => v.id)} />}

            {isAdmin && (
              <div className="seg lb-tabs" role="group" aria-label="Panel">
                <button type="button" aria-pressed={!statsOpen} onClick={() => setStatsOpen(false)}>Comments {nComments > 0 && nComments}</button>
                <button type="button" aria-pressed={statsOpen} onClick={() => setStatsOpen(true)}>Who saw this</button>
              </div>
            )}
            {statsOpen && isAdmin ? <FileStats fileId={shown.id} onClose={() => setStatsOpen(false)} /> : eng ? (
              <Comments fileId={shown.id} comments={eng.comments} muted={eng.muted} canModerate={eng.canModerate} title={!isAdmin}
                onChange={list => setEng(e => (e ? { ...e, comments: list } : e))} />
            ) : <div className="cmts"><p className="cmts-empty">Loading comments…</p></div>}
          </aside>
        </article>

        {!playing && (
          <section className="lb-more" data-tour="more-like" aria-label="More like this">
            <h2>{following ? 'Keep following' : 'More like this'}</h2>
            {related === null ? <div className="feed-skeleton">{Array.from({ length: 6 }, (_, i) => <span key={i} />)}</div>
              : related.length ? (
                <Masonry items={related} density="balanced" render={(it, _i, ratio) => (
                  <Tile it={it} ratio={ratio} selecting={false} selected={false} isNew={false} fav={p.isFav(it.id)} saved={p.isSaved(it.id)}
                    onActivate={() => p.onFollow(it)} onFav={() => p.onFavItem(it)} onSave={p.onSave ? () => p.onSave?.(it) : undefined} />
                )} />
              ) : <p className="muted">Nothing else to show next to this one yet.</p>}
          </section>
        )}
      </div>

      {restricted && <div className="wm" style={{ backgroundImage: p.wmUrl }} />}
      {sharing && <ShareSheet item={shown} onClose={() => setSharing(false)} />}
      <span hidden data-main={current.id} data-pos={p.position} />
    </div>
  );
}
