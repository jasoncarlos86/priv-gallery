'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ScanSearch } from 'lucide-react';
import FoldersPanel from '../_lib/folders-panel';
import TagsPanel from '../_lib/tags-panel';
import AutoTagPanel from '../_lib/autotag-panel';
import TrashPanel from '../_lib/trash-panel';
import ArchivePanel from '../_lib/archive-panel';
import AutoCleanPanel from '../_lib/autoclean-panel';
import PostersPanel from '../_lib/posters-panel';
import BackupPanel from '../_lib/backup-panel';
import UsagePanel from '../_lib/usage-panel';
import WelcomePanel from '../_lib/welcome-panel';

type Tab = 'folders' | 'tags' | 'autotag' | 'trash' | 'archive' | 'autoclean' | 'thumbnails' | 'backup' | 'welcome' | 'usage';
const TABS: { key: Tab; label: string }[] = [
  { key: 'folders', label: 'Folders' },
  { key: 'tags', label: 'Tags' },
  { key: 'autotag', label: 'Auto-tag' },
  { key: 'trash', label: 'Trash' },
  { key: 'archive', label: 'Archive' },
  { key: 'autoclean', label: 'Auto-clean' },
  { key: 'thumbnails', label: 'Thumbnails' },
  { key: 'backup', label: 'Backup' },
  { key: 'welcome', label: 'Welcome' },
  { key: 'usage', label: 'Usage' }
];
const isTab = (t: string | null): t is Tab => !!t && TABS.some(x => x.key === t);

export default function SettingsPage() {
  const [tab, setTab] = useState<Tab>('folders');

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (isTab(t)) setTab(t);
  }, []);

  const pick = (t: Tab) => {
    setTab(t);
    const u = new URL(window.location.href);
    u.searchParams.set('tab', t);
    window.history.replaceState(null, '', u);
  };

  return (
    <main className="wrap">
      <div className="top"><h1>Settings</h1></div>

      <div className="tabs" role="tablist">
        {TABS.map(t => (
          <button key={t.key} className="tab" role="tab" aria-selected={tab === t.key} onClick={() => pick(t.key)}>
            {t.label}
          </button>
        ))}
        <Link href="/admin/duplicates" className="tab" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>
          <ScanSearch size={14} /> Duplicates
        </Link>
      </div>

      {tab === 'folders' && <FoldersPanel />}
      {tab === 'tags' && <TagsPanel />}
      {tab === 'autotag' && <AutoTagPanel />}
      {tab === 'trash' && <TrashPanel />}
      {tab === 'archive' && <ArchivePanel />}
      {tab === 'autoclean' && <AutoCleanPanel />}
      {tab === 'thumbnails' && <PostersPanel />}
      {tab === 'backup' && <BackupPanel />}
      {tab === 'welcome' && <WelcomePanel />}
      {tab === 'usage' && <UsagePanel />}
    </main>
  );
}