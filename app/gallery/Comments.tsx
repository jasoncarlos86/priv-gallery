'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { X, Send, Trash2, Ban, MessageCircle, Reply, CornerDownRight } from 'lucide-react';
import './comments.css';

export type C = {
  id: string;
  username: string;
  body: string;
  at: string;
  mine: boolean;
  parentId?: string | null;
};

const MENTION_SPLIT = /(@[A-Za-z0-9_.-]{2,40})/g;

function ago(iso: string): string {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d`;
  return new Date(iso).toLocaleDateString();
}

async function post(body: Record<string, unknown>) {
  const r = await fetch('/api/engage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as { error?: string }).error || `Request failed (${r.status})`);
  return d as Record<string, unknown>;
}

// the admin's name is the same for everyone, so ask once per page load
let adminsOnce: Promise<string[]> | null = null;
function loadAdmins(): Promise<string[]> {
  if (!adminsOnce) {
    adminsOnce = fetch('/api/engage?people=1')
      .then(r => (r.ok ? r.json() : { admins: [] }))
      .then((d: { admins?: string[] }) => d.admins ?? [])
      .catch(() => []);
  }
  return adminsOnce;
}

function Body({ text }: { text: string }) {
  return (
    <div className="body">
      {text.split(MENTION_SPLIT).map((part, i) =>
        i % 2 === 1 ? <span key={i} className="mention">{part}</span> : part
      )}
    </div>
  );
}

/** The side panel's top part, shared by the panel and its loading state. */
export function CommentsHead({ count, onClose }: { count?: number; onClose: () => void }) {
  return (
    <div className="cmts-head">
      <MessageCircle size={16} /> Comments {!!count && <span className="muted">{count}</span>}
      <button className="x" onClick={onClose} aria-label="Close comments"><X size={16} /></button>
    </div>
  );
}

export default function Comments({ fileId, comments, muted, canModerate, onChange, onClose, top }: {
  fileId: string;
  comments: C[];
  muted: boolean;
  canModerate: boolean;
  onChange: (list: C[]) => void;
  onClose: () => void;
  /** Shown under the heading, above the comments (the admin's prompt box). */
  top?: ReactNode;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [replyTo, setReplyTo] = useState<C | null>(null);
  const [admins, setAdmins] = useState<string[]>([]);
  const [suggest, setSuggest] = useState<{ q: string; start: number } | null>(null);
  const [pick, setPick] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const boxRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => { void loadAdmins().then(setAdmins); }, []);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [comments.length, fileId]);

  useEffect(() => { setErr(''); setNote(''); setReplyTo(null); setSuggest(null); }, [fileId]);

  /* ---- threads: first comments in order, each followed by its replies ---- */
  const threads = useMemo(() => {
    const ids = new Set(comments.map(c => c.id));
    const roots = comments.filter(c => !c.parentId || !ids.has(c.parentId));
    return roots.map(r => ({ root: r, replies: comments.filter(c => c.parentId === r.id) }));
  }, [comments]);

  /* ---- @name suggestions: people in this thread, plus the admin ---- */
  const people = useMemo(() => {
    const seen = new Map<string, string>();
    for (const n of [...admins, ...comments.map(c => c.username)]) {
      const k = n.toLowerCase();
      if (!seen.has(k)) seen.set(k, n);
    }
    return [...seen.values()];
  }, [admins, comments]);

  const choices = suggest
    ? people.filter(p => p.toLowerCase().startsWith(suggest.q) && p.toLowerCase() !== suggest.q).slice(0, 6)
    : [];

  function onType(value: string) {
    setText(value.slice(0, 1000));
    const pos = boxRef.current?.selectionStart ?? value.length;
    const m = /(^|\s)@([A-Za-z0-9_.-]{0,40})$/.exec(value.slice(0, pos));
    setSuggest(m ? { q: m[2].toLowerCase(), start: pos - m[2].length - 1 } : null);
    setPick(0);
  }

  function choose(name: string) {
    if (!suggest) return;
    const pos = boxRef.current?.selectionStart ?? text.length;
    const next = `${text.slice(0, suggest.start)}@${name} ${text.slice(pos)}`;
    setText(next);
    setSuggest(null);
    requestAnimationFrame(() => {
      const el = boxRef.current;
      if (!el) return;
      const caret = suggest.start + name.length + 2;
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  }

  async function send() {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true); setErr('');
    try {
      const d = await post({ op: 'comment', fileId, body, parentId: replyTo?.id ?? null });
      onChange([...comments, d.comment as C]);
      setText('');
      setReplyTo(null);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(c: C) {
    if (!window.confirm(c.mine ? 'Delete your comment?' : `Delete ${c.username}'s comment?`)) return;
    try {
      await post({ op: 'delete_comment', id: c.id });
      onChange(comments.filter(x => x.id !== c.id));
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function mute(username: string) {
    if (!window.confirm(`Stop ${username} from commenting anywhere? You can undo this from their profile.`)) return;
    try {
      await post({ op: 'mute', username, on: true });
      setNote(`${username} can no longer comment.`);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  const row = (c: C, reply: boolean) => (
    <div className={`cmt${reply ? ' reply' : ''}`} key={c.id}>
      <div className="who">
        <b className={c.mine ? 'me' : undefined}>{c.mine ? 'You' : c.username}</b>
        <span className="muted">{ago(c.at)}</span>
      </div>
      <Body text={c.body} />
      <div className="acts">
        {!muted && (
          <button onClick={() => { setReplyTo(c); boxRef.current?.focus(); }}><Reply size={11} /> Reply</button>
        )}
        {(c.mine || canModerate) && (
          <button className="danger" onClick={() => void remove(c)}><Trash2 size={11} /> Delete</button>
        )}
        {canModerate && !c.mine && (
          <button className="danger" onClick={() => void mute(c.username)}><Ban size={11} /> Mute</button>
        )}
      </div>
    </div>
  );

  return (
    <div className="cmts" onClick={e => e.stopPropagation()}>
      <CommentsHead count={comments.length} onClose={onClose} />

      {top && <div className="cmts-top">{top}</div>}

      <div className="cmts-list" ref={listRef}>
        {threads.length === 0 ? (
          <p className="cmts-empty">No comments yet{muted ? '.' : ' — be the first.'}</p>
        ) : (
          threads.map(t => [row(t.root, false), ...t.replies.map(r => row(r, true))])
        )}
      </div>

      {note && <div className="cmts-note">{note}</div>}
      {err && <div className="cmts-note error">{err}</div>}

      {muted ? (
        <div className="cmts-note">Commenting is turned off for your account.</div>
      ) : (
        <>
          {replyTo && (
            <div className="cmts-replying">
              <CornerDownRight size={12} /> Replying to <b>{replyTo.mine ? 'yourself' : replyTo.username}</b>
              <button onClick={() => setReplyTo(null)} aria-label="Cancel reply"><X size={13} /></button>
            </div>
          )}
          <div className="cmts-form">
            {choices.length > 0 && (
              <div className="mention-pop" role="listbox">
                {choices.map((n, i) => (
                  <button
                    key={n}
                    className={i === pick ? 'on' : undefined}
                    onMouseDown={e => { e.preventDefault(); choose(n); }}
                  >
                    <span className="av">{n[0]?.toUpperCase()}</span> {n}
                  </button>
                ))}
              </div>
            )}
            <textarea
              ref={boxRef}
              value={text}
              onChange={e => onType(e.target.value)}
              placeholder={replyTo ? 'Write a reply…' : 'Add a comment… type @ to mention'}
              rows={1}
              onKeyDown={e => {
                e.stopPropagation(); // keep arrows, F, P and Esc from steering the viewer
                if (choices.length) {
                  if (e.key === 'ArrowDown') { e.preventDefault(); setPick(i => (i + 1) % choices.length); return; }
                  if (e.key === 'ArrowUp') { e.preventDefault(); setPick(i => (i - 1 + choices.length) % choices.length); return; }
                  if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); choose(choices[pick] ?? choices[0]); return; }
                  if (e.key === 'Escape') { setSuggest(null); return; }
                }
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); }
                if (e.key === 'Escape') { if (replyTo) setReplyTo(null); else onClose(); }
              }}
            />
            <button className="send" onClick={() => void send()} disabled={busy || !text.trim()} aria-label="Send">
              <Send size={16} />
            </button>
          </div>
        </>
      )}
    </div>
  );
}