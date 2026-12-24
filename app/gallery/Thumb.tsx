'use client';

import { useEffect, useRef, useState } from 'react';
import { Music, FileText, Play } from 'lucide-react';
import type { Item } from './types';

/** What goes inside a tile: the thumbnail, or a placeholder for audio/other files. */
export default function Thumb({ it }: { it: Item }) {
  const [failed, setFailed] = useState(false);
  const [visible, setVisible] = useState(false);
  const videoPlaceholder = useRef<HTMLDivElement>(null);
  const needsVideo = it.media === 'video' && (failed || !it.thumb);
  useEffect(() => { setFailed(false); }, [it.thumb, it.view]);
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
    if (!visible) return <div className="ph" ref={videoPlaceholder}><span className="ph-ico"><Play size={28} /></span><span className="ph-name">{it.name}</span></div>;
    return <video src={`${it.view}#t=0.5`} preload="metadata" muted playsInline disablePictureInPicture />;
  }
  if (failed) {
    return (
      <div className="ph">
        <span className="ph-ico">⚠</span>
        <span className="ph-name">{it.name}</span>
      </div>
    );
  }
  return <img src={it.thumb} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(true)} />;
}