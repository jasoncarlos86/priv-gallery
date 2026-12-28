'use client';

import { useEffect, useRef, useState } from 'react';
import { FileText, Music, Play, X } from 'lucide-react';
import { useVisiblePoll } from '@/lib/visible-poll';
import { addUp, boardsText, newsText, type Counts } from '@/lib/arrival-rules';

type Pic = { id: string; thumb: string; media: string };
type News = { counts: Counts; boards: string[]; thumbs: Pic[]; live: boolean };
const KEY = 'g.arrivals', EVERY = 15_000, STAY = 25_000;

export function Pics({ list }: { list: Pic[] }) {
  const [bad, setBad] = useState<Set<string>>(new Set());
  return (
    <span className="arr-pics" aria-hidden>
      {list.map(p => (
        <span key={p.id}>
          {p.thumb && !bad.has(p.id) ? <img src={p.thumb} alt="" draggable={false} onError={() => setBad(b => new Set(b).add(p.id))} />
            : p.media === 'audio' ? <Music size={18} /> : p.media === 'video' ? <Play size={18} /> : <FileText size={18} />}
        </span>
      ))}
    </span>
  );
}

/** Tells everyone who has the gallery open, on any page, that new files reached the boards; others hear it when they come back. */
export default function Arrivals() {
  const [on, setOn] = useState(true);
  const [news, setNews] = useState<News | null>(null);
  const [held, setHeld] = useState(false);
  const mark = useRef<string | null>(null);

  useVisiblePoll(async signal => {
    if (mark.current === null) try { mark.current = localStorage.getItem(KEY) ?? ''; } catch { mark.current = ''; }
    const r = await fetch(`/api/arrivals?mark=${encodeURIComponent(mark.current ?? '')}`, { cache: 'no-store', signal });
    if (r.status === 401) { setOn(false); return; }
    if (!r.ok) return;
    const d = (await r.json()) as { off?: boolean; mark?: string; news?: News };
    if (signal.aborted) return;
    if (d.off) { setOn(false); return; }
    if (d.mark && d.mark !== mark.current) { mark.current = d.mark; try { localStorage.setItem(KEY, d.mark); } catch {} }
    if (d.news) {
      const n = d.news;
      // still on screen: count on, instead of one message after another
      setNews(old => old ? { counts: addUp(old.counts, n.counts), boards: [...new Set([...n.boards, ...old.boards])], thumbs: [...n.thumbs, ...old.thumbs].slice(0, 3), live: old.live && n.live } : n);
      window.dispatchEvent(new Event('gallery:arrived'));
    }
  }, EVERY, on);

  useEffect(() => {
    if (!news || held) return;
    let left = STAY / 1000;
    // the clock stands still while the tour covers the page, or the page is out of sight
    const t = setInterval(() => { if (!document.hidden && !document.querySelector('.tour-block') && --left <= 0) setNews(null); }, 1000);
    return () => clearInterval(t);
  }, [news, held]);

  if (!news) return null;
  const see = () => {
    setNews(null);
    // the gallery page opens it in place; any other page goes there
    if (window.dispatchEvent(new Event('gallery:see-new', { cancelable: true }))) window.location.href = '/gallery?f=new';
  };
  return (
    <section className="arrive" role="status" onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
      <Pics list={news.thumbs} />
      <div>
        <b>{newsText(news.counts)}</b>
        <p>{news.live ? 'Just added to' : 'Added since you were last here, in'} {boardsText(news.boards)}</p>
        <button type="button" className="btn btn-primary" onClick={see}>See what’s new</button>
      </div>
      <button type="button" className="icon-btn" onClick={() => setNews(null)} aria-label="Close"><X size={18} /></button>
    </section>
  );
}
