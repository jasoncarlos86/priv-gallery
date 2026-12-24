'use client';

import { isConnectedPath } from '@/lib/folder-names';
import { useCallback, useEffect, useState } from 'react';
import { Wand2, Lock, FolderPlus, CalendarClock } from 'lucide-react';
import { isValidFolderName, safeFolderName } from '@/lib/folder-names';
import { api, sleep, ago, Sheet, genPassword } from './ui';

type FRow = {
  name: string; path: string; valid: boolean; suggestion: string; locked: boolean;
  opensAt: string | null; hiddenUntil: boolean;
};
type LockInfo = {
  path: string;
  changedAt: string;
  grants: { username: string; via: string; at: string }[];
};

const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** A Date as the value a datetime-local input wants (local time, no seconds). */
function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export default function FoldersPanel({ onChange }: { onChange?: () => void }) {
  const [rows, setRows] = useState<FRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [renaming, setRenaming] = useState<FRow | null>(null);
  const [fixing, setFixing] = useState<FRow | null>(null);
  const [locking, setLocking] = useState<FRow | null>(null);
  const [scheduling, setScheduling] = useState<FRow | null>(null);
  const [creating, setCreating] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const d = await api<{ folders: FRow[] }>('/api/admin/folders');
      setRows(d.folders);
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const bad = rows.filter(r => !r.valid && !isConnectedPath(r.path)).length;
  const lockedCount = rows.filter(r => r.locked).length;
  const waitingCount = rows.filter(r => r.opensAt).length;

  return (
    <>
      <div className="tools">
        <span className="muted">
          {rows.length} folder{rows.length === 1 ? '' : 's'}
          {lockedCount > 0 && ` · ${lockedCount} locked`}
          {waitingCount > 0 && ` · ${waitingCount} scheduled`}
          {bad > 0 && ` · ${bad} need${bad === 1 ? 's' : ''} renaming before uploads or restores work`}
        </span>
        <span style={{ marginLeft: 'auto' }} />
        <button className="btn btn-primary btn-ic" onClick={() => setCreating(true)}><FolderPlus size={14} /> New folder</button>
        <button className="btn" onClick={() => void refresh()}>Refresh</button>
      </div>

      <p className="hint" style={{ background: 'var(--lens-soft)', color: 'var(--lens)' }}>
        <b>Lock</b> a folder with a code, or <b>Schedule</b> it to open on its own at a set time.
        <b> Fix file names</b> cleans names or renames files camera-style.
      </p>

      {bad > 0 && (
        <p className="hint">
          ImageKit only accepts letters, numbers, <code>-</code> and <code>_</code> in folder names it writes to.
          Folders with spaces or commas still show in the gallery, but nothing can be uploaded, moved or restored into them
          until they're renamed. Renaming here moves every file across and keeps users' access, locks, schedules and collections.
        </p>
      )}

      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}

      {loading ? (
        <p className="muted">Loading…</p>
      ) : (
        <div className="ulist">
          {rows.map(r => (
            <div className="urow" key={r.path}>
              <div className="umain">
                <div className="uname">
                  {r.locked && <Lock size={14} />} {r.name}
                  {isConnectedPath(r.path) ? <span className="pill pill-vo">Friend’s own account</span> : r.valid
                    ? <span className="pill pill-active">OK</span>
                    : <span className="pill pill-suspended">⚠ unsupported name</span>}
                  {r.locked && <span className="pill pill-vo">Locked</span>}
                  {r.opensAt && (
                    <span className="pill pill-vo">
                      Opens {fmtWhen(r.opensAt)}{r.hiddenUntil ? ' · hidden' : ''}
                    </span>
                  )}
                </div>
                <div className="umeta">{r.path}</div>
              </div>
              <div className="uacts">
                <button className={`btn btn-ic${r.opensAt ? ' btn-primary' : ''}`} onClick={() => setScheduling(r)}>
                  <CalendarClock size={13} /> {r.opensAt ? 'Schedule' : 'Schedule'}
                </button>
                <button className={`btn btn-ic${r.locked ? ' btn-primary' : ''}`} onClick={() => setLocking(r)}>
                  <Lock size={13} /> {r.locked ? 'Lock settings' : 'Lock'}
                </button>
                {!isConnectedPath(r.path) && <><button className="btn btn-ic" onClick={() => setFixing(r)}><Wand2 size={13} /> Fix file names</button>
                <button className={`btn${r.valid ? '' : ' btn-primary'}`} onClick={() => setRenaming(r)}>Rename folder</button></>}
              </div>
            </div>
          ))}
        </div>
      )}

      {creating && (
        <NewFolder
          onClose={() => setCreating(false)}
          onDone={async () => { setCreating(false); await refresh(); onChange?.(); }}
        />
      )}
      {scheduling && (
        <ScheduleSheet
          row={scheduling}
          onClose={() => setScheduling(null)}
          onDone={async () => { setScheduling(null); await refresh(); onChange?.(); }}
        />
      )}
      {locking && (
        <LockSheet
          row={locking}
          onClose={() => setLocking(null)}
          onDone={async () => { await refresh(); onChange?.(); }}
        />
      )}
      {renaming && (
        <RenameFolder
          row={renaming}
          onClose={() => setRenaming(null)}
          onDone={async () => { setRenaming(null); await refresh(); onChange?.(); }}
        />
      )}
      {fixing && <FixNames row={fixing} onClose={() => setFixing(null)} />}
    </>
  );
}

function ScheduleSheet({ row, onClose, onDone }: { row: FRow; onClose: () => void; onDone: () => Promise<void> }) {
  const [when, setWhen] = useState(() =>
    toLocalInput(row.opensAt ? new Date(row.opensAt) : new Date(Date.now() + 86_400_000))
  );
  const [hidden, setHidden] = useState(row.hiddenUntil);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function call(body: Record<string, unknown>) {
    setBusy(true); setErr('');
    try {
      await api('/api/admin/schedules', { method: 'POST', body: JSON.stringify({ path: row.path, ...body }) });
      await onDone();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  const picked = new Date(when);
  const valid = !Number.isNaN(picked.getTime()) && picked.getTime() > Date.now() + 60_000;

  return (
    <Sheet title={`Schedule “${row.name}”`} onClose={() => { if (!busy) onClose(); }}>
      <p className="muted" style={{ margin: '-4px 0 12px' }}>
        Until this time, users can't open the folder. It opens on its own — nothing to press.
        You always see it.
      </p>
      <div className="field">
        <label>Opens at (your local time)</label>
        <input type="datetime-local" value={when} onChange={e => setWhen(e.target.value)} disabled={busy} />
        {valid && <span className="muted">{fmtWhen(picked.toISOString())}</span>}
      </div>
      <label className="check-row">
        <input type="checkbox" checked={hidden} onChange={e => setHidden(e.target.checked)} disabled={busy} />
        <span>Hide until it opens — users won't even see its name. Otherwise they see “Opens …” on its card.</span>
      </label>
      {err && <p className="gm-err">{err}</p>}
      <div className="gm-acts">
        {row.opensAt && (
          <button
            className="btn btn-danger"
            style={{ marginRight: 'auto' }}
            disabled={busy}
            onClick={() => void call({ op: 'remove' })}
            title="Open it to users right now"
          >
            Open now
          </button>
        )}
        <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button
          className="btn btn-primary"
          disabled={busy || !valid}
          onClick={() => void call({ op: 'set', opensAt: picked.toISOString(), hidden })}
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </Sheet>
  );
}

function NewFolder({ onClose, onDone }: { onClose: () => void; onDone: () => Promise<void> }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const safe = safeFolderName(name);

  async function go(e: React.FormEvent) {
    e.preventDefault();
    if (!safe) return;
    setBusy(true); setErr('');
    try {
      await api('/api/admin/folders', { method: 'POST', body: JSON.stringify({ op: 'create', name: safe }) });
      await onDone();
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  }

  return (
    <Sheet title="New folder" onClose={() => { if (!busy) onClose(); }}>
      <form onSubmit={go}>
        <div className="field">
          <label>Name</label>
          <input value={name} onChange={e => setName(e.target.value)} autoFocus disabled={busy} placeholder="e.g. 18 Dec 2026" />
          {name && <span className="muted">Will be created as “{safe || '…'}”</span>}
        </div>
        {err && <p className="gm-err">{err}</p>}
        <div className="gm-acts">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || !safe}>{busy ? 'Creating…' : 'Create'}</button>
        </div>
      </form>
    </Sheet>
  );
}

function LockSheet({ row, onClose, onDone }: { row: FRow; onClose: () => void; onDone: () => Promise<void> }) {
  const [info, setInfo] = useState<LockInfo | null>(null);
  const [users, setUsers] = useState<string[]>([]);
  const [code, setCode] = useState('');
  const [allowed, setAllowed] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    try {
      const d = await api<{ locks: LockInfo[]; users: string[] }>('/api/admin/locks');
      const mine = d.locks.find(l => l.path === row.path) || null;
      setInfo(mine);
      setUsers(d.users);
      setAllowed(new Set((mine?.grants ?? []).filter(g => g.via === 'admin').map(g => g.username)));
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [row.path]);

  useEffect(() => { void load(); }, [load]);

  const locked = !!info;
  const byCode = (info?.grants ?? []).filter(g => g.via === 'code');

  async function call(body: Record<string, unknown>, ok: string) {
    setBusy(true); setErr(''); setMsg('');
    try {
      await api('/api/admin/locks', { method: 'POST', body: JSON.stringify({ path: row.path, ...body }) });
      setMsg(ok);
      setCode('');
      await load();
      await onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title={`${locked ? '🔒 ' : ''}${row.name}`} onClose={() => { if (!busy) onClose(); }} wide>
      <div className="field">
        <label>{locked ? 'Change the code' : 'Lock with a code'}</label>
        <div className="field-row">
          <input value={code} onChange={e => setCode(e.target.value.slice(0, 64))} placeholder="4 or more characters" autoComplete="off" disabled={busy} />
          <button type="button" className="btn" onClick={() => setCode(genPassword().slice(0, 6))} disabled={busy}>Generate</button>
          <button
            className="btn btn-primary"
            disabled={busy || code.trim().length < 4}
            onClick={() => void call({ op: 'set', code: code.trim() }, locked ? 'Code changed — people who used the old code must enter the new one.' : 'Folder locked.')}
          >
            {locked ? 'Change' : 'Lock'}
          </button>
        </div>
        <span className="muted">The code isn't shown again — note it down before sharing it.</span>
      </div>

      {locked && (
        <>
          <div className="field">
            <label>Let in without a code</label>
            {users.length === 0 ? (
              <span className="muted">No users yet.</span>
            ) : (
              <div className="fpick">
                {users.map(u => (
                  <label key={u} className="fopt">
                    <input
                      type="checkbox"
                      checked={allowed.has(u)}
                      disabled={busy}
                      onChange={e => setAllowed(prev => {
                        const n = new Set(prev);
                        if (e.target.checked) n.add(u); else n.delete(u);
                        return n;
                      })}
                    />
                    <span>{u}</span>
                  </label>
                ))}
                <div className="fpick-acts">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy}
                    onClick={() => void call({ op: 'grants', usernames: [...allowed] }, 'Saved.')}
                  >
                    Save
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="field">
            <label>Opened with the code</label>
            {byCode.length === 0 ? (
              <span className="muted">Nobody yet.</span>
            ) : (
              <div className="ulist">
                {byCode.map(g => (
                  <div className="urow" key={g.username} style={{ padding: '8px 12px' }}>
                    <div className="umain">
                      <div className="uname" style={{ fontSize: 13 }}>{g.username}</div>
                      <div className="umeta">opened {ago(g.at)}</div>
                    </div>
                    <div className="uacts">
                      <button className="btn" disabled={busy} onClick={() => void call({ op: 'revoke', username: g.username }, `${g.username} is locked out again.`)}>
                        Lock out
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {msg && <p className="okmsg">{msg}</p>}
      {err && <p className="gm-err">{err}</p>}

      <div className="gm-acts">
        {locked && (
          <button
            className="btn btn-danger"
            disabled={busy}
            onClick={() => {
              if (window.confirm(`Remove the lock from “${row.name}”? Everyone who can see it will be able to open it.`)) {
                void call({ op: 'remove' }, 'Lock removed.');
              }
            }}
            style={{ marginRight: 'auto' }}
          >
            Remove lock
          </button>
        )}
        <button className="btn" onClick={onClose} disabled={busy}>Close</button>
      </div>
    </Sheet>
  );
}

function RenameFolder({ row, onClose, onDone }: { row: FRow; onClose: () => void; onDone: () => Promise<void> }) {
  const [name, setName] = useState(row.valid ? row.name : row.suggestion);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [moved, setMoved] = useState(0);
  const [total, setTotal] = useState<number | null>(null);

  const ok = isValidFolderName(name) && name !== row.name;

  async function go() {
    setBusy(true); setErr(''); setMoved(0);
    try {
      fetch(`/api/images?count=1&folder=${encodeURIComponent(row.path)}`)
        .then(r => (r.ok ? r.json() : null))
        .then((d: { total?: number | null } | null) => { if (d && typeof d.total === 'number') setTotal(d.total); })
        .catch(() => {});

      const body = (op: string) => JSON.stringify({ op, from: row.path, to: name });
      await api('/api/admin/folders', { method: 'POST', body: body('start') });

      let count = 0;
      let stalls = 0;
      let lastError = '';
      for (let i = 0; i < 2000; i++) {
        const d = await api<{ moved: number; failed: { name: string; error: string }[]; more: boolean }>(
          '/api/admin/folders', { method: 'POST', body: body('step') }
        );
        count += d.moved;
        setMoved(count);
        if (d.failed.length) lastError = `${d.failed[0].name}: ${d.failed[0].error}`;
        if (!d.more && !d.failed.length) break;
        if (d.moved === 0) {
          if (++stalls >= 2) throw new Error(lastError || 'Some files could not be moved');
        } else {
          stalls = 0;
        }
        await sleep(250);
      }

      await api('/api/admin/folders', { method: 'POST', body: body('finish') });
      await onDone();
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  const pct = total ? Math.min(100, Math.round((moved / total) * 100)) : null;

  return (
    <Sheet title={`Rename “${row.name}”`} onClose={() => { if (!busy) onClose(); }}>
      <div className="field">
        <label>New name</label>
        <input value={name} onChange={e => setName(e.target.value.trim())} disabled={busy} autoFocus />
        {!isValidFolderName(name) && name && (
          <span className="gm-err">Only letters, numbers, “-” and “_” — no spaces or commas.</span>
        )}
      </div>
      {busy && (
        <div className="progress">
          <div className="progress-bar"><i style={{ width: `${pct ?? 5}%` }} /></div>
          <span className="muted">Moved {moved}{total ? ` of ${total}` : ''} files — keep this open</span>
        </div>
      )}
      {err && <p className="gm-err">{err}</p>}
      <div className="gm-acts">
        <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="btn btn-primary" onClick={() => void go()} disabled={busy || !ok}>
          {busy ? 'Renaming…' : 'Rename'}
        </button>
      </div>
    </Sheet>
  );
}

function FixNames({ row, onClose }: { row: FRow; onClose: () => void }) {
  const [mode, setMode] = useState<'fix' | 'camera'>('fix');
  const [examples, setExamples] = useState<{ from: string; to: string }[] | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [processed, setProcessed] = useState(0);
  const [renamed, setRenamed] = useState(0);
  const [total, setTotal] = useState<number | null>(null);
  const [fails, setFails] = useState<{ name: string; error: string }[]>([]);
  const [finished, setFinished] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => { setExamples(null); setFinished(false); }, [mode]);

  async function preview() {
    setPreviewing(true); setErr('');
    try {
      const d = await api<{ examples: { from: string; to: string }[] }>('/api/admin/files/rename', {
        method: 'POST',
        body: JSON.stringify({ folder: row.path, mode, skip: 0, dry: true })
      });
      setExamples(d.examples);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setPreviewing(false);
    }
  }

  async function run() {
    setBusy(true); setErr(''); setProcessed(0); setRenamed(0); setFails([]); setFinished(false);
    fetch(`/api/images?count=1&folder=${encodeURIComponent(row.path)}`)
      .then(r => (r.ok ? r.json() : null))
      .then((d: { total?: number | null } | null) => { if (d && typeof d.total === 'number') setTotal(d.total); })
      .catch(() => {});

    let skip: number | null = 0;
    let done = 0;
    let seen = 0;
    const failed: { name: string; error: string }[] = [];
    try {
      while (skip !== null) {
        const d: { renamed: number; failed: { name: string; error: string }[]; scanned: number; nextSkip: number | null } =
          await api('/api/admin/files/rename', { method: 'POST', body: JSON.stringify({ folder: row.path, mode, skip }) });
        done += d.renamed;
        seen += d.scanned;
        failed.push(...d.failed);
        setRenamed(done);
        setProcessed(seen);
        setFails([...failed]);
        skip = d.nextSkip;
      }
      await api('/api/admin/files/rename', {
        method: 'POST',
        body: JSON.stringify({ op: 'done', folder: row.path, mode, renamed: done })
      });
      setFinished(true);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const pct = total ? Math.min(100, Math.round((processed / total) * 100)) : null;

  return (
    <Sheet title={`Fix file names — ${row.name}`} onClose={() => { if (!busy) onClose(); }} wide>
      <div className="radios" style={{ marginBottom: 10 }}>
        <label className="check-row">
          <input type="radio" name="fixmode" checked={mode === 'fix'} onChange={() => setMode('fix')} disabled={busy} />
          <span>
            <b>Clean up broken names</b> — only files with spaces, %, or other symbols.
            <br /><span className="muted">“my photo 1%.jpg” → “my_photo_1.jpg”</span>
          </span>
        </label>
        <label className="check-row">
          <input type="radio" name="fixmode" checked={mode === 'camera'} onChange={() => setMode('camera')} disabled={busy} />
          <span>
            <b>Camera-style names</b> — every file, from the time it was added.
            <br /><span className="muted">IMG_20261212_143022.jpg · VID_20261212_143510.mp4 · AUD_….mp3</span>
          </span>
        </label>
      </div>

      {examples !== null && !busy && !finished && (
        examples.length === 0 ? (
          <p className="muted">Nothing to change here in this mode.</p>
        ) : (
          <div className="renames">
            {examples.map((e, i) => (
              <div className="rn" key={i}>
                <span className="from" title={e.from}>{e.from}</span>
                <span className="arrow">→</span>
                <span className="to">{e.to}</span>
              </div>
            ))}
          </div>
        )
      )}

      {(busy || finished) && (
        <div className="progress">
          <div className="progress-bar"><i style={{ width: `${finished ? 100 : pct ?? 5}%` }} /></div>
          <span className="muted">
            {finished ? 'Done — ' : ''}checked {processed}{total ? ` of ${total}` : ''} · renamed {renamed}
            {fails.length ? ` · ${fails.length} failed` : ''}{busy ? ' — keep this open' : ''}
          </span>
        </div>
      )}

      {fails.length > 0 && (
        <p className="gm-err">{fails[0].name}: {fails[0].error}{fails.length > 1 ? ` (+${fails.length - 1} more)` : ''}</p>
      )}
      {err && <p className="gm-err">{err}</p>}

      <p className="muted" style={{ margin: '8px 0 0' }}>
        Links that were copied before will stop working after a rename. Collections and reports follow the new names.
      </p>

      <div className="gm-acts">
        <button className="btn" onClick={onClose} disabled={busy}>{finished ? 'Close' : 'Cancel'}</button>
        {!finished && (
          <>
            <button className="btn" onClick={() => void preview()} disabled={busy || previewing}>
              {previewing ? 'Checking…' : 'Preview'}
            </button>
            <button
              className="btn btn-primary"
              onClick={() => void run()}
              disabled={busy || examples === null || examples.length === 0}
              title={examples === null ? 'Preview first' : ''}
            >
              {busy ? 'Renaming…' : 'Rename files'}
            </button>
          </>
        )}
      </div>
    </Sheet>
  );
}