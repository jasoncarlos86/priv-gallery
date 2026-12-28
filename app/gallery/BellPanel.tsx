'use client';

import { Sparkles, X, Music, FileText, Play, Check, MessageCircle, AtSign, Reply } from 'lucide-react';
import type { BellState } from './types';
import { Pics } from '../components/Arrivals';
import { newsText, type Counts } from '@/lib/arrival-rules';
import './bell.css';

export type Note = {
  id: string;
  kind: 'reply' | 'mention';
  actor: string;
  fileId: string;
  folder: string;
  name: string;
  thumb: string;
  snippet: string;
  at: string;
  read: boolean;
};
export type FeedEntry = { folder: string; name: string; at: string; counts: Counts; thumbs: { id: string; thumb: string; media: string }[] };
export type NotesState = { loading: boolean; err: string; unread: number; items: Note[] };
export type BellTab = 'uploads' | 'notes';

function ago(iso: string): string {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString();
}

export default function BellPanel({
  tab, onTab, bell, feed, onPickBoard, notes, sinceLabel, onClose, onPick, onMarkAll, onSeeAll, onPickNote, onReadAll
}: {
  tab: BellTab;
  onTab: (t: BellTab) => void;
  bell: BellState;
  /** What reached which board, newest first; null while it is being read. */
  feed: FeedEntry[] | null;
  onPickBoard: (folder: string) => void;
  notes: NotesState;
  sinceLabel: string;
  onClose: () => void;
  onPick: (id: string) => void;
  onMarkAll: () => void;
  onSeeAll: () => void;
  onPickNote: (n: Note) => void;
  onReadAll: () => void;
}) {
  return (
    <>
      <div className="bell-shade" onClick={onClose} />
      <div className="bell-panel" role="dialog" aria-label="Notifications">
        <div className="bp-head">
          <div className="bp-tabs" style={{ flex: 1 }}>
            <button aria-pressed={tab === 'uploads'} onClick={() => onTab('uploads')}>
              <Sparkles size={13} /> Uploads {bell.count > 0 && <span className="n">{bell.count > 99 ? '99+' : bell.count}</span>}
            </button>
            <button aria-pressed={tab === 'notes'} onClick={() => onTab('notes')}>
              <MessageCircle size={13} /> Replies & mentions {notes.unread > 0 && <span className="n">{notes.unread}</span>}
            </button>
          </div>
          <button className="bp-close" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>

        {tab === 'uploads' ? (
          <>
            {!bell.loading && !bell.err && bell.count > 0 && (
              <span className="muted">{bell.count}{bell.capped ? '+' : ''} unopened since {sinceLabel}</span>
            )}
            {bell.loading ? (
              <p className="bp-empty">Checking every board…</p>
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
            {!!feed?.length && (
              <section className="bp-feed" aria-label="Added lately">
                <h3>Added lately</h3>
                {feed.map(f => (
                  <button key={f.folder + f.at} className="note" onClick={() => onPickBoard(f.folder)}>
                    <Pics list={f.thumbs.slice(0, 3)} />
                    <span className="tx"><span><b>{f.name}</b></span><span className="s">{newsText(f.counts, false)}</span><span className="t">{ago(f.at)}</span></span>
                  </button>
                ))}
              </section>
            )}
          </>
        ) : (
          <>
            {notes.loading && !notes.items.length ? (
              <p className="bp-empty">Loading…</p>
            ) : notes.err ? (
              <p className="gm-err" style={{ margin: 0 }}>{notes.err}</p>
            ) : notes.items.length === 0 ? (
              <p className="bp-empty">No replies or mentions yet. When someone answers your comment or writes @{'you'}, it shows up here.</p>
            ) : (
              <div className="notes">
                {notes.items.map(n => (
                  <button key={n.id} className={`note${n.read ? '' : ' unread'}`} onClick={() => onPickNote(n)}>
                    <span className="th">
                      {n.thumb ? <img src={n.thumb} alt="" loading="lazy" draggable={false} /> : <FileText size={18} />}
                    </span>
                    <span className="tx">
                      <span>
                        {n.kind === 'reply' ? <Reply size={11} /> : <AtSign size={11} />}{' '}
                        <b>{n.actor}</b> {n.kind === 'reply' ? 'replied to you' : 'mentioned you'}
                      </span>
                      <span className="s">“{n.snippet}”</span>
                      <span className="t">{ago(n.at)}</span>
                    </span>
                    {!n.read && <span className="dotu" aria-label="Unread" />}
                  </button>
                ))}
              </div>
            )}
            <div className="bp-acts">
              <button className="btn btn-ic" disabled={!notes.unread} onClick={onReadAll}>
                <Check size={14} /> Mark all as read
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}