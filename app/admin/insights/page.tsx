'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Settings, Eye, Heart, Smartphone, Monitor, Tablet, MapPin, X, Play } from 'lucide-react';
import '../../features.css';

type FileInfo = { name: string; media: string; thumb: string; view: string; folder: string } | null;
type URow = {
  username: string; status: string; views: number; files: number; likes: number;
  devices: number; cities: number; lastSeen: string | null;
};
type Overview = {
  days: number;
  users: URow[];
  topViewed: { id: string; n: number; people: number }[];
  topLiked: { id: string; n: number }[];
  files: Record<string, FileInfo>;
};
type Device = {
  id: string; firstSeen: string; lastSeen: string; hits: number;
  browser: string | null; os: string | null; kind: string | null;
  ip: string | null; country: string | null; city: string | null;
  info: { screen?: string; tz?: string; lang?: string; touch?: boolean; app?: boolean } | null;
};
type Detail = {
  username: string;
  devices: Device[];
  views: { id: string; at: string; device: string | null }[];
  likes: { id: string; at: string; list: string }[];
  files: Record<string, FileInfo>;
};

async function api<T>(path: string): Promise<T> {
  const res = await fetch(path);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { window.location.href = '/login'; throw new Error('Signed out'); }
  if (!res.ok) throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  return data as T;
}

function ago(iso: string | null): string {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString();
}

function sharingRisk(devices: number, cities: number): boolean {
  return devices >= 3 || cities >= 2;
}

function Tile({ f, badge }: { f: FileInfo; badge?: string }) {
  if (!f) {
    return (
      <div className="bp-tile" title="Deleted or moved to trash" style={{ cursor: 'default' }}>
        <span className="muted" style={{ fontSize: 10 }}>gone</span>
      </div>
    );
  }
  return (
    <a className="bp-tile" href={f.view} target="_blank" rel="noopener noreferrer" title={`${f.name} · ${f.folder}`}>
      {f.thumb ? <img src={f.thumb} alt="" loading="lazy" /> : <span className="muted" style={{ fontSize: 10 }}>{f.media}</span>}
      {f.media === 'video' && <span className="bp-play"><Play size={12} fill="currentColor" /></span>}
      {badge && (
        <span style={{
          position: 'absolute', left: 4, bottom: 4, background: '#000c', color: '#fff',
          borderRadius: 4, padding: '1px 5px', font: '700 10px system-ui'
        }}>{badge}</span>
      )}
    </a>
  );
}

function KindIcon({ kind }: { kind: string | null }) {
  if (kind === 'phone') return <Smartphone size={16} />;
  if (kind === 'tablet') return <Tablet size={16} />;
  return <Monitor size={16} />;
}

export default function InsightsPage() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Overview | null>(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);
  const [who, setWho] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setErr('');
    try {
      setData(await api<Overview>(`/api/admin/insights?op=overview&days=${days}`));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => { void load(); }, [load]);

  return (
    <main className="wrap">
      <div className="top">
        <h1>Insights</h1>
        <span style={{ marginLeft: 'auto' }} />
        <select className="sort" style={{ marginLeft: 0 }} value={days} onChange={e => setDays(Number(e.target.value))}>
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
        <Link href="/admin" className="btn btn-ic"><Settings size={15} /> Settings</Link>
        <Link href="/gallery" className="btn btn-ic"><ArrowLeft size={15} /> Gallery</Link>
      </div>

      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}
      {loading && !data && <p className="muted">Loading…</p>}

      {data && (
        <>
          <div className="ucards" style={{ marginBottom: 14 }}>
            <div className="ucard">
              <div className="uc-title" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <Eye size={15} /> Most viewed · last {data.days} days
              </div>
              {data.topViewed.length === 0 ? (
                <span className="muted">No views recorded yet.</span>
              ) : (
                <div className="bp-grid">
                  {data.topViewed.map(t => (
                    <Tile key={t.id} f={data.files[t.id] ?? null} badge={`${t.n} · ${t.people}p`} />
                  ))}
                </div>
              )}
              <span className="muted">Badge: views · people</span>
            </div>
            <div className="ucard">
              <div className="uc-title" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <Heart size={15} /> Most liked
              </div>
              {data.topLiked.length === 0 ? (
                <span className="muted">Nobody has saved anything yet.</span>
              ) : (
                <div className="bp-grid">
                  {data.topLiked.map(t => (
                    <Tile key={t.id} f={data.files[t.id] ?? null} badge={`${t.n}♥`} />
                  ))}
                </div>
              )}
              <span className="muted">Badge: how many people saved it</span>
            </div>
          </div>

          <div className="ulist">
            {data.users.map(u => {
              const risk = sharingRisk(u.devices, u.cities);
              return (
                <div className="urow" key={u.username} style={{ cursor: 'pointer' }} onClick={() => setWho(u.username)}>
                  <div className="umain">
                    <div className="uname">
                      {u.username}
                      {u.status === 'suspended' && <span className="pill pill-suspended">Suspended</span>}
                      {u.status === 'admin' && <span className="pill pill-vo">Admin</span>}
                      {risk && <span className="pill" style={{ background: '#da363326', color: '#ff9b93' }}>possible sharing</span>}
                    </div>
                    <div className="umeta">
                      {u.views} views of {u.files} files · {u.likes} saved · {u.devices} device{u.devices === 1 ? '' : 's'}
                      {u.cities > 1 ? ` in ${u.cities} cities` : ''} · last seen {ago(u.lastSeen)}
                    </div>
                  </div>
                  <div className="uacts"><button className="btn">Details</button></div>
                </div>
              );
            })}
            {data.users.length === 0 && <p className="muted">No users yet.</p>}
          </div>

          <p className="muted" style={{ marginTop: 14 }}>
            Views are recorded when someone opens a file in the viewer; the admin's own views aren't recorded.
            History older than 90 days is removed automatically.
          </p>
        </>
      )}

      {who && <UserDetail username={who} onClose={() => setWho(null)} />}
    </main>
  );
}

function UserDetail({ username, onClose }: { username: string; onClose: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    api<Detail>(`/api/admin/insights?op=user&u=${encodeURIComponent(username)}`)
      .then(setD)
      .catch(e => setErr((e as Error).message));
  }, [username]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  const deviceLabel = (id: string | null) => {
    const dev = d?.devices.find(x => x.id === id);
    return dev ? `${dev.browser ?? '?'} · ${dev.os ?? '?'}` : 'unknown device';
  };

  return (
    <div className="gm" onClick={onClose}>
      <div className="gm-sheet wide" style={{ width: 'min(820px, 100%)' }} onClick={e => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>{username}</h3>
          <button className="bp-close" style={{ marginLeft: 'auto', background: 'none', border: 0, color: '#bbb', cursor: 'pointer' }} onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {err && <p className="gm-err">{err}</p>}
        {!d && !err && <p className="muted">Loading…</p>}

        {d && (
          <div style={{ display: 'grid', gap: 16 }}>
            <section>
              <div className="uc-title" style={{ marginBottom: 8 }}>Devices ({d.devices.length})</div>
              {d.devices.length === 0 ? (
                <span className="muted">No devices recorded yet — they appear after the next visit.</span>
              ) : (
                <div className="ulist">
                  {d.devices.map(dev => {
                    // iPads report themselves as Macs; a touch screen gives them away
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
                            {dev.info?.lang ? ` · ${dev.info.lang}` : ''}
                          </div>
                          <div className="umeta">
                            first seen {new Date(dev.firstSeen).toLocaleDateString()} · last seen {ago(dev.lastSeen)} · {dev.hits} visits
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section>
              <div className="uc-title" style={{ marginBottom: 8 }}>Recently opened ({d.views.length})</div>
              {d.views.length === 0 ? (
                <span className="muted">Nothing opened yet.</span>
              ) : (
                <div className="bp-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(88px, 1fr))' }}>
                  {d.views.map((x, i) => (
                    <div key={`${x.id}-${i}`} title={`${ago(x.at)} · ${deviceLabel(x.device)}`}>
                      <Tile f={d.files[x.id] ?? null} badge={ago(x.at)} />
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section>
              <div className="uc-title" style={{ marginBottom: 8 }}>Saved ({d.likes.length})</div>
              {d.likes.length === 0 ? (
                <span className="muted">Nothing saved yet.</span>
              ) : (
                <div className="bp-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(88px, 1fr))' }}>
                  {d.likes.map((x, i) => (
                    <div key={`${x.id}-${i}`} title={`${x.list} · ${ago(x.at)}`}>
                      <Tile f={d.files[x.id] ?? null} badge={x.list === 'Favourites' ? '♥' : x.list.slice(0, 10)} />
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}