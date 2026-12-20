'use client';

import Link from 'next/link';
import type { ComponentProps } from 'react';
import { Bell, CircleHelp, LayoutDashboard, LayoutGrid, LogOut, ShieldCheck, Upload, UserRound } from 'lucide-react';
import FolderBar from './FolderBar';
import SearchBox from './SearchBox';
import { KINDS, SORT_KEYS, SORT_LABELS, type Kind, type Me, type Sort, type View } from './types';
import './viewbars.css';

/** Everything pinned at the top: title and account buttons, folder & chip rows, search and tools. */
export default function GalleryHeader(p: {
  countLabel: string;
  me: Me | null;
  isAdmin: boolean;
  bellOpen: boolean;
  bellCount: number;
  bellTitle: string;
  onBell: () => void;
  pendingSignups: number;
  openReports: number;
  onSignOut: () => void;
  folderBar: ComponentProps<typeof FolderBar>;
  searchText: string;
  smart: boolean;
  onSearch: (text: string) => void;
  onToggleSmart: () => void;
  kind: Kind;
  onKind: (k: Kind) => void;
  showSort: boolean;
  favMode: boolean;
  sort: Sort;
  onSort: (s: Sort) => void;
  view: View;
  onView: (v: View) => void;
  showAdminTools: boolean;
  canUpload: boolean;
  canSelect: boolean;
  onUpload: () => void;
  onSelect: () => void;
}) {
  const adminHref = p.pendingSignups > 0 ? '/admin/settings?tab=system&sub=signups' : p.openReports > 0 ? '/admin/reports' : '/admin';
  const adminDot = p.openReports + p.pendingSignups;

  return (
    <div className="ghead">
      <div className="top">
        <h1>Gallery</h1>
        <span className="muted">{p.countLabel}</span>
        <span className="push" />
        {p.me && (
          <Link href="/gallery/profile" className="btn btn-ic" title="Your account" aria-label={`Your account (${p.me.username})`}>
            <UserRound size={15} /> <span className="who">{p.me.username}</span>
          </Link>
        )}
        <button
          className="icon-btn"
          onClick={() => window.dispatchEvent(new Event('gallery:tour'))}
          title="How to use the gallery"
          aria-label="Help"
        >
          <CircleHelp size={16} />
        </button>
        <button
          className="icon-btn"
          onClick={p.onBell}
          aria-expanded={p.bellOpen}
          aria-haspopup="dialog"
          title={p.bellTitle}
          aria-label="Notifications"
        >
          <Bell size={16} />
          {p.bellCount > 0 && <span className="dot">{p.bellCount > 99 ? '99+' : p.bellCount}</span>}
        </button>
        {p.isAdmin && (
          <Link
            href={adminHref}
            className="btn btn-ic"
            title={p.pendingSignups > 0 ? `${p.pendingSignups} waiting for approval` : 'Admin panel'}
          >
            <ShieldCheck size={15} /> <span className="who">Admin</span>
            {adminDot > 0 && <span className="dot">{adminDot}</span>}
          </Link>
        )}
        <button className="btn btn-ic" onClick={p.onSignOut} title="Sign out">
          <LogOut size={15} /> <span className="who">Sign out</span>
        </button>
      </div>

      <FolderBar {...p.folderBar} />

      <div className="tools">
        <SearchBox value={p.searchText} smart={p.smart} onSearch={p.onSearch} onToggleSmart={p.onToggleSmart} />
        <div className="seg" role="group" aria-label="Show">
          {KINDS.map(k => (
            <button key={k.key} aria-pressed={p.kind === k.key} onClick={() => p.onKind(k.key)}>{k.label}</button>
          ))}
        </div>
        {p.showSort && (
          <select className="sort" value={p.sort} onChange={e => p.onSort(e.target.value as Sort)} aria-label="Sort">
            {SORT_KEYS.filter(s => !p.favMode || (s !== 'largest' && s !== 'smallest')).map(s => (
              <option key={s} value={s}>
                {p.favMode && (s === 'newest' || s === 'oldest') ? `${SORT_LABELS[s]} (added)` : SORT_LABELS[s]}
              </option>
            ))}
          </select>
        )}
        <div className="viewtog" role="group" aria-label="Layout">
          <button aria-pressed={p.view === 'masonry'} onClick={() => p.onView('masonry')} title="Masonry" aria-label="Masonry layout">
            <LayoutDashboard size={16} />
          </button>
          <button aria-pressed={p.view === 'grid'} onClick={() => p.onView('grid')} title="Grid" aria-label="Grid layout">
            <LayoutGrid size={16} />
          </button>
        </div>
        {p.showAdminTools && (
          <>
            {p.canUpload && (
              <button className="btn btn-primary btn-ic" onClick={p.onUpload}><Upload size={15} /> Upload</button>
            )}
            <button className="btn" onClick={p.onSelect} disabled={!p.canSelect}>Select</button>
          </>
        )}
      </div>
    </div>
  );
}