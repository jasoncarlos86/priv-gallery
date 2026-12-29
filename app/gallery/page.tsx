'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './gallery-refresh.css';
import './groups.css';
import { ArrowUp, Images, SearchX, RefreshCw, CloudMoon } from 'lucide-react';
import Rail from '../components/Rail';
import Tour from '../components/Tour';
import { galleryTour } from './tourSteps';
import SearchBox from './SearchBox';
import Reel from './Reel';
import { boardPost } from './boards/client';
import { lastBoard, setLastBoard, type LastBoard } from './lastBoard';
import {
  type Item, type VItem, type Folder, type Collection, type Tag, type Kind, type Sort, type View, type Density,
  NEW, STALE_MS, KIND_KEYS, SORT_KEYS, NOUN,
  isKind, isSort, favIdOf, canOpen, isWaiting, fmtOpens, bareUrl, remember, writeUrl, pauseAll
} from './types';
import Tile from './Tile';
import Lightbox from './Lightbox';
import BellPanel, { type Note } from './BellPanel';
import FolderBar, { FORYOU } from './FolderBar';
import UploadSheet from './UploadSheet';
import LinkSheet from './LinkSheet';
import ReportSheet from './ReportSheet';
import SaveSheet, { type SaveResult } from './SaveSheet';
import TrashConfirm from './TrashConfirm';
import { UnlockSheet, MoveSheet } from './FolderSheets';
import { BulkTagSheet, loadAllTags } from './TagSheets';
import { LockFilesSheet, UnlockFileSheet } from './FileLockSheets';
import { GroupSheet } from './GroupSheets';
import { FileInboxSheet } from './InboxSheets';
import DupReview from './DupReview';
import { useInboxDupes } from './hooks/useInboxDupes';
import Account from './Account';
import GalleryHeader from './GalleryHeader';
import ViewBars from './ViewBars';
import SelectBar from './SelectBar';
import Sections, { buildSections, type Section } from './Sections';
import { useStep } from '../components/useStep';
import { placeOf } from '@/lib/flow-rules';
import { useAccess } from './hooks/useAccess';
import { useFeed } from './hooks/useFeed';
import { useBroken } from './hooks/useBroken';
import { useBell } from './hooks/useBell';
import { isConnectedPath } from '@/lib/folder-names';
import Link from 'next/link';
import UsageNotice from '../components/UsageNotice';
import ViewAsBar from './ViewAsBar';
import { setViewAs } from '@/lib/view-as-client';
import { useAdminCounts } from './hooks/useAdminCounts';
import {
  SEARCH, SMART, TAG, SIM, LOCKED, INBOX,
  isSearchKey, isSmartKey, isTagKey, isSimKey, isLockedKey, pickStart
} from './viewKeys';
import { loadClipText, packVector } from '@/lib/clip-client';

/** Keep the address pointing at the version on screen (?vv=…), so a copied link opens that exact version. */
function setVersionParam(id: string | null) {
  try {
    const u = new URL(window.location.href);
    if (id) u.searchParams.set('vv', id); else u.searchParams.delete('vv');
    window.history.replaceState(window.history.state, '', u);
  } catch { /* not important */ }
}

export default function GalleryPage() {
  const { me, isAdmin: owner, restricted, ended, endedRef, kick, checkAccess, shield, wmUrl } = useAccess();

  /** Whose eyes an admin is looking through; null: their own. */
  const [viewAs, setAs] = useState<string | null>(null);
  const isAdmin = owner && viewAs === null;

  const [folders, setFolders] = useState<Folder[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [favIds, setFavIds] = useState<Set<string>>(new Set());
  const [folder, setFolder] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind>('all');
  const [sort, setSort] = useState<Sort>('newest');
  const [view, setView] = useState<View>('masonry');
  const [density, setDensity] = useState<Density>('balanced');
  const [details, setDetails] = useState(false);
  const [groupMonths, setGroupMonths] = useState(false);
  const [foldersHidden, setFoldersHidden] = useState(false);
  const [showTop, setShowTop] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [toast, setToast] = useState('');
  const [toastAct, setToastAct] = useState<{ label: string; run: () => void } | null>(null);
  /** Pictures followed from "More like this"; the last one is on screen. */
  const [trail, setTrail] = useState<Item[]>([]);
  const [reel, setReel] = useState<Item[]>([]);
  const [reelOpen, setReelOpen] = useState(false);
  const [reelSeen, setReelSeen] = useState(true);
  const reelDay = useRef('');
  const [board, setBoard] = useState<LastBoard | null>(null);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());

  const [smart, setSmart] = useState(false);
  const [smartMsg, setSmartMsg] = useState('');
  const [simFrom, setSimFrom] = useState<Item | null>(null);

  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [delStep, setDelStep] = useState('');
  const [confirm, setConfirm] = useState<{ ids: string[] } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [delErr, setDelErr] = useState('');
  const [linkFor, setLinkFor] = useState<Item[] | null>(null);
  const [moveFor, setMoveFor] = useState<string[] | null>(null);
  const [tagFor, setTagFor] = useState<string[] | null>(null);
  const [lockFor, setLockFor] = useState<string[] | null>(null);
  const [unlockFile, setUnlockFile] = useState<Item | null>(null);
  const [groupFor, setGroupFor] = useState<string[] | null>(null);
  const [fileFor, setFileFor] = useState<string[] | null>(null);
  const [lockGroupFor, setLockGroupFor] = useState<{ id: string; name: string } | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [unlockFor, setUnlockFor] = useState<Folder | null>(null);
  const [reportFor, setReportFor] = useState<Item | null>(null);
  const [saveFor, setSaveFor] = useState<Item | null>(null);

  const [vItems, setVItems] = useState<VItem[]>([]);
  const [alt, setAlt] = useState<Item | null>(null);
  const [versionsTick, setVersionsTick] = useState(0);

  const lbPushedRef = useRef(false);
  const beforeSearchRef = useRef<string | null>(null);
  const smartModelRef = useRef<string | null>(null);
  const smartVecRef = useRef<Map<string, string>>(new Map());
  // stepping back into a picture with versions: land on its last version
  const enterAtEndRef = useRef(false);
  // a link with ?vv=…: open that version once the stack has loaded
  const wantVersionRef = useRef<string | null>(null);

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
  const isPlainFolder = folder !== null && !isNewView && !isForYou && !favId && !isSearch && !isSmart
    && !isTagView && !isSimView && !isLockedView && !isInbox;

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

  /* ---------------- the list on screen ---------------- */
  const onReset = useCallback(() => { setOpen(null); setTrail([]); setSelected(new Set()); }, []);
  const onRestoreOpen = useCallback((i: number) => setOpen(i), []);
  const {
    items, setItems, total, resting, busy, done, err, restoring, reloadTick,
    sentinel, loadRef, restoringRef, loadedAtRef,
    reload, refreshInPlace, refreshInbox, restoreTo, dropFromFeed
  } = useFeed({
    folder, kind, sort, endedRef, kick, smartVector,
    onForbidden: () => void reloadFolders(),
    onReset,
    onRestoreOpen
  });

  const currentId = open !== null ? items[open]?.id : undefined;
  const currentVersions = open !== null ? items[open]?.versions ?? null : null;
  const following = trail.length > 0;
  const viewing = open !== null || following;
  // what can't be loaded leaves the screen; the admin still sees it on the boards, to look after it
  const { broken, onBroken } = useBroken(`${folder}|${kind}|${sort}|${reloadTick}`);
  const hideBroken = isForYou || !isAdmin;
  useEffect(() => {
    if (!broken.size || viewing) return; // the open picture is found by its place in the list
    setItems(l => (l.some(i => broken.has(i.id)) ? l.filter(i => !broken.has(i.id)) : l));
    const t = setTimeout(() => {
      const el = sentinel.current;
      if (el && el.getBoundingClientRect().top < window.innerHeight + 600) void loadRef.current();
    }, 60);
    return () => clearTimeout(t);
  }, [broken, viewing, setItems, sentinel, loadRef]);
  const shownItem: Item | null = trail[trail.length - 1] ?? alt ?? (open !== null ? items[open] ?? null : null);

  const bell = useBell({ kick, me, isNewView, shownItem });
  // which place is on screen, for the admin's Insights (an admin's own browsing and previews are not recorded)
  useStep(me && !owner && folder !== null ? (reelOpen ? 'reel' : placeOf(folder)) : null, reelOpen ? '' : searchText, reelOpen ? null : total);
  const counts = useAdminCounts(owner, reloadTick);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => { setToast(''); setToastAct(null); }, toastAct ? 5000 : 2800);
    return () => clearTimeout(t);
  }, [toast, toastAct]);

  /* first load: kind, sort, layout, smart search, and a version asked for in the link */
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const k = p.get('k');
    const s = p.get('s');
    setKind(isKind(k) ? k : remember<Kind>('g.kind', 'all', KIND_KEYS));
    setSort(isSort(s) ? s : remember<Sort>('g.sort', 'newest', SORT_KEYS));
    setView(remember<View>('g.view', 'masonry', ['masonry', 'grid', 'list']));
    setDensity(remember<Density>('g.density', 'balanced', ['compact', 'balanced', 'large']));
    setDetails(remember('g.details', '0', ['0', '1']) === '1');
    setGroupMonths(remember('g.groupMonths', '0', ['0', '1']) === '1');
    setFoldersHidden(remember('g.shelfHidden', '0', ['0', '1']) === '1');
    setBoard(lastBoard());
    setSmart(remember<'1' | '0'>('g.smart', '0', ['1', '0']) === '1');
    wantVersionRef.current = p.get('vv');
  }, []);

  useEffect(() => { try { localStorage.setItem('g.kind', kind); } catch {} }, [kind]);
  useEffect(() => { try { localStorage.setItem('g.sort', sort); } catch {} }, [sort]);
  useEffect(() => { try { localStorage.setItem('g.view', view); } catch {} }, [view]);

  useEffect(() => {
    const onScroll = () => setShowTop(window.scrollY > 650);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  function updateDensity(next: Density) {
    setDensity(next);
    try { localStorage.setItem('g.density', next); } catch {}
  }
  function togglePreference(key: string, next: boolean, set: (v: boolean) => void) {
    set(next);
    try { localStorage.setItem(key, next ? '1' : '0'); } catch {}
  }

  /* ---------------- hearts and tags ---------------- */
  const loadFavIds = useCallback(() => {
    fetch('/api/favorites?ids=1')
      .then(r => (r.ok ? r.json() : null))
      .then((d: { ids?: string[] } | null) => { if (d?.ids) setFavIds(new Set(d.ids)); })
      .catch(() => {});
  }, []);
  useEffect(() => { loadFavIds(); }, [loadFavIds]);

  const loadTags = useCallback(() => { void loadAllTags(true).then(setTags); }, []);
  useEffect(() => {
    loadTags();
    window.addEventListener('gallery:tags', loadTags);
    return () => window.removeEventListener('gallery:tags', loadTags);
  }, [loadTags]);

  /* ---------------- signed links age: refresh them quietly ---------------- */
  useEffect(() => {
    const check = () => {
      if (document.hidden || endedRef.current || viewing || restoringRef.current) return;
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
  }, [viewing, loadFavIds, refreshInPlace, endedRef, restoringRef, loadedAtRef]);

  /* ---------------- look through someone's eyes (admin) ---------------- */
  function lookAs(who: string | null) {
    setViewAs(who); // first: everything fetched from here on is theirs
    setAs(who);
    setSelecting(false);
    if (who !== null && (isNewView || isLockedView || isInbox || favId)) setFolder(FORYOU);
    void reloadFolders();
    loadTags();
    refreshInPlace();
  }
  useEffect(() => () => setViewAs(null), []);

  /* ---------------- today's reel ---------------- */
  useEffect(() => {
    fetch('/api/reel')
      .then(r => (r.ok ? r.json() : null))
      .then((d: { day?: string; items?: Item[] } | null) => {
        if (!d?.items) return;
        reelDay.current = d.day || '';
        setReel(d.items);
        try { setReelSeen(localStorage.getItem('g.reel') === d.day); } catch {}
      })
      .catch(() => {});
  }, [viewAs]);
  const openReel = () => {
    setReelOpen(true);
    setReelSeen(true);
    try { localStorage.setItem('g.reel', reelDay.current); } catch {}
  };

  /* ---------------- first folder list ---------------- */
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
  }, [kick, endedRef]);

  // the account's access changed (e.g. just approved): fetch the folders and the current view again
  useEffect(() => {
    const again = () => {
      void checkAccess(true);
      void reloadFolders();
      reload();
    };
    window.addEventListener('gallery:access', again);
    return () => window.removeEventListener('gallery:access', again);
  }, [checkAccess, reloadFolders, reload]);

  function askUnlock(it: Item) {
    if (viewAs !== null) setToast('They get asked for the code here');
    else setUnlockFile(it);
  }

  /* ---------------- lightbox + history ---------------- */
  const openAt = (i: number) => {
    const it = items[i];
    if (!it || endedRef.current) return;
    if (it.locked) { askUnlock(it); return; }
    enterAtEndRef.current = false;
    setTrail([]);
    setOpen(i);
    void checkAccess();
    if (!lbPushedRef.current) {
      writeUrl({ v: it.id }, true);
      lbPushedRef.current = true;
    }
  };

  const close = useCallback(() => {
    setTrail([]);
    if (lbPushedRef.current) {
      lbPushedRef.current = false;
      window.history.back();
    } else {
      setOpen(null);
      writeUrl({ v: null });
      setVersionParam(null);
    }
  }, []);

  useEffect(() => {
    const onPop = () => {
      if (!new URLSearchParams(window.location.search).get('v')) {
        lbPushedRef.current = false;
        setTrail([]);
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

  // the version on screen is part of the address
  useEffect(() => { if (open !== null) setVersionParam(alt ? alt.id : null); }, [alt, open]);

  /** Open a file that may live in another folder: switch there and keep loading until it's found. */
  function goToFile(fileId: string, folderPath: string) {
    bell.setBellOpen(false);
    const idx = items.findIndex(i => i.id === fileId);
    if (idx >= 0) { openAt(idx); return; }
    restoreTo(fileId);
    window.scrollTo({ top: 0 });
    const target = folderPath && folderPath !== '/' ? folderPath : '';
    if (folder === target) reload();
    else setFolder(target);
  }

  function showTag(t: { id: string; name: string }) {
    lbPushedRef.current = false;
    setTrail([]);
    setOpen(null);
    setFolder(TAG + t.id);
  }

  function showSimilar(it: Item) {
    lbPushedRef.current = false;
    setTrail([]);
    setOpen(null);
    setSimFrom(it);
    setFolder(SIM + it.id);
  }

  function onPickNote(n: Note) {
    if (!n.read) bell.markNotesRead([n.id]);
    goToFile(n.fileId, n.folder);
  }

  function viewNew(openId?: string) {
    bell.setBellOpen(false);
    window.scrollTo({ top: 0 });
    if (openId) {
      if (folder === NEW) {
        const idx = items.findIndex(i => i.id === openId);
        if (idx >= 0) { openAt(idx); return; }
      }
      restoreTo(openId);
    }
    if (folder === NEW) reload();
    else setFolder(NEW);
  }

  // "See what's new" on the message about new files
  const viewNewRef = useRef(viewNew);
  viewNewRef.current = viewNew;
  useEffect(() => {
    const on = (e: Event) => { e.preventDefault(); lbPushedRef.current = false; setTrail([]); setOpen(null); viewNewRef.current(); };
    window.addEventListener('gallery:see-new', on);
    return () => window.removeEventListener('gallery:see-new', on);
  }, []);

  async function markAllSeen() {
    const ok = await bell.markAllSeen();
    if (!ok) { setToast('Could not save — try again'); return; }
    if (isNewView) setFolder(pickStart(null, folders, collections));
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

  function toggleSmart(text = searchText) {
    const next = !smart;
    setSmart(next);
    try { localStorage.setItem('g.smart', next ? '1' : '0'); } catch {}
    if (text.replace(/\s/g, '').length >= 2) {
      if (!inSearch(folder)) beforeSearchRef.current = folder;
      setFolder((next ? SMART : SEARCH) + text);
    } else onSearch('');
  }

  /* ---------------- versions of the open item ---------------- */
  useEffect(() => {
    setAlt(null);
    setVItems([]);
    if (!currentId) return;
    if (!currentVersions || currentVersions < 2) {
      enterAtEndRef.current = false;
      wantVersionRef.current = null;
      return;
    }
    let alive = true;
    fetch(`/api/versions?fileId=${encodeURIComponent(currentId)}`)
      .then(r => (r.ok ? r.json() : null))
      .then((d: { items?: VItem[] } | null) => { if (alive && d?.items) setVItems(d.items); })
      .catch(() => {});
    return () => { alive = false; };
  }, [currentId, currentVersions, versionsTick]);

  // the stack has loaded: show the version from the link, or the last one when stepping back
  useEffect(() => {
    if (open === null || vItems.length < 2) return;
    const want = wantVersionRef.current;
    if (want) {
      wantVersionRef.current = null;
      const v = vItems.find(x => x.id === want);
      if (v) { setAlt(v.id === items[open]?.id ? null : v); return; }
    }
    if (enterAtEndRef.current) {
      enterAtEndRef.current = false;
      const lastV = vItems[vItems.length - 1];
      setAlt(lastV.id === items[open]?.id ? null : lastV);
    }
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
  }, [items, loadRef]);

  /** Which version of the open picture is showing (-1 when it has none). */
  const versionIndex = (() => {
    if (open === null || vItems.length < 2) return -1;
    const showing = alt ?? items[open];
    return vItems.findIndex(v => v.id === showing?.id);
  })();

  /** Arrows, keys and swipes: a picture's versions first, then the next picture. */
  const stepView = useCallback((d: number) => {
    // on a trail: back is where you came from, forward is the closest picture you haven't followed yet
    if (trail.length) {
      if (d < 0) setTrail(t => t.slice(0, -1));
      else window.dispatchEvent(new Event('gallery:follow'));
      return;
    }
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
  }, [open, vItems, alt, items, step, trail.length]);

  /* ---------------- save to a board ---------------- */
  const boardMark = useCallback((id: string, b: LastBoard) => {
    setBoard(b);
    setSavedIds(s => new Set(s).add(id));
  }, []);
  /** One press goes to the board used last; without one, ask. */
  const quickSave = useCallback(async (it: Item) => {
    const b = lastBoard();
    if (!b || savedIds.has(it.id)) { setSaveFor(it); return; }
    setSavedIds(s => new Set(s).add(it.id));
    try {
      await boardPost({ op: 'add', id: b.id, fileId: it.id });
      setToast(`Saved to ${b.name}`);
      setToastAct({ label: 'Change', run: () => setSaveFor(it) });
    } catch (e) {
      setSavedIds(s => { const n = new Set(s); n.delete(it.id); return n; });
      if (/not found/i.test((e as Error).message)) { setLastBoard(null); setBoard(null); setSaveFor(it); } // that board was deleted
      else setToast((e as Error).message);
    }
  }, [savedIds]);

  const hideItem = async (it: Item) => {
    try {
      const r = await fetch('/api/engage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'dislike', fileId: it.id, on: true }) });
      if (!r.ok) throw new Error();
      dropItems(new Set([it.id]));
      setToast('Got it. Fewer like this.');
      setToastAct({ label: 'Undo', run: () => {
        void fetch('/api/engage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'dislike', fileId: it.id, on: false }) }).then(() => reload());
      } });
    } catch { setToast('Could not save that. Try again.'); }
  };

  /* ---------------- remove items from the visible list ---------------- */
  const dropItems = useCallback((gone: Set<string>) => {
    if (!gone.size) return;
    dropFromFeed(gone);
    setTrail(t => t.filter(x => !gone.has(x.id)));
    setItems(prev => {
      const remaining = prev.filter(i => !gone.has(i.id));
      setOpen(o => {
        if (o === null) return o;
        if (!remaining.length) { setTimeout(() => close(), 0); return o; }
        return Math.min(o, remaining.length - 1);
      });
      return remaining;
    });
    setSelected(prev => {
      const n = new Set(prev);
      gone.forEach(id => n.delete(id));
      return n;
    });
  }, [close, dropFromFeed, setItems]);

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

  const exitSelect = () => { setSelecting(false); setSelected(new Set()); setGrow(''); };

  /** A heading being picked whole, while the rest of it is still loading. */
  const [grow, setGrow] = useState('');
  function selectSection(g: Section, on: boolean) {
    setSelecting(true);
    setSelected(prev => { const n = new Set(prev); g.items.forEach(i => (on ? n.add(i.id) : n.delete(i.id))); return n; });
    setGrow(on ? g.key : '');
  }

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

  /** In the inbox the selection stays, so the next press can file the same files. */
  const markLocks = (ids: string[], hidden: boolean | null) => {
    const hit = new Set(ids);
    dropFromFeed(new Set()); // a refresh that is on its way still has the old marks
    setItems(prev => prev.map(i => (hit.has(i.id) ? { ...i, lockMark: hidden !== null, hideMark: hidden === true } : i)));
  };
  const lockMarks = useMemo(() => new Map(isInbox ? items.filter(i => i.lockMark).map(i => [i.id, !!i.hideMark]) : []), [items, isInbox]);

  async function unlockSelected() {
    const ids = [...selected].filter(id => !isInbox || lockMarks.has(id)).slice(0, 500);
    if (!ids.length) return;
    const r = await fetch('/api/admin/filelocks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'unlock', ids })
    });
    const d = (await r.json().catch(() => ({}))) as { unlocked?: number; error?: string };
    if (!r.ok) { setToast(d.error || 'Could not unlock'); return; }
    if (isInbox) { markLocks(ids, null); setToast(`Unlocked ${d.unlocked ?? 0}`); return; }
    exitSelect();
    setToast(d.unlocked ? `Unlocked ${d.unlocked}` : 'None of those were locked');
    refreshInPlace();
  }

  async function unlockAllLocked() {
    const label = lockedGroup === 'all' ? `all ${counts.lockedTotal} locked files` : 'every file with this code';
    if (!window.confirm(`Unlock ${label}? Everyone will see them normally.`)) return;
    const r = await fetch('/api/admin/filelocks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'unlock_group', groupId: lockedGroup })
    });
    const d = (await r.json().catch(() => ({}))) as { unlocked?: number; error?: string };
    setToast(r.ok ? `Unlocked ${d.unlocked ?? 0}` : d.error || 'Could not unlock');
    reload();
  }

  /** Inbox files are deleted for good. In parts, so any number works, and what didn't work says why. */
  async function discard(ids: string[]) {
    setDeleting(true); setDelErr('');
    let gone = 0, left = 0, why = '';
    try {
      for (let at = 0; at < ids.length; at += 50) {
        if (ids.length > 50) setDelStep(`Deleting ${at} of ${ids.length}…`);
        const r = await fetch('/api/admin/inbox', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'discard', ids: ids.slice(at, at + 50) }) });
        const d = (await r.json().catch(() => ({}))) as { discardedIds?: string[]; failed?: { id: string; error: string }[]; error?: string };
        if (r.status === 401) { kick(); return; }
        if (!r.ok) throw new Error(d.error || `The server answered ${r.status}`);
        const removed = new Set(d.discardedIds ?? []);
        dropItems(removed); gone += removed.size;
        dupes.setList(l => l.filter(p => !removed.has(p.file.id) && !removed.has(p.other.id)));
        counts.setInboxCount(c => Math.max(0, c - removed.size));
        if (d.failed?.length) { left += d.failed.length; why ||= d.failed[0].error; }
      }
      if (gone) setToast(`Deleted ${gone} from the inbox`);
      if (left) setDelErr(`${left} could not be deleted: ${why}`);
      else { setConfirm(null); if (selecting) exitSelect(); }
    } catch (e) { setDelErr(`${gone ? `${gone} deleted, then it stopped. ` : ''}${(e as Error).message || 'Could not reach the server'}`); }
    finally { setDeleting(false); setDelStep(''); }
  }

  async function doDelete(ids: string[]) {
    setDeleting(true);
    setDelErr('');
    const known = new Map([...items, ...vItems, ...trail].map(i => [i.id, i]));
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
    if (r.board) { boardMark(r.itemId, r.board); setToast(`Saved to ${r.board.name}`); }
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

  function onUploaded(target: string, isNew: boolean) {
    if (isNew || target !== folder) void reloadFolders(target);
    else reload();
    bell.loadNew();
  }

  /* ---------------- keyboard ---------------- */
  useEffect(() => {
    if (!viewing) return;
    const onKey = (e: KeyboardEvent) => {
      if (confirm || reportFor || saveFor || e.defaultPrevented || document.querySelector('.gm, .menu')) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input,textarea,select,video,audio,[contenteditable="true"]')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (['Escape', 'ArrowLeft', 'ArrowRight', 'Delete'].includes(e.key)) e.preventDefault();
      const main = open !== null ? items[open] : undefined;
      const showing = shownItem;
      if (e.key === 'Escape') { if (trail.length > (open === null ? 1 : 0)) setTrail(t => t.slice(0, -1)); else close(); }
      else if (e.key === 'ArrowRight') stepView(1);
      else if (e.key === 'ArrowLeft') stepView(-1);
      else if (e.key.toLowerCase() === 'f' && showing) void toggleFav(showing);
      else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && vItems.length > 1 && !trail.length && e.shiftKey) {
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
  }, [viewing, open, close, stepView, confirm, reportFor, saveFor, isAdmin, items, vItems, shownItem, trail, toggleFav]);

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
    bell.flushAll();
    try { sessionStorage.removeItem('g.scroll'); } catch {}
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    window.location.href = '/login';
  }

  const dupes = useInboxDupes(isInbox && owner && viewAs === null, counts.inboxCount);
  const [dupAt, setDupAt] = useState<string | null>(null);   // the review is open, starting at this file ('' = the first)
  /** The review deleted these, put them on a board or linked them behind another one. */
  const discarded = (ids: string[]) => { const gone = new Set(ids); dropItems(gone); counts.setInboxCount(c => Math.max(0, c - gone.size)); };

  // Reconcile new inbox contents in place; defer while a viewer, selection or paging is active.
  const inboxSeen = useRef<number|null>(null);
  const inboxSyncing=useRef(false);
  const inboxState=useRef({safe:false,count:0,ready:false,total:null as number|null});
  inboxState.current={safe:isInbox&&!selecting&&!viewing&&!busy&&!restoring,count:counts.inboxCount,ready:counts.inboxReady,total};
  useEffect(()=>{
    if(!isInbox){inboxSeen.current=null;return;}
    let stopped=false;
    const check=()=>{
      const state=inboxState.current;
      if(stopped||document.hidden||!state.safe||!state.ready||state.total===null||inboxSyncing.current)return;
      const next=state.count;
      if(inboxSeen.current===next)return;
      if(state.total===next){inboxSeen.current=next;return;}
      inboxSyncing.current=true;
      void refreshInbox(next,()=>!stopped&&inboxState.current.safe&&inboxState.current.count===next)
        .then(ok=>{if(ok&&!stopped)inboxSeen.current=next;}).finally(()=>{inboxSyncing.current=false;});
    };
    check();
    const timer=setInterval(check,10000);
    return()=>{stopped=true;clearInterval(timer);};
  },[isInbox,refreshInbox]);
  /** Go into a folder, collection, tag or For you — or explain why a folder won't open yet. */
  function pickFolder(key: string) {
    const f = folders.find(x => x.path === key);
    if (f?.approval) { setToast(`“${f.name}” opens once the admin approves your account`); return; }
    if (f && isWaiting(f)) { setToast(`“${f.name}” opens ${fmtOpens(f.opensAt as string)}`); return; }
    if (f && !canOpen(f)) { setUnlockFor(f); return; }
    if (key === folder && (key === FORYOU || key === INBOX)) { reload(); return; }
    setFolder(key);
  }

  /* ---------------- headings ---------------- */
  const ranked = isForYou || isSmart || isSimView || isLockedView;
  const sections = useMemo(
    () => buildSections(items, {
      dated: !favId && !ranked && (sort === 'newest' || sort === 'oldest' || isTagView || isInbox),
      isInbox, groupMonths: groupMonths || isInbox
    }),
    [items, favId, sort, isTagView, isInbox, ranked, groupMonths]
  );

  useEffect(() => {
    if (!grow || busy) return;
    const mine = sections.filter(s => s.key === grow), last = sections[sections.length - 1];
    setSelected(prev => { const n = new Set(prev); mine.forEach(s => s.items.forEach(i => n.add(i.id))); return n.size === prev.size ? prev : n; });
    if (last?.key === grow && !done && !err) void loadRef.current(); else setGrow('');
  }, [grow, busy, sections, done, err, loadRef]);

  if (ended) {
    return (
      <main className="home">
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

  const current = open !== null ? items[open] ?? null : trail[0] ?? null;
  const shown = shownItem;
  const noun = NOUN[kind];
  const countLabel = total !== null ? `${total.toLocaleString()} ${noun}` : items.length ? `${items.length.toLocaleString()} ${noun}` : '';
  const contextTitle = isSearch || isSmart ? `“${searchText}”` : isForYou ? 'For you' : isNewView ? 'New for you' : isInbox ? 'Inbox' : isLockedView ? 'Locked files' : isSimView ? 'Lookalikes' : isTagView ? `#${currentTag?.name ?? 'tag'}` : currentCol?.name || folders.find(f => f.path === folder)?.name.replace(/[-_]+/g, ' ') || 'Everything else';
  const position = `${(open ?? 0) + 1} / ${total ?? items.length}`;
  const confirmItems = confirm
    ? (confirm.ids.map(id => items.find(i => i.id === id) || vItems.find(v => v.id === id)).filter(Boolean) as Item[])
    : [];
  const noFolders = folder === '' && folders.length === 0 && collections.length === 0 && !isAdmin;
  const sinceLabel = bell.newSince ? new Date(bell.newSince).toLocaleDateString() : '';
  const bellCount = bell.newCount + bell.notes.unread;
  const fixedOrder = isNewView || isSearch || isTagView || ranked || isInbox;

  const canBoard = !!me && !restricted;
  const uploadTo = isAdmin && isPlainFolder && !isConnectedPath(folder) ? () => setUploadOpen(true) : undefined;
  /** Open a picture and bring what is like it into view. */
  const followFrom = (i: number) => {
    openAt(i);
    setTimeout(() => document.querySelector('.lb-more')?.scrollIntoView({ behavior: 'smooth' }), 700);
  };
  const adminDot = counts.openReports + counts.pendingSignups;
  const adminHref = counts.pendingSignups > 0 ? '/admin/settings?tab=system&sub=signups' : counts.openReports > 0 ? '/admin/reports' : '/admin';

  const renderCell = (it: Item, i: number, ratio?: number) => (
    <Tile
      key={it.id}
      it={it}
      ratio={ratio}
      selecting={selecting}
      selected={selected.has(it.id)}
      fav={favIds.has(it.id)}
      isNew={bell.isNewItem(it)}
      details={details || view === 'list'}
      saved={savedIds.has(it.id)}
      onActivate={() => (selecting ? toggle(it.id) : openAt(i))}
      onFav={() => void toggleFav(it)}
      onBroken={hideBroken ? onBroken : undefined}
      onSave={canBoard ? () => void quickSave(it) : undefined}
      dup={isInbox && dupes.byId.has(it.id) ? { exact: dupes.byId.get(it.id)!.kind === 'exact', onOpen: () => setDupAt(it.id) } : undefined}
      menu={isInbox ? undefined : {
        onSaveTo: () => setSaveFor(it),
        onSimilar: it.media === 'image' || it.media === 'video' ? () => followFrom(i) : undefined,
        onHide: isForYou ? () => void hideItem(it) : undefined,
        onReport: isAdmin ? undefined : () => setReportFor(it)
      }}
    />
  );

  const emptyText = isNewView ? 'Nothing new right now.'
    : (isForYou && resting) || broken.size ? 'The pictures can’t be reached just now. Nothing is lost: they come back by themselves.'
    : isForYou ? 'Nothing to pick from yet.'
    : isSearch ? `No matches for “${searchText}”.`
    : isSmart ? `Nothing matched “${searchText}”. Try describing it differently.`
    : isSimView ? 'No pictures close enough to this one.'
    : isTagView ? 'Nothing with this tag that you can see.'
    : isLockedView ? 'Nothing is locked here.'
    : isInbox ? 'The inbox is empty. Photos and videos you send from Grok or X land here, usually within seconds.'
    : favId ? 'Press the heart on any picture and it lands here.'
    : `No ${noun} in this board.`;

  const loadingText = restoring ? `Restoring your place… ${items.length}`
    : smartMsg ? smartMsg
    : isForYou && !items.length ? 'Picking for you…'
    : isSimView && !items.length ? 'Finding pictures like this one…'
    : (isNewView || isSearch || isSmart) && !items.length ? (isNewView ? 'Checking every board…' : 'Searching…')
    : 'Loading…';

  return (
    <div className="with-rail">
    <Rail
      spot={isInbox ? 'inbox' : 'home'} me={me} adminDot={adminDot} adminHref={adminHref}
      online={counts.online}
      inbox={{ count: counts.inboxCount, onOpen: () => pickFolder(INBOX) }}
      bell={{ open: bell.bellOpen, count: bellCount, title: bell.notes.unread ? `${bell.notes.unread} replies and mentions` : bell.newCount ? `${bell.newCount} new` : 'Nothing new', onClick: () => void bell.openBell() }}
      onUpload={uploadTo} uploadLabel={`Upload to ${contextTitle}`}
      onSignOut={() => void signOut()}
      onTour={() => window.dispatchEvent(new Event('gallery:tour'))}
    />
    <main className={`home density-${density}${selecting ? ' selecting' : ''}${shield ? ' shielded' : ''}`}>
      {me && !ended && <Account me={me} />}
      {restricted && <div className="wm wm-page" style={{ backgroundImage: wmUrl }} />}

      <div className="searchbar">
        <SearchBox scope={isSearch || isSmart ? 'search' : folder || ''} value={searchText} smart={smart} folders={folders} tags={tags}
          onSearch={onSearch} onToggleSmart={toggleSmart} onPick={pickFolder} />
      </div>

      {viewAs !== null && <ViewAsBar who={viewAs} onWho={lookAs} onClose={() => lookAs(null)} />}

      {bell.bellOpen && (
        <BellPanel
          tab={bell.bellTab}
          onTab={bell.setBellTab}
          bell={bell.bell}
          feed={bell.feed}
          onPickBoard={f => { bell.setBellOpen(false); window.scrollTo({ top: 0 }); pickFolder(folders.some(x => x.path === f) ? f : ''); }}
          notes={bell.notes}
          sinceLabel={sinceLabel}
          onClose={() => bell.setBellOpen(false)}
          onPick={id => viewNew(id)}
          onMarkAll={() => void markAllSeen()}
          onSeeAll={() => viewNew()}
          onPickNote={onPickNote}
          onReadAll={() => bell.markNotesRead()}
        />
      )}

      <FolderBar folders={folders} collections={collections} tags={tags} current={folder}
        newCount={bell.newCount} showNew={bell.newCount > 0 || isNewView}
        lockedCount={isAdmin ? counts.lockedTotal : 0} inboxCount={isAdmin ? counts.inboxCount : undefined}
        reel={reel} reelSeen={reelSeen} hideShelf={foldersHidden || isSearch || isSmart} onReel={openReel}
        onPick={pickFolder} onNew={() => viewNew()} />

      {me?.resting && (
        <p className="resting" role="status"><CloudMoon size={24} aria-hidden />
          <span><b>Some pictures are resting until {new Date(me.resting).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}.</b> The free picture service has reached its monthly limit. Nothing is lost.{isAdmin && <> <Link href="/admin/settings?tab=system&sub=usage">See usage</Link></>}</span>
        </p>
      )}

      <GalleryHeader
        title={contextTitle} count={countLabel}
        kind={kind} onKind={setKind}
        showSort={!fixedOrder} favMode={!!favId} sort={sort} onSort={setSort}
        view={view} onView={setView} density={density} onDensity={updateDensity}
        details={details} onDetails={() => togglePreference('g.details', !details, setDetails)}
        groupMonths={groupMonths} onGroupMonths={() => togglePreference('g.groupMonths', !groupMonths, setGroupMonths)}
        foldersHidden={foldersHidden} onFoldersHidden={() => togglePreference('g.shelfHidden', !foldersHidden, setFoldersHidden)}
        onRefresh={isForYou ? reload : undefined}
        invite={canBoard && !isAdmin}
        showAdminTools={isAdmin && !selecting && !isInbox} canUpload={isPlainFolder && !isConnectedPath(folder)} canSelect={items.length > 0}
        onUpload={() => setUploadOpen(true)} onSelect={() => setSelecting(true)}
        onViewAs={isNewView || isLockedView || favId ? undefined : () => lookAs('*')}
      />

      <ViewBars
        isNewView={isNewView}
        sinceLabel={sinceLabel}
        newCount={bell.newCount}
        onMarkAllSeen={() => void markAllSeen()}
        isSmart={isSmart}
        searchText={searchText}
        isSimView={isSimView}
        simThumb={simFrom?.thumb ?? ''}
        isInbox={isInbox}
        selecting={selecting}
        selectedCount={selected.size}
        itemsCount={items.length}
        onStartSelect={() => setSelecting(true)}
        onSelectAll={() => setSelected(new Set(items.map(i => i.id)))}
        onClearSelect={() => { setSelected(new Set()); setGrow(''); }}
        onFile={() => setFileFor([...selected])}
        onDiscard={() => { setDelErr(''); setConfirm({ ids: [...selected] }); }}
        onLock={() => setLockFor([...selected])}
        onUnlock={() => void unlockSelected()}
        selectedLocked={[...selected].filter(id => lockMarks.has(id)).length}
        dupes={{ ...dupes, found: dupes.list.length, onCheck: () => void dupes.check(), onStop: dupes.stop, onReview: () => setDupAt('') }}
        onDoneSelect={exitSelect}
        isLockedView={isLockedView}
        lockedGroup={lockedGroup}
        lockedTotal={counts.lockedTotal}
        lockGroups={counts.lockGroups}
        total={total}
        onPickLockGroup={id => setFolder(LOCKED + id)}
        onUnlockAll={() => void unlockAllLocked()}
        collection={currentCol}
        onRenameCollection={() => void renameCollection()}
        onDeleteCollection={() => void deleteCollection()}
      />

      {noFolders ? (
        <div className="gallery-empty"><Images size={32} /><h2>No shared boards yet</h2><p>Boards will appear here when the administrator gives you access.</p></div>
      ) : (
        <Sections
          sections={sections}
          view={view}
          density={density}
          isAdmin={isAdmin}
          isInbox={isInbox}
          renderCell={renderCell}
          onLockGroup={(id, name) => setLockGroupFor({ id, name })}
          onChanged={refreshInPlace}
          onError={setToast}
          onUnlock={askUnlock}
          selected={selecting || isInbox ? selected : undefined}
          onSelectSection={isAdmin && (selecting || isInbox) ? selectSection : undefined}
        />
      )}

      {err && <div className="gallery-empty" role="alert"><h2>Could not load media</h2><p>{err}</p><button className="btn" onClick={() => reload()}><RefreshCw size={15} /> Try again</button></div>}
      {!busy && done && !items.length && !err && !noFolders && (
        <div className="gallery-empty">
          {isSearch || isSmart ? <SearchX size={32} /> : <Images size={32} />}
          <h2>{isSearch || isSmart ? 'No matches' : 'Nothing here yet'}</h2>
          <p>{emptyText}</p>
          {(isSearch || isSmart) && <button className="btn" onClick={() => onSearch('')}>Clear search</button>}
          {kind !== 'all' && <button className="btn" onClick={() => setKind('all')}>Show all media</button>}
          {isForYou && folders.some(canOpen) && <button className="btn btn-primary" onClick={() => setFolder(folders.find(canOpen)!.path)}>Open a board</button>}
          {isAdmin && isPlainFolder && !isConnectedPath(folder) && <button className="btn btn-primary" onClick={() => setUploadOpen(true)}>Upload files</button>}
        </div>
      )}
      {busy && !restoring && !items.length && !err && <div className="feed-skeleton" aria-hidden="true">{Array.from({ length: 12 }, (_, i) => <span key={i} />)}</div>}
      {(busy || restoring) && <p className={items.length ? 'muted page-note' : 'sr'} role="status">{loadingText}</p>}
      {done && items.length > 0 && !busy && !restoring && (
        <p className="muted page-note">You’ve seen all {items.length} {noun}{(isForYou ? Math.max(resting, broken.size) : broken.size) > 0 && `. ${isForYou ? Math.max(resting, broken.size) : broken.size} can’t be loaded just now and will come back by themselves`}</p>
      )}

      {showTop && !selecting && !shown && <button className="icon-btn gallery-top" aria-label="Back to top" title="Back to top" onClick={() => window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}><ArrowUp size={20} /></button>}
      <div ref={sentinel} className="sentinel" />

      {selecting && !isInbox && (
        <SelectBar
          count={selected.size}
          itemsCount={items.length}
          showGroup={isPlainFolder && !!folder}
          onAll={() => setSelected(new Set(items.map(i => i.id)))}
          onClear={() => setSelected(new Set())}
          onGroup={() => setGroupFor([...selected])}
          onLock={() => setLockFor([...selected])}
          onUnlock={() => void unlockSelected()}
          onTag={() => setTagFor([...selected])}
          onMove={() => setMoveFor([...selected])}
          onLink={() => setLinkFor(items.filter(i => selected.has(i.id)))}
          onTrash={() => { setDelErr(''); setConfirm({ ids: [...selected] }); }}
          onDone={exitSelect}
        />
      )}

      {current && shown && (
        <Lightbox
          current={current}
          shown={shown}
          alt={alt}
          position={position}
          hasPrev={following || (open !== null && (open > 0 || versionIndex > 0))}
          hasNext={following || (open !== null && (open < items.length - 1 || (versionIndex >= 0 && versionIndex < vItems.length - 1)))}
          vItems={vItems}
          isAdmin={isAdmin}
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
          forever={isInbox}
          onTrash={() => { setDelErr(''); setConfirm({ ids: [shown.id] }); }}
          onPickVersion={v => setAlt(v.id === current.id ? null : v)}
          onVersionAction={(op, id) => void versionAction(op, id)}
          onTag={showTag}
          onSimilar={showSimilar}
          trail={trail}
          start={current}
          onFollow={it => setTrail(t => [...t, it].slice(-30))}
          onRewind={i => { if (i < 0 && open === null) close(); else setTrail(t => t.slice(0, i + 1)); }}
          onSave={canBoard ? it => void quickSave(it) : undefined}
          isSaved={id => savedIds.has(id)}
          boardName={board?.name ?? ''}
          isFav={id => favIds.has(id)}
          onFavItem={it => void toggleFav(it)}
        />
      )}

      {confirm && (
        <TrashConfirm
          count={confirm.ids.length}
          items={confirmItems}
          err={delErr}
          busy={deleting}
          onCancel={() => setConfirm(null)}
          forever={isInbox}
          progress={delStep}
          onConfirm={() => void (isInbox ? discard(confirm.ids) : doDelete(confirm.ids))}
        />
      )}

      {linkFor && <LinkSheet picked={linkFor} onClose={() => setLinkFor(null)} onLinked={onLinked} />}

      {moveFor && (
        <MoveSheet ids={moveFor} folders={folders} current={folder} onClose={() => setMoveFor(null)} onMoved={onMoved} />
      )}

      {tagFor && <BulkTagSheet ids={tagFor} onClose={() => setTagFor(null)} onDone={onTagged} />}

      {lockFor && (
        <LockFilesSheet
          ids={lockFor}
          inbox={isInbox}
          onClose={() => setLockFor(null)}
          onDone={hidden => {
            const n = lockFor.length;
            setLockFor(null);
            if (isInbox) { markLocks(lockFor, hidden); setToast(`${hidden ? 'Hidden' : 'Locked'} ${n}. Now file them into any board`); return; }
            exitSelect();
            setToast(hidden ? `Hidden ${n}. Press Preview to check` : `Locked ${n}. Press Preview to check`);
            refreshInPlace();
          }}
        />
      )}

      {lockGroupFor && (
        <LockFilesSheet
          ids={[]}
          fileGroup={lockGroupFor}
          onClose={() => setLockGroupFor(null)}
          onDone={hidden => {
            setToast(`${hidden ? 'Hidden' : 'Locked'} the group “${lockGroupFor.name}”`);
            setLockGroupFor(null);
            refreshInPlace();
          }}
        />
      )}

      {unlockFile && (
        <UnlockFileSheet
          item={unlockFile}
          onClose={() => setUnlockFile(null)}
          onUnlocked={() => { setUnlockFile(null); setToast('Unlocked'); refreshInPlace(); }}
        />
      )}

      {dupAt !== null && (
        <DupReview list={dupes.list} start={dupAt} onClose={() => setDupAt(null)} onChange={dupes.setList} onLeft={discarded}
          onLinked={(id, versions) => setItems(l => l.map(i => (i.id === id ? { ...i, versions } : i)))} />
      )}

      {fileFor && (
        <FileInboxSheet
          ids={fileFor}
          locks={lockMarks}
          duplicates={new Set(dupes.byId.keys())}
          folders={folders}
          onClose={() => setFileFor(null)}
          onDone={(n, to, grouped, ids) => {
            setFileFor(null);
            dropItems(new Set(ids));
            dupes.setList(l => l.filter(d => !ids.includes(d.file.id)));
            exitSelect();
            counts.setInboxCount(c => Math.max(0, c - n));
            setToast(`Filed ${n} into ${to.split('/').pop() || 'the board'}${grouped ? ` · ${grouped} in groups` : ''}`);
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
      {saveFor && <SaveSheet item={saveFor} boards={canBoard} onClose={onSaveClosed} />}
      {reelOpen && (
        <Reel items={reel} isFav={id => favIds.has(id)} onFav={it => void toggleFav(it)} onSave={canBoard ? it => void quickSave(it) : undefined}
          onOpen={it => { setReelOpen(false); setTrail([it]); }} onClose={() => setReelOpen(false)} />
      )}
      {me && !ended && <Tour name="home" steps={galleryTour(me, items)} ready={!busy && folder !== null} />}
      {isAdmin && !shownItem && !uploadOpen && <UsageNotice news={counts.usageNews} />}
      {toast && <div className="toast" role="status">{toast}{toastAct && <button onClick={() => { const a = toastAct; setToast(''); setToastAct(null); a.run(); }}>{toastAct.label}</button>}</div>}
    </main>
    </div>
  );
}