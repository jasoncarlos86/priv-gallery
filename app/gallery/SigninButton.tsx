'use client';

import { useEffect, useState } from 'react';
import { LogIn } from 'lucide-react';

/** Admin, in the viewer: show this picture on the sign-in page, or take it off. */
export default function SigninButton({ fileId }: { fileId: string }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setOn(null);
    let alive = true;
    fetch(`/api/admin/showcase?fileId=${encodeURIComponent(fileId)}`)
      .then(r => (r.ok ? r.json() : null))
      .then((d: { on?: boolean } | null) => { if (alive && d) setOn(!!d.on); })
      .catch(() => {});
    return () => { alive = false; };
  }, [fileId]);

  if (on === null) return null;

  return (
    <button
      className={`icon-btn${on ? ' on' : ''}`}
      disabled={busy}
      aria-pressed={on}
      title={on ? 'On the sign-in page — click to take it off' : 'Show on the sign-in page (anyone can see it there)'}
      onClick={async () => {
        setBusy(true);
        try {
          const r = await fetch('/api/admin/showcase', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ op: 'set', fileId, on: !on })
          });
          if (r.ok) setOn(!on);
        } finally {
          setBusy(false);
        }
      }}
    >
      <LogIn size={17} />
    </button>
  );
}