'use client';

import { useEffect, useRef, useState } from 'react';
import { Search, X, Sparkles } from 'lucide-react';

/** Debounced search with immediate submit, cancellation on navigation, and keyboard access. */
export default function SearchBox({ value, scope, smart, onSearch, onToggleSmart }: {
  value: string;
  scope: string;
  smart: boolean;
  onSearch: (q: string) => void;
  onToggleSmart: (text: string) => void;
}) {
  const [text, setText] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(onSearch);
  latest.current = onSearch;

  function cancel() {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }

  useEffect(() => {
    cancel();
    setText(value);
  }, [scope, value, smart]);

  useEffect(() => () => cancel(), []);

  useEffect(() => {
    const keyboard = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (e.defaultPrevented || e.repeat || target?.closest('input,textarea,select,[contenteditable="true"]')) return;
      if (document.querySelector('.lb, .gm, [aria-modal="true"]')) return;
      if (((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') ||
          (!e.ctrlKey && !e.metaKey && !e.altKey && e.key === '/')) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', keyboard);
    return () => window.removeEventListener('keydown', keyboard);
  }, []);

  function change(t: string, immediate = false) {
    setText(t);
    cancel();
    if (immediate) latest.current(t.trim());
    else timer.current = setTimeout(() => {
      timer.current = null;
      latest.current(t.trim());
    }, smart ? 700 : 350);
  }

  return (
    <div className="sbox">
      <Search size={17} className="ic" aria-hidden />
      <input
        ref={inputRef}
        type="search"
        value={text}
        placeholder={smart ? 'Describe a picture…' : 'Search your gallery…'}
        aria-label={smart ? 'Smart search — describe a picture' : 'Search your gallery'}
        aria-keyshortcuts="Control+K Meta+K /"
        onChange={e => change(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Escape') { e.stopPropagation(); change('', true); inputRef.current?.blur(); }
          if (e.key === 'Enter') change(text, true);
        }}
      />
      <div className="search-actions">
        {!text && <kbd title="Keyboard shortcut">/</kbd>}
        {text && <button type="button" className="search-action" onClick={() => change('', true)} aria-label="Clear search"><X size={16} /></button>}
        <button type="button" className="search-action" onClick={() => { cancel(); onToggleSmart(text.trim()); }}
          aria-pressed={smart} title={smart ? 'Switch to name search' : 'Switch to smart picture search'} aria-label="Smart search">
          <Sparkles size={17} />
        </button>
      </div>
    </div>
  );
}