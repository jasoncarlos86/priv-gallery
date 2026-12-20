'use client';

import { useEffect, useRef, useState } from 'react';
import { FileText, Copy, Check } from 'lucide-react';
import './prompts.css';

// prompts already fetched, so flipping between pictures doesn't ask again
const cache = new Map<string, string | null>();

async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return; } catch { /* fall back below */ }
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
}

/**
 * Admin only: the prompt of the picture on screen, above the comments. Nothing at all when it has none.
 * With versions, "Copy all" copies every version's prompt.
 */
export default function PromptBox({ fileId, versionIds }: { fileId: string; versionIds: string[] }) {
  const [, setTick] = useState(0);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedAll, setCopiedAll] = useState(false);
  const [tall, setTall] = useState(false);
  const textRef = useRef<HTMLPreElement | null>(null);

  const ids = [...new Set([fileId, ...versionIds])];
  const key = ids.join(',');

  useEffect(() => {
    const want = ids.filter(id => !cache.has(id));
    if (!want.length) return;
    let alive = true;
    fetch(`/api/admin/prompts?ids=${encodeURIComponent(want.join(','))}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : { prompts: {} }))
      .then((d: { prompts?: Record<string, string> }) => {
        want.forEach(id => cache.set(id, d.prompts?.[id] ?? null));
        if (alive) setTick(t => t + 1);
      })
      .catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => { setOpen(false); setCopied(false); setCopiedAll(false); }, [fileId]);

  const prompt = cache.get(fileId) ?? null;

  useEffect(() => {
    const el = textRef.current;
    setTall(!!el && el.scrollHeight > 230);
  }, [prompt]);

  if (!prompt) return null;

  const others = versionIds.length > 1
    ? versionIds.map((id, i) => ({ id, i, text: cache.get(id) })).filter(v => v.text)
    : [];

  async function copyOne() {
    await copyText(prompt as string);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  async function copyAll() {
    const all = others.map(v => `#${v.i + 1}\n${v.text}`).join('\n\n');
    await copyText(all);
    setCopiedAll(true);
    setTimeout(() => setCopiedAll(false), 1500);
  }

  return (
    <section className="pb" aria-label="Prompt">
      <div className="pb-head">
        <span className="pb-title"><FileText size={14} /> Prompt</span>
        <span className={`pb-copied${copied ? ' show' : ''}`}>Copied</span>
        <span className="grow" />
        {others.length > 1 && (
          <button className={`pb-all${copiedAll ? ' done' : ''}`} onClick={() => void copyAll()} title="Copy every version's prompt">
            {copiedAll ? <Check size={12} /> : <Copy size={12} />} {copiedAll ? 'Copied' : `Copy all (${others.length})`}
          </button>
        )}
        <button className={`pb-copy${copied ? ' done' : ''}`} onClick={() => void copyOne()} aria-label="Copy the prompt" title="Copy">
          {copied ? <Check size={16} /> : <Copy size={16} />}
        </button>
      </div>
      <pre ref={textRef} className={`pb-text${tall && !open ? ' clamped' : ''}`}>{prompt}</pre>
      {tall && (
        <button className="pb-more" onClick={() => setOpen(o => !o)}>{open ? 'Show less' : 'Show all'}</button>
      )}
    </section>
  );
}