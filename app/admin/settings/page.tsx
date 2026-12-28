'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Search, ChevronRight } from 'lucide-react';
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
type Group = { key: string; label: string; sections: Section[]; extra?: { href: string; label: string } };

/** Four tabs; each holds a few closely related sections. */
const GROUPS: Group[] = [
  { key: 'folders', label: 'Library', sections: [
    { key: 'folders', label: 'Boards', render: () => <FoldersPanel /> },
    { key: 'flat', label: 'Empty ImageKit folders', render: () => <FlatPanel /> },
    { key: 'accounts', label: 'Friends’ accounts', render: () => <Accounts /> },
    { key: 'thumbnails', label: 'Video thumbnails', render: () => <PostersPanel /> },
    { key: 'inbox', label: 'Inbox key (Grok and X)', render: () => <InboxPanel /> }
  ] },
  { key: 'tags', label: 'Discovery', sections: [
    { key: 'tags', label: 'Tags', render: () => <TagsPanel /> },
    { key: 'autotag', label: 'Auto-tag', render: () => <AutoTagPanel /> }
  ] },
  { key: 'access', label: 'Access & sharing', sections: [
    { key: 'locked', label: 'Locked files', render: () => <FileLocksPanel /> },
    { key: 'signups', label: 'Sign-ups', render: () => <SignupsPanel /> },
    { key: 'shares', label: 'Shared links', render: () => <SharesPanel /> }
  ] },
  { key: 'cleanup', label: 'Storage & recovery', sections: [
    { key: 'r2', label: 'Cloudflare R2', render: () => <R2Panel /> },
    { key: 'trash', label: 'Trash', render: () => <TrashPanel /> },
    { key: 'archive', label: 'Archive', render: () => <ArchivePanel /> },
    { key: 'autoclean', label: 'Auto-clean', render: () => <AutoCleanPanel /> },
    { key: 'backup', label: 'Backup', render: () => <BackupPanel /> }
  ], extra: { href: '/admin/duplicates', label: 'Duplicates' } },
  { key: 'appearance', label: 'Appearance', sections: [
    { key: 'welcome', label: 'Welcome screen', render: () => <WelcomePanel /> },
    { key: 'signin', label: 'Sign-in page', render: () => <SigninPanel /> }
  ] },
  { key: 'system', label: 'System health', sections: [
    { key: 'usage', label: 'Usage', render: () => <UsagePanel /> },
    { key: 'health', label: 'Diagnostics', render: () => <HealthPanel /> }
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
    setGroup(at.g);
    setSection(at.s || lastSection(at.g));
  }, []);

  const writeUrl = (g: string, s: string) => {
    const u = new URL(window.location.href);
    u.searchParams.set('tab', g);
    u.searchParams.set('sub', s);
    window.history.replaceState(null, '', u);
  };

  const pick = (g: string, s: string) => {
    setGroup(g); setSection(s);
    try { localStorage.setItem(LAST(g), s); } catch {}
    writeUrl(g, s);
  };

  const g = GROUPS.find(x => x.key === group) ?? GROUPS[0];
  const s = g.sections.find(x => x.key === section) ?? g.sections[0];

  return (
    <main className="wrap">
      <div className="top"><h1>Settings</h1></div>

      <div className="settings-workspace">
        <nav className="settings-nav" aria-label="Settings sections">
          <label className="settings-search"><Search size={16}/><input className="search" placeholder="Find a setting" aria-label="Find a setting" value={search} onChange={e => setSearch(e.target.value)} /></label>
          {GROUPS.map(x => {
            const sections = x.sections.filter(y => (x.label + ' ' + y.label).toLowerCase().includes(search.trim().toLowerCase()));
            if (!sections.length) return null;
            return <div key={x.key} className="settings-group"><h3>{x.label}</h3>
              {sections.map(y => <button key={y.key} aria-current={s.key === y.key ? 'page' : undefined} onClick={() => pick(x.key, y.key)}>{y.label}{s.key === y.key && <ChevronRight size={15}/>}</button>)}
              {x.extra && <Link href={x.extra.href}>{x.extra.label}<ChevronRight size={15}/></Link>}
            </div>;
          })}
        </nav>
        <section className="settings-content" aria-label={s.label}>
          <div className="settings-heading"><span>{g.label}</span><h2>{s.label}</h2></div>
          {s.render()}
        </section>
      </div>
    </main>
  );
}