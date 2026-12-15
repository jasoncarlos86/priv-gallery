'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Play } from 'lucide-react';

export type Media = 'image' | 'video' | 'audio' | 'other';
export type Folder = { name: string; path: string };
export type FileInfo = {
  name: string; media: Media; thumb: string; view: string; folder: string; created?: string | null;
} | null;

export async function api<T = Record<string, unknown>>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json' } });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) { window.location.href = '/login'; throw new Error('Signed out'); }
  if (!res.ok) throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  return data as T;
}

export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export const genPassword = () => {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const b = new Uint32Array(12);
  crypto.getRandomValues(b);
  return Array.from(b, x => chars[x % chars.length]).join('');
};

/** "2d 4h" until an ISO time */
export function left(iso: string | null, now: number): string | null {
  if (!iso) return null;
  const s = Math.max(0, Math.floor((new Date(iso).getTime() - now) / 1000));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (!d && !h && !m) return '< 1m';
  return [d ? `${d}d` : '', h ? `${h}h` : '', m ? `${m}m` : ''].filter(Boolean).join(' ');
}

export const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '');

/** "5m ago" since an ISO time */
export function ago(iso: string | null): string {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString();
}

export const folderName = (p: string) => (p === '/' || !p ? 'root' : p.split('/').filter(Boolean).pop() || p);

export const fmtBytes = (b: number) => {
  if (b >= 1024 ** 3) return `${(b / 1024 ** 3).toFixed(2)} GB`;
  if (b >= 1024 ** 2) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  if (b >= 1024) return `${Math.round(b / 1024)} KB`;
  return `${b} B`;
};

export async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
}

export const USAGE_KEY = 'g.usageChecked';
export const USAGE_EVERY_DAYS = 30;
export function usageDue(): boolean {
  try {
    const t = Number(localStorage.getItem(USAGE_KEY) || 0);
    return !t || Date.now() - t > USAGE_EVERY_DAYS * 86_400_000;
  } catch { return false; }
}

export function Sheet({ title, onClose, children, wide }: {
  title: string; onClose: () => void; children: ReactNode; wide?: boolean;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="gm" onClick={onClose}>
      <div className={`gm-sheet${wide ? ' wide' : ''}`} onClick={e => e.stopPropagation()}>
        <h3>{title}</h3>
        {children}
      </div>
    </div>
  );
}

/** Thumbnail cell for trash/report cards. */
export function MiniThumb({ media, thumb, view }: { media: Media; thumb: string; view: string }) {
  const [failed, setFailed] = useState(false);
  if (media === 'audio' || media === 'other' || (!thumb && media !== 'video')) {
    return (
      <div className={`ph${media === 'audio' ? ' ph-audio' : ''}`}>
        <span className="ph-ico">{media === 'audio' ? '♪' : '📄'}</span>
      </div>
    );
  }
  if (media === 'video' && (failed || !thumb)) {
    return <video src={`${view}#t=0.5`} preload="metadata" muted playsInline />;
  }
  if (failed) return <div className="ph"><span className="ph-ico">⚠</span></div>;
  return <img src={thumb} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

/** A small square that opens the file, with an optional corner badge. */
export function FileTile({ f, badge, title }: { f: FileInfo; badge?: string; title?: string }) {
  if (!f) {
    return (
      <div className="bp-tile" title="Deleted or in trash" style={{ cursor: 'default' }}>
        <span className="muted" style={{ fontSize: 10 }}>gone</span>
      </div>
    );
  }
  return (
    <a className="bp-tile" href={f.view} target="_blank" rel="noopener noreferrer" title={title || `${f.name} · ${f.folder}`}>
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

export function DaysPicker({ value, onChange }: { value: number; onChange: (d: number) => void }) {
  return (
    <select className="sort" style={{ marginLeft: 0 }} value={value} onChange={e => onChange(Number(e.target.value))}>
      <option value={1}>Today</option>
      <option value={7}>Last 7 days</option>
      <option value={30}>Last 30 days</option>
      <option value={90}>Last 90 days</option>
    </select>
  );
}

export function Avatar({ name, large }: { name: string; large?: boolean }) {
  return <span className={`avatar${large ? ' lg' : ''}`}>{(name[0] || '?').toUpperCase()}</span>;
}