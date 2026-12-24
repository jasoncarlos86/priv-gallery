'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Bell, Compass, ChevronDown, ChevronUp, CircleHelp, Image, Info, SlidersHorizontal, LayoutDashboard, LayoutGrid, List, CalendarDays, LogOut, ShieldCheck, Upload, UserRound } from 'lucide-react';
import SearchBox from './SearchBox';
import { KINDS, SORT_KEYS, SORT_LABELS, type Density, type Kind, type Me, type Sort, type View } from './types';
import './viewbars.css';

/** Compact header: search, optional display tools, and collapsible folder rows. */
export default function GalleryHeader(p: {
  countLabel: string;
  contextTitle: string;
  searchScope: string;
  density: Density;
  onDensity: (d: Density) => void;
  details: boolean;
  onDetails: () => void;
  foldersHidden: boolean;
  onFoldersHidden: () => void;
  me: Me | null;
  isAdmin: boolean;
  bellOpen: boolean;
  bellCount: number;
  bellTitle: string;
  onBell: () => void;
  pendingSignups: number;
  openReports: number;
  onSignOut: () => void;
  groupMonths: boolean;
  onGroupMonths: () => void;
  searchText: string;
  smart: boolean;
  onSearch: (text: string) => void;
  onToggleSmart: (text: string) => void;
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
  const [displayOpen, setDisplayOpen] = useState(false);
  const adminHref = p.pendingSignups > 0 ? '/admin/settings?tab=system&sub=signups' : p.openReports > 0 ? '/admin/reports' : '/admin';
  const adminDot = p.openReports + p.pendingSignups;

  return (
    <div className="ghead">
      <div className="top">
        <div className="gallery-identity">
          <h1 className="gallery-brand"><span className="gallery-symbol"><Image size={17} /></span><span className="gallery-context-name" title={p.contextTitle}>{p.contextTitle}</span></h1>
          <span className="gallery-context-count">{p.countLabel}</span>
        </div>
        <span className="push" />
        {p.me && !p.me.restricted && <Link href="/gallery/boards?mode=foryou" className="btn btn-ic" title="Discover and boards" aria-label="Discover and boards"><Compass size={16}/><span className="who">Discover</span></Link>}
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
            aria-label="Admin panel"
            title={p.pendingSignups > 0 ? `${p.pendingSignups} waiting for approval` : 'Admin panel'}
          >
            <ShieldCheck size={15} /> <span className="who">Admin</span>
            {adminDot > 0 && <span className="dot">{adminDot}</span>}
          </Link>
        )}
        <button className="btn btn-ic" onClick={p.onSignOut} aria-label="Sign out" title="Sign out">
          <LogOut size={15} /> <span className="who">Sign out</span>
        </button>
      </div>

      <div className="tools">
        <button className="btn btn-ic browse-btn" aria-expanded={!p.foldersHidden} onClick={p.onFoldersHidden}>
          {p.foldersHidden ? <ChevronDown size={15} /> : <ChevronUp size={15} />} Browse
        </button>
        <SearchBox scope={p.searchScope} value={p.searchText} smart={p.smart} onSearch={p.onSearch} onToggleSmart={p.onToggleSmart} />
        <div className="seg" role="group" aria-label="Show">
          {KINDS.map(k => (
            <button key={k.key} aria-pressed={p.kind === k.key} onClick={() => p.onKind(k.key)}>{k.label}</button>
          ))}
        </div>
        <button className="btn btn-ic display-btn" aria-expanded={displayOpen} onClick={() => setDisplayOpen(x => !x)} title="Sort and display options"><SlidersHorizontal size={16} /> View</button>
        {displayOpen && <div className="display-options">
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
          <button aria-pressed={p.view === 'list'} onClick={() => p.onView('list')} title="List" aria-label="List layout"><List size={16} /></button>
          <button aria-pressed={p.view === 'grid'} onClick={() => p.onView('grid')} title="Grid" aria-label="Grid layout">
            <LayoutGrid size={16} />
          </button>
        </div>
        <button className="btn btn-ic" aria-pressed={p.groupMonths} onClick={p.onGroupMonths} title="Group chronological views by month"><CalendarDays size={15} /> Months</button>
        <select className="sort density-select" aria-label="Tile size" value={p.density} onChange={e => p.onDensity(e.target.value as Density)}>
          <option value="compact">Compact</option><option value="balanced">Balanced</option><option value="large">Large</option>
        </select>
        <button className="btn btn-ic details-toggle" title="Show file details" aria-label="Show file details" aria-pressed={p.details} onClick={p.onDetails}><Info size={16} /></button>
        </div>}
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