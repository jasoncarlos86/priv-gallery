'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, ChevronDown, HardDrive, Images, Palette, Search, Trash2, UsersRound, type LucideIcon } from 'lucide-react';
import FlatPanel from '../_lib/flat-panel';
import R2Panel from '../_lib/r2-panel';
import FoldersPanel from '../_lib/folders-panel';
import PostersPanel from '../_lib/posters-panel';
import FileLocksPanel from '../_lib/filelocks-panel';
import TagsPanel from '../_lib/tags-panel';
import AutoTagPanel from '../_lib/autotag-panel';
import TrashPanel from '../_lib/trash-panel';
import ArchivePanel from '../_lib/archive-panel';
import AutoCleanPanel from '../_lib/autoclean-panel';
import BackupPanel from '../_lib/backup-panel';
import UsagePanel from '../_lib/usage-panel';
import HealthPanel from '../_lib/health-panel';
import WelcomePanel from '../_lib/welcome-panel';
import SignupsPanel from '../_lib/signups-panel';
import SigninPanel from '../_lib/signin-panel';
import SharesPanel from '../_lib/shares-panel';
import InboxPanel from '../_lib/inbox-panel';
import Accounts from '../../components/Accounts';

type Section = { key: string; label: string; render: () => React.ReactNode };
type Group = { key: string; label: string; icon: LucideIcon; sections: Section[]; extra?: { href: string; label: string } };

/** By what you came to do. The keys are in old links, so they stay. */
const GROUPS: Group[] = [
  { key: 'folders', label: 'Boards and tags', icon: Images, sections: [
    { key: 'folders', label: 'Boards', render: () => <FoldersPanel /> },
    { key: 'tags', label: 'Tags', render: () => <TagsPanel /> },
    { key: 'autotag', label: 'Auto-tag', render: () => <AutoTagPanel /> },
    { key: 'thumbnails', label: 'Video thumbnails', render: () => <PostersPanel /> },
    { key: 'inbox', label: 'Inbox key (Grok and X)', render: () => <InboxPanel /> }
  ] },
  { key: 'access', label: 'People and access', icon: UsersRound, sections: [
    { key: 'signups', label: 'Sign-ups', render: () => <SignupsPanel /> },
    { key: 'locked', label: 'Locked files', render: () => <FileLocksPanel /> },
    { key: 'shares', label: 'Shared links', render: () => <SharesPanel /> }
  ] },
  { key: 'system', label: 'Storage and health', icon: HardDrive, sections: [
    { key: 'usage', label: 'Usage', render: () => <UsagePanel /> },
    { key: 'r2', label: 'Cloudflare R2', render: () => <R2Panel /> },
    { key: 'accounts', label: 'Friends’ accounts', render: () => <Accounts /> },
    { key: 'flat', label: 'Empty ImageKit folders', render: () => <FlatPanel /> },
    { key: 'health', label: 'Diagnostics', render: () => <HealthPanel /> }
  ] },
  { key: 'cleanup', label: 'Clean up and backup', icon: Trash2, sections: [
    { key: 'trash', label: 'Trash', render: () => <TrashPanel /> },
    { key: 'archive', label: 'Archive', render: () => <ArchivePanel /> },
    { key: 'autoclean', label: 'Auto-clean', render: () => <AutoCleanPanel /> },
    { key: 'backup', label: 'Backup', render: () => <BackupPanel /> }
  ], extra: { href: '/admin/duplicates', label: 'Duplicates' } },
  { key: 'appearance', label: 'Look', icon: Palette, sections: [
    { key: 'welcome', label: 'Welcome screen', render: () => <WelcomePanel /> },
    { key: 'signin', label: 'Sign-in page', render: () => <SigninPanel /> }
  ] }
];

/** Where an old link (?tab=trash) or a section name should land. */
function locate(tab: string | null, sub: string | null): { g: string; s: string } | null {
  // Resolve section first so old links like ?tab=system&sub=signups keep working.
  for (const g of GROUPS) {
    const s = g.sections.find(x => x.key === sub);
    if (s) return { g: g.key, s: s.key };
  }
  for (const g of GROUPS) {
    if (tab === g.key) return { g: g.key, s: '' };
    const s = g.sections.find(x => x.key === tab);
    if (s) return { g: g.key, s: s.key };
  }
  return null;
}

const LAST = (g: string) => `admin.settings.${g}`;

export default function SettingsPage() {
  const [search, setSearch] = useState('');
  /** The open group; '' when all are closed. */
  const [open, setOpen] = useState(GROUPS[0].key);
  /** On a phone the list folds away. */
  const [list, setList] = useState(false);
  const [group, setGroup] = useState(GROUPS[0].key);
  const [section, setSection] = useState(GROUPS[0].sections[0].key);

  const lastSection = (g: string) => {
    const grp = GROUPS.find(x => x.key === g)!;
    try {
      const saved = localStorage.getItem(LAST(g));
      if (saved && grp.sections.some(s => s.key === saved)) return saved;
    } catch {}
    return grp.sections[0].key;
  };

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const at = locate(p.get('tab'), p.get('sub'));
    if (!at) return;
    setGroup(at.g); setOpen(at.g);
    setSection(at.s || lastSection(at.g));
  }, []);

  const writeUrl = (g: string, s: string) => {
    const u = new URL(window.location.href);
    u.searchParams.set('tab', g);
    u.searchParams.set('sub', s);
    window.history.replaceState(null, '', u);
  };

  const pick = (g: string, s: string) => {
    setGroup(g); setSection(s); setOpen(g); setList(false); setSearch('');
    try { localStorage.setItem(LAST(g), s); } catch {}
    writeUrl(g, s);
  };

  const g = GROUPS.find(x => x.key === group) ?? GROUPS[0];
  const s = g.sections.find(x => x.key === section) ?? g.sections[0];

  const find = search.trim().toLowerCase(), hit = (t: string) => t.toLowerCase().includes(find);
  const shown = GROUPS.map(x => (!find || hit(x.label) ? x : { ...x, sections: x.sections.filter(y => hit(y.label)), extra: x.extra && hit(x.extra.label) ? x.extra : undefined }))
    .filter(x => x.sections.length || x.extra);

  return (
    <main className="wrap">
      <div className="top"><h1>Settings</h1></div>

      <div className="settings-workspace">
        <nav className={`settings-nav${list ? ' open' : ''}`} aria-label="Settings sections">
          <button type="button" className="settings-now" aria-expanded={list} aria-controls="settings-list" onClick={() => setList(x => !x)}><g.icon size={20} /><span><small>{g.label}</small><b>{s.label}</b></span><ChevronDown size={18} /></button>
          <div id="settings-list" className="settings-list">
            <label className="settings-search"><Search size={17} /><input className="search" placeholder="Find a setting" aria-label="Find a setting" value={search} onChange={e => setSearch(e.target.value)} /></label>
            {shown.map(x => {
              const on = !!find || open === x.key;
              return (
                <div key={x.key} className={`settings-group${on ? ' on' : ''}${x.key === g.key ? ' here' : ''}`}>
                  <h3><button type="button" aria-expanded={on} aria-controls={`set-${x.key}`} onClick={() => setOpen(o => (o === x.key ? '' : x.key))}><x.icon size={19} /><span>{x.label}</span><ChevronDown size={16} /></button></h3>
                  <div id={`set-${x.key}`} className="settings-items" hidden={!on}>
                    {x.sections.map(y => <button type="button" key={y.key} aria-current={s.key === y.key ? 'page' : undefined} onClick={() => pick(x.key, y.key)}>{y.label}</button>)}
                    {x.extra && <Link href={x.extra.href}>{x.extra.label}<ArrowUpRight size={15} /></Link>}
                  </div>
                </div>
              );
            })}
            {!shown.length && <p className="muted">No setting has that name.</p>}
          </div>
        </nav>
        <section className="settings-content" aria-label={s.label}>
          <div className="settings-heading"><span>{g.label}</span><h2>{s.label}</h2></div>
          {s.render()}
        </section>
      </div>
    </main>
  );
}