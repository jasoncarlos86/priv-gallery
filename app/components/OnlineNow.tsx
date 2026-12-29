'use client';

import { useState } from 'react';
import Link from 'next/link';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { UsersRound } from 'lucide-react';
import type { Online } from '@/lib/presence';
import { useVisiblePoll } from '@/lib/visible-poll';
import './online.css';

function since(iso: string): string {
  const m = Math.floor((Date.now() - Date.parse(iso)) / 60_000);
  return m < 1 ? 'just came' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** Admin: who has the gallery open right now. Pages that already know pass the list; others ask. */
export default function OnlineNow({ list, look = 'rail' }: { list?: Online[]; look?: 'rail' | 'nav' }) {
  const [mine, setMine] = useState<Online[]>([]);
  useVisiblePoll(async signal => {
    const r = await fetch('/api/admin/live?online=1', { cache: 'no-store', signal });
    if (r.ok) { const d = (await r.json()) as { online?: Online[] }; if (!signal.aborted) setMine(d.online ?? []); }
  }, 12_000, list === undefined);
  const now = list ?? mine, label = `${now.length} online now`;
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger asChild>
        <button type="button" className={look === 'rail' ? 'icon-btn online' : 'btn online'} aria-label={label}>
          <UsersRound size={look === 'rail' ? 23 : 17} />
          {look === 'rail' ? <span className={`dot on-dot${now.length ? '' : ' none'}`}>{now.length}</span> : <><i className={now.length ? '' : 'none'} /><b>{now.length}</b><span>online now</span></>}
        </button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content className="menu online-menu" side={look === 'rail' ? 'right' : 'bottom'} align="end" sideOffset={10} collisionPadding={12}>
          <Menu.Label className="menu-label">{label}</Menu.Label>
          {!now.length && <p className="muted">Nobody but you has the gallery open.</p>}
          {now.map(u => <Menu.Item key={u.username} className="menu-item" asChild><Link href={`/admin/users/${encodeURIComponent(u.username)}`}><i /> <span>{u.username}</span> <small>{since(u.since)}</small></Link></Menu.Item>)}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
