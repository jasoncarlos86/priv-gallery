'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Users, Eye, Heart, Flag, LogIn, ShieldAlert, TrendingUp, Gauge } from 'lucide-react';
import { api, ago, usageDue, FileTile, DaysPicker, Avatar, type FileInfo } from './_lib/ui';

type Dash = {
  days: number;
  users: { total: number; suspended: number; viewonly: number };
  active: { today: number; period: number };
  views: { today: number; period: number; people: number };
  likes: number;
  logins: { ok: number; bad: number };
  openReports: number;
  daily: { d: string; n: number; people: number }[];
  mostActive: { username: string; views: number; files: number; likes: number; last: string }[];
  topViewed: { id: string; n: number; people: number }[];
  topLiked: { id: string; n: number }[];
  sharing: { username: string; n: number; cities: number }[];
  files: Record<string, FileInfo>;
};

// old Settings links (?tab=…) land on their new pages
const OLD_TABS: Record<string, string> = {
  users: '/admin/users',
  reports: '/admin/reports',
  activity: '/admin/activity',
  folders: '/admin/settings?tab=folders',
  trash: '/admin/settings?tab=trash',
  usage: '/admin/settings?tab=usage'
};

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

  const maxDay = d ? Math.max(1, ...d.daily.map(x => x.n)) : 1;
  const period = days === 1 ? 'today' : `${days} days`;

  return (
    <main className="wrap">
      <div className="top">
        <h1>Dashboard</h1>
        <span style={{ marginLeft: 'auto' }} />
        <DaysPicker value={days} onChange={setDays} />
      </div>

      {due && (
        <Link href="/admin/settings?tab=usage" className="hint" style={{ display: 'flex', gap: 8, alignItems: 'center', textDecoration: 'none' }}>
          <Gauge size={16} /> Monthly check: have a look at ImageKit, Neon and Vercel usage →
        </Link>
      )}

      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}
      {loading && !d && <p className="muted">Loading…</p>}

      {d && (
        <>
          <div className="stats">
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
              <span className="k"><Heart size={14} /> Likes</span>
              <span className="v">{d.likes}</span>
              <span className="s">in {period}</span>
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
              <span className="s">accounts on 3+ devices or 2+ cities</span>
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
                      <span className="n">{m.views} views · {m.likes} ♥</span>
                    </Link>
                  ))}
                </div>
              )}
            </section>
          </div>

          <div className="dash-grid">
            <section className="panel">
              <h2><Eye size={15} /> Most viewed <span className="muted">views · people</span></h2>
              {d.topViewed.length === 0 ? (
                <span className="muted">No views yet.</span>
              ) : (
                <div className="tiles">
                  {d.topViewed.map(t => <FileTile key={t.id} f={d.files[t.id] ?? null} badge={`${t.n} · ${t.people}p`} />)}
                </div>
              )}
            </section>

            <section className="panel">
              <h2><Heart size={15} /> Most liked <span className="muted">people</span></h2>
              {d.topLiked.length === 0 ? (
                <span className="muted">No likes yet.</span>
              ) : (
                <div className="tiles">
                  {d.topLiked.map(t => <FileTile key={t.id} f={d.files[t.id] ?? null} badge={`${t.n}♥`} />)}
                </div>
              )}
            </section>
          </div>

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

          <p className="muted">Comments and dislikes will appear here once they're added.</p>
        </>
      )}
    </main>
  );
}