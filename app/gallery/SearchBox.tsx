'use client';

import { useEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';

/** Waits until typing pauses, then searches. Empty (or ✕ / Esc) goes back. */
export default function SearchBox({ value, onSearch }: { value: string; onSearch: (q: string) => void }) {
  const [text, setText] = useState(value);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // follow changes made elsewhere (a folder was picked, or the page reloaded on a search)
  useEffect(() => {
    if (!value) setText('');
    else if (document.activeElement !== inputRef.current) setText(value);
  }, [value]);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const change = (t: string, now = false) => {
    setText(t);
    if (timer.current) clearTimeout(timer.current);
    if (now) onSearch(t.trim());
    else timer.current = setTimeout(() => onSearch(t.trim()), 350);
  };

  return (
    <label className="sbox">
      <Search size={14} className="ic" />
      <input
        ref={inputRef}
        type="search"
        value={text}
        placeholder="Search names & folders"
        aria-label="Search"
        onChange={e => change(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Escape') { change('', true); inputRef.current?.blur(); }
          if (e.key === 'Enter') change(text, true);
        }}
      />
      {text && (
        <button type="button" className="clear" onClick={() => change('', true)} aria-label="Clear search">
          <X size={14} />
        </button>
      )}
    </label>
  );
}