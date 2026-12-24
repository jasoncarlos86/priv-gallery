'use client';

import { useEffect, useRef, useState } from 'react';
import { Search, X, Sparkles, Clock, Folder as FolderIcon, Hash, Lock } from 'lucide-react';
import { canOpen, type Folder, type Tag } from './types';

const RECENT = 'g.recent';
const readRecent = (): string[] => {
  try { const v = JSON.parse(localStorage.getItem(RECENT) || '[]'); return Array.isArray(v) ? v.filter(x => typeof x === 'string').slice(0, 6) : []; } catch { return []; }
};

/** Search with a helping hand: recent searches, folders and tags appear as you type. */
export default function SearchBox({ value, scope, smart, folders, tags, onSearch, onToggleSmart, onPick }: {
  value: string;
  scope: string;
  smart: boolean;
  folders: Folder[];
  tags: Tag[];
  onSearch: (q: string) => void;
  onToggleSmart: (text: string) => void;
  /** Go straight to a folder path or "tag:<id>". */
  onPick: (key: string) => void;
}) {
  const [text, setText] = useState(value);
  const [open, setOpen] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const [on, setOn] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(onSearch);
  latest.current = onSearch;

  function cancel() {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }

  useEffect(() => { cancel(); setText(value); }, [scope, value, smart]);
  useEffect(() => { setRecent(readRecent()); return () => cancel(); }, []);

  useEffect(() => {
    const keyboard = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (e.defaultPrevented || e.repeat || target?.closest('input,textarea,select,[contenteditable="true"]')) return;
      if (document.querySelector('.lb, .gm, .reel, [aria-modal="true"]')) return;
      if (((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') || (!e.ctrlKey && !e.metaKey && !e.altKey && e.key === '/')) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    const outside = (e: PointerEvent) => { if (!boxRef.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('keydown', keyboard);
    document.addEventListener('pointerdown', outside);
    return () => { window.removeEventListener('keydown', keyboard); document.removeEventListener('pointerdown', outside); };
  }, []);

  function keep(q: string) {
    if (q.length < 2) return;
    const next = [q, ...readRecent().filter(x => x.toLowerCase() !== q.toLowerCase())].slice(0, 6);
    setRecent(next);
    try { localStorage.setItem(RECENT, JSON.stringify(next)); } catch {}
  }

  function change(t: string, immediate = false) {
    setText(t);
    setOn(-1);
    cancel();
    if (immediate) { keep(t.trim()); latest.current(t.trim()); }
    else timer.current = setTimeout(() => { timer.current = null; latest.current(t.trim()); }, smart ? 700 : 350);
  }

  const q = text.trim().toLowerCase();
  const has = (s: string) => s.toLowerCase().replace(/[-_]/g, ' ').includes(q.replace(/[-_]/g, ' '));
  const ideas: { key: string; icon: 'recent' | 'folder' | 'tag' | 'locked'; label: string; note?: string; run: () => void }[] = [
    ...(q ? [] : recent.map(r => ({ key: `r:${r}`, icon: 'recent' as const, label: r, run: () => change(r, true) }))),
    ...folders.filter(f => !f.approval && (q ? has(f.name) : true)).slice(0, q ? 5 : 4).map(f => ({
      key: f.path, icon: canOpen(f) ? 'folder' as const : 'locked' as const, label: f.name.replace(/[-_]+/g, ' '),
      note: typeof f.count === 'number' ? String(f.count) : undefined, run: () => onPick(f.path)
    })),
    ...tags.filter(t => (q ? has(t.name) : true)).slice(0, 5).map(t => ({ key: `tag:${t.id}`, icon: 'tag' as const, label: t.name, note: String(t.n), run: () => onPick(`tag:${t.id}`) }))
  ];
  const showing = open && ideas.length > 0;
  const choose = (n: number) => { const it = ideas[n]; if (!it) return; cancel(); setOpen(false); inputRef.current?.blur(); it.run(); };
  const ICON = { recent: Clock, folder: FolderIcon, tag: Hash, locked: Lock };

  return (
    <div className={`sbox${smart ? ' smart' : ''}`} data-tour="search" ref={boxRef}>
      <Search size={20} className="ic" aria-hidden />
      <input
        ref={inputRef}
        type="search"
        role="combobox"
        aria-expanded={showing}
        aria-controls="search-ideas"
        aria-activedescendant={on >= 0 ? `idea-${on}` : undefined}
        autoComplete="off"
        value={text}
        placeholder={smart ? 'Describe a picture, like “red dress in a garden”' : 'Search pictures, folders and tags'}
        aria-label={smart ? 'Smart search. Describe a picture' : 'Search your gallery'}
        aria-keyshortcuts="Control+K Meta+K /"
        onFocus={() => setOpen(true)}
        onChange={e => { setOpen(true); change(e.target.value); }}
        onKeyDown={e => {
          if (e.key === 'ArrowDown' && ideas.length) { e.preventDefault(); setOpen(true); setOn(n => (n + 1) % ideas.length); }
          else if (e.key === 'ArrowUp' && ideas.length) { e.preventDefault(); setOn(n => (n <= 0 ? ideas.length - 1 : n - 1)); }
          else if (e.key === 'Escape') { e.stopPropagation(); if (showing) setOpen(false); else { change('', true); inputRef.current?.blur(); } }
          else if (e.key === 'Enter') { if (showing && on >= 0) choose(on); else { setOpen(false); change(text, true); } }
        }}
      />
      <div className="search-actions">
        {!text && <kbd title="Press / to search">/</kbd>}
        {text && <button type="button" className="search-action" onClick={() => { change('', true); inputRef.current?.focus(); }} aria-label="Clear search"><X size={18} /></button>}
        <button type="button" className="search-action spark" onClick={() => { cancel(); onToggleSmart(text.trim()); inputRef.current?.focus(); }}
          aria-pressed={smart} title={smart ? 'Searching by description. Press to search names' : 'Describe a picture in your own words'} aria-label="Smart search">
          <Sparkles size={18} /> <span>Describe</span>
        </button>
      </div>
      {showing && (
        <div className="ideas" id="search-ideas" role="listbox" aria-label="Suggestions">
          {!q && recent.length > 0 && (
            <button type="button" className="ideas-clear" onClick={() => { setRecent([]); try { localStorage.removeItem(RECENT); } catch {} }}>Clear recent</button>
          )}
          {ideas.map((it, n) => {
            const Icon = ICON[it.icon];
            return (
              <button type="button" key={it.key} id={`idea-${n}`} role="option" aria-selected={n === on} className={n === on ? 'on' : ''} tabIndex={-1}
                onPointerMove={() => setOn(n)} onClick={() => choose(n)}>
                <Icon size={18} /> <span>{it.label}</span> {it.note && <small>{it.note}</small>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
