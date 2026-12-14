'use client';

import { useState } from 'react';
import { Music, FileText } from 'lucide-react';
import type { Item } from './types';

/** What goes inside a tile: the thumbnail, or a placeholder for audio/other files. */
export default function Thumb({ it }: { it: Item }) {
  const [failed, setFailed] = useState(false);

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
  if (it.media === 'video' && (failed || !it.thumb)) {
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