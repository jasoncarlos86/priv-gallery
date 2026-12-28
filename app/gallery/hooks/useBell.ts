'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useVisiblePoll } from '@/lib/visible-poll';
import type { FeedEntry, Note, NotesState, BellTab } from '../BellPanel';
import type { Item, BellState, NewResp, Me } from '../types';

/**
 * What's new and who replied: the New count and "seen" marks, replies & mentions,
 * the bell panel, and sending seen/viewed ids in small batches.
 */
export function useBell({ kick, me, isNewView, shownItem }: {
  kick: () => void;
  me: Me | null;
  isNewView: boolean;
  shownItem: Item | null;
}) {
  const [newCount, setNewCount] = useState(0);
  const [newSince, setNewSince] = useState<string | null>(null);
  const [seenIds, setSeenIds] = useState<Set<string>>(new Set());
  /** Older files that only now reached a board. */
  const [lateIds, setLateIds] = useState<Set<string>>(new Set());
  const [feed, setFeed] = useState<FeedEntry[] | null>(null);
  const [bellOpen, setBellOpen] = useState(false);
  const [bellTab, setBellTab] = useState<BellTab>('uploads');
  const [bell, setBell] = useState<BellState>({ loading: false, err: '', items: [], count: 0, capped: false });
  const [notes, setNotes] = useState<NotesState>({ loading: false, err: '', unread: 0, items: [] });
  const pendingSeen = useRef<Set<string>>(new Set());
  const pendingViews = useRef<Set<string>>(new Set());
  const viewedThisSession = useRef<Set<string>>(new Set());

  const applyNew = useCallback((d: NewResp) => {
    setNewCount(d.count ?? 0);
    if (d.since) setNewSince(d.since);
    if (d.seenIds) setSeenIds(new Set(d.seenIds));
    if (d.lateIds) setLateIds(new Set(d.lateIds));
  }, []);

  const loadNew = useCallback(() => {
    return fetch('/api/whatsnew')
      .then(r => (r.ok ? r.json() : null))
      .then((d: NewResp | null) => { if (d) applyNew(d); })
      .catch(() => {});
  }, [applyNew]);

  const noteRequest=useRef(0);
  const noteRevision=useRef('');
  const lastChecked=useRef(0);
  const loadNotes = useCallback(async (foreground=false) => {
    const request=++noteRequest.current;
    if(foreground)setNotes(n => ({ ...n, loading: true, err: '' }));
    try {
      const r = await fetch('/api/notifications', { cache: 'no-store' });
      const d = (await r.json().catch(() => ({}))) as { unread?: number; items?: Note[]; error?: string };
      if (!r.ok) throw new Error(d.error || 'Could not load');
      if(request!==noteRequest.current)return false;
      setNotes({ loading: false, err: '', unread: d.unread ?? 0, items: d.items ?? [] });lastChecked.current=Date.now();return true;
    } catch (e) {
      if(request===noteRequest.current)setNotes(n => ({ ...n, loading: false, err: (e as Error).message }));return false;
    }
  }, []);

  // Probe the DB revision. Resolve full ACL-filtered notes only on a change (or a periodic safety recheck).
  useVisiblePoll(async signal=>{
    const r=await fetch('/api/notifications?revision=1',{cache:'no-store',signal});
    if(!r.ok)return;
    const {revision}=await r.json() as {revision?:string};
    if(signal.aborted)return;
    if(revision!==noteRevision.current || Date.now()-lastChecked.current>60_000){
      if(await loadNotes()&&!signal.aborted)noteRevision.current=revision||'';
    }
  },10000,!!me);
  // The uploads feed uses expensive provider listings; refresh once a minute, not every notification probe.
  useVisiblePoll(async()=>{await loadNew();},60000,!!me);

  const loadFeed = useCallback(async () => {
    const d = await fetch('/api/arrivals?feed=1', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null) as { feed?: FeedEntry[] } | null;
    setFeed(f => d?.feed ?? f ?? []);
  }, []);
  // new files just reached the boards: the number on the bell follows at once
  useEffect(() => {
    const on = () => { void loadNew(); if (bellOpen) void loadFeed(); };
    window.addEventListener('gallery:arrived', on);
    return () => window.removeEventListener('gallery:arrived', on);
  }, [loadNew, loadFeed, bellOpen]);

  /* send seen / viewed ids in small batches */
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

  const newSinceMs = newSince ? Date.parse(newSince) : 0;
  const isNewItem = useCallback((it: Item) => {
    if (it.locked) return false;
    if (seenIds.has(it.id)) return false;
    if (isNewView) return true;
    if (lateIds.has(it.id)) return true;
    return !!newSinceMs && !!it.created && Date.parse(it.created) > newSinceMs;
  }, [seenIds, lateIds, isNewView, newSinceMs]);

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

  const openBell = useCallback(async () => {
    if (bellOpen) { setBellOpen(false); return; }
    setBellTab(notes.unread > 0 ? 'notes' : 'uploads');
    setBellOpen(true);
    flushAll();
    void loadNotes(true);
    void loadFeed();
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
  }, [bellOpen, notes.unread, kick, flushAll, applyNew, loadNotes, loadFeed]);

  useEffect(() => {
    if (!bellOpen) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setBellOpen(false); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [bellOpen]);

  const markNotesRead = useCallback((ids?: string[]) => {
    noteRequest.current++;
    setNotes(n => {
      const items2 = n.items.map(x => (!ids || ids.includes(x.id) ? { ...x, read: true } : x));
      return { ...n, items: items2, unread: items2.filter(x => !x.read).length };
    });
    fetch('/api/notifications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(ids ? { ids } : {})
    }).catch(() => {});
  }, []);

  /** Everything counts as seen from now on. Returns false if it couldn't be saved. */
  const markAllSeen = useCallback(async (): Promise<boolean> => {
    try {
      pendingSeen.current.clear();
      const r = await fetch('/api/whatsnew', { method: 'POST' });
      const d = (await r.json().catch(() => ({}))) as { since?: string };
      if (!r.ok) throw new Error();
      setNewCount(0);
      setSeenIds(new Set());
      setLateIds(new Set());
      setBell({ loading: false, err: '', items: [], count: 0, capped: false });
      if (d.since) setNewSince(d.since);
      return true;
    } catch {
      return false;
    }
  }, []);

  return {
    newCount, newSince, bellOpen, setBellOpen, bellTab, setBellTab, bell, notes, feed,
    isNewItem, loadNew, flushAll, openBell, markNotesRead, markAllSeen
  };
}