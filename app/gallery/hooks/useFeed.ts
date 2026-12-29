'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { PAGE, AHEAD, RESTORE_CAP, writeUrl, type Item, type Kind, type Sort, type Restore } from '../types';
import { INBOX, SMART, isSearchKey, isSmartKey, isSimKey, listUrl, countUrl } from '../viewKeys';

const NOT_INDEXED_SIM = 'This picture hasn’t been prepared for “Similar” yet — the admin can do it in Settings → Tags → Auto-tag.';
const NOT_INDEXED_SMART = 'Smart search isn’t ready yet — the admin prepares pictures for it in Settings → Tags → Auto-tag.';

type Opts = {
  folder: string | null;
  kind: Kind;
  sort: Sort;
  endedRef: { current: boolean };
  kick: () => void;
  smartVector: (text: string) => Promise<string>;
  /** The view answered 403/404 (lost access, folder gone). */
  onForbidden: () => void;
  /** A new view starts: close the viewer, clear the selection. */
  onReset: () => void;
  /** Restoring found the file that was open: open it at this index. */
  onRestoreOpen: (index: number) => void;
};

/**
 * The list on screen: pages it in as you scroll, starts over when the view changes, remembers and
 * restores the scroll position (and the open file) across reloads, and counts the whole view.
 */
export function useFeed(o: Opts) {
  const { folder, kind, sort, endedRef, kick, smartVector } = o;
  const cb = useRef(o);
  cb.current = o;

  const [items, setItems] = useState<Item[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  /** For you: how many are left out because their storage can't hand them out just now. */
  const [resting, setResting] = useState(0);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState('');
  const [pageTick, setPageTick] = useState(0);
  const [reloadTick, setReloadTick] = useState(0);
  const [restoring, setRestoring] = useState(false);

  const skipRef = useRef<number | null>(0);
  const feedRef = useRef('');
  const busyRef = useRef(false);
  const queryRef = useRef<{ folder: string | null; kind: Kind; sort: Sort }>({ folder: null, kind: 'all', sort: 'newest' });
  const keyRef = useRef('');
  const generationRef=useRef(0);
  const editsRef=useRef(0);
  const idsRef = useRef<Set<string>>(new Set());
  const sentinel = useRef<HTMLDivElement | null>(null);
  const loadRef = useRef<() => Promise<void>>(async () => {});
  const lenRef = useRef(0);
  const restoreRef = useRef<Restore | null>(null);
  const restoringRef = useRef(false);
  const loadedAtRef = useRef(Date.now());
  const startedRef = useRef(false);

  useEffect(() => { lenRef.current = items.length; }, [items.length]);

  const nearBottom = () => {
    const el = sentinel.current;
    return !!el && el.getBoundingClientRect().top < window.innerHeight + AHEAD;
  };

  /* first load: come back to where you were (scroll, open file) */
  useEffect(() => {
    try { window.history.scrollRestoration = 'manual'; } catch {}
    let saved: { key?: string; y?: number; n?: number } | null = null;
    try { saved = JSON.parse(sessionStorage.getItem('g.scroll') || 'null'); } catch {}
    const openId = new URLSearchParams(window.location.search).get('v');
    if ((saved && saved.n) || openId) {
      restoreRef.current = { initial: true, key: saved?.key || '', y: saved?.y || 0, n: saved?.n || 0, openId };
      restoringRef.current = true;
      setRestoring(true);
    }
  }, []);

  /** Load the view again from the start. */
  const reload = useCallback(() => setReloadTick(t => t + 1), []);

  /** Load the view again but keep the scroll position (after locking, unlocking…). */
  const refreshInPlace = useCallback(() => {
    restoreRef.current = {
      initial: true, key: keyRef.current, y: Math.round(window.scrollY), n: lenRef.current, openId: null
    };
    restoringRef.current = true;
    setRestoring(true);
    setReloadTick(t => t + 1);
  }, []);

  /** Keep loading the next view until this file shows up, then open it. */
  const restoreTo = useCallback((openId: string) => {
    restoreRef.current = { initial: true, key: '', y: 0, n: 0, openId };
    restoringRef.current = true;
    setRestoring(true);
  }, []);

  /** Files that left the list (trashed, moved, filed…): fix the paging and the count. */
  const dropFromFeed = useCallback((gone: Set<string>) => {
    editsRef.current++;
    gone.forEach(id => idsRef.current.delete(id));
    if (skipRef.current !== null) skipRef.current = Math.max(0, skipRef.current - gone.size);
    setTotal(t => (t === null ? t : Math.max(0, t - gone.size)));
  }, []);

  /* ---- one more page ---- */
  const loadMore = useCallback(async () => {
    const q = queryRef.current;
    if (endedRef.current || busyRef.current || skipRef.current === null || q.folder === null) return;
    busyRef.current = true;
    setBusy(true);

    const key = keyRef.current;
    const from = skipRef.current;
    const f = q.folder;

    try {
      const qs = new URLSearchParams({ skip: String(from), limit: String(PAGE), kind: q.kind, sort: q.sort });
      if (f === 'foryou') qs.set('feed', feedRef.current);
      const vec = isSmartKey(f) ? await smartVector(f.slice(SMART.length)) : '';
      const res = await fetch(listUrl(f, qs, vec));

      if (res.status === 401) { kick(); return; }
      if (res.status === 403 || res.status === 404) {
        skipRef.current = null;
        cb.current.onForbidden();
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
      if (data.notIndexed) setErr(isSmartKey(f) ? NOT_INDEXED_SMART : NOT_INDEXED_SIM);

      const fresh = data.items.filter(i => !idsRef.current.has(i.id));
      fresh.forEach(i => idsRef.current.add(i.id));
      if (fresh.length) setItems(prev => [...prev, ...fresh]);

      skipRef.current = data.nextSkip !== null && data.nextSkip > from ? data.nextSkip : null;
      if (skipRef.current === null) setDone(true);
    } catch (e) {
      setErr(isSmartKey(f) && e instanceof Error ? e.message : 'Network error');
      skipRef.current = null;
    } finally {
      busyRef.current = false;
      setBusy(false);
      setPageTick(t => t + 1);
      if (!restoringRef.current && !endedRef.current && skipRef.current !== null && keyRef.current === key) {
        requestAnimationFrame(() => { if (nearBottom()) void loadRef.current(); });
      }
    }
  }, [kick, smartVector, endedRef]);

  loadRef.current = loadMore;

  /* ---- a new view (folder / kind / sort / reload): start over ---- */
  useEffect(() => {
    if (folder === null || endedRef.current) return;
    generationRef.current++;
    queryRef.current = { folder, kind, sort };
    const key = `${folder}|${kind}|${sort}`;
    keyRef.current = key;
    loadedAtRef.current = Date.now();

    const r = restoreRef.current;
    // "For you" is mixed anew on every visit, so there is no old place to go back to. Kept while a picture is open, and when the list is only refreshed.
    const sameMix = folder === 'foryou' && !!r?.initial && (!!r.openId || startedRef.current);
    if (folder === 'foryou' && r?.initial && !sameMix) { r.y = 0; r.n = 0; }
    startedRef.current = true;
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
    let mix = feedRef.current;
    if (sameMix && !mix) try { mix = sessionStorage.getItem('g.mix') || ''; } catch {}
    feedRef.current = sameMix && mix ? mix : typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : String(Date.now()) + Math.random();
    if (folder === 'foryou') try { sessionStorage.setItem('g.mix', feedRef.current); } catch {}
    busyRef.current = false;
    idsRef.current = new Set();
    setItems([]);
    setErr('');
    setDone(false);
    cb.current.onReset();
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
    setResting(0);
    const countReq = isSmartKey(folder)
      ? smartVector(folder.slice(SMART.length)).then(v => fetch(countUrl(folder, kind, v)))
      : fetch(countUrl(folder, kind) + (folder === 'foryou' ? '&feed=' + encodeURIComponent(feedRef.current) : ''));
    countReq
      .then(r2 => {
        if (r2.status === 401) { kick(); return {}; }
        return r2.ok ? r2.json() : {};
      })
      .then((d: { total?: number | null; count?: number; resting?: number }) => {
        if (keyRef.current !== key) return;
        setResting(d.resting ?? 0);
        setTotal(typeof d.total === 'number' ? d.total : typeof d.count === 'number' ? d.count : null);
      })
      .catch(() => {});

    void loadMore();
  }, [folder, kind, sort, reloadTick, loadMore, kick, smartVector, endedRef]);

  /** Reconcile the loaded inbox prefix without clearing cards, resetting the viewer or scrolling. */
  const refreshInbox=useCallback(async (expected:number, canApply:()=>boolean):Promise<boolean>=>{
    if(queryRef.current.folder!==INBOX||busyRef.current||restoringRef.current||endedRef.current||!canApply()||lenRef.current>5000)return false;
    const generation=generationRef.current, key=keyRef.current, edits=editsRef.current;
    busyRef.current=true;
    const target=Math.min(5000,Math.max(PAGE,lenRef.current));
    const rows:Item[]=[];const seen=new Set<string>();
    let next:number|null=0;
    try{
      do{
        const qs=new URLSearchParams({skip:String(next),limit:String(Math.min(100,Math.max(PAGE,target-rows.length)))});
        const res=await fetch(listUrl(INBOX,qs),{cache:'no-store'});
        if(res.status===401){kick();return false;}
        if(!res.ok)return false;
        const data:{items:Item[];nextSkip:number|null}=await res.json();
        if(generationRef.current!==generation||keyRef.current!==key||endedRef.current||editsRef.current!==edits||!canApply())return false;
        for(const item of data.items)if(!seen.has(item.id)){seen.add(item.id);rows.push(item);}
        next=data.nextSkip!==null&&data.nextSkip>next?data.nextSkip:null;
      }while(next!==null&&rows.length<target);
      if(!canApply()||editsRef.current!==edits)return false;
      idsRef.current=seen;skipRef.current=next;setItems(rows);setTotal(expected);setDone(next===null);setErr('');
      return true;
    }catch{return false;}
    finally{if(generationRef.current===generation){busyRef.current=false;setPageTick(t=>t+1);}}
  },[endedRef,kick]);

  /* ---- restore: keep loading until the old position (and open file) is reached ---- */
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
      if (found >= 0 && !items[found]?.locked) cb.current.onRestoreOpen(found);
      else if (r.openId) writeUrl({ v: null });
      restoringRef.current = false;
      setRestoring(false);
    });
  }, [items, done, err, pageTick, endedRef]);

  /* ---- infinite scroll + remember the position ---- */
  const saveScroll = useCallback(() => {
    if (restoringRef.current || endedRef.current || !keyRef.current) return;
    try {
      sessionStorage.setItem('g.scroll', JSON.stringify({
        key: keyRef.current, y: Math.round(window.scrollY), n: lenRef.current
      }));
    } catch {}
  }, [endedRef]);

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

  return {
    items, setItems, total, resting, busy, done, err, restoring, reloadTick,
    sentinel, loadRef, restoringRef, loadedAtRef,
    reload, refreshInPlace, refreshInbox, restoreTo, dropFromFeed
  };
}