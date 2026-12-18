'use client';

import { useCallback, useEffect, useState } from 'react';
import { UserCheck, UserX, Save } from 'lucide-react';
import { api, ago } from './ui';

type Pending = { id: number; username: string; note: string | null; at: string };
type Folder = { name: string; path: string };
type Choice = { access: 'all' | 'guest'; viewOnly: boolean };

export default function SignupsPanel() {
  const [enabled, setEnabled] = useState(false);
  const [guest, setGuest] = useState<Set<string>>(new Set());
  const [folders, setFolders] = useState<Folder[]>([]);
  const [pending, setPending] = useState<Pending[]>([]);
  const [choice, setChoice] = useState<Record<number, Choice>>({});
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const refresh = useCallback(async () => {
    try {
      const [s, f] = await Promise.all([
        api<{ enabled: boolean; guestFolders: string[]; pending: Pending[] }>('/api/admin/signups'),
        api<{ folders: Folder[] }>('/api/admin/folders')
      ]);
      setEnabled(s.enabled);
      setGuest(new Set(s.guestFolders));
      setPending(s.pending);
      setFolders(f.folders);
      setDirty(false);
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function save() {
    setBusy(true); setErr(''); setMsg('');
    try {
      await api('/api/admin/signups', { method: 'POST', body: JSON.stringify({ op: 'config', enabled, guestFolders: [...guest] }) });
      setMsg('Saved.');
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function decide(p: Pending, op: 'approve' | 'reject') {
    if (op === 'reject' && !window.confirm(`Reject ${p.username}? Their account is deleted.`)) return;
    const c = choice[p.id] ?? { access: 'all', viewOnly: false };
    setBusy(true); setErr(''); setMsg('');
    try {
      await api('/api/admin/signups', {
        method: 'POST',
        body: JSON.stringify(op === 'approve'
          ? { op, id: p.id, folders: c.access === 'all' ? null : [...guest], restricted: c.viewOnly }
          : { op, id: p.id })
      });
      setMsg(op === 'approve' ? `${p.username} is in.` : `${p.username} was rejected.`);
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <p className="muted">Loading…</p>;

  const setC = (id: number, patch: Partial<Choice>) =>
    setChoice(prev => ({ ...prev, [id]: { ...(prev[id] ?? { access: 'all', viewOnly: false }), ...patch } }));

  return (
    <>
      <label className="check-row" style={{ marginBottom: 8 }}>
        <input type="checkbox" checked={enabled} onChange={e => { setEnabled(e.target.checked); setDirty(true); }} disabled={busy} />
        <span>
          <b>Let people create accounts</b>
          <br />
          <span className="muted">
            On: “Create account”, “Forgot password?” and security questions appear. New accounts wait for your approval.
            Off: none of these show — you create users and reset passwords yourself.
          </span>
        </span>
      </label>

      <div className="field">
        <label>Guest folders — what people waiting for approval can see (view-only)</label>
        {folders.length === 0 ? <span className="muted">No folders yet.</span> : (
          <div className="fpick">
            {folders.map(f => (
              <label key={f.path} className="fopt">
                <input
                  type="checkbox"
                  checked={guest.has(f.path)}
                  disabled={busy}
                  onChange={e => {
                    setGuest(prev => { const n = new Set(prev); if (e.target.checked) n.add(f.path); else n.delete(f.path); return n; });
                    setDirty(true);
                  }}
                />
                <span>{f.name}</span>
              </label>
            ))}
          </div>
        )}
        <span className="muted">None picked: people waiting can’t sign in at all until you approve them.</span>
      </div>

      <div className="gm-acts" style={{ justifyContent: 'flex-start' }}>
        <button className="btn btn-primary btn-ic" disabled={!dirty || busy} onClick={() => void save()}><Save size={14} /> Save</button>
      </div>

      {msg && <p className="okmsg">{msg}</p>}
      {err && <p className="gm-err">{err}</p>}

      <h3 style={{ margin: '22px 0 10px', fontSize: 15 }}>
        Waiting for approval {pending.length > 0 && <span className="muted">· {pending.length}</span>}
      </h3>
      {pending.length === 0 ? (
        <p className="muted">Nobody is waiting. Requests nobody approves go away on their own after 14 days.</p>
      ) : (
        <div className="ulist">
          {pending.map(p => {
            const c = choice[p.id] ?? { access: 'all', viewOnly: false };
            return (
              <div className="urow" key={p.id} style={{ alignItems: 'flex-start', flexWrap: 'wrap', gap: 10 }}>
                <div className="umain" style={{ minWidth: 200 }}>
                  <div className="uname">{p.username}</div>
                  <div className="umeta">asked {ago(p.at)}</div>
                  {p.note && <div style={{ marginTop: 6, fontSize: 13, whiteSpace: 'pre-wrap' }}>“{p.note}”</div>}
                </div>
                <div style={{ display: 'grid', gap: 6, fontSize: 13 }}>
                  <select value={c.access} onChange={e => setC(p.id, { access: e.target.value as Choice['access'] })} disabled={busy}>
                    <option value="all">All folders</option>
                    <option value="guest" disabled={!guest.size}>Only the guest folders</option>
                  </select>
                  <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <input type="checkbox" checked={c.viewOnly} onChange={e => setC(p.id, { viewOnly: e.target.checked })} disabled={busy} />
                    View-only
                  </label>
                </div>
                <div className="uacts">
                  <button className="btn btn-primary btn-ic" disabled={busy} onClick={() => void decide(p, 'approve')}><UserCheck size={14} /> Approve</button>
                  <button className="btn btn-danger btn-ic" disabled={busy} onClick={() => void decide(p, 'reject')}><UserX size={14} /> Reject</button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}