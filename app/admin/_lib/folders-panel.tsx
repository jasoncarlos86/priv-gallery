'use client';

import { useCallback, useEffect, useState } from 'react';
import { Wand2 } from 'lucide-react';
import { isValidFolderName } from '@/lib/folder-names';
import { api, sleep, Sheet } from './ui';

type FRow = { name: string; path: string; valid: boolean; suggestion: string };

export default function FoldersPanel({ onChange }: { onChange?: () => void }) {
  const [rows, setRows] = useState<FRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [renaming, setRenaming] = useState<FRow | null>(null);
  const [fixing, setFixing] = useState<FRow | null>(null);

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

  const bad = rows.filter(r => !r.valid).length;

  return (
    <>
      <div className="tools">
        <span className="muted">
          {rows.length} folder{rows.length === 1 ? '' : 's'}
          {bad > 0 && ` · ${bad} need${bad === 1 ? 's' : ''} renaming before uploads or restores work`}
        </span>
        <button className="btn" style={{ marginLeft: 'auto' }} onClick={() => void refresh()}>Refresh</button>
      </div>

      <p className="hint" style={{ background: '#1f6feb14', borderColor: '#1f6feb40', color: '#a5c8ff' }}>
        <b>Fix file names</b> (on each folder below) cleans names with spaces or % signs,
        or renames every file camera-style — IMG_20261212_143022.jpg, VID_…mp4. It shows a preview first.
      </p>

      {bad > 0 && (
        <p className="hint">
          ImageKit only accepts letters, numbers, <code>-</code> and <code>_</code> in folder names it writes to.
          Folders with spaces or commas still show in the gallery, but nothing can be uploaded or restored into them
          until they're renamed. Renaming here moves every file across and keeps users' access and collections.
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
                  {r.name}
                  {r.valid
                    ? <span className="pill pill-active">OK</span>
                    : <span className="pill pill-suspended">⚠ unsupported name</span>}
                </div>
                <div className="umeta">{r.path}</div>
              </div>
              <div className="uacts">
                <button className="btn btn-ic" onClick={() => setFixing(r)}><Wand2 size={13} /> Fix file names</button>
                <button className={`btn${r.valid ? '' : ' btn-primary'}`} onClick={() => setRenaming(r)}>Rename folder</button>
              </div>
            </div>
          ))}
        </div>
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