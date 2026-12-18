'use client';

import { useCallback, useEffect, useState } from 'react';
import { PartyPopper, KeyRound, RotateCcw, Check, Minus } from 'lucide-react';
import { api } from './ui';

type U = {
  username: string;
  active: boolean;
  welcomeSeenAt: string | null;
  passwordSetAt: string | null;
  sqSetAt: string | null;
  nagClosedAt: string | null;
};

const Mark = ({ at }: { at: string | null }) =>
  at
    ? <span title={new Date(at).toLocaleString()} style={{ color: '#7ee787' }}><Check size={15} /></span>
    : <span style={{ opacity: 0.35 }}><Minus size={15} /></span>;

export default function WelcomePanel() {
  const [users, setUsers] = useState<U[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const refresh = useCallback(async () => {
    try {
      const d = await api<{ users: U[] }>('/api/admin/welcome');
      setUsers(d.users);
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function act(body: Record<string, unknown>, confirmText: string, done: (n: number) => string) {
    if (!window.confirm(confirmText)) return;
    setBusy(true); setErr(''); setMsg('');
    try {
      const d = await api<{ count: number }>('/api/admin/welcome', { method: 'POST', body: JSON.stringify(body) });
      setMsg(done(d.count));
      setPicked(new Set());
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const seen = users.filter(u => u.welcomeSeenAt).length;
  const ownPw = users.filter(u => u.passwordSetAt).length;
  const withQs = users.filter(u => u.sqSetAt).length;
  const nagHidden = users.filter(u => !u.sqSetAt && u.nagClosedAt).length;

  if (loading) return <p className="muted">Loading…</p>;

  return (
    <>
      <div className="tools">
        <span className="muted">
          {users.length} users · {seen} saw the welcome · {ownPw} set their own password · {withQs} set security questions
        </span>
      </div>

      <p className="hint" style={{ background: '#1f6feb14', borderColor: '#1f6feb40', color: '#a5c8ff' }}>
        Showing the welcome again doesn’t change anyone’s password or questions — it only opens the welcome
        screen the next time they open the gallery.
      </p>

      <div className="gm-acts" style={{ justifyContent: 'flex-start', flexWrap: 'wrap', marginBottom: 12 }}>
        <button
          className="btn btn-primary btn-ic"
          disabled={busy || !picked.size}
          onClick={() => void act(
            { op: 'welcome', usernames: [...picked] },
            `Show the welcome again to ${picked.size} user${picked.size === 1 ? '' : 's'}?`,
            n => `The welcome will show again for ${n} user${n === 1 ? '' : 's'}.`
          )}
        >
          <PartyPopper size={14} /> Show welcome again{picked.size ? ` (${picked.size})` : ''}
        </button>
        <button
          className="btn btn-ic"
          disabled={busy || !users.length}
          onClick={() => void act(
            { op: 'welcome' },
            `Show the welcome again to all ${users.length} users?`,
            n => `The welcome will show again for everyone (${n}).`
          )}
        >
          <RotateCcw size={14} /> Show to everyone
        </button>
        <button
          className="btn btn-ic"
          disabled={busy || !nagHidden}
          title={nagHidden ? '' : 'Nobody has the reminder hidden right now'}
          onClick={() => void act(
            { op: 'nag' },
            `Bring back the security-questions reminder for the ${nagHidden} user${nagHidden === 1 ? '' : 's'} who closed it?`,
            n => `The reminder is back for ${n} user${n === 1 ? '' : 's'}.`
          )}
        >
          <KeyRound size={14} /> Bring back the reminder{nagHidden ? ` (${nagHidden})` : ''}
        </button>
      </div>

      {msg && <p className="okmsg">{msg}</p>}
      {err && <p className="gm-err">{err}</p>}

      {users.length === 0 ? (
        <p className="muted">No users yet.</p>
      ) : (
        <div className="ulist">
          <div className="urow" style={{ fontSize: 12, opacity: 0.6, padding: '6px 12px' }}>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', flex: 1 }}>
              <input
                type="checkbox"
                checked={picked.size === users.length}
                onChange={e => setPicked(e.target.checked ? new Set(users.map(u => u.username)) : new Set())}
              />
              User
            </label>
            <span style={{ width: 70, textAlign: 'center' }}>Welcome</span>
            <span style={{ width: 70, textAlign: 'center' }}>Own pw</span>
            <span style={{ width: 70, textAlign: 'center' }}>Questions</span>
          </div>
          {users.map(u => (
            <div className="urow" key={u.username} style={{ padding: '8px 12px' }}>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', flex: 1, minWidth: 0 }}>
                <input
                  type="checkbox"
                  checked={picked.has(u.username)}
                  onChange={e => setPicked(prev => {
                    const n = new Set(prev);
                    if (e.target.checked) n.add(u.username); else n.delete(u.username);
                    return n;
                  })}
                />
                <span className="uname" style={{ fontSize: 14 }}>
                  {u.username}
                  {!u.active && <span className="pill pill-suspended">suspended</span>}
                </span>
              </label>
              <span style={{ width: 70, display: 'grid', placeItems: 'center' }}><Mark at={u.welcomeSeenAt} /></span>
              <span style={{ width: 70, display: 'grid', placeItems: 'center' }}><Mark at={u.passwordSetAt} /></span>
              <span style={{ width: 70, display: 'grid', placeItems: 'center' }}><Mark at={u.sqSetAt} /></span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}