'use client';

import { useEffect, useState } from 'react';
import { Pin, PinOff } from 'lucide-react';

/** Admin, in the viewer: make this picture its folder's cover, or go back to automatic. */
export default function CoverButton({ fileId }: { fileId: string }) {
  const [info, setInfo] = useState<{ folder: string; pinned: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setInfo(null);
    let alive = true;
    fetch(`/api/admin/covers?fileId=${encodeURIComponent(fileId)}`)
      .then(r => (r.ok ? r.json() : null))
      .then((d: { folder?: string | null; pinned?: boolean } | null) => {
        if (alive && d?.folder) setInfo({ folder: d.folder, pinned: !!d.pinned });
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [fileId]);

  if (!info) return null;

  async function toggle() {
    if (!info) return;
    setBusy(true);
    try {
      const r = await fetch('/api/admin/covers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: info.pinned ? 'unpin' : 'pin', fileId })
      });
      if (r.ok) setInfo({ ...info, pinned: !info.pinned });
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      className={`icon-btn${info.pinned ? ' on' : ''}`}
      onClick={() => void toggle()}
      disabled={busy}
      aria-pressed={info.pinned}
      title={info.pinned
        ? `Cover of “${info.folder}” — click to go back to an automatic cover`
        : `Make this the cover of “${info.folder}”`}
    >
      {info.pinned ? <PinOff size={17} /> : <Pin size={17} />}
    </button>
  );
}