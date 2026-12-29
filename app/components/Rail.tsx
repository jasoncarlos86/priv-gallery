'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import * as Menu from '@radix-ui/react-dropdown-menu';
import {
  Bell, CircleHelp, Inbox, Compass, FolderHeart, FolderPlus, Home, Keyboard, LogOut, Plus, Route, ShieldCheck, ImageUp, UserRound, UsersRound, UploadCloud
} from 'lucide-react';
import Mark from './Mark';
import ThemeSwitch, { ThemePicker } from './ThemeSwitch';
import Shortcuts from './Shortcuts';
import OnlineNow from './OnlineNow';
import type { Online } from '@/lib/presence';
import { useNudge } from './useNudge';
import './rail.css';

export type RailMe = { username: string; role: 'admin' | 'user'; restricted?: boolean };
type Spot = 'home' | 'inbox' | 'explore' | 'boards' | 'activity' | 'profile';

export async function signOut() {
  try { sessionStorage.removeItem('g.scroll'); } catch {}
  await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
  window.location.href = '/login';
}

function Tip({ children, tip }: { children: ReactNode; tip: string }) {
  return <span className="tip" data-tip={tip}>{children}</span>;
}

/** The same frame on every page: a slim rail on big screens, a thumb bar on phones. */
export default function Rail(p: {
  spot: Spot;
  me?: RailMe | null;
  bell?: { open: boolean; count: number; title: string; onClick: () => void };
  adminDot?: number;
  /** Admin: what was sent in and waits to be filed. Pages without this ask for the number themselves. */
  inbox?: { count: number; onOpen: () => void };
  /** Admin: who has the gallery open. Pages without this ask for themselves. */
  online?: Online[];
  adminHref?: string;
  /** Admin, inside a folder: upload straight into it. */
  onUpload?: () => void;
  uploadLabel?: string;
  onSignOut?: () => void;
  onTour: () => void;
}) {
  const [mine, setMine] = useState<RailMe | null>(null);
  const [keys, setKeys] = useState(false);
  const me = p.me !== undefined ? p.me : mine;
  const own = p.me === undefined;
  const [waiting, setWaiting] = useState(0);

  useEffect(() => {
    if (!own) return;
    fetch('/api/me', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(setMine).catch(() => {});
  }, [own]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== '?' || (e.target as HTMLElement | null)?.closest('input,textarea,select,[contenteditable]')) return;
      e.preventDefault();
      setKeys(true);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const admin = me?.role === 'admin';
  const askInbox = admin && !p.inbox;
  useEffect(() => {
    if (!askInbox) return;
    fetch('/api/admin/inbox?count=1', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then((d: { total?: number } | null) => setWaiting(d?.total ?? 0)).catch(() => {});
  }, [askInbox]);
  const sentIn = p.inbox ? p.inbox.count : waiting;
  const badge = sentIn > 0 && <span className="dot">{sentIn > 99 ? '99+' : sentIn}</span>;
  const inboxLabel = `Inbox, ${sentIn ? `${sentIn} waiting` : 'empty'}`;
  const saver = !!me && !me.restricted; // view-only accounts can't make boards
  const invite = saver && !admin;
  const { shake, used } = useNudge(invite && own); // on the gallery page the button in the header does it
  const leave = p.onSignOut ?? (() => void signOut());

  const bell = p.bell ? (
    <button type="button" className="icon-btn" data-tour="bell" onClick={p.bell.onClick} aria-expanded={p.bell.open} aria-haspopup="dialog" aria-label={`Notifications. ${p.bell.title}`}>
      <Bell size={23} />{p.bell.count > 0 && <span className="dot">{p.bell.count > 99 ? '99+' : p.bell.count}</span>}
    </button>
  ) : (
    <Link className="icon-btn" href="/gallery/boards?mode=activity" aria-label="Activity" aria-current={p.spot === 'activity' ? 'page' : undefined}><Bell size={23} /></Link>
  );

  const create = (side: 'right' | 'top') => (
    <Menu.Root>
      <Menu.Trigger asChild><button type="button" className="icon-btn rail-plus" data-tour="create" aria-label="Create"><Plus size={24} /></button></Menu.Trigger>
      <Menu.Portal>
        <Menu.Content className="menu" side={side} align="start" sideOffset={10} collisionPadding={12}>
          <Menu.Label className="menu-label">Create</Menu.Label>
          {p.onUpload && <Menu.Item className="menu-item" onSelect={p.onUpload}><ImageUp size={20} /> {p.uploadLabel || 'Upload here'}</Menu.Item>}
          <Menu.Item className="menu-item" asChild><a href="/gallery/boards?new=1"><FolderPlus size={20} /> New board</a></Menu.Item>
          <Menu.Item className="menu-item" asChild><a href="/gallery/boards?mode=uploads&upload=1"><UploadCloud size={20} /> Upload to my library</a></Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );

  const helpItems = (
    <>
      <Menu.Item className="menu-item" onSelect={() => setTimeout(p.onTour, 60)}><Route size={20} /> Show me around</Menu.Item>
      <Menu.Item className="menu-item" onSelect={() => setKeys(true)}><Keyboard size={20} /> Keyboard shortcuts <kbd>?</kbd></Menu.Item>
    </>
  );

  const you = (side: 'right' | 'top', withHelp: boolean) => (
    <Menu.Root>
      <Menu.Trigger asChild>
        <button type="button" className="icon-btn rail-you" data-tour="you" aria-label={`Your menu, ${me?.username ?? ''}`} aria-current={p.spot === 'profile' ? 'page' : undefined}>
          <span className="face">{(me?.username?.[0] ?? '·').toUpperCase()}</span>
          {admin && !!p.adminDot && withHelp && <span className="dot">{p.adminDot}</span>}
        </button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content className="menu" side={side} align="end" sideOffset={10} collisionPadding={12}>
          <Menu.Label className="menu-label">{me?.username}</Menu.Label>
          <Menu.Item className="menu-item" asChild><Link href="/gallery/profile"><UserRound size={20} /> Account and security</Link></Menu.Item>
          {admin && <Menu.Item className="menu-item" asChild><a href="/gallery?f=inbox"><Inbox size={20} /> Inbox {badge}</a></Menu.Item>}
          {admin && <Menu.Item className="menu-item" asChild><Link href={p.adminHref || '/admin'}><ShieldCheck size={20} /> Admin {!!p.adminDot && <span className="dot">{p.adminDot}</span>}</Link></Menu.Item>}
          {admin && withHelp && p.online && <Menu.Item className="menu-item" asChild><Link href="/admin"><UsersRound size={20} /> {p.online.length} online now</Link></Menu.Item>}
          {withHelp && helpItems}
          <div className="menu-sep" />
          <div style={{ padding: '2px 4px 6px' }}><ThemePicker /></div>
          <div className="menu-sep" />
          <Menu.Item className="menu-item" onSelect={leave}><LogOut size={20} /> Sign out</Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );

  const places = (
    <>
      <Tip tip="Home"><Link className="icon-btn" href="/gallery" aria-label="Home" aria-current={p.spot === 'home' ? 'page' : undefined}><Home size={23} /></Link></Tip>
      {saver && <Tip tip="Explore"><a className="icon-btn" href="/gallery/boards?mode=foryou" aria-label="Explore" aria-current={p.spot === 'explore' ? 'page' : undefined}><Compass size={23} /></a></Tip>}
      {saver && <Tip tip="Your boards"><a className="icon-btn rail-boards" href="/gallery/boards" data-tour="boards" aria-label="Your boards" aria-current={p.spot === 'boards' ? 'page' : undefined}><FolderHeart size={23} /></a></Tip>}
    </>
  );

  return (
    <>
      <nav className="rail" aria-label="Main">
        <Link href="/gallery" className="rail-mark" aria-label="Private Gallery, home"><Mark /></Link>
        {places}
        {saver && <Tip tip="Create">{create('right')}</Tip>}
        {invite && <Tip tip="Upload your pictures"><a className={`icon-btn rail-upload${shake ? ' nudge' : ''}`} href="/gallery/boards?mode=uploads&upload=1" onClick={used} aria-label="Upload your pictures"><UploadCloud size={23} /></a></Tip>}
        <Tip tip="Notifications">{bell}</Tip>
        {admin && (
          <Tip tip="Inbox">
            {p.inbox
              ? <button type="button" className="icon-btn" data-tour="inbox" onClick={p.inbox.onOpen} aria-label={inboxLabel} aria-current={p.spot === 'inbox' ? 'page' : undefined}><Inbox size={23} />{badge}</button>
              : <a className="icon-btn" href="/gallery?f=inbox" aria-label={inboxLabel}><Inbox size={23} />{badge}</a>}
          </Tip>
        )}
        {admin && <Tip tip="Online now"><OnlineNow list={p.online} /></Tip>}
        <span className="rail-gap" />
        <Tip tip="Light or dark"><ThemeSwitch /></Tip>
        <Menu.Root>
          <Tip tip="Help"><Menu.Trigger asChild><button type="button" className="icon-btn" data-tour="help" aria-label="Help"><CircleHelp size={23} /></button></Menu.Trigger></Tip>
          <Menu.Portal><Menu.Content className="menu" side="right" align="end" sideOffset={10} collisionPadding={12}>{helpItems}</Menu.Content></Menu.Portal>
        </Menu.Root>
        {admin && (
          <Tip tip="Admin"><Link className="icon-btn" data-tour="admin" href={p.adminHref || '/admin'} aria-label="Admin"><ShieldCheck size={23} />{!!p.adminDot && <span className="dot">{p.adminDot}</span>}</Link></Tip>
        )}
        {you('right', false)}
      </nav>
      <nav className="thumbbar" aria-label="Main">
        {places}
        {saver && create('top')}
        {bell}
        {you('top', true)}
      </nav>
      {keys && <Shortcuts onClose={() => setKeys(false)} />}
    </>
  );
}
