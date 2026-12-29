'use client';

import { useEffect, useRef, useState } from 'react';
import { Music, FileText, Play, ImageOff } from 'lucide-react';
import { prettyName, type Item } from './types';

/** What goes inside a tile: the thumbnail, or a placeholder for audio/other files. */
export default function Thumb({ it, onBroken }: { it: Item; onBroken?: (id: string) => void }) {
  const [failed, setFailed] = useState(false);
  const [noVideo, setNoVideo] = useState(false);
  const [visible, setVisible] = useState(false);
  const videoPlaceholder = useRef<HTMLDivElement>(null);
  const [again, setAgain] = useState(false);
  /** One more try after a moment: a single slip of the network is not a missing picture. */
  const slipped = () => { if (again) { setFailed(true); if (it.media === 'image') onBroken?.(it.id); } else setTimeout(() => setAgain(true), 1500); };
  const needsVideo = it.media === 'video' && (failed || !it.thumb);
  useEffect(() => { setFailed(false); setNoVideo(false); setAgain(false); }, [it.thumb, it.view]);
  useEffect(() => {
    if (!needsVideo || visible) return;
    const element = videoPlaceholder.current;
    if (!element || typeof IntersectionObserver === 'undefined') { setVisible(true); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: '250px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [needsVideo, visible]);

  if (it.media === 'audio') {
    return (
      <div className="ph ph-audio">
        <span className="ph-ico"><Music size={30} /></span>
        <span className="ph-name">{it.name}</span>
      </div>
    );
  }
  if (it.media === 'other') {
    return (
      <div className="ph">
        <span className="ph-ico"><FileText size={30} /></span>
        <span className="ph-name">{it.name}</span>
      </div>
    );
  }
  if (needsVideo) {
    if (!visible || noVideo) return <div className="ph" ref={videoPlaceholder}><span className="ph-ico"><Play size={28} /></span><span className="ph-name">{it.name}</span></div>;
    return <video src={`${it.view}#t=0.5`} preload="metadata" muted playsInline disablePictureInPicture onError={() => { setNoVideo(true); onBroken?.(it.id); }} />;
  }
  if (failed) {
    return (
      <div className="ph">
        <span className="ph-ico"><ImageOff size={28} /></span>
        <span className="ph-name">{prettyName(it.name)}</span>
      </div>
    );
  }
  return <img key={again ? 'again' : 'first'} src={it.thumb} alt="" loading="lazy" decoding="async" draggable={false} onError={slipped} />;
}