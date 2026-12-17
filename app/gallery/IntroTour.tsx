'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Sparkles, Folder, Hand, Compass, Bell, ShieldCheck, Eye, PartyPopper, ChevronLeft, ChevronRight, X
} from 'lucide-react';
import type { Me } from './types';
import './tour.css';

const KEY = 'g.tour.v1';
type Step = { icon: ReactNode; title: string; body: ReactNode };

const K = ({ children }: { children: ReactNode }) => <span className="k">{children}</span>;

function stepsFor(me: Me): Step[] {
  const admin = me.role === 'admin';
  const viewOnly = !admin && me.restricted === true;

  const steps: Step[] = [
    {
      icon: <Sparkles size={30} />,
      title: `Welcome, ${me.username}`,
      body: <p>This is your private gallery. Here's a one-minute tour of how it works — you can skip it any time.</p>
    },
    {
      icon: <Folder size={30} />,
      title: 'Folders',
      body: (
        <ul className="tour-list">
          <li><K>▭</K><span>The cards at the top are folders. Slide them sideways, or use the ‹ › arrows.</span></li>
          <li><K>🔒</K><span>A locked folder asks for a code — you only enter it once.</span></li>
          <li><K>📅</K><span>Some folders open on a set date. Their card shows when.</span></li>
        </ul>
      )
    },
    {
      icon: <Hand size={30} />,
      title: 'Looking at pictures',
      body: (
        <ul className="tour-list">
          <li><K>tap</K><span>Tap any picture or video to open it. Swipe, or press ← →, to move.</span></li>
          <li><K>♥</K><span>Like it (or press F). It goes into your Favourites.</span></li>
          <li><K>👎</K><span>“Not for me” — only the admin sees this.</span></li>
          <li><K>💬</K><span>Comments. Reply to anyone, or type @ to mention someone.</span></li>
          <li><K>▶</K><span>Slideshow (or press P).</span></li>
        </ul>
      )
    },
    {
      icon: <Compass size={30} />,
      title: 'Finding things',
      body: (
        <ul className="tour-list">
          <li><K>🧭</K><span><b>For you</b> — picked from what you like and look at. It gets better the more you use it.</span></li>
          <li><K>✨</K><span><b>New</b> — everything added since your last visit.</span></li>
          <li><K>♥</K><span><b>Collections</b> — your Favourites, plus your own lists (🔖 in the viewer).</span></li>
          <li><K>#</K><span><b>Tags</b> — topics that run across every folder.</span></li>
          <li><K>🔍</K><span>The search box looks through file and folder names.</span></li>
        </ul>
      )
    },
    {
      icon: <Bell size={30} />,
      title: 'The bell',
      body: <p>The bell lights up for new uploads, and when someone replies to your comment or writes <b>@{me.username}</b>. Tap a notice to jump straight to that picture.</p>
    }
  ];

  if (viewOnly) {
    steps.push({
      icon: <Eye size={30} />,
      title: 'View-only account',
      body: <p>Downloading and copying are turned off for your account, and pictures carry a faint watermark with your name.</p>
    });
  }

  if (admin) {
    steps.push({
      icon: <ShieldCheck size={30} />,
      title: 'Admin tools',
      body: (
        <ul className="tour-list">
          <li><K>☑</K><span><b>Select</b> to move, tag, link as versions, or trash many at once.</span></li>
          <li><K>#</K><span>In the viewer: <b>+ Tag</b> at the bottom, 📌 to make a picture its folder's cover, ⓘ for stats.</span></li>
          <li><K>⚙</K><span>Users, reports and everything else: the <b>Admin</b> button at the top.</span></li>
        </ul>
      )
    });
  }

  steps.push({
    icon: <PartyPopper size={30} />,
    title: "You're all set",
    body: <p>Press the <b>?</b> at the top any time to see this tour again. Enjoy!</p>
  });

  return steps;
}

/** Shows once per device on the first visit; the ? button in the header opens it again. */
export default function IntroTour({ me }: { me: Me }) {
  const [open, setOpen] = useState(false);
  const [i, setI] = useState(0);
  const steps = useMemo(() => stepsFor(me), [me]);

  useEffect(() => {
    try { if (!localStorage.getItem(KEY)) setOpen(true); } catch {}
    const show = () => { setI(0); setOpen(true); };
    window.addEventListener('gallery:tour', show);
    return () => window.removeEventListener('gallery:tour', show);
  }, []);

  const finish = useCallback(() => {
    try { localStorage.setItem(KEY, '1'); } catch {}
    setOpen(false);
  }, []);

  const last = i === steps.length - 1;
  const next = useCallback(() => { if (last) finish(); else setI(n => n + 1); }, [last, finish]);
  const back = useCallback(() => setI(n => Math.max(0, n - 1)), []);

  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); next(); }
      else if (e.key === 'ArrowLeft') back();
      else if (e.key === 'Escape') finish();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, next, back, finish]);

  if (!open) return null;
  const s = steps[Math.min(i, steps.length - 1)];

  return (
    <div className="gm" style={{ zIndex: 1500 }} onClick={finish}>
      <div className="gm-sheet tour-sheet" role="dialog" aria-modal="true" aria-label="Gallery tour" onClick={e => e.stopPropagation()} style={{ position: 'relative' }}>
        <button className="tour-x" onClick={finish} aria-label="Close tour"><X size={16} /></button>
        <div className="tour-ico">{s.icon}</div>
        <h3>{s.title}</h3>
        <div className="tour-body">{s.body}</div>

        <div className="tour-dots">
          {steps.map((_, n) => (
            <button key={n} aria-current={n === i ? 'step' : undefined} aria-label={`Step ${n + 1}`} onClick={() => setI(n)} />
          ))}
        </div>

        <div className="tour-acts">
          {!last && <button className="skip" onClick={finish}>Skip</button>}
          {last && <span style={{ marginRight: 'auto' }} />}
          {i > 0 && <button className="btn btn-ic" onClick={back}><ChevronLeft size={15} /> Back</button>}
          <button className="btn btn-primary btn-ic" onClick={next} autoFocus>
            {last ? 'Start' : <>Next <ChevronRight size={15} /></>}
          </button>
        </div>
      </div>
    </div>
  );
}