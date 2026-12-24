'use client';

import { useEffect, useRef } from 'react';

const KEYS: [string, string[]][] = [
  ['Search', ['/', 'Ctrl K']],
  ['Next and previous picture', ['→', '←']],
  ['Like the open picture', ['F']],
  ['Save the open picture to a board', ['S']],
  ['Zoom', ['Z']],
  ['Slideshow', ['P']],
  ['Go back one step', ['Esc']],
  ['Show this list', ['?']]
];

export default function Shortcuts({ onClose }: { onClose: () => void }) {
  const ok = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    ok.current?.focus();
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);
  return (
    <div className="gm" onClick={onClose}>
      <div className="gm-sheet" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onClick={e => e.stopPropagation()}>
        <h3>Keyboard shortcuts</h3>
        <dl className="keys">{KEYS.map(([what, keys]) => <div key={what}><dt>{what}</dt><dd>{keys.map(k => <kbd key={k}>{k}</kbd>)}</dd></div>)}</dl>
        <div className="gm-acts"><button ref={ok} className="btn btn-primary" onClick={onClose}>Got it</button></div>
      </div>
    </div>
  );
}
