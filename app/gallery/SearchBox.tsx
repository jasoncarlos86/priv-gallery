'use client';

import { useEffect, useRef, useState } from 'react';
import { Search, X, Sparkles } from 'lucide-react';

/**
 * Waits until typing pauses, then searches. Empty (or ✕ / Esc) goes back.
 * ✨ switches between names & folders and "smart" (describe the picture).
 */
export default function SearchBox({ value, smart, onSearch, onToggleSmart }: {
  value: string;
  smart: boolean;
  onSearch: (q: string) => void;
  onToggleSmart: () => void;
}) {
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
    // smart search reads whole phrases — give people a little longer to finish
    if (now) onSearch(t.trim());
    else timer.current = setTimeout(() => onSearch(t.trim()), smart ? 700 : 350);
  };

  return (
    <label className="sbox">
      <Search size={14} className="ic" />
      <input
        ref={inputRef}
        type="search"
        value={text}
        placeholder={smart ? 'Describe a picture…' : 'Search names & folders'}
        aria-label={smart ? 'Smart search — describe a picture' : 'Search'}
        onChange={e => change(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Escape') { change('', true); inputRef.current?.blur(); }
          if (e.key === 'Enter') change(text, true);
        }}
        style={{ paddingRight: text ? 54 : 30 }}
      />
      {text && (
        <button type="button" className="clear" style={{ right: 28 }} onClick={() => change('', true)} aria-label="Clear search">
          <X size={14} />
        </button>
      )}
      <button
        type="button"
        className="clear"
        onClick={onToggleSmart}
        aria-pressed={smart}
        title={smart
          ? 'Smart search is on — describe what is in the picture. Click to search names & folders instead.'
          : 'Smart search: describe what is in the picture'}
        style={smart ? { color: '#d2a8ff', background: '#6e40c933' } : undefined}
      >
        <Sparkles size={14} />
      </button>
    </label>
  );
}