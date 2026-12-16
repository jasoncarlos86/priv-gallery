'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  X, Info, Eye, Heart, ThumbsDown, MessageCircle, Bookmark, Flag, Layers, Users, Clock, Hourglass, PlayCircle
} from 'lucide-react';
import { fmtSize } from './types';
import './comments.css';
import './stats.css';

type Person = { username: string; at: string | null };
type Stats = {
  file: {
    name: string; folder: string; media: string; uploaded: string | null;
    size: number | null; width: number | null; height: number | null;
  } | null;
  versions: number;
  views: { total: number; people: number; week: number; last: string | null };
  time: { totalMs: number; looks: number; avgMs: number; stayed: number; watchedThrough: number | null };
  daily: { d: string; n: number }[];
  viewers: { username: string; n: number; last: string | null; ms: number }[];
  likes: Person[];
  saves: (Person & { list: string })[];
  dislikes: Person[];
  comments: { n: number; people: number; last: string | null };
  reports: { status: string; reason: string; reporter: string; note: string | null; at: string | null }[];
};

const REASON: Record<string, string> = {
  broken: "Won't load", duplicate: 'Duplicate', wrong_folder: 'Wrong folder', remove: 'Remove it', other: 'Other'
};

function ago(iso: string | null): string {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString();
}

/** 4s · 1m 12s · 2h 5m */
export function dur(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function PersonRow({ name, note }: { name: string; note: string }) {
  return (
    <Link href={`/admin/users/${encodeURIComponent(name)}`} target="_blank" className="fs-person">
      <span className="fs-av">{(name[0] || '?').toUpperCase()}</span>
      <span>{name}</span>
      <span className="n">{note}</span>
    </Link>
  );
}

export default function FileStats({ fileId, onClose }: { fileId: string; onClose: () => void }) {
  const [s, setS] = useState<Stats | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    setS(null);
    setErr('');
    let alive = true;
    fetch(`/api/admin/file-stats?fileId=${encodeURIComponent(fileId)}`)
      .then(async r => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error((d as { error?: string }).error || `Could not load (${r.status})`);
        return d as Stats;
      })
      .then(d => { if (alive) setS(d); })
      .catch(e => { if (alive) setErr((e as Error).message); });
    return () => { alive = false; };
  }, [fileId]);

  const maxDay = s ? Math.max(1, ...s.daily.map(x => x.n)) : 1;
  const openReports = s ? s.reports.filter(r => r.status === 'open').length : 0;
  const isPlayable = s?.file?.media === 'video' || s?.file?.media === 'audio';

  return (
    <div className="cmts" onClick={e => e.stopPropagation()}>
      <div className="cmts-head">
        <Info size={16} /> Stats
        <button className="x" onClick={onClose} aria-label="Close stats"><X size={16} /></button>
      </div>

      <div className="fs-body">
        {err && <p className="gm-err" style={{ margin: 0 }}>{err}</p>}
        {!s && !err && <p className="fs-empty">Loading…</p>}

        {s && (
          <>
            {s.file && (
              <div className="fs-file">
                <b>{s.file.name}</b>
                <span className="muted">
                  in {s.file.folder} · uploaded {ago(s.file.uploaded)}
                  {s.file.uploaded ? ` (${new Date(s.file.uploaded).toLocaleDateString()})` : ''}
                </span>
                <span className="muted">
                  {s.file.width && s.file.height ? `${s.file.width}×${s.file.height}` : s.file.media}
                  {s.file.size ? ` · ${fmtSize(s.file.size)}` : ''}
                  {s.versions > 1 ? ' · ' : ''}
                  {s.versions > 1 && <><Layers size={11} style={{ verticalAlign: '-1px' }} /> {s.versions} versions</>}
                </span>
              </div>
            )}

            <div className="fs-nums">
              <div className="fs-num">
                <span className="k"><Eye size={12} /> Views</span>
                <span className="v">{s.views.total}</span>
                <span className="s">{s.views.people} people</span>
              </div>
              <div className="fs-num">
                <span className="k"><Clock size={12} /> Watched</span>
                <span className="v">{dur(s.time.totalMs)}</span>
                <span className="s">avg {dur(s.time.avgMs)} a look</span>
              </div>
              {isPlayable ? (
                <div className="fs-num">
                  <span className="k"><PlayCircle size={12} /> Played</span>
                  <span className="v">{s.time.watchedThrough == null ? '—' : `${s.time.watchedThrough}%`}</span>
                  <span className="s">of it, on average</span>
                </div>
              ) : (
                <div className="fs-num">
                  <span className="k"><Hourglass size={12} /> Stayed 10s+</span>
                  <span className="v">{s.time.stayed}</span>
                  <span className="s">people</span>
                </div>
              )}
              <div className="fs-num">
                <span className="k"><Heart size={12} /> Likes</span>
                <span className="v">{s.likes.length}</span>
                <span className="s">{s.saves.length} other saves</span>
              </div>
              <div className="fs-num">
                <span className="k"><ThumbsDown size={12} /> Dislikes</span>
                <span className="v">{s.dislikes.length}</span>
                <span className="s">only you see these</span>
              </div>
              <div className="fs-num">
                <span className="k"><MessageCircle size={12} /> Comments</span>
                <span className="v">{s.comments.n}</span>
                <span className="s">{s.comments.people} people</span>
              </div>
              <div className="fs-num">
                <span className="k"><Eye size={12} /> This week</span>
                <span className="v">{s.views.week}</span>
                <span className="s">last {ago(s.views.last)}</span>
              </div>
              <div className={`fs-num${openReports ? ' warn' : ''}`}>
                <span className="k"><Flag size={12} /> Reports</span>
                <span className="v">{s.reports.length}</span>
                <span className="s">{openReports} open</span>
              </div>
            </div>

            {s.daily.length > 0 && (
              <div className="fs-sec">
                <h4><Eye size={12} /> Views, last 14 days</h4>
                <div className="fs-bars">
                  {s.daily.map(x => (
                    <i
                      key={x.d}
                      className={x.n ? undefined : 'z'}
                      style={{ height: `${Math.max(4, (x.n / maxDay) * 100)}%` }}
                      title={`${x.d}: ${x.n}`}
                    />
                  ))}
                </div>
                <div className="fs-axis">
                  <span>{s.daily[0]?.d.slice(5)}</span>
                  <span>today</span>
                </div>
              </div>
            )}

            <div className="fs-sec">
              <h4><Users size={12} /> Viewed most by</h4>
              {s.viewers.length === 0 ? (
                <span className="fs-empty">Nobody yet. Your own views aren't counted.</span>
              ) : (
                <div className="fs-people">
                  {s.viewers.map(x => (
                    <PersonRow
                      key={x.username}
                      name={x.username}
                      note={`${x.n}×${x.ms ? ` · ${dur(x.ms)}` : ''} · ${ago(x.last)}`}
                    />
                  ))}
                </div>
              )}
            </div>

            <div className="fs-sec">
              <h4><Heart size={12} /> Liked by</h4>
              {s.likes.length === 0 ? (
                <span className="fs-empty">No likes.</span>
              ) : (
                <div className="fs-people">
                  {s.likes.map(x => <PersonRow key={x.username} name={x.username} note={ago(x.at)} />)}
                </div>
              )}
            </div>

            {s.saves.length > 0 && (
              <div className="fs-sec">
                <h4><Bookmark size={12} /> Saved to collections</h4>
                <div className="fs-people">
                  {s.saves.map((x, i) => (
                    <PersonRow key={`${x.username}-${i}`} name={x.username} note={`${x.list} · ${ago(x.at)}`} />
                  ))}
                </div>
              </div>
            )}

            <div className="fs-sec">
              <h4><ThumbsDown size={12} /> Disliked by</h4>
              {s.dislikes.length === 0 ? (
                <span className="fs-empty">No dislikes.</span>
              ) : (
                <div className="fs-people">
                  {s.dislikes.map(x => <PersonRow key={x.username} name={x.username} note={ago(x.at)} />)}
                </div>
              )}
            </div>

            {s.reports.length > 0 && (
              <div className="fs-sec">
                <h4><Flag size={12} /> Reports</h4>
                <div className="fs-people">
                  {s.reports.map((r, i) => (
                    <div className="fs-rep" key={i}>
                      <span>
                        <b>{REASON[r.reason] || r.reason}</b> — {r.reporter}
                        <span className="muted"> · {ago(r.at)} · {r.status}</span>
                      </span>
                      {r.note && <span className="muted">“{r.note}”</span>}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}