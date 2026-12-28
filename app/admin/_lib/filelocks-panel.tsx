'use client';

import { useCallback, useEffect, useState } from 'react';
import { EyeOff, Lock, Trash2, Save, KeyRound, Undo2 } from 'lucide-react';
import { api } from './ui';

type G = {
  id: string; name: string; hides: boolean; isDefault: boolean; hasCode: boolean; files: number;
  admitted: string[]; byCode: string[];
};

export default function FileLocksPanel() {
  const [groups, setGroups] = useState<G[]>([]);
  const [users, setUsers] = useState<string[]>([]);
  const [oldCorner, setOldCorner] = useState(0);
  const [defCode, setDefCode] = useState('');
  const [picked, setPicked] = useState<Record<string, Set<string>>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const refresh = useCallback(async () => {
    try {
      const d = await api<{ groups: G[]; users: string[]; oldCornerFiles: number }>('/api/admin/filelocks');
      setGroups(d.groups);
      setUsers(d.users);
      setOldCorner(d.oldCornerFiles);
      setPicked(Object.fromEntries(d.groups.map(g => [g.id, new Set(g.admitted)])));
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function call(body: Record<string, unknown>, ok: string) {
    setBusy(true); setErr(''); setMsg('');
    try {
      await api('/api/admin/filelocks', { method: 'POST', body: JSON.stringify(body) });
      setMsg(ok);
      await refresh();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <p className="muted">Loading…</p>;
  const def = groups.find(g => g.isDefault);

  return (
    <>
      <p className="hint" style={{ background: 'var(--lens-soft)', color: 'var(--lens)' }}>
        Lock files from the gallery: <b>Select → Lock…</b>. They stay where they are; others see them blurred with a lock
        and need the code. <b>Lock and hide</b> leaves no sign of them. <b>Select → Unlock</b> takes the lock off — no code needed for you.
      </p>

      {oldCorner > 0 && (
        <div className="hint" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ flex: 1 }}>
            {oldCorner} file{oldCorner === 1 ? ' is' : 's are'} still in the old “locked items” corners. Move them back to their boards?
          </span>
          <button
            className="btn btn-ic"
            disabled={busy}
            onClick={() => void call({ op: 'cleanup_corners' }, 'Moved back. You can lock them again the new way.')}
          >
            <Undo2 size={13} /> Move them back
          </button>
        </div>
      )}

      <div className="field">
        <label>Default code {def?.hasCode ? '(set)' : '(not set)'}</label>
        <div className="field-row">
          <input value={defCode} onChange={e => setDefCode(e.target.value.slice(0, 64))} placeholder={def?.hasCode ? 'Type a new one to change it' : '4 or more characters'} autoComplete="off" disabled={busy} />
          <button
            className="btn btn-primary btn-ic"
            disabled={busy || defCode.trim().length < 4}
            onClick={() => void call({ op: 'default_code', code: defCode.trim() }, def?.hasCode ? 'Default code changed — people who used the old one need the new one.' : 'Default code saved.').then(() => setDefCode(''))}
          >
            <KeyRound size={13} /> {def?.hasCode ? 'Change' : 'Save'}
          </button>
        </div>
        <span className="muted">The code isn’t shown again — note it down.</span>
      </div>

      {msg && <p className="okmsg">{msg}</p>}
      {err && <p className="gm-err">{err}</p>}

      <h3 style={{ margin: '20px 0 10px', fontSize: 15 }}>Codes in use</h3>
      {groups.length === 0 ? <p className="muted">Nothing is locked yet.</p> : (
        <div style={{ display: 'grid', gap: 12 }}>
          {groups.map(g => (
            <div key={g.id} style={{ borderRadius: 20, padding: 12, background: 'var(--muted)', display: 'grid', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {g.hides ? <EyeOff size={15} /> : <Lock size={15} />} <b>{g.name}</b>
                <span className="muted">· {g.files} file{g.files === 1 ? '' : 's'}{g.hides ? ' · nobody else can tell they are there' : g.hasCode ? '' : ' · no code yet'}</span>
                {g.files > 0 && <a className="btn" href={`/gallery?f=locked:${g.id}`} style={{ padding: '3px 9px', fontSize: 12 }}>Show in gallery</a>}
                <span style={{ marginLeft: 'auto' }} />
                {!g.isDefault && !g.hides && (
                  <button
                    className="btn btn-ic"
                    disabled={busy}
                    onClick={() => {
                      const c = window.prompt(`New code for “${g.name}” (4+ characters). People who used the old code will need the new one.`);
                      if (c && c.trim().length >= 4) void call({ op: 'group_code', groupId: g.id, code: c.trim() }, 'Code changed.');
                    }}
                  >
                    <KeyRound size={13} /> Change code
                  </button>
                )}
                <button
                  className="btn btn-danger btn-ic"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm(`Delete “${g.name}”? Its ${g.files} file${g.files === 1 ? '' : 's'} become unlocked for everyone.`)) {
                      void call({ op: 'group_delete', groupId: g.id }, 'Deleted — those files are unlocked.');
                    }
                  }}
                >
                  <Trash2 size={13} /> Delete
                </button>
              </div>

              <div className="field" style={{ margin: 0 }}>
                <label>{g.hides ? 'Can see these' : 'See these without a code'}</label>
                {users.length === 0 ? <span className="muted">No users yet.</span> : (
                  <div className="fpick">
                    {users.map(u => (
                      <label key={u} className="fopt">
                        <input
                          type="checkbox"
                          checked={picked[g.id]?.has(u) ?? false}
                          disabled={busy}
                          onChange={e => setPicked(prev => {
                            const n = new Set(prev[g.id] ?? []);
                            if (e.target.checked) n.add(u); else n.delete(u);
                            return { ...prev, [g.id]: n };
                          })}
                        />
                        <span>{u}</span>
                      </label>
                    ))}
                    <div className="fpick-acts">
                      <button className="btn btn-primary btn-ic" disabled={busy} onClick={() => void call({ op: 'group_users', groupId: g.id, users: [...(picked[g.id] ?? [])] }, 'Saved.')}>
                        <Save size={13} /> Save
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {g.byCode.length > 0 && (
                <div style={{ fontSize: 13 }}>
                  <span className="muted">Opened with the code: </span>
                  {g.byCode.map(u => (
                    <span key={u} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginRight: 10 }}>
                      {u}
                      <button
                        className="btn"
                        style={{ padding: '1px 7px', fontSize: 11 }}
                        disabled={busy}
                        onClick={() => void call({ op: 'revoke', groupId: g.id, username: u }, `${u} needs the code again.`)}
                      >
                        lock out
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}