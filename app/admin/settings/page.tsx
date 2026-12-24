'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ScanSearch } from 'lucide-react';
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

type Section = { key: string; label: string; render: () => React.ReactNode };
type Group = { key: string; label: string; sections: Section[]; extra?: { href: string; label: string } };

/** Four tabs; each holds a few closely related sections. */
const GROUPS: Group[] = [
  {
    key: 'folders', label: 'Folders',
    sections: [
      { key: 'folders', label: 'Folders', render: () => <FoldersPanel /> },
      { key: 'thumbnails', label: 'Video thumbnails', render: () => <PostersPanel /> },
      { key: 'locked', label: 'Locked files', render: () => <FileLocksPanel /> }
    ]
  },
  {
    key: 'tags', label: 'Tags',
    sections: [
      { key: 'tags', label: 'Tags', render: () => <TagsPanel /> },
      { key: 'autotag', label: 'Auto-tag', render: () => <AutoTagPanel /> }
    ]
  },
  {
    key: 'cleanup', label: 'Clean-up',
    sections: [
      { key: 'trash', label: 'Trash', render: () => <TrashPanel /> },
      { key: 'archive', label: 'Archive', render: () => <ArchivePanel /> },
      { key: 'autoclean', label: 'Auto-clean', render: () => <AutoCleanPanel /> }
    ],
    extra: { href: '/admin/duplicates', label: 'Duplicates' }
  },
  {
    key: 'system', label: 'System',
    sections: [
      { key: 'backup', label: 'Backup', render: () => <BackupPanel /> },
      { key: 'usage', label: 'Usage', render: () => <UsagePanel /> },
      { key: 'health', label: 'Diagnostics', render: () => <HealthPanel /> },
      { key: 'welcome', label: 'Welcome screen', render: () => <WelcomePanel /> },
      { key: 'signups', label: 'Sign-ups', render: () => <SignupsPanel /> },
      { key: 'signin', label: 'Sign-in page', render: () => <SigninPanel /> },
      { key: 'shares', label: 'Shared links', render: () => <SharesPanel /> },
      { key: 'inbox', label: 'Grok inbox', render: () => <InboxPanel /> }
    ]
  }
];

/** Where an old link (?tab=trash) or a section name should land. */
function locate(tab: string | null, sub: string | null): { g: string; s: string } | null {
  for (const g of GROUPS) {
    if (tab === g.key) {
      const s = g.sections.find(x => x.key === sub)?.key ?? null;
      return { g: g.key, s: s ?? '' };
    }
  }
  for (const g of GROUPS) {
    const s = g.sections.find(x => x.key === tab || x.key === sub);
    if (s) return { g: g.key, s: s.key };
  }
  return null;
}

const LAST = (g: string) => `admin.settings.${g}`;

export default function SettingsPage() {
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

  const pickGroup = (g: string) => {
    const s = lastSection(g);
    setGroup(g);
    setSection(s);
    writeUrl(g, s);
  };

  const pickSection = (s: string) => {
    setSection(s);
    try { localStorage.setItem(LAST(group), s); } catch {}
    writeUrl(group, s);
  };

  const g = GROUPS.find(x => x.key === group) ?? GROUPS[0];
  const s = g.sections.find(x => x.key === section) ?? g.sections[0];

  return (
    <main className="wrap">
      <div className="top"><h1>Settings</h1></div>

      <div className="tabs" role="tablist">
        {GROUPS.map(x => (
          <button key={x.key} className="tab" role="tab" aria-selected={group === x.key} onClick={() => pickGroup(x.key)}>
            {x.label}
          </button>
        ))}
      </div>

      <div className="tools" style={{ marginBottom: 14 }}>
        <div className="seg" role="group" aria-label={`${g.label} sections`}>
          {g.sections.map(x => (
            <button key={x.key} aria-pressed={s.key === x.key} onClick={() => pickSection(x.key)}>{x.label}</button>
          ))}
        </div>
        {g.extra && (
          <Link href={g.extra.href} className="btn btn-ic" style={{ marginLeft: 'auto' }}>
            <ScanSearch size={14} /> {g.extra.label}
          </Link>
        )}
      </div>

      {s.render()}
    </main>
  );
}