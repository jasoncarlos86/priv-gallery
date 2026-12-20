'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Heart, Bookmark, Trash2, Check, LayoutGrid, LayoutDashboard, Upload, ShieldCheck, LogOut,
  Layers, Sparkles, Bell, Pencil, FolderInput, Tags, Hash, Compass, CircleHelp, Images, Lock, LockOpen,
  UserRound, FolderTree, Inbox
} from 'lucide-react';
import '../features.css';
import './gallery-head.css';
import './groups.css';
import {
  type Item, type VItem, type Folder, type Collection, type Tag, type Kind, type Sort, type View, type Me,
  type Restore, type BellState, type NewResp,
  NEW, PAGE, AHEAD, RESTORE_CAP, HEARTBEAT, MIN_CHECK_GAP, STALE_MS,
  KINDS, KIND_KEYS, SORT_LABELS, SORT_KEYS, NOUN,
  isKind, isSort, favIdOf, canOpen, isWaiting, fmtOpens, bareUrl, remember, writeUrl, watermark, pauseAll
} from './types';
import Masonry from './Masonry';
import Tile from './Tile';
import Lightbox from './Lightbox';
import BellPanel, { type Note, type NotesState, type BellTab } from './BellPanel';
import FolderBar, { FORYOU } from './FolderBar';
import SearchBox from './SearchBox';
import UploadSheet from './UploadSheet';
import LinkSheet from './LinkSheet';
import ReportSheet from './ReportSheet';
import SaveSheet, { type SaveResult } from './SaveSheet';
import TrashConfirm from './TrashConfirm';
import { UnlockSheet, MoveSheet } from './FolderSheets';
import { BulkTagSheet, loadAllTags } from './TagSheets';
import { LockFilesSheet, UnlockFileSheet } from './FileLockSheets';
import { GroupSheet, GroupTools } from './GroupSheets';
import { FileInboxSheet } from './InboxSheets';
import LockedStrip from './LockedStrip';
import IntroTour from './IntroTour';
import Account from './Account';
import { loadClipText, packVector } from '@/lib/clip-client';

/*
 * Views that aren't folders are kept in the same "folder" key:
 *   q:<text>      search by names, folders & (admin) prompts
 *   smart:<text>  smart search — describe the picture
 *   tag:<id>      one tag
 *   sim:<fileId>  pictures like one picture
 *   locked:<id>   admin: locked files (all, or one code)
 *   inbox         admin: files sent from Grok
 */
const SEARCH = 'q:';
const SMART = 'smart:';
const TAG = 'tag:';
const SIM = 'sim:';
const LOCKED = 'locked:';
const INBOX = 'inbox';
const isSearchKey = (f: string | null): boolean => !!f && f.startsWith(SEARCH);
const isSmartKey = (f: string | null): boolean => !!f && f.startsWith(SMART);
const isTagKey = (f: string | null): boolean => !!f && f.startsWith(TAG);
const isSimKey = (f: string | null): boolean => !!f && f.startsWith(SIM);
const isLockedKey = (f: string | null): boolean => !!f && f.startsWith(LOCKED);

/** Items can carry their group's description (admin only). */
type GItem = Item & { groupNote?: string };

const NOT_INDEXED_SIM = 'This picture hasn’t been prepared for “Similar” yet — the admin can do it in Settings → Tags → Auto-tag.';
const NOT_INDEXED_SMART = 'Smart search isn’t ready yet — the admin prepares pictures for it in Settings → Tags → Auto-tag.';

function monthLabel(ym: string): string {
  const d = new Date(`${ym}-01T12:00:00`);
  return Number.isNaN(d.getTime()) ? ym : d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

/** A group's description: two lines, tap to read all of it. */
function GroupNote({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <p className={`gnote${open ? ' open' : ''}`} onClick={() => setOpen(true)} title={open ? undefined : 'Tap to read it all'}>
      {text}
    </p>
  );
}

export default function GalleryPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [favIds, setFavIds] = useState<Set<string>>(new Set());
  const [folder, setFolder] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind>('all');
  const [sort, setSort] = useState<Sort>('newest');
  const [view, setView] = useState<View>('masonry');
  const [items, setItems] = useState<Item[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [pageTick, setPageTick] = useState(0);
  const [reloadTick, setReloadTick] = useState(0);
  const [restoring, setRestoring] = useState(false);
  const [ended, setEnded] = useState(false);
  const [shield, setShield] = useState(false);
  const [toast, setToast] = useState('');

  const [smart, setSmart] = useState(false);
  const [smartMsg, setSmartMsg] = useState('');
  const [simFrom, setSimFrom] = useState<Item | null>(null);

  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<{ ids: string[] } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [delErr, setDelErr] = useState('');
  const [linkFor, setLinkFor] = useState<Item[] | null>(null);
  const [moveFor, setMoveFor] = useState<string[] | null>(null);
  const [tagFor, setTagFor] = useState<string[] | null>(null);
  const [lockFor, setLockFor] = useState<string[] | null>(null);
  const [unlockFile, setUnlockFile] = useState<Item | null>(null);
  const [groupFor, setGroupFor] = useState<string[] | null>(null);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [unlockFor, setUnlockFor] = useState<Folder | null>(null);
  const [reportFor, setReportFor] = useState<Item | null>(null);
  const [saveFor, setSaveFor] = useState<Item | null>(null);
  const [openReports, setOpenReports] = useState(0);
  const [pendingSignups, setPendingSignups] = useState(0);
  const [lockedTotal, setLockedTotal] = useState(0);
  const [lockGroups, setLockGroups] = useState<{ id: string; name: string; n: number }[]>([]);
  const [inboxCount, setInboxCount] = useState(0);
  const [fileFor, setFileFor] = useState<string[] | null>(null);
  const [lockGroupFor, setLockGroupFor] = useState<{ id: string; name: string } | null>(null);

  const [newCount, setNewCount] = useState(0);
  const [newSince, setNewSince] = useState<string | null>(null);
  const [seenIds, setSeenIds] = useState<Set<string>>(new Set());
  const [bellOpen, setBellOpen] = useState(false);
  const [bellTab, setBellTab] = useState<BellTab>('uploads');
  const [bell, setBell] = useState<BellState>({ loading: false, err: '', items: [], count: 0, capped: false });
  const [notes, setNotes] = useState<NotesState>({ loading: false, err: '', unread: 0, items: [] });
  const pendingSeen = useRef<Set<string>>(new Set());

  const pendingViews = useRef<Set<string>>(new Set());
  const viewedThisSession = useRef<Set<string>>(new Set());

  const [vItems, setVItems] = useState<VItem[]>([]);
  const [alt, setAlt] = useState<Item | null>(null);
  const [versionsTick, setVersionsTick] = useState(0);

  const isAdmin = me?.role === 'admin';
  const restricted = !!me && me.role !== 'admin' && me.restricted === true;
  const favId = favIdOf(folder);
  const isNewView = folder === NEW;
  const isForYou = folder === FORYOU;
  const isSearch = isSearchKey(folder);
  const isSmart = isSmartKey(folder);
  const isTagView = isTagKey(folder);
  const isSimView = isSimKey(folder);
  const isLockedView = isLockedKey(folder);
  const lockedGroup = isLockedView ? (folder as string).slice(LOCKED.length) : '';
  const isInbox = folder === INBOX;
  const searchText = isSearch ? (folder as string).slice(SEARCH.length)
    : isSmart ? (folder as string).slice(SMART.length) : '';
  const currentTag = isTagView ? tags.find(t => t.id === (folder as string).slice(TAG.length)) || null : null;
  const currentCol = favId ? collections.find(c => c.id === favId) || null : null;
  const currentId = open !== null ? items[open]?.id : undefined;
  const currentVersions = open !== null ? items[open]?.versions ?? null : null;
  const shownItem: Item | null = alt ?? (open !== null ? items[open] ?? null : null);
  const newSinceMs = newSince ? Date.parse(newSince) : 0;
  const isPlainFolder = folder !== null && !isNewView && !isForYou && !favId && !isSearch && !isSmart
    && !isTagView && !isSimView && !isLockedView && !isInbox;

  const isNewItem = useCallback((it: Item) => {
    if (it.locked) return false;
    if (seenIds.has(it.id)) return false;
    if (isNewView) return true;
    return !!newSinceMs && !!it.created && Date.parse(it.created) > newSinceMs;
  }, [seenIds, isNewView, newSinceMs]);

  const skipRef = useRef<number | null>(0);
  const busyRef = useRef(false);
  const queryRef = useRef<{ folder: string | null; kind: Kind; sort: Sort }>({ folder: null, kind: 'all', sort: 'newest' });
  const keyRef = useRef('');
  const idsRef = useRef<Set<string>>(new Set());
  const sentinel = useRef<HTMLDivElement | null>(null);
  const loadRef = useRef<() => Promise<void>>(async () => {});
  const lenRef = useRef(0);
  const restoreRef = useRef<Restore | null>(null);
  const restoringRef = useRef(false);
  const lbPushedRef = useRef(false);
  const endedRef = useRef(false);
  const lastCheckRef = useRef(0);
  const loadedAtRef = useRef(Date.now());
  const beforeSearchRef = useRef<string | null>(null);
  const smartModelRef = useRef<string | null>(null);
  const smartVecRef = useRef<Map<string, string>>(new Map());
  // stepping back into a picture with versions: land on its last version
  const enterAtEndRef = useRef(false);

  useEffect(() => { lenRef.current = items.length; }, [items.length]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => { setSmart(remember<'1' | '0'>('g.smart', '0', ['1', '0']) === '1'); }, []);

  const nearBottom = () => {
    const el = sentinel.current;
    return !!el && el.getBoundingClientRect().top < window.innerHeight + AHEAD;
  };

  /** Load the current view again but keep the scroll position (after locking, unlocking…). */
  const refreshInPlace = useCallback(() => {
    restoreRef.current = {
      initial: true, key: keyRef.current, y: Math.round(window.scrollY), n: lenRef.current, openId: null
    };
    restoringRef.current = true;
    setRestoring(true);
    setReloadTick(t => t + 1);
  }, []);

  /** Words → a packed direction, using the same model the pictures were read with. */
  const smartVector = useCallback(async (text: string): Promise<string> => {
    const hit = smartVecRef.current.get(text);
    if (hit) return hit;
    if (!smartModelRef.current) {
      const r = await fetch('/api/smartsearch?model=1');
      const d = (await r.json().catch(() => ({}))) as { model?: string };
      smartModelRef.current = d.model || 'Xenova/clip-vit-base-patch32';
    }
    const clip = await loadClipText(smartModelRef.current, setSmartMsg);
    const [vec] = await clip.texts([`a photo of ${text}`]);
    const packed = packVector(vec);
    smartVecRef.current.set(text, packed);
    setSmartMsg('');
    return packed;
  }, []);

  /* ================= access control ================= */

  const kick = useCallback(() => {
    if (endedRef.current) return;
    endedRef.current = true;

    document.querySelectorAll('video, audio').forEach(el => {
      const m = el as HTMLMediaElement;
      try { m.pause(); m.removeAttribute('src'); m.load(); } catch {}
    });

    skipRef.current = null;
    restoreRef.current = null;
    restoringRef.current = false;
    setOpen(null);
    setConfirm(null);
    setReportFor(null);
    setSaveFor(null);
    setLinkFor(null);
    setMoveFor(null);
    setTagFor(null);
    setLockFor(null);
    setUnlockFile(null);
    setGroupFor(null);
    setFileFor(null);
    setLockGroupFor(null);
    setUnlockFor(null);
    setBellOpen(false);
    setUploadOpen(false);
    setItems([]);
    setEnded(true);

    try { sessionStorage.removeItem('g.scroll'); } catch {}
    fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setTimeout(() => window.location.replace('/login?ended=1'), 2500);
  }, []);

  const checkAccess = useCallback(async (force = false) => {
    if (endedRef.current) return;
    const now = Date.now();
    if (!force && now - lastCheckRef.current < MIN_CHECK_GAP) return;
    lastCheckRef.current = now;
    try {
      const r = await fetch('/api/me', { cache: 'no-store' });
      if (r.status === 401 || r.status === 403) { kick(); return; }
      if (r.ok) {
        const d: Me = await r.json();
        setMe(prev =>
          prev &&
          prev.username === d.username &&
          prev.role === d.role &&
          prev.expiresAt === d.expiresAt &&
          prev.restricted === d.restricted
            ? prev
            : d
        );
      }
    } catch {
      // a network blip is not a reason to sign anyone out
    }
  }, [kick]);

  useEffect(() => { void checkAccess(true); }, [checkAccess]);

  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) void checkAccess(); }, HEARTBEAT);
    const onBack = () => { if (!document.hidden) void checkAccess(true); };
    document.addEventListener('visibilitychange', onBack);
    window.addEventListener('focus', onBack);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onBack);
      window.removeEventListener('focus', onBack);
    };
  }, [checkAccess]);

  useEffect(() => {
    if (!me?.expiresAt) return;
    const ms = new Date(me.expiresAt).getTime() - Date.now() + 1500;
    if (ms > 2_000_000_000) return;
    const t = setTimeout(() => void checkAccess(true), Math.max(0, ms));
    return () => clearTimeout(t);
  }, [me?.expiresAt, checkAccess]);

  /* ================= device facts, once per page load ================= */
  useEffect(() => {
    if (!me) return;
    try {
      const info = {
        screen: `${window.screen.width}x${window.screen.height}@${window.devicePixelRatio || 1}`,
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
        lang: navigator.language,
        touch: (navigator.maxTouchPoints || 0) > 0,
        app: window.matchMedia('(display-mode: standalone)').matches
      };
      fetch('/api/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'device', info })
      }).catch(() => {});
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.username]);

  /* ================= admin: open report count ================= */
  useEffect(() => {
    if (!isAdmin) return;
    const load = () =>
      fetch('/api/admin/reports?count=1')
        .then(r => (r.ok ? r.json() : null))
        .then((d: { open?: number } | null) => { if (d && typeof d.open === 'number') setOpenReports(d.open); })
        .catch(() => {});
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [isAdmin]);

  /* ================= admin: people waiting for approval ================= */
  useEffect(() => {
    if (!isAdmin) return;
    const load = () =>
      fetch('/api/admin/signups?count=1')
        .then(r => (r.ok ? r.json() : null))
        .then((d: { pending?: number } | null) => { if (d && typeof d.pending === 'number') setPendingSignups(d.pending); })
        .catch(() => {});
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, [isAdmin]);

  /* ================= admin: locked files and the inbox ================= */
  const loadLockInfo = useCallback(() => {
    fetch('/api/admin/inbox?count=1')
      .then(r => (r.ok ? r.json() : null))
      .then((d: { total?: number } | null) => { if (d && typeof d.total === 'number') setInboxCount(d.total); })
      .catch(() => {});
    fetch('/api/admin/filelocks?count=1')
      .then(r => (r.ok ? r.json() : null))
      .then((d: { total?: number } | null) => { if (d && typeof d.total === 'number') setLockedTotal(d.total); })
      .catch(() => {});
    fetch('/api/admin/filelocks?groups=1')
      .then(r => (r.ok ? r.json() : null))
      .then((d: { groups?: { id: string; name: string; n: number }[] } | null) => { if (d?.groups) setLockGroups(d.groups); })
      .catch(() => {});
  }, []);
  useEffect(() => { if (isAdmin) loadLockInfo(); }, [isAdmin, loadLockInfo, reloadTick]);

  /* ================= hearts ================= */
  const loadFavIds = useCallback(() => {
    fetch('/api/favorites?ids=1')
      .then(r => (r.ok ? r.json() : null))
      .then((d: { ids?: string[] } | null) => { if (d?.ids) setFavIds(new Set(d.ids)); })
      .catch(() => {});
  }, []);
  useEffect(() => { loadFavIds(); }, [loadFavIds]);

  /* ================= tags ================= */
  const loadTags = useCallback(() => { void loadAllTags(true).then(setTags); }, []);
  useEffect(() => {
    loadTags();
    window.addEventListener('gallery:tags', loadTags);
    return () => window.removeEventListener('gallery:tags', loadTags);
  }, [loadTags]);

  /* ================= what's new + replies & mentions ================= */
  const applyNew = useCallback((d: NewResp) => {
    setNewCount(d.count ?? 0);
    if (d.since) setNewSince(d.since);
    if (d.seenIds) setSeenIds(new Set(d.seenIds));
  }, []);

  const loadNew = useCallback(() => {
    fetch('/api/whatsnew')
      .then(r => (r.ok ? r.json() : null))
      .then((d: NewResp | null) => { if (d) applyNew(d); })
      .catch(() => {});
  }, [applyNew]);

  const loadNotes = useCallback(async () => {
    setNotes(n => ({ ...n, loading: true, err: '' }));
    try {
      const r = await fetch('/api/notifications', { cache: 'no-store' });
      const d = (await r.json().catch(() => ({}))) as { unread?: number; items?: Note[]; error?: string };
      if (!r.ok) throw new Error(d.error || 'Could not load');
      setNotes({ loading: false, err: '', unread: d.unread ?? 0, items: d.items ?? [] });
    } catch (e) {
      setNotes(n => ({ ...n, loading: false, err: (e as Error).message }));
    }
  }, []);

  useEffect(() => {
    loadNew();
    void loadNotes();
    const t = setInterval(() => { if (!document.hidden) { loadNew(); void loadNotes(); } }, 5 * 60_000);
    const onBack = () => { if (!document.hidden) void loadNotes(); };
    document.addEventListener('visibilitychange', onBack);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onBack); };
  }, [loadNew, loadNotes]);

  /* ================= send seen / viewed ids in small batches ================= */
  const flushAll = useCallback(() => {
    const seen = [...pendingSeen.current];
    if (seen.length) {
      pendingSeen.current.clear();
      fetch('/api/whatsnew', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'seen_items', ids: seen }),
        keepalive: true
      }).catch(() => {});
    }
    const viewed = [...pendingViews.current];
    if (viewed.length) {
      pendingViews.current.clear();
      fetch('/api/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'views', ids: viewed }),
        keepalive: true
      }).catch(() => {});
    }
  }, []);

  useEffect(() => {
    const t = setInterval(flushAll, 2000);
    window.addEventListener('pagehide', flushAll);
    return () => {
      clearInterval(t);
      window.removeEventListener('pagehide', flushAll);
      flushAll();
    };
  }, [flushAll]);

  // opening something: it's no longer new, and (for non-admins) it counts as a view
  useEffect(() => {
    if (!shownItem) return;
    const id = shownItem.id;

    if (me && me.role !== 'admin' && !viewedThisSession.current.has(id)) {
      viewedThisSession.current.add(id);
      pendingViews.current.add(id);
    }

    if (!isNewItem(shownItem)) return;
    pendingSeen.current.add(id);
    setSeenIds(prev => { const n = new Set(prev); n.add(id); return n; });
    setNewCount(c => Math.max(0, c - 1));
    setBell(b => ({ ...b, items: b.items.filter(i => i.id !== id), count: Math.max(0, b.count - 1) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownItem?.id]);

  /* ================= view-only protections ================= */

  useEffect(() => {
    document.body.classList.toggle('vo', restricted);
    return () => document.body.classList.remove('vo');
  }, [restricted]);

  useEffect(() => {
    if (!restricted) return;
    const block = (e: Event) => {
      const t = e.target as HTMLElement | null;
      if (t && t.closest && t.closest('textarea, input')) return;
      e.preventDefault();
    };
    const keys = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && (k === 's' || k === 'p')) e.preventDefault();
    };
    const prtsc = (e: KeyboardEvent) => {
      if (e.key === 'PrintScreen') navigator.clipboard?.writeText(' ').catch(() => {});
    };
    document.addEventListener('contextmenu', block, true);
    document.addEventListener('dragstart', block, true);
    document.addEventListener('copy', block, true);
    document.addEventListener('keydown', keys, true);
    document.addEventListener('keyup', prtsc, true);
    return () => {
      document.removeEventListener('contextmenu', block, true);
      document.removeEventListener('dragstart', block, true);
      document.removeEventListener('copy', block, true);
      document.removeEventListener('keydown', keys, true);
      document.removeEventListener('keyup', prtsc, true);
    };
  }, [restricted]);

  useEffect(() => {
    if (!restricted) { setShield(false); return; }
    const on = () => { setShield(true); pauseAll(); };
    const off = () => { if (!document.hidden) setShield(false); };
    const vis = () => (document.hidden ? on() : off());
    window.addEventListener('blur', on);
    window.addEventListener('focus', off);
    document.addEventListener('visibilitychange', vis);
    return () => {
      window.removeEventListener('blur', on);
      window.removeEventListener('focus', off);
      document.removeEventListener('visibilitychange', vis);
    };
  }, [restricted]);

  const wmUrl = useMemo(
    () => (restricted && me ? watermark(`${me.username} · ${new Date().toLocaleDateString()}`) : ''),
    [restricted, me]
  );

  /* ================= scroll memory ================= */

  const saveScroll = useCallback(() => {
    if (restoringRef.current || endedRef.current || !keyRef.current) return;
    try {
      sessionStorage.setItem('g.scroll', JSON.stringify({
        key: keyRef.current, y: Math.round(window.scrollY), n: lenRef.current
      }));
    } catch {}
  }, []);

  useEffect(() => {
    try { window.history.scrollRestoration = 'manual'; } catch {}

    const p = new URLSearchParams(window.location.search);
    const k = p.get('k');
    const s = p.get('s');
    setKind(isKind(k) ? k : remember<Kind>('g.kind', 'all', KIND_KEYS));
    setSort(isSort(s) ? s : remember<Sort>('g.sort', 'newest', SORT_KEYS));
    setView(remember<View>('g.view', 'masonry', ['masonry', 'grid']));

    let saved: { key?: string; y?: number; n?: number } | null = null;
    try { saved = JSON.parse(sessionStorage.getItem('g.scroll') || 'null'); } catch {}
    const openId = p.get('v');

    if ((saved && saved.n) || openId) {
      restoreRef.current = { initial: true, key: saved?.key || '', y: saved?.y || 0, n: saved?.n || 0, openId };
      restoringRef.current = true;
      setRestoring(true);
    }
  }, []);

  useEffect(() => { try { localStorage.setItem('g.kind', kind); } catch {} }, [kind]);
  useEffect(() => { try { localStorage.setItem('g.sort', sort); } catch {} }, [sort]);
  useEffect(() => { try { localStorage.setItem('g.view', view); } catch {} }, [view]);

  /* ---------------- folders + collections ---------------- */
  const reloadLists = useCallback(async (): Promise<Collection[]> => {
    try {
      const r = await fetch('/api/favorites');
      if (!r.ok) return [];
      const d = (await r.json()) as { lists?: Collection[] };
      const ls = d.lists || [];
      setCollections(ls);
      return ls;
    } catch {
      return [];
    }
  }, []);
  const reloadListsRef = useRef(reloadLists);
  reloadListsRef.current = reloadLists;

  /* ================= signed links age: refresh them quietly ================= */
  useEffect(() => {
    const check = () => {
      if (document.hidden || endedRef.current || open !== null || restoringRef.current) return;
      if (Date.now() - loadedAtRef.current < STALE_MS) return;
      refreshInPlace();
      loadFavIds();
      void reloadListsRef.current();
    };
    const t = setInterval(check, 60_000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, [open, loadFavIds, refreshInPlace]);

  /** Where to land: the asked-for place if it opens, else the first folder that does. */
  const pickStart = (want: string | null, list: Folder[], cols: Collection[]) => {
    if (want !== null && (isSearchKey(want) || isSmartKey(want)) && want.length > SMART.length + 1) return want;
    if (want !== null && isTagKey(want) && /^\d+$/.test(want.slice(TAG.length))) return want;
    if (want !== null && isSimKey(want) && /^[A-Za-z0-9_-]{6,64}$/.test(want.slice(SIM.length))) return want;
    if (want !== null && isLockedKey(want)) return want;
    if (want === INBOX) return want;
    const valid = new Set([NEW, FORYOU, ...list.filter(canOpen).map(f => f.path), ...cols.map(c => `fav:${c.id}`)]);
    if (want !== null && valid.has(want)) return want;
    const first = list.find(canOpen)?.path;
    return first ?? (cols.length ? `fav:${cols[0].id}` : FORYOU);
  };

  const reloadFolders = useCallback(async (prefer?: string) => {
    try {
      const [r, cols] = await Promise.all([fetch('/api/images?folders=1'), reloadLists()]);
      if (r.status === 401) { kick(); return; }
      const d: { folders?: Folder[] } = r.ok ? await r.json() : { folders: [] };
      const list = d.folders || [];
      setFolders(list);
      setFolder(cur => pickStart(prefer ?? cur, list, cols));
    } catch {}
  }, [kick, reloadLists]);

  useEffect(() => {
    Promise.all([
      fetch('/api/images?folders=1').then(r => {
        if (r.status === 401) { kick(); return { folders: [] }; }
        return r.ok ? r.json() : { folders: [] };
      }),
      fetch('/api/favorites').then(r => (r.ok ? r.json() : { lists: [] })).catch(() => ({ lists: [] }))
    ])
      .then(([d, f]: [{ folders?: Folder[] }, { lists?: Collection[] }]) => {
        if (endedRef.current) return;
        const list = d.folders || [];
        const cols = f.lists || [];
        setFolders(list);
        setCollections(cols);
        let want = new URLSearchParams(window.location.search).get('f');
        if (want === null) {
          try { want = localStorage.getItem('g.folder'); } catch {}
        }
        setFolder(pickStart(want, list, cols));
      })
      .catch(() => setFolder(''));
  }, [kick]);

  // the account's access changed (e.g. just approved): fetch the folders and the current view again
  useEffect(() => {
    const again = () => {
      void checkAccess(true);
      void reloadFolders();
      setReloadTick(t => t + 1);
    };
    window.addEventListener('gallery:access', again);
    return () => window.removeEventListener('gallery:access', again);
  }, [checkAccess, reloadFolders]);

  /* ---------------- paging ---------------- */
  const loadMore = useCallback(async () => {
    const q = queryRef.current;
    if (endedRef.current || busyRef.current || skipRef.current === null || q.folder === null) return;
    busyRef.current = true;
    setBusy(true);

    const key = keyRef.current;
    const from = skipRef.current;
    const fid = favIdOf(q.folder);

    try {
      const qs = new URLSearchParams({ skip: String(from), limit: String(PAGE), kind: q.kind, sort: q.sort });
      let url: string;
      if (q.folder === NEW) url = `/api/whatsnew?items=1&${qs}`;
      else if (q.folder === FORYOU) url = `/api/foryou?${qs}`;
      else if (isSearchKey(q.folder)) { qs.set('q', q.folder.slice(SEARCH.length)); url = `/api/search?${qs}`; }
      else if (isSmartKey(q.folder)) {
        qs.set('v', await smartVector(q.folder.slice(SMART.length)));
        url = `/api/smartsearch?${qs}`;
      }
      else if (isTagKey(q.folder)) { qs.set('tag', q.folder.slice(TAG.length)); url = `/api/tags/items?${qs}`; }
      else if (isSimKey(q.folder)) { qs.set('fileId', q.folder.slice(SIM.length)); url = `/api/similar?${qs}`; }
      else if (isLockedKey(q.folder)) { qs.set('items', '1'); qs.set('group', q.folder.slice(LOCKED.length)); url = `/api/admin/filelocks?${qs}`; }
      else if (q.folder === INBOX) url = `/api/admin/inbox?${qs}`;
      else if (fid) { qs.set('list', fid); url = `/api/favorites/items?${qs}`; }
      else { if (q.folder) qs.set('folder', q.folder); url = `/api/images?${qs}`; }

      const res = await fetch(url);

      if (res.status === 401) { kick(); return; }
      if (res.status === 403 || res.status === 404) {
        skipRef.current = null;
        void reloadFolders();
        return;
      }
      if (keyRef.current !== key) return;

      if (!res.ok) {
        const d = await res.json().catch(() => ({} as { error?: string }));
        setErr(d.error || `Could not load (${res.status})`);
        skipRef.current = null;
        return;
      }

      const data: { items: Item[]; nextSkip: number | null; notIndexed?: boolean } = await res.json();
      if (keyRef.current !== key || endedRef.current) return;
      if (data.notIndexed) setErr(isSmartKey(q.folder) ? NOT_INDEXED_SMART : NOT_INDEXED_SIM);

      const fresh = data.items.filter(i => !idsRef.current.has(i.id));
      fresh.forEach(i => idsRef.current.add(i.id));
      if (fresh.length) setItems(prev => [...prev, ...fresh]);

      skipRef.current = data.nextSkip !== null && data.nextSkip > from ? data.nextSkip : null;
      if (skipRef.current === null) setDone(true);
    } catch (e) {
      setErr(isSmartKey(q.folder) && e instanceof Error ? e.message : 'Network error');
      skipRef.current = null;
    } finally {
      busyRef.current = false;
      setBusy(false);
      setPageTick(t => t + 1);
      if (!restoringRef.current && !endedRef.current && skipRef.current !== null && keyRef.current === key) {
        requestAnimationFrame(() => { if (nearBottom()) void loadRef.current(); });
      }
    }
  }, [kick, reloadFolders, smartVector]);

  loadRef.current = loadMore;

  /* ---------------- reset on folder / kind / sort / reload ---------------- */
  useEffect(() => {
    if (folder === null || endedRef.current) return;
    queryRef.current = { folder, kind, sort };
    const key = `${folder}|${kind}|${sort}`;
    keyRef.current = key;
    loadedAtRef.current = Date.now();

    const r = restoreRef.current;
    if (r?.initial) {
      r.initial = false;
      if (r.key !== key) { r.y = 0; r.n = 0; }
      r.key = key;
      if (!r.n && !r.openId) {
        restoreRef.current = null;
        restoringRef.current = false;
        setRestoring(false);
      }
    } else if (r) {
      restoreRef.current = null;
      restoringRef.current = false;
      setRestoring(false);
    }

    skipRef.current = 0;
    busyRef.current = false;
    idsRef.current = new Set();
    setItems([]);
    setErr('');
    setDone(false);
    setOpen(null);
    setSelected(new Set());
    if (!restoreRef.current) window.scrollTo({ top: 0 });

    writeUrl({
      f: folder || null,
      k: kind === 'all' ? null : kind,
      s: sort === 'newest' ? null : sort,
      v: restoreRef.current?.openId ?? null
    });
    if (!isSearchKey(folder) && !isSmartKey(folder) && !isSimKey(folder)) {
      try { localStorage.setItem('g.folder', folder); } catch {}
    }

    setTotal(null);
    const fid = favIdOf(folder);
    let countReq: Promise<Response>;
    if (folder === NEW) countReq = fetch(`/api/whatsnew?kind=${kind}`);
    else if (folder === FORYOU) countReq = fetch(`/api/foryou?count=1&kind=${kind}`);
    else if (isSearchKey(folder)) {
      countReq = fetch(`/api/search?${new URLSearchParams({ count: '1', kind, q: folder.slice(SEARCH.length) })}`);
    } else if (isSmartKey(folder)) {
      countReq = smartVector(folder.slice(SMART.length))
        .then(v => fetch(`/api/smartsearch?${new URLSearchParams({ count: '1', kind, v })}`));
    } else if (isTagKey(folder)) {
      countReq = fetch(`/api/tags/items?${new URLSearchParams({ count: '1', kind, tag: folder.slice(TAG.length) })}`);
    } else if (isSimKey(folder)) {
      countReq = fetch(`/api/similar?${new URLSearchParams({ count: '1', kind, fileId: folder.slice(SIM.length) })}`);
    } else if (isLockedKey(folder)) {
      countReq = fetch(`/api/admin/filelocks?${new URLSearchParams({ items: '1', total: '1', kind, group: folder.slice(LOCKED.length) })}`);
    } else if (folder === INBOX) {
      countReq = fetch('/api/admin/inbox?count=1');
    } else {
      const qs = new URLSearchParams({ count: '1', kind });
      if (fid) qs.set('list', fid);
      else if (folder) qs.set('folder', folder);
      countReq = fetch(fid ? `/api/favorites/items?${qs}` : `/api/images?${qs}`);
    }
    countReq
      .then(r2 => {
        if (r2.status === 401) { kick(); return {}; }
        return r2.ok ? r2.json() : {};
      })
      .then((d: { total?: number | null; count?: number }) => {
        if (keyRef.current !== key) return;
        setTotal(typeof d.total === 'number' ? d.total : typeof d.count === 'number' ? d.count : null);
      })
      .catch(() => {});

    void loadMore();
  }, [folder, kind, sort, reloadTick, loadMore, kick, smartVector]);

  /* ---------------- restore ---------------- */
  useEffect(() => {
    const r = restoreRef.current;
    if (!r || r.initial || r.key !== keyRef.current || endedRef.current) return;

    const found = r.openId ? items.findIndex(i => i.id === r.openId) : -1;
    const needOpen = !!r.openId && found < 0;
    const needRows = items.length < r.n;

    if ((needOpen || needRows) && !done && !err && items.length < RESTORE_CAP) {
      if (!busyRef.current) void loadRef.current();
      return;
    }

    restoreRef.current = null;
    requestAnimationFrame(() => {
      window.scrollTo({ top: r.y });
      if (found >= 0 && !items[found]?.locked) setOpen(found);
      else if (r.openId) writeUrl({ v: null });
      restoringRef.current = false;
      setRestoring(false);
    });
  }, [items, done, err, pageTick]);

  /* ---------------- infinite scroll + remember position ---------------- */
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver(
      entries => { if (entries[0].isIntersecting && !restoringRef.current) void loadRef.current(); },
      { rootMargin: `${AHEAD}px` }
    );
    io.observe(el);

    let ticking = false;
    let lastSave = 0;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        if (!restoringRef.current && nearBottom()) void loadRef.current();
        const now = Date.now();
        if (now - lastSave > 300) { lastSave = now; saveScroll(); }
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    window.addEventListener('pagehide', saveScroll);
    return () => {
      io.disconnect();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      window.removeEventListener('pagehide', saveScroll);
    };
  }, [saveScroll]);

  /* ---------------- lightbox + history ---------------- */
  const openAt = (i: number) => {
    const it = items[i];
    if (!it || endedRef.current) return;
    if (it.locked) { setUnlockFile(it); return; }
    enterAtEndRef.current = false;
    setOpen(i);
    void checkAccess();
    if (!lbPushedRef.current) {
      writeUrl({ v: it.id }, true);
      lbPushedRef.current = true;
    }
  };

  const close = useCallback(() => {
    if (lbPushedRef.current) {
      lbPushedRef.current = false;
      window.history.back();
    } else {
      setOpen(null);
      writeUrl({ v: null });
    }
  }, []);

  useEffect(() => {
    const onPop = () => {
      if (!new URLSearchParams(window.location.search).get('v')) {
        lbPushedRef.current = false;
        setOpen(null);
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    if (open === null) return;
    const id = items[open]?.id;
    if (id) writeUrl({ v: id });
    void checkAccess();
  }, [open, items, checkAccess]);

  /** Open a file that may live in another folder: switch there and keep loading until it's found. */
  function goToFile(fileId: string, folderPath: string) {
    setBellOpen(false);
    const idx = items.findIndex(i => i.id === fileId);
    if (idx >= 0) { openAt(idx); return; }
    restoreRef.current = { initial: true, key: '', y: 0, n: 0, openId: fileId };
    restoringRef.current = true;
    setRestoring(true);
    window.scrollTo({ top: 0 });
    const target = folderPath && folderPath !== '/' ? folderPath : '';
    if (folder === target) setReloadTick(t => t + 1);
    else setFolder(target);
  }

  /** A tag in the viewer was clicked: leave the viewer and show everything with that tag. */
  function showTag(t: { id: string; name: string }) {
    lbPushedRef.current = false;
    setOpen(null);
    setFolder(TAG + t.id);
  }

  /** "Similar" in the viewer: leave it and show pictures like this one. */
  function showSimilar(it: Item) {
    lbPushedRef.current = false;
    setOpen(null);
    setSimFrom(it);
    setFolder(SIM + it.id);
  }

  /* ---------------- bell panel ---------------- */
  const openBell = useCallback(async () => {
    if (bellOpen) { setBellOpen(false); return; }
    setBellTab(notes.unread > 0 ? 'notes' : 'uploads');
    setBellOpen(true);
    flushAll();
    void loadNotes();
    setBell(b => ({ ...b, loading: true, err: '' }));
    try {
      const r = await fetch('/api/whatsnew?preview=12');
      const d = (await r.json().catch(() => ({}))) as NewResp;
      if (r.status === 401) { kick(); return; }
      if (!r.ok) throw new Error(d.error || `Could not check (${r.status})`);
      setBell({ loading: false, err: '', items: d.items || [], count: d.count ?? 0, capped: !!d.capped });
      applyNew(d);
    } catch (e) {
      setBell(b => ({ ...b, loading: false, err: (e as Error).message }));
    }
  }, [bellOpen, notes.unread, kick, flushAll, applyNew, loadNotes]);

  useEffect(() => {
    if (!bellOpen) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setBellOpen(false); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [bellOpen]);

  function markNotesRead(ids?: string[]) {
    setNotes(n => {
      const items2 = n.items.map(x => (!ids || ids.includes(x.id) ? { ...x, read: true } : x));
      return { ...n, items: items2, unread: items2.filter(x => !x.read).length };
    });
    fetch('/api/notifications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(ids ? { ids } : {})
    }).catch(() => {});
  }

  function onPickNote(n: Note) {
    if (!n.read) markNotesRead([n.id]);
    goToFile(n.fileId, n.folder);
  }

  function viewNew(openId?: string) {
    setBellOpen(false);
    window.scrollTo({ top: 0 });
    if (openId) {
      if (folder === NEW) {
        const idx = items.findIndex(i => i.id === openId);
        if (idx >= 0) { openAt(idx); return; }
      }
      restoreRef.current = { initial: true, key: '', y: 0, n: 0, openId };
      restoringRef.current = true;
      setRestoring(true);
    }
    if (folder === NEW) setReloadTick(t => t + 1);
    else setFolder(NEW);
  }

  /* ---------------- search ---------------- */
  const inSearch = (f: string | null) => isSearchKey(f) || isSmartKey(f);

  function onSearch(text: string) {
    if (text.replace(/\s/g, '').length >= 2) {
      if (!inSearch(folder)) beforeSearchRef.current = folder;
      setFolder((smart ? SMART : SEARCH) + text);
    } else if (inSearch(folder)) {
      const back = beforeSearchRef.current;
      setFolder(back && !inSearch(back) ? back : pickStart(null, folders, collections));
    }
  }

  function toggleSmart() {
    const next = !smart;
    setSmart(next);
    try { localStorage.setItem('g.smart', next ? '1' : '0'); } catch {}
    if (searchText) setFolder((next ? SMART : SEARCH) + searchText);
  }

  /* ---------------- versions of the open item ---------------- */
  useEffect(() => {
    setAlt(null);
    setVItems([]);
    if (!currentId || !currentVersions || currentVersions < 2) { enterAtEndRef.current = false; return; }
    let alive = true;
    fetch(`/api/versions?fileId=${encodeURIComponent(currentId)}`)
      .then(r => (r.ok ? r.json() : null))
      .then((d: { items?: VItem[] } | null) => { if (alive && d?.items) setVItems(d.items); })
      .catch(() => {});
    return () => { alive = false; };
  }, [currentId, currentVersions, versionsTick]);

  // came back into a picture with versions: start from its last version
  useEffect(() => {
    if (!enterAtEndRef.current || open === null || vItems.length < 2) return;
    enterAtEndRef.current = false;
    const lastV = vItems[vItems.length - 1];
    setAlt(lastV.id === items[open]?.id ? null : lastV);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vItems]);

  async function versionAction(op: 'primary' | 'unlink', fileId: string) {
    const r = await fetch('/api/versions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op, fileId })
    });
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      setToast((d as { error?: string }).error || 'Could not update versions');
      return;
    }
    setVersionsTick(t => t + 1);
  }

  // locked files are stepped over in the viewer
  const step = useCallback((d: number) => {
    setOpen(cur => {
      if (cur === null) return cur;
      let next = cur + d;
      while (next >= 0 && next < items.length && items[next].locked) next += d;
      if (next < 0 || next >= items.length) return cur;
      if (next > items.length - 5) void loadRef.current();
      return next;
    });
  }, [items]);

  /** Which version of the open picture is showing (-1 when it has none). */
  const versionIndex = (() => {
    if (open === null || vItems.length < 2) return -1;
    const showing = alt ?? items[open];
    return vItems.findIndex(v => v.id === showing?.id);
  })();

  /**
   * The viewer's arrows, keys and swipes: a picture's versions come first, then the next picture.
   * Going back into a picture that has versions lands on its last version.
   */
  const stepView = useCallback((d: number) => {
    if (open !== null && vItems.length > 1) {
      const showing = alt ?? items[open];
      const idx = vItems.findIndex(v => v.id === showing?.id);
      const target = idx + d;
      if (idx >= 0 && target >= 0 && target < vItems.length) {
        const next = vItems[target];
        setAlt(next.id === items[open]?.id ? null : next);
        return;
      }
    }
    enterAtEndRef.current = d < 0;
    step(d);
  }, [open, vItems, alt, items, step]);

  /* ---------------- remove items from the visible list ---------------- */
  const dropItems = useCallback((gone: Set<string>) => {
    if (!gone.size) return;
    gone.forEach(id => idsRef.current.delete(id));
    if (skipRef.current !== null) skipRef.current = Math.max(0, skipRef.current - gone.size);
    setItems(prev => {
      const remaining = prev.filter(i => !gone.has(i.id));
      setOpen(o => {
        if (o === null) return o;
        if (!remaining.length) { setTimeout(() => close(), 0); return o; }
        return Math.min(o, remaining.length - 1);
      });
      return remaining;
    });
    setTotal(t => (t === null ? t : Math.max(0, t - gone.size)));
    setSelected(prev => {
      const n = new Set(prev);
      gone.forEach(id => n.delete(id));
      return n;
    });
  }, [close]);

  /* ---------------- one-tap heart ---------------- */
  const toggleFav = useCallback(async (it: Item) => {
    if (it.locked) { setUnlockFile(it); return; }
    const was = favIds.has(it.id);
    const flip = (on: boolean) => setFavIds(prev => {
      const n = new Set(prev);
      if (on) n.add(it.id); else n.delete(it.id);
      return n;
    });
    flip(!was);
    try {
      const r = await fetch('/api/favorites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'toggle_default', fileId: it.id })
      });
      const d = (await r.json().catch(() => ({}))) as { saved?: boolean; listId?: string; error?: string };
      if (!r.ok) throw new Error(d.error || 'Could not save');
      flip(!!d.saved);
      void reloadLists();
      if (!d.saved && favId && d.listId && favId === String(d.listId)) dropItems(new Set([it.id]));
    } catch (e) {
      flip(was);
      setToast((e as Error).message);
    }
  }, [favIds, favId, reloadLists, dropItems]);

  /* ---------------- selection (admin) ---------------- */
  const toggle = (id: string) =>
    setSelected(prev => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });

  const exitSelect = () => { setSelecting(false); setSelected(new Set()); };

  function onLinked(ids: string[], main: string, totalInGroup: number) {
    setLinkFor(null);
    dropItems(new Set(ids.filter(id => id !== main)));
    setItems(prev => prev.map(i => (i.id === main ? { ...i, versions: totalInGroup } : i)));
    exitSelect();
    setToast(`Linked ${totalInGroup} versions`);
  }

  function onMoved(ids: string[], to: string) {
    setMoveFor(null);
    if (isPlainFolder && to !== folder) dropItems(new Set(ids));
    exitSelect();
    setToast(`Moved ${ids.length} to ${to.split('/').pop() || 'root'}`);
    void reloadFolders();
  }

  function onTagged(names: string[]) {
    const n = tagFor?.length ?? 0;
    setTagFor(null);
    exitSelect();
    setToast(`Tagged ${n} with ${names.map(x => `#${x}`).join(' ')}`);
    loadTags();
  }

  async function unlockSelected() {
    const ids = [...selected];
    if (!ids.length) return;
    const r = await fetch('/api/admin/filelocks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'unlock', ids })
    });
    const d = (await r.json().catch(() => ({}))) as { unlocked?: number; error?: string };
    if (!r.ok) { setToast(d.error || 'Could not unlock'); return; }
    exitSelect();
    setToast(d.unlocked ? `Unlocked ${d.unlocked}` : 'None of those were locked');
    refreshInPlace();
  }

  async function discardSelected() {
    if (!window.confirm(`Delete ${selected.size} file${selected.size === 1 ? '' : 's'} from the inbox for good?`)) return;
    const ids = [...selected];
    const r = await fetch('/api/admin/inbox', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'discard', ids })
    });
    const d = (await r.json().catch(() => ({}))) as { discarded?: number; error?: string };
    setToast(r.ok ? `Discarded ${d.discarded ?? 0}` : d.error || 'Could not discard');
    dropItems(new Set(ids));
    exitSelect();
    setInboxCount(c => Math.max(0, c - (d.discarded ?? 0)));
  }

  async function doDelete(ids: string[]) {
    setDeleting(true);
    setDelErr('');
    const known = new Map([...items, ...vItems].map(i => [i.id, i]));
    const files = ids.map(id => {
      const it = known.get(id);
      return { id, urls: it ? [it.original, it.thumb, it.view].filter(Boolean).map(bareUrl) : [] };
    });

    try {
      const res = await fetch('/api/admin/files/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files })
      });
      const d = (await res.json().catch(() => ({}))) as {
        error?: string; deleted?: string[]; failed?: { id: string }[];
      };
      if (res.status === 401) { kick(); return; }
      if (!res.ok) throw new Error(d.error || 'Delete failed');

      const gone = new Set(d.deleted || []);
      dropItems(gone);
      if (alt && gone.has(alt.id)) setAlt(null);
      if (vItems.some(v => gone.has(v.id))) setVersionsTick(t => t + 1);

      if (d.failed?.length) setDelErr(`${d.failed.length} of ${ids.length} could not be moved`);
      else setConfirm(null);
    } catch (e) {
      setDelErr((e as Error).message);
    } finally {
      setDeleting(false);
    }
  }

  /* ---------------- collections ---------------- */
  function onSaveClosed(r: SaveResult) {
    setSaveFor(null);
    loadFavIds();
    void reloadLists();
    if (favId && r.removedFrom.includes(favId)) dropItems(new Set([r.itemId]));
  }

  async function renameCollection() {
    if (!currentCol) return;
    const name = window.prompt('Rename collection', currentCol.name);
    if (!name || !name.trim() || name.trim() === currentCol.name) return;
    const r = await fetch('/api/favorites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'rename', listId: currentCol.id, name })
    });
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      setToast((d as { error?: string }).error || 'Could not rename');
      return;
    }
    void reloadLists();
  }

  async function deleteCollection() {
    if (!currentCol) return;
    if (!window.confirm(`Delete the collection “${currentCol.name}”? The files themselves stay in the gallery.`)) return;
    const r = await fetch('/api/favorites', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'delete', listId: currentCol.id })
    });
    if (!r.ok) { setToast('Could not delete'); return; }
    loadFavIds();
    await reloadFolders();
  }

  /* ---------------- new uploads ---------------- */
  async function markAllSeen() {
    try {
      pendingSeen.current.clear();
      const r = await fetch('/api/whatsnew', { method: 'POST' });
      const d = (await r.json().catch(() => ({}))) as { since?: string };
      if (!r.ok) throw new Error();
      setNewCount(0);
      setSeenIds(new Set());
      setBell({ loading: false, err: '', items: [], count: 0, capped: false });
      if (d.since) setNewSince(d.since);
      if (isNewView) setFolder(pickStart(null, folders, collections));
    } catch {
      setToast('Could not save — try again');
    }
  }

  /* ---------------- upload finished ---------------- */
  function onUploaded(target: string, isNew: boolean) {
    if (isNew || target !== folder) void reloadFolders(target);
    else setReloadTick(t => t + 1);
    loadNew();
  }

  /* ---------------- keyboard ---------------- */
  useEffect(() => {
    if (open === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (confirm || reportFor || saveFor) return;
      const main = items[open];
      const showing = alt ?? main;
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowRight') stepView(1);
      else if (e.key === 'ArrowLeft') stepView(-1);
      else if (e.key.toLowerCase() === 'f' && showing) void toggleFav(showing);
      else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && vItems.length > 1) {
        e.preventDefault();
        const idx = vItems.findIndex(v => v.id === showing?.id);
        const next = vItems[(idx + (e.key === 'ArrowDown' ? 1 : -1) + vItems.length) % vItems.length];
        setAlt(next.id === main?.id ? null : next);
      } else if (e.key === 'Delete' && isAdmin && showing) {
        setDelErr('');
        setConfirm({ ids: [showing.id] });
      }
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, close, stepView, confirm, reportFor, saveFor, isAdmin, items, vItems, alt, toggleFav]);

  useEffect(() => {
    if (!confirm) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !deleting) setConfirm(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirm, deleting]);

  async function copyLink(url: string) {
    if (restricted || !url) return;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove();
    }
    setCopied(true);
    setToast('Link copied — it works for a few hours');
    setTimeout(() => setCopied(false), 1600);
  }

  async function signOut() {
    flushAll();
    try { sessionStorage.removeItem('g.scroll'); } catch {}
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    window.location.href = '/login';
  }

  /** Go into a folder, collection, tag or For you — or explain why a folder won't open yet. */
  function pickFolder(key: string) {
    const f = folders.find(x => x.path === key);
    if (f?.approval) { setToast(`“${f.name}” opens once the admin approves your account`); return; }
    if (f && isWaiting(f)) { setToast(`“${f.name}” opens ${fmtOpens(f.opensAt as string)}`); return; }
    if (f && !canOpen(f)) { setUnlockFor(f); return; }
    if (key === folder && key === FORYOU) { setReloadTick(t => t + 1); return; }
    setFolder(key);
  }

  /* ---------------- headings: the folder's own groups first, then months ---------------- */
  const ranked = isForYou || isSmart || isSimView || isLockedView;
  const groups = useMemo(() => {
    type Section = { key: string; label: string; start: number; items: Item[]; groupId?: string; groupLocked?: boolean; note?: string };
    const dated = !favId && !ranked && (sort === 'newest' || sort === 'oldest' || isTagView || isInbox);
    if (!dated) return [{ key: 'all', label: '', start: 0, items } as Section];
    const out: Section[] = [];
    items.forEach((it, i) => {
      const key = it.groupId ? `g:${it.groupId}` : it.created ? it.created.slice(0, 7) : 'undated';
      const last = out[out.length - 1];
      if (last && last.key === key) { last.items.push(it); return; }
      const label = it.groupId ? it.group || 'Group' : key === 'undated' ? 'Undated' : monthLabel(key);
      out.push({
        key, label, start: i, items: [it],
        groupId: it.groupId, groupLocked: it.groupLocked, note: (it as GItem).groupNote
      });
    });
    // in a folder with groups, say plainly which month headings are "not in a group"
    if (!isInbox && out.some(s => s.groupId)) {
      out.forEach(s => { if (!s.groupId) s.label = `${s.label} · not in a group`; });
    }
    return out;
  }, [items, favId, sort, isTagView, isInbox, ranked]);
  const groupIds = groups.filter(g => g.groupId).map(g => g.groupId as string);

  if (ended) {
    return (
      <main className="wrap">
        <div className="gm" style={{ zIndex: 2000 }}>
          <div className="gm-sheet" style={{ textAlign: 'center' }}>
            <h3>Your access has ended</h3>
            <p className="muted" style={{ margin: 0 }}>
              This account was suspended, removed, or has expired. Signing you out…
            </p>
          </div>
        </div>
      </main>
    );
  }

  const current = open !== null ? items[open] : null;
  const shown = alt ?? current;
  const noun = NOUN[kind];
  const countLabel = total !== null ? `${items.length} / ${total} ${noun}` : `${items.length} loaded`;
  const position = `${(open ?? 0) + 1} / ${total ?? items.length}`;
  const confirmItems = confirm
    ? (confirm.ids.map(id => items.find(i => i.id === id) || vItems.find(v => v.id === id)).filter(Boolean) as Item[])
    : [];
  const noFolders = folder === '' && folders.length === 0 && collections.length === 0 && !isAdmin;
  const sinceLabel = newSince ? new Date(newSince).toLocaleDateString() : '';
  const showNewChip = newCount > 0 || isNewView;
  const bellCount = newCount + notes.unread;
  const fixedOrder = isNewView || isSearch || isTagView || ranked || isInbox;

  const renderCell = (it: Item, i: number, ratio?: number) => (
    <Tile
      key={it.id}
      it={it}
      ratio={ratio}
      selecting={selecting}
      selected={selected.has(it.id)}
      fav={favIds.has(it.id)}
      isNew={isNewItem(it)}
      onActivate={() => (selecting ? toggle(it.id) : openAt(i))}
      onFav={() => void toggleFav(it)}
    />
  );

  return (
    <main className={`wrap${selecting ? ' selecting' : ''}${shield ? ' shielded' : ''}`}>
      {me && !ended && <Account me={me} />}
      {restricted && <div className="wm wm-page" style={{ backgroundImage: wmUrl }} />}

      {/* everything in here stays pinned to the top while scrolling */}
      <div className="ghead">
        <div className="top">
          <h1>Gallery</h1>
          <span className="muted">{countLabel}</span>
          <span style={{ marginLeft: 'auto' }} />
          {me && (
            <Link href="/gallery/profile" className="btn btn-ic" title="Your account" aria-label={`Your account (${me.username})`}>
              <UserRound size={15} /> <span className="who">{me.username}</span>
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
            onClick={() => void openBell()}
            aria-expanded={bellOpen}
            aria-haspopup="dialog"
            title={notes.unread ? `${notes.unread} replies & mentions` : newCount ? `${newCount} new` : 'Nothing new'}
            aria-label="Notifications"
          >
            <Bell size={16} />
            {bellCount > 0 && <span className="dot">{bellCount > 99 ? '99+' : bellCount}</span>}
          </button>
          {isAdmin && (
            <Link
              href={pendingSignups > 0 ? '/admin/settings?tab=system&sub=signups' : openReports > 0 ? '/admin/reports' : '/admin'}
              className="btn btn-ic"
              title={pendingSignups > 0 ? `${pendingSignups} waiting for approval` : 'Admin panel'}
            >
              <ShieldCheck size={15} /> <span className="who">Admin</span>
              {openReports + pendingSignups > 0 && <span className="dot">{openReports + pendingSignups}</span>}
            </Link>
          )}
          <button className="btn btn-ic" onClick={signOut} title="Sign out">
            <LogOut size={15} /> <span className="who">Sign out</span>
          </button>
        </div>

        <FolderBar
          folders={folders}
          collections={collections}
          tags={tags}
          current={folder}
          newCount={newCount}
          showNew={showNewChip}
          lockedCount={isAdmin ? lockedTotal : 0}
          inboxCount={isAdmin ? inboxCount : 0}
          onPick={pickFolder}
          onNew={() => viewNew()}
        />

        <div className="tools">
          <SearchBox value={searchText} smart={smart} onSearch={onSearch} onToggleSmart={toggleSmart} />
          <div className="seg" role="group" aria-label="Show">
            {KINDS.map(k => (
              <button key={k.key} aria-pressed={kind === k.key} onClick={() => setKind(k.key)}>{k.label}</button>
            ))}
          </div>
          {!fixedOrder && (
            <select className="sort" value={sort} onChange={e => setSort(e.target.value as Sort)} aria-label="Sort">
              {SORT_KEYS.filter(s => !favId || (s !== 'largest' && s !== 'smallest')).map(s => (
                <option key={s} value={s}>{favId && (s === 'newest' || s === 'oldest') ? `${SORT_LABELS[s]} (added)` : SORT_LABELS[s]}</option>
              ))}
            </select>
          )}
          <div className="viewtog" role="group" aria-label="Layout">
            <button aria-pressed={view === 'masonry'} onClick={() => setView('masonry')} title="Masonry" aria-label="Masonry layout">
              <LayoutDashboard size={16} />
            </button>
            <button aria-pressed={view === 'grid'} onClick={() => setView('grid')} title="Grid" aria-label="Grid layout">
              <LayoutGrid size={16} />
            </button>
          </div>
          {isAdmin && !selecting && !isInbox && (
            <>
              {isPlainFolder && <button className="btn btn-primary btn-ic" onClick={() => setUploadOpen(true)}><Upload size={15} /> Upload</button>}
              <button className="btn" onClick={() => setSelecting(true)} disabled={!items.length}>Select</button>
            </>
          )}
        </div>
      </div>

      {bellOpen && (
        <BellPanel
          tab={bellTab}
          onTab={setBellTab}
          bell={bell}
          notes={notes}
          sinceLabel={sinceLabel}
          onClose={() => setBellOpen(false)}
          onPick={id => viewNew(id)}
          onMarkAll={() => void markAllSeen()}
          onSeeAll={() => viewNew()}
          onPickNote={onPickNote}
          onReadAll={() => markNotesRead()}
        />
      )}

      {isNewView && (
        <div className="newbar">
          <span className="nb-title"><Sparkles size={15} /> New since {sinceLabel || 'your last visit'}</span>
          <span className="muted">{newCount} unopened · from every folder you can see</span>
          <span style={{ marginLeft: 'auto' }} />
          <button className="btn btn-ic" onClick={() => void markAllSeen()}><Check size={14} /> Mark all as seen</button>
        </div>
      )}

      {isForYou && (
        <div className="newbar">
          <span className="nb-title"><Compass size={15} /> For you</span>
          <span className="muted">picked from what you like, look at and save — the more you use the gallery, the better it gets</span>
        </div>
      )}

      {isSmart && (
        <div className="newbar">
          <span className="nb-title"><Sparkles size={15} /> “{searchText}”</span>
          <span className="muted">smart search — pictures that match your description, best first</span>
        </div>
      )}

      {isSimView && (
        <div className="newbar">
          {simFrom?.thumb && (
            <img src={simFrom.thumb} alt="" style={{ width: 34, height: 34, borderRadius: 7, objectFit: 'cover' }} draggable={false} />
          )}
          <span className="nb-title"><Images size={15} /> Like this picture</span>
          <span className="muted">closest first, from every folder you can see</span>
        </div>
      )}

      {isInbox && (
        <div className="newbar">
          <span className="nb-title"><Inbox size={15} /> Inbox</span>
          <span className="muted">sent from Grok, grouped by send · only you see these</span>
          <span style={{ marginLeft: 'auto' }} />
          {!selecting && <button className="btn" onClick={() => setSelecting(true)} disabled={!items.length}>Select</button>}
          {selecting && (
            <>
              <button className="btn" onClick={() => setSelected(new Set(items.map(i => i.id)))}>All {items.length}</button>
              <button className="btn btn-primary btn-ic" disabled={!selected.size} onClick={() => setFileFor([...selected])}>
                <FolderInput size={14} /> File {selected.size || ''} them…
              </button>
              <button className="btn btn-danger btn-ic" disabled={!selected.size} onClick={() => void discardSelected()}>
                <Trash2 size={14} /> Discard
              </button>
              <button className="btn" onClick={exitSelect}>Done</button>
            </>
          )}
        </div>
      )}

      {isLockedView && (
        <div className="newbar">
          <span className="nb-title"><Lock size={15} /> Locked files</span>
          <select
            value={lockedGroup}
            onChange={e => setFolder(LOCKED + e.target.value)}
            aria-label="Which code"
            style={{ maxWidth: 220 }}
          >
            <option value="all">All codes ({lockedTotal})</option>
            {lockGroups.map(g => <option key={g.id} value={g.id}>{g.name} ({g.n})</option>)}
          </select>
          <span className="muted">newest locked first · only you see this</span>
          <span style={{ marginLeft: 'auto' }} />
          <button
            className="btn btn-ic"
            disabled={!items.length}
            onClick={async () => {
              const label = lockedGroup === 'all' ? `all ${lockedTotal} locked files` : 'every file with this code';
              if (!window.confirm(`Unlock ${label}? Everyone will see them normally.`)) return;
              const r = await fetch('/api/admin/filelocks', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ op: 'unlock_group', groupId: lockedGroup })
              });
              const d = (await r.json().catch(() => ({}))) as { unlocked?: number; error?: string };
              setToast(r.ok ? `Unlocked ${d.unlocked ?? 0}` : d.error || 'Could not unlock');
              setReloadTick(t => t + 1);
            }}
          >
            <LockOpen size={14} /> Unlock all {total ?? ''}
          </button>
        </div>
      )}

      {isTagView && (
        <div className="newbar">
          <span className="nb-title"><Hash size={15} /> {currentTag ? currentTag.name : 'Tag'}</span>
          <span className="muted">from every folder you can see</span>
        </div>
      )}

      {currentCol && (
        <div className="colbar">
          <span className="cb-name">
            {currentCol.isDefault ? <Heart size={14} fill="currentColor" /> : <Bookmark size={14} />} {currentCol.name}
          </span>
          <span className="muted">your private collection</span>
          <span style={{ marginLeft: 'auto' }} />
          <button className="btn btn-ic" onClick={() => void renameCollection()}><Pencil size={13} /> Rename</button>
          <button className="btn btn-danger btn-ic" onClick={() => void deleteCollection()}><Trash2 size={13} /> Delete</button>
        </div>
      )}

      {noFolders ? (
        <p className="muted" style={{ marginTop: 24 }}>No folders have been shared with you yet.</p>
      ) : (
        groups.map(g => (
          <section key={`${g.key}-${g.start}`} className="mgroup">
            {g.label && (
              <h2 className="mhead">
                {g.label}
                {g.groupId && <span className="gcount">{g.items.length}</span>}
                {isAdmin && g.groupId && !isInbox && (
                  <GroupTools
                    id={g.groupId}
                    name={g.label}
                    first={groupIds[0] === g.groupId}
                    last={groupIds[groupIds.length - 1] === g.groupId}
                    locked={!!g.groupLocked}
                    onLock={() => setLockGroupFor({ id: g.groupId as string, name: g.label })}
                    onChanged={refreshInPlace}
                    onError={setToast}
                  />
                )}
              </h2>
            )}
            {g.note && <GroupNote text={g.note} />}
            {(() => {
              // open files as usual; locked ones (for this person) gathered into one faded row
              const openItems: Item[] = [];
              const openIdx: number[] = [];
              const lockedItems: Item[] = [];
              g.items.forEach((it, i) => {
                if (it.locked) lockedItems.push(it);
                else { openItems.push(it); openIdx.push(g.start + i); }
              });
              return (
                <>
                  {openItems.length > 0 && (view === 'masonry' ? (
                    <Masonry items={openItems} render={(it, i, r) => renderCell(it, openIdx[i], r)} />
                  ) : (
                    <div className="grid">{openItems.map((it, i) => renderCell(it, openIdx[i]))}</div>
                  ))}
                  {lockedItems.length > 0 && <LockedStrip items={lockedItems} onUnlock={setUnlockFile} />}
                </>
              );
            })()}
          </section>
        ))
      )}

      {err && <p style={{ color: '#ff7b72', marginTop: 18 }}>{err}</p>}
      {!busy && done && !items.length && !err && !noFolders && (
        <p className="muted" style={{ marginTop: 24 }}>
          {isNewView ? 'Nothing new right now.'
            : isForYou ? 'Nothing to pick from yet.'
            : isSearch ? `No matches for “${searchText}”.`
            : isSmart ? `Nothing matched “${searchText}”. Try describing it differently.`
            : isSimView ? 'No pictures close enough to this one.'
            : isTagView ? 'Nothing with this tag that you can see.'
            : isLockedView ? 'Nothing is locked here.'
            : isInbox ? 'The inbox is empty. Send files from Grok with the script’s 📤 gallery button.'
            : favId ? 'Nothing here yet — tap the heart on any tile to add it.'
            : `No ${noun} in this folder.`}
        </p>
      )}
      {(busy || restoring) && (
        <p className="muted" style={{ marginTop: 18, textAlign: 'center' }}>
          {restoring ? `Restoring your place… ${items.length}`
            : smartMsg ? smartMsg
            : isForYou && !items.length ? 'Picking for you…'
            : isSimView && !items.length ? 'Finding pictures like this one…'
            : (isNewView || isSearch || isSmart) && !items.length ? (isNewView ? 'Checking every folder…' : 'Searching…')
            : 'Loading…'}
        </p>
      )}
      {done && items.length > 0 && !busy && !restoring && (
        <p className="muted" style={{ marginTop: 18, textAlign: 'center' }}>All {items.length} {noun} loaded</p>
      )}

      <div ref={sentinel} className="sentinel" />

      {selecting && !isInbox && (
        <div className="selbar">
          <span>{selected.size} selected</span>
          <span className="grow" />
          <button className="btn" onClick={() => setSelected(new Set(items.map(i => i.id)))}>All {items.length}</button>
          <button className="btn" onClick={() => setSelected(new Set())} disabled={!selected.size}>Clear</button>
          {isPlainFolder && folder && (
            <button
              className="btn btn-ic"
              disabled={!selected.size}
              title="Put them in a group inside this folder"
              onClick={() => setGroupFor([...selected])}
            >
              <FolderTree size={14} /> Group…
            </button>
          )}
          <button
            className="btn btn-ic"
            disabled={!selected.size || selected.size > 500}
            title="Lock — others see them blurred and need a code"
            onClick={() => setLockFor([...selected])}
          >
            <Lock size={14} /> Lock…
          </button>
          <button
            className="btn btn-ic"
            disabled={!selected.size}
            title="Take the lock off — no code needed"
            onClick={() => void unlockSelected()}
          >
            <LockOpen size={14} /> Unlock
          </button>
          <button
            className="btn btn-ic"
            disabled={!selected.size || selected.size > 200}
            title={selected.size > 200 ? 'Up to 200 at a time' : 'Tag the selected files'}
            onClick={() => setTagFor([...selected])}
          >
            <Tags size={14} /> Tag…
          </button>
          <button
            className="btn btn-ic"
            disabled={!selected.size || selected.size > 200}
            title={selected.size > 200 ? 'Up to 200 at a time' : 'Move to another folder'}
            onClick={() => setMoveFor([...selected])}
          >
            <FolderInput size={14} /> Move to…
          </button>
          <button
            className="btn btn-ic"
            disabled={selected.size < 2 || selected.size > 50}
            title={selected.size > 50 ? 'Up to 50 at a time' : 'Pick 2 or more'}
            onClick={() => setLinkFor(items.filter(i => selected.has(i.id)))}
          >
            <Layers size={14} /> Link as versions
          </button>
          <button
            className="btn btn-danger btn-ic"
            disabled={!selected.size}
            onClick={() => { setDelErr(''); setConfirm({ ids: [...selected] }); }}
          >
            <Trash2 size={14} /> Trash {selected.size || ''}
          </button>
          <button className="btn" onClick={exitSelect}>Done</button>
        </div>
      )}

      {current && shown && (
        <Lightbox
          current={current}
          shown={shown}
          alt={alt}
          position={position}
          hasPrev={open !== null && (open > 0 || versionIndex > 0)}
          hasNext={open !== null && (open < items.length - 1 || (versionIndex >= 0 && versionIndex < vItems.length - 1))}
          vItems={vItems}
          isAdmin={!!isAdmin}
          restricted={restricted}
          wmUrl={wmUrl}
          fav={favIds.has(shown.id)}
          copied={copied}
          onClose={close}
          onStep={stepView}
          onCopy={() => void copyLink(shown.original)}
          onFav={() => void toggleFav(shown)}
          onCollections={() => setSaveFor(shown)}
          onReport={() => { pauseAll(); setReportFor(shown); }}
          onTrash={() => { setDelErr(''); setConfirm({ ids: [shown.id] }); }}
          onPickVersion={v => setAlt(v.id === current.id ? null : v)}
          onVersionAction={(op, id) => void versionAction(op, id)}
          onTag={showTag}
          onSimilar={showSimilar}
        />
      )}

      {confirm && (
        <TrashConfirm
          count={confirm.ids.length}
          items={confirmItems}
          err={delErr}
          busy={deleting}
          onCancel={() => setConfirm(null)}
          onConfirm={() => void doDelete(confirm.ids)}
        />
      )}

      {linkFor && <LinkSheet picked={linkFor} onClose={() => setLinkFor(null)} onLinked={onLinked} />}

      {moveFor && (
        <MoveSheet
          ids={moveFor}
          folders={folders}
          current={folder}
          onClose={() => setMoveFor(null)}
          onMoved={onMoved}
        />
      )}

      {tagFor && <BulkTagSheet ids={tagFor} onClose={() => setTagFor(null)} onDone={onTagged} />}

      {lockFor && (
        <LockFilesSheet
          ids={lockFor}
          onClose={() => setLockFor(null)}
          onDone={() => {
            const n = lockFor.length;
            setLockFor(null);
            exitSelect();
            setToast(`Locked ${n}`);
            refreshInPlace();
          }}
        />
      )}

      {lockGroupFor && (
        <LockFilesSheet
          ids={[]}
          fileGroup={lockGroupFor}
          onClose={() => setLockGroupFor(null)}
          onDone={() => {
            setToast(`Locked the group “${lockGroupFor.name}”`);
            setLockGroupFor(null);
            refreshInPlace();
          }}
        />
      )}

      {unlockFile && (
        <UnlockFileSheet
          item={unlockFile}
          onClose={() => setUnlockFile(null)}
          onUnlocked={() => {
            setUnlockFile(null);
            setToast('Unlocked');
            refreshInPlace();
          }}
        />
      )}

      {fileFor && (
        <FileInboxSheet
          ids={fileFor}
          folders={folders}
          onClose={() => setFileFor(null)}
          onDone={(n, to, grouped) => {
            setFileFor(null);
            dropItems(new Set(fileFor));
            exitSelect();
            setInboxCount(c => Math.max(0, c - n));
            setToast(`Filed ${n} into ${to.split('/').pop() || 'the folder'}${grouped ? ` · ${grouped} in groups` : ''}`);
            void reloadFolders();
          }}
        />
      )}

      {groupFor && folder && (
        <GroupSheet
          folder={folder}
          ids={groupFor}
          onClose={() => setGroupFor(null)}
          onDone={() => {
            const n = groupFor.length;
            setGroupFor(null);
            exitSelect();
            setToast(`Grouped ${n}`);
            refreshInPlace();
          }}
        />
      )}

      {unlockFor && (
        <UnlockSheet
          folder={unlockFor}
          onClose={() => setUnlockFor(null)}
          onUnlocked={() => { const p = unlockFor.path; setUnlockFor(null); void reloadFolders(p); }}
        />
      )}

      {uploadOpen && (
        <UploadSheet folders={folders} current={folder} onClose={() => setUploadOpen(false)} onUploaded={onUploaded} />
      )}

      {reportFor && <ReportSheet item={reportFor} onClose={() => setReportFor(null)} />}
      {saveFor && <SaveSheet item={saveFor} onClose={onSaveClosed} />}
      {me && !ended && <IntroTour me={me} />}
      {toast && <div className="toast" role="status">{toast}</div>}
    </main>
  );
}