'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  ArrowLeft, Eye, Heart, Bookmark, Smartphone, Monitor, Tablet, MapPin, Compass, ScrollText,
  ThumbsDown, MessageCircle, Trash2, Ban, Clock, Hourglass
} from 'lucide-react';
import { api, ago, when, folderName, FileTile, DaysPicker, Avatar, type FileInfo } from '../../_lib/ui';
import { LABEL } from '../../_lib/activity-panel';

type Device = {
  id: string; firstSeen: string; lastSeen: string; hits: number;
  browser: string | null; os: string | null; kind: string | null;
  ip: string | null; country: string | null; city: string | null;
  info: { screen?: string; tz?: string; lang?: string; touch?: boolean; app?: boolean } | null;
};
type TasteRow = {
  name: string; views: number; likes: number; dislikes: number; comments: number; seconds: number; score: number;
};
type Profile = {
  username: string;
  account: {
    status: string; created: string | null; lastLogin: string | null; expires: string | null;
    restricted: boolean; folders: string[] | null;
  } | null;
  muted: boolean;
  days: number;
  counts: {
    views: number; files: number; allViews: number; likes: number; saved: number; lists: number;
    dislikes: number; comments: number; devices: number;
  };
  time: { periodMs: number; looks: number; avgMs: number; allMs: number };
  taste: { folders: TasteRow[]; media: TasteRow[]; coverage: { known: number; total: number } };
  devices: Device[];
  longest: { id: string; ms: number; looks: number }[];
  views: { id: string; at: string; device: string | null }[];
  likes: { id: string; at: string; list: string; heart: boolean }[];
  dislikes: { id: string; at: string }[];
  comments: { id: string; fileId: string; body: string; at: string }[];
  logs: { id: number; at: string; action: string; target: string | null; ip: string | null; detail: string | null }[];
  files: Record<string, FileInfo>;
};

const MEDIA_LABEL: Record<string, string> = { image: 'Images', video: 'Videos', audio: 'Audio', other: 'Other' };

function dur(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function KindIcon({ kind }: { kind: string | null }) {
  if (kind === 'phone') return <Smartphone size={16} />;
  if (kind === 'tablet') return <Tablet size={16} />;
  return <Monitor size={16} />;
}

function Meter({ rows }: { rows: TasteRow[] }) {
  const max = Math.max(1, ...rows.map(r => r.score));
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      {rows.map(r => (
        <div className="meter" key={r.name}>
          <span className="nm" title={r.name}>{r.name}</span>
          <span className="track">
            <i style={{ width: `${Math.max(0, r.score / max) * 100}%`, background: r.score < 0 ? 'var(--destructive)' : undefined }} />
          </span>
          <span className="num">
            {r.views}👁 {r.likes}♥
            {r.seconds ? ` ${dur(r.seconds * 1000)}` : ''}
            {r.comments ? ` ${r.comments}💬` : ''}
            {r.dislikes ? ` ${r.dislikes}👎` : ''}
          </span>
        </div>
      ))}
    </div>
  );
}

export default function UserProfilePage() {
  const params = useParams<{ username: string }>();
  const username = decodeURIComponent(params?.username ?? '');
  const [days, setDays] = useState(30);
  const [p, setP] = useState<Profile | null>(null);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    if (!username) return;
    setErr('');
    try {
      setP(await api<Profile>(`/api/admin/user-profile?u=${encodeURIComponent(username)}&days=${days}`));
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [username, days]);

  useEffect(() => { void load(); }, [load]);

  async function toggleMute() {
    if (!p) return;
    const on = !p.muted;
    if (on && !window.confirm(`Stop ${username} from commenting?`)) return;
    try {
      await api('/api/engage', { method: 'POST', body: JSON.stringify({ op: 'mute', username, on }) });
      setP(x => (x ? { ...x, muted: on } : x));
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function deleteComment(id: string) {
    if (!window.confirm('Delete this comment?')) return;
    try {
      await api('/api/engage', { method: 'POST', body: JSON.stringify({ op: 'delete_comment', id }) });
      setP(x => (x ? { ...x, comments: x.comments.filter(c => c.id !== id), counts: { ...x.counts, comments: Math.max(0, x.counts.comments - 1) } } : x));
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  const deviceLabel = (id: string | null) => {
    const d = p?.devices.find(x => x.id === id);
    return d ? `${d.browser ?? '?'} · ${d.os ?? '?'}` : 'unknown device';
  };
  const period = days === 1 ? 'today' : `${days} days`;
  const cov = p?.taste.coverage;

  return (
    <main className="wrap">
      <div className="top">
        <Link href="/admin/users" className="btn btn-ic"><ArrowLeft size={15} /> Users</Link>
        <Avatar name={username} />
        <h1>{username}</h1>
        <span style={{ marginLeft: 'auto' }} />
        {p?.account && (
          <button className={`btn btn-ic${p.muted ? ' btn-primary' : ''}`} onClick={() => void toggleMute()}>
            <Ban size={14} /> {p.muted ? 'Unmute' : 'Mute comments'}
          </button>
        )}
        <DaysPicker value={days} onChange={setDays} />
      </div>

      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}
      {!p && !err && <p className="muted">Loading…</p>}

      {p && (
        <>
          {p.account ? (
            <p className="muted" style={{ margin: '0 0 12px' }}>
              <span className={`pill pill-${p.account.status}`}>{p.account.status === 'active' ? 'Active' : 'Suspended'}</span>{' '}
              {p.account.restricted && <><span className="pill pill-vo">View-only</span>{' '}</>}
              {p.muted && <><span className="pill pill-suspended">Muted</span>{' '}</>}
              joined {p.account.created ? new Date(p.account.created).toLocaleDateString() : '—'}
              {' · '}last login {p.account.lastLogin ? ago(p.account.lastLogin) : 'never'}
              {' · '}{p.account.expires ? `expires ${when(p.account.expires)}` : 'no expiry'}
              {' · '}{p.account.folders === null ? 'all folders' : `${p.account.folders.length} folder${p.account.folders.length === 1 ? '' : 's'}: ${p.account.folders.map(folderName).join(', ')}`}
            </p>
          ) : (
            <p className="muted" style={{ margin: '0 0 12px' }}>Admin account (managed in Vercel settings, not here).</p>
          )}

          <div className="stats">
            <div className="stat">
              <span className="k"><Eye size={14} /> Views</span>
              <span className="v">{p.counts.views}</span>
              <span className="s">{p.counts.files} files in {period} · {p.counts.allViews} all time</span>
            </div>
            <div className="stat">
              <span className="k"><Clock size={14} /> Time spent</span>
              <span className="v">{dur(p.time.periodMs)}</span>
              <span className="s">avg {dur(p.time.avgMs)} a look · {dur(p.time.allMs)} all time</span>
            </div>
            <div className="stat">
              <span className="k"><Heart size={14} /> Likes</span>
              <span className="v">{p.counts.likes}</span>
              <span className="s">{p.counts.saved} saved in {p.counts.lists} collection{p.counts.lists === 1 ? '' : 's'}</span>
            </div>
            <div className="stat">
              <span className="k"><ThumbsDown size={14} /> Dislikes</span>
              <span className="v">{p.counts.dislikes}</span>
              <span className="s">all time</span>
            </div>
            <div className="stat">
              <span className="k"><MessageCircle size={14} /> Comments</span>
              <span className="v">{p.counts.comments}</span>
              <span className="s">{p.muted ? 'muted' : 'all time'}</span>
            </div>
            <div className={`stat${p.counts.devices >= 3 ? ' warn' : ''}`}>
              <span className="k"><Smartphone size={14} /> Devices</span>
              <span className="v">{p.counts.devices}</span>
              <span className="s">{new Set(p.devices.map(d => d.city).filter(Boolean)).size} cities</span>
            </div>
          </div>

          <div className="dash-grid">
            <section className="panel">
              <h2>
                <Compass size={15} /> Taste
                {cov && cov.total > 0 && <span className="muted">{Math.round((cov.known / cov.total) * 100)}% of views mapped</span>}
              </h2>
              {p.taste.folders.length === 0 ? (
                <span className="muted">Not enough activity yet.</span>
              ) : (
                <>
                  <span className="muted">Folders — like +3, comment +2, view +1, every 10s looked +1 (max 3), dislike −3</span>
                  <Meter rows={p.taste.folders} />
                  <span className="muted" style={{ marginTop: 6 }}>Kind</span>
                  <Meter rows={p.taste.media.map(m => ({ ...m, name: MEDIA_LABEL[m.name] || m.name }))} />
                </>
              )}
            </section>

            <section className="panel">
              <h2><Hourglass size={15} /> Looked at longest <span className="muted">all time</span></h2>
              {p.longest.length === 0 ? (
                <span className="muted">No viewing time recorded yet.</span>
              ) : (
                <div className="tiles">
                  {p.longest.map(x => (
                    <FileTile
                      key={x.id}
                      f={p.files[x.id] ?? null}
                      badge={dur(x.ms)}
                      title={`${p.files[x.id]?.name ?? 'gone'} · ${dur(x.ms)} over ${x.looks} look${x.looks === 1 ? '' : 's'}`}
                    />
                  ))}
                </div>
              )}
            </section>
          </div>

          <div className="dash-grid">
            <section className="panel">
              <h2><Eye size={15} /> Recently opened <span className="muted">{p.views.length}</span></h2>
              {p.views.length === 0 ? (
                <span className="muted">Nothing opened yet.</span>
              ) : (
                <div className="tiles">
                  {p.views.map((x, i) => (
                    <FileTile
                      key={`${x.id}-${i}`}
                      f={p.files[x.id] ?? null}
                      badge={ago(x.at)}
                      title={`${p.files[x.id]?.name ?? 'gone'} · ${ago(x.at)} · ${deviceLabel(x.device)}`}
                    />
                  ))}
                </div>
              )}
            </section>

            <section className="panel">
              <h2><Heart size={15} /> Liked & saved <span className="muted">{p.likes.length}</span></h2>
              {p.likes.length === 0 ? (
                <span className="muted">Nothing saved yet.</span>
              ) : (
                <div className="tiles">
                  {p.likes.map((x, i) => (
                    <FileTile
                      key={`${x.id}-${i}`}
                      f={p.files[x.id] ?? null}
                      badge={x.heart ? '♥' : x.list.slice(0, 10)}
                      title={`${x.heart ? 'Liked' : `Saved to ${x.list}`} · ${ago(x.at)}`}
                    />
                  ))}
                </div>
              )}
              <span className="muted" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <Heart size={12} /> = liked · <Bookmark size={12} /> name = saved to a collection
              </span>
            </section>
          </div>

          <div className="dash-grid">
            <section className="panel">
              <h2><ThumbsDown size={15} /> Disliked <span className="muted">{p.dislikes.length}</span></h2>
              {p.dislikes.length === 0 ? (
                <span className="muted">Nothing disliked.</span>
              ) : (
                <div className="tiles">
                  {p.dislikes.map(x => (
                    <FileTile key={x.id} f={p.files[x.id] ?? null} badge={ago(x.at)} />
                  ))}
                </div>
              )}
            </section>

            <section className="panel">
              <h2><MessageCircle size={15} /> Comments <span className="muted">latest {p.comments.length}</span></h2>
              {p.comments.length === 0 ? (
                <span className="muted">No comments.</span>
              ) : (
                <div className="rank">
                  {p.comments.map(c => (
                    <div className="r" key={c.id} style={{ alignItems: 'flex-start' }}>
                      <div style={{ width: 52, flex: '0 0 52px' }}>
                        <FileTile f={p.files[c.fileId] ?? null} />
                      </div>
                      <div style={{ minWidth: 0, display: 'grid', gap: 2 }}>
                        <span className="muted">{ago(c.at)}</span>
                        <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{c.body}</span>
                      </div>
                      <button
                        className="btn btn-danger btn-ic"
                        style={{ marginLeft: 'auto', padding: '4px 8px', fontSize: 11 }}
                        onClick={() => void deleteComment(c.id)}
                        title="Delete comment"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <div className="dash-grid">
            <section className="panel">
              <h2><Smartphone size={15} /> Devices</h2>
              {p.devices.length === 0 ? (
                <span className="muted">No devices recorded yet — they appear after the next visit.</span>
              ) : (
                <div className="ulist">
                  {p.devices.map(dev => {
                    const ipad = dev.os === 'macOS' && dev.info?.touch;
                    return (
                      <div className="urow" key={dev.id} style={{ padding: '10px 12px' }}>
                        <div style={{ color: 'var(--muted-foreground)' }}><KindIcon kind={ipad ? 'tablet' : dev.kind} /></div>
                        <div className="umain">
                          <div className="uname" style={{ fontSize: 13 }}>
                            {dev.browser ?? 'Unknown browser'} · {ipad ? 'iPadOS' : dev.os ?? 'Unknown OS'}
                            {dev.info?.app && <span className="pill pill-vo">installed app</span>}
                          </div>
                          <div className="umeta">
                            <MapPin size={11} style={{ verticalAlign: '-1px' }} />{' '}
                            {[dev.city, dev.country].filter(Boolean).join(', ') || 'location unknown'}
                            {dev.ip ? ` · ${dev.ip}` : ''}
                            {dev.info?.screen ? ` · screen ${dev.info.screen}` : ''}
                            {dev.info?.tz ? ` · ${dev.info.tz}` : ''}
                          </div>
                          <div className="umeta">
                            first seen {dev.firstSeen ? new Date(dev.firstSeen).toLocaleDateString() : '—'} · last seen {ago(dev.lastSeen)} · {dev.hits} visits
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section className="panel">
              <h2><ScrollText size={15} /> Account activity <span className="muted">latest 40</span></h2>
              {p.logs.length === 0 ? (
                <span className="muted">No activity logged.</span>
              ) : (
                <div className="alist">
                  {p.logs.map(e => (
                    <div key={e.id} className={`arow${e.action === 'login_failed' ? ' bad' : ''}`}>
                      <span className="t">{when(e.at)}</span>
                      <span>
                        <span className="what">{LABEL[e.action] || e.action}</span>
                        {e.target ? <> <b>{e.target}</b></> : null}
                        {e.detail ? <span className="muted"> · {e.detail}</span> : null}
                      </span>
                      <span className="ip">{e.ip}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </main>
  );
}