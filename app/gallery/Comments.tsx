'use client';

import { useEffect, useRef, useState } from 'react';
import { X, Send, Trash2, Ban, MessageCircle } from 'lucide-react';
import './comments.css';

export type C = { id: string; username: string; body: string; at: string; mine: boolean };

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

export default function Comments({ fileId, comments, muted, canModerate, onChange, onClose }: {
  fileId: string;
  comments: C[];
  muted: boolean;
  canModerate: boolean;
  onChange: (list: C[]) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [comments.length, fileId]);

  useEffect(() => { setErr(''); setNote(''); }, [fileId]);

  async function send() {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true); setErr('');
    try {
      const d = await post({ op: 'comment', fileId, body });
      onChange([...comments, d.comment as C]);
      setText('');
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

  return (
    <div className="cmts" onClick={e => e.stopPropagation()}>
      <div className="cmts-head">
        <MessageCircle size={16} /> Comments {comments.length > 0 && <span className="muted">{comments.length}</span>}
        <button className="x" onClick={onClose} aria-label="Close comments"><X size={16} /></button>
      </div>

      <div className="cmts-list" ref={listRef}>
        {comments.length === 0 ? (
          <p className="cmts-empty">No comments yet{muted ? '.' : ' — be the first.'}</p>
        ) : (
          comments.map(c => (
            <div className="cmt" key={c.id}>
              <div className="who">
                <b className={c.mine ? 'me' : undefined}>{c.mine ? 'You' : c.username}</b>
                <span className="muted">{ago(c.at)}</span>
              </div>
              <div className="body">{c.body}</div>
              {(c.mine || canModerate) && (
                <div className="acts">
                  <button onClick={() => void remove(c)}><Trash2 size={11} /> Delete</button>
                  {canModerate && !c.mine && (
                    <button onClick={() => void mute(c.username)}><Ban size={11} /> Mute {c.username}</button>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {note && <div className="cmts-note">{note}</div>}
      {err && <div className="cmts-note" style={{ color: '#ff7b72' }}>{err}</div>}

      {muted ? (
        <div className="cmts-note">Commenting is turned off for your account.</div>
      ) : (
        <div className="cmts-form">
          <textarea
            value={text}
            onChange={e => setText(e.target.value.slice(0, 1000))}
            placeholder="Add a comment…"
            rows={1}
            onKeyDown={e => {
              e.stopPropagation(); // keep arrows, F and Esc from steering the viewer
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); }
              if (e.key === 'Escape') onClose();
            }}
          />
          <button className="send" onClick={() => void send()} disabled={busy || !text.trim()} aria-label="Send">
            <Send size={16} />
          </button>
        </div>
      )}
    </div>
  );
}