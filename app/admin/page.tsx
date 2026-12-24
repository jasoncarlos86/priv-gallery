'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Users, Eye, Heart, Flag, LogIn, ShieldAlert, TrendingUp, Gauge, MessageCircle, ThumbsDown, Trash2,
  Clock, Hourglass, PlayCircle
} from 'lucide-react';
import { api, ago, usageDue, FileTile, DaysPicker, Avatar, type FileInfo } from './_lib/ui';

type Dash = {
  days: number;
  users: { total: number; suspended: number; viewonly: number };
  active: { today: number; period: number };
  views: { today: number; period: number; people: number };
  time: { totalMs: number; todayMs: number; perPersonMs: number };
  likes: number;
  comments: number;
  dislikes: number;
  logins: { ok: number; bad: number };
  openReports: number;
  daily: { d: string; n: number; people: number }[];
  mostActive: { username: string; views: number; files: number; likes: number; comments: number; ms: number; last: string }[];
  topViewed: { id: string; n: number; people: number }[];
  topLiked: { id: string; n: number }[];
  topCommented: { id: string; n: number; people: number }[];
  topDisliked: { id: string; n: number }[];
  heldImages: { id: string; ms: number; people: number }[];
  watchedThrough: { id: string; pct: number; people: number }[];
  recentComments: { id: string; fileId: string; username: string; body: string; at: string }[];
  sharing: { username: string; n: number; cities: number }[];
  files: Record<string, FileInfo>;
};

const OLD_TABS: Record<string, string> = {
  users: '/admin/users',
  reports: '/admin/reports',
  activity: '/admin/activity',
  folders: '/admin/settings?tab=folders',
  trash: '/admin/settings?tab=trash',
  usage: '/admin/settings?tab=usage'
};

function dur(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function TileGrid({ rows, files, badge, empty }: {
  rows: { id: string }[];
  files: Record<string, FileInfo>;
  badge: (i: number) => string;
  empty: string;
}) {
  if (!rows.length) return <span className="muted">{empty}</span>;
  return (
    <div className="tiles">
      {rows.map((t, i) => <FileTile key={t.id} f={files[t.id] ?? null} badge={badge(i)} />)}
    </div>
  );
}

export default function DashboardPage() {
  const router = useRouter();
  const [days, setDays] = useState(7);
  const [d, setD] = useState<Dash | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);
  const [due, setDue] = useState(false);

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t && OLD_TABS[t]) router.replace(OLD_TABS[t]);
    setDue(usageDue());
  }, [router]);

  const load = useCallback(async () => {
    setLoading(true); setErr('');
    try {
      setD(await api<Dash>(`/api/admin/dashboard?days=${days}`));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => { void load(); }, [load]);

  async function deleteComment(id: string, username: string) {
    if (!window.confirm(`Delete ${username}'s comment?`)) return;
    try {
      await api('/api/engage', { method: 'POST', body: JSON.stringify({ op: 'delete_comment', id }) });
      setD(x => (x ? { ...x, recentComments: x.recentComments.filter(c => c.id !== id), comments: Math.max(0, x.comments - 1) } : x));
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  const maxDay = d ? Math.max(1, ...d.daily.map(x => x.n)) : 1;
  const period = days === 1 ? 'today' : `${days} days`;

  return (
    <main className="wrap">
      <div className="top">
        <h1>Dashboard</h1>
        <span style={{ marginLeft: 'auto' }} />
        <Link className="btn" href="/admin/settings?tab=system&sub=health">Health</Link>
        <button className="btn" disabled={loading} onClick={() => void load()}>Refresh</button>
        <DaysPicker value={days} onChange={setDays} />
      </div>

      {due && (
        <Link href="/admin/settings?tab=usage" className="hint" style={{ display: 'flex', gap: 8, alignItems: 'center', textDecoration: 'none' }}>
          <Gauge size={16} /> Monthly check: see how much of your free ImageKit, Neon and Vercel plans you’ve used
        </Link>
      )}

      <nav className="admin-shortcuts" aria-label="Common tasks" data-tour="shortcuts">
        <Link href="/admin/settings?tab=folders&sub=inbox"><strong>Inbox</strong><span>File what was sent in</span></Link>
        <Link href="/admin/duplicates"><strong>Duplicates</strong><span>Clear out copies</span></Link>
        <Link href="/admin/settings?tab=access&sub=signups"><strong>Access requests</strong><span>Let new people in</span></Link>
        <Link href="/admin/settings?tab=cleanup&sub=backup"><strong>Backup</strong><span>Download your data</span></Link>
      </nav>
      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}
      {loading && !d && <p className="muted">Loading…</p>}

      {d && (
        <>
          <div className="stats" data-tour="stats">
            <Link href="/admin/users" className="stat">
              <span className="k"><Users size={14} /> Active today</span>
              <span className="v">{d.active.today}</span>
              <span className="s">{d.active.period} in {period} · {d.users.total} users</span>
            </Link>
            <div className="stat">
              <span className="k"><Eye size={14} /> Views</span>
              <span className="v">{d.views.period}</span>
              <span className="s">{d.views.today} today · by {d.views.people} people</span>
            </div>
            <div className="stat">
              <span className="k"><Clock size={14} /> Time spent</span>
              <span className="v">{dur(d.time.totalMs)}</span>
              <span className="s">{dur(d.time.todayMs)} today · {dur(d.time.perPersonMs)} per person</span>
            </div>
            <div className="stat">
              <span className="k"><Heart size={14} /> Likes</span>
              <span className="v">{d.likes}</span>
              <span className="s">in {period}</span>
            </div>
            <div className="stat">
              <span className="k"><MessageCircle size={14} /> Comments</span>
              <span className="v">{d.comments}</span>
              <span className="s">in {period}</span>
            </div>
            <div className="stat">
              <span className="k"><ThumbsDown size={14} /> Dislikes</span>
              <span className="v">{d.dislikes}</span>
              <span className="s">in {period} · only you see these</span>
            </div>
            <Link href="/admin/activity" className={`stat${d.logins.bad >= 5 ? ' warn' : ''}`}>
              <span className="k"><LogIn size={14} /> Sign-ins today</span>
              <span className="v">{d.logins.ok}</span>
              <span className="s">{d.logins.bad} failed</span>
            </Link>
            <Link href="/admin/reports" className={`stat${d.openReports ? ' warn' : ''}`}>
              <span className="k"><Flag size={14} /> Open reports</span>
              <span className="v">{d.openReports}</span>
              <span className="s">{d.openReports ? 'need a look' : 'all clear'}</span>
            </Link>
            <div className={`stat${d.sharing.length ? ' warn' : ''}`}>
              <span className="k"><ShieldAlert size={14} /> Possible sharing</span>
              <span className="v">{d.sharing.length}</span>
              <span className="s">3+ devices or 2+ cities</span>
            </div>
          </div>

          <div className="dash-grid">
            <section className="panel">
              <h2><TrendingUp size={15} /> Views per day <span className="muted">{period}</span></h2>
              {d.daily.length === 0 ? (
                <span className="muted">No views recorded yet.</span>
              ) : (
                <>
                  <div className="bars">
                    {d.daily.map(x => (
                      <div
                        key={x.d}
                        className={`b${x.n ? '' : ' zero'}`}
                        style={{ height: `${Math.max(3, (x.n / maxDay) * 100)}%` }}
                        title={`${x.d}: ${x.n} views by ${x.people} people`}
                      />
                    ))}
                  </div>
                  <div className="bars-x">
                    <span>{d.daily[0]?.d}</span>
                    <span>{d.daily[d.daily.length - 1]?.d}</span>
                  </div>
                </>
              )}
            </section>

            <section className="panel">
              <h2><Users size={15} /> Most active <span className="muted">{period}</span></h2>
              {d.mostActive.length === 0 ? (
                <span className="muted">Nobody has opened anything yet.</span>
              ) : (
                <div className="rank">
                  {d.mostActive.map(m => (
                    <Link key={m.username} href={`/admin/users/${encodeURIComponent(m.username)}`}>
                      <Avatar name={m.username} />
                      <span>{m.username}</span>
                      <span className="muted">{ago(m.last)}</span>
                      <span className="n">{m.views} views · {dur(m.ms)} · {m.likes} likes</span>
                    </Link>
                  ))}
                </div>
              )}
            </section>
          </div>

          <div className="dash-grid">
            <section className="panel">
              <h2><Hourglass size={15} /> Held attention <span className="muted">avg time · people</span></h2>
              <TileGrid
                rows={d.heldImages}
                files={d.files}
                badge={i => `${dur(d.heldImages[i].ms)} · ${d.heldImages[i].people}p`}
                empty="No viewing time recorded yet."
              />
            </section>
            <section className="panel">
              <h2><PlayCircle size={15} /> Watched through <span className="muted">avg played · people</span></h2>
              <TileGrid
                rows={d.watchedThrough}
                files={d.files}
                badge={i => `${d.watchedThrough[i].pct}% · ${d.watchedThrough[i].people}p`}
                empty="No videos played yet."
              />
            </section>
          </div>

          <div className="dash-grid">
            <section className="panel">
              <h2><Eye size={15} /> Most viewed <span className="muted">views · people</span></h2>
              <TileGrid rows={d.topViewed} files={d.files} badge={i => `${d.topViewed[i].n} · ${d.topViewed[i].people}p`} empty="No views yet." />
            </section>
            <section className="panel">
              <h2><Heart size={15} /> Most liked <span className="muted">people</span></h2>
              <TileGrid rows={d.topLiked} files={d.files} badge={i => `${d.topLiked[i].n}♥`} empty="No likes yet." />
            </section>
          </div>

          <div className="dash-grid">
            <section className="panel">
              <h2><MessageCircle size={15} /> Most commented <span className="muted">comments · people</span></h2>
              <TileGrid rows={d.topCommented} files={d.files} badge={i => `${d.topCommented[i].n} · ${d.topCommented[i].people}p`} empty="No comments yet." />
            </section>
            <section className="panel">
              <h2><ThumbsDown size={15} /> Most disliked <span className="muted">people</span></h2>
              <TileGrid rows={d.topDisliked} files={d.files} badge={i => `${d.topDisliked[i].n}👎`} empty="No dislikes yet." />
            </section>
          </div>

          <section className="panel" style={{ marginBottom: 12 }}>
            <h2><MessageCircle size={15} /> Latest comments</h2>
            {d.recentComments.length === 0 ? (
              <span className="muted">No comments yet.</span>
            ) : (
              <div className="rank">
                {d.recentComments.map(c => (
                  <div className="r" key={c.id} style={{ alignItems: 'flex-start' }}>
                    <div style={{ width: 52, flex: '0 0 52px' }}>
                      <FileTile f={d.files[c.fileId] ?? null} />
                    </div>
                    <div style={{ minWidth: 0, display: 'grid', gap: 2 }}>
                      <span>
                        <Link href={`/admin/users/${encodeURIComponent(c.username)}`} style={{ color: 'inherit' }}><b>{c.username}</b></Link>
                        <span className="muted"> · {ago(c.at)}</span>
                      </span>
                      <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{c.body}</span>
                    </div>
                    <button
                      className="btn btn-danger btn-ic"
                      style={{ marginLeft: 'auto', padding: '4px 8px', fontSize: 11 }}
                      onClick={() => void deleteComment(c.id, c.username)}
                      title="Delete comment"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {d.sharing.length > 0 && (
            <section className="panel" style={{ marginBottom: 12 }}>
              <h2><ShieldAlert size={15} /> Possible account sharing</h2>
              <div className="rank">
                {d.sharing.map(s => (
                  <Link key={s.username} href={`/admin/users/${encodeURIComponent(s.username)}`}>
                    <Avatar name={s.username} />
                    <span>{s.username}</span>
                    <span className="n">{s.n} devices · {s.cities} cities</span>
                  </Link>
                ))}
              </div>
              <span className="muted">Cities come from IP addresses — mobile data and VPNs make them rough. Check the devices before acting.</span>
            </section>
          )}
        </>
      )}
    </main>
  );
}