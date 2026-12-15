'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  ArrowLeft, Eye, Heart, Bookmark, Smartphone, Monitor, Tablet, MapPin, Compass, ScrollText
} from 'lucide-react';
import { api, ago, when, folderName, FileTile, DaysPicker, Avatar, type FileInfo } from '../../_lib/ui';
import { LABEL } from '../../_lib/activity-panel';

type Device = {
  id: string; firstSeen: string; lastSeen: string; hits: number;
  browser: string | null; os: string | null; kind: string | null;
  ip: string | null; country: string | null; city: string | null;
  info: { screen?: string; tz?: string; lang?: string; touch?: boolean; app?: boolean } | null;
};
type TasteRow = { name: string; views: number; likes: number; score: number };
type Profile = {
  username: string;
  account: {
    status: string; created: string | null; lastLogin: string | null; expires: string | null;
    restricted: boolean; folders: string[] | null;
  } | null;
  days: number;
  counts: { views: number; files: number; allViews: number; likes: number; saved: number; lists: number; devices: number };
  taste: { basis: number; folders: TasteRow[]; media: TasteRow[] };
  devices: Device[];
  views: { id: string; at: string; device: string | null }[];
  likes: { id: string; at: string; list: string; heart: boolean }[];
  logs: { id: number; at: string; action: string; target: string | null; ip: string | null; detail: string | null }[];
  files: Record<string, FileInfo>;
};

const MEDIA_LABEL: Record<string, string> = { image: 'Images', video: 'Videos', audio: 'Audio', other: 'Other' };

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
          <span className="track"><i style={{ width: `${(r.score / max) * 100}%` }} /></span>
          <span className="num">{r.views} 👁 · {r.likes} ♥</span>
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

  const deviceLabel = (id: string | null) => {
    const d = p?.devices.find(x => x.id === id);
    return d ? `${d.browser ?? '?'} · ${d.os ?? '?'}` : 'unknown device';
  };
  const period = days === 1 ? 'today' : `${days} days`;

  return (
    <main className="wrap">
      <div className="top">
        <Link href="/admin/users" className="btn btn-ic"><ArrowLeft size={15} /> Users</Link>
        <Avatar name={username} />
        <h1>{username}</h1>
        <span style={{ marginLeft: 'auto' }} />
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
              <span className="s">{p.counts.files} different files in {period} · {p.counts.allViews} all time</span>
            </div>
            <div className="stat">
              <span className="k"><Heart size={14} /> Likes</span>
              <span className="v">{p.counts.likes}</span>
              <span className="s">{p.counts.saved} saved in {p.counts.lists} collection{p.counts.lists === 1 ? '' : 's'}</span>
            </div>
            <div className={`stat${p.counts.devices >= 3 ? ' warn' : ''}`}>
              <span className="k"><Smartphone size={14} /> Devices</span>
              <span className="v">{p.counts.devices}</span>
              <span className="s">{new Set(p.devices.map(d => d.city).filter(Boolean)).size} cities</span>
            </div>
          </div>

          <div className="dash-grid">
            <section className="panel">
              <h2><Compass size={15} /> Taste <span className="muted">from last {p.taste.basis} views & likes</span></h2>
              {p.taste.basis === 0 ? (
                <span className="muted">Not enough activity yet.</span>
              ) : (
                <>
                  <span className="muted">Folders (a like counts 3× a view)</span>
                  <Meter rows={p.taste.folders} />
                  <span className="muted" style={{ marginTop: 6 }}>Kind</span>
                  <Meter rows={p.taste.media.map(m => ({ ...m, name: MEDIA_LABEL[m.name] || m.name }))} />
                </>
              )}
            </section>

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
                        <div style={{ color: '#9ab' }}><KindIcon kind={ipad ? 'tablet' : dev.kind} /></div>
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
        </>
      )}
    </main>
  );
}