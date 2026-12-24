'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpFromLine, CircleCheck } from 'lucide-react';
import { api } from './ui';

type Status = { on: boolean; left: number; done: number; folders: { path: string; files: number }[]; root: string; pool?: boolean };
type Step = { moved: number; left: number; failed: { error: string }[]; stop: string; folders: number };

/** Admin: empty the ImageKit folders into the top folder. Boards are kept in the database. */
export default function FlatPanel() {
  const [s, setS] = useState<Status | null>(null);
  const [run, setRun] = useState<{ total: number; moved: number } | null>(null);
  const [err, setErr] = useState('');
  const [problems, setProblems] = useState<string[]>([]);
  const alive = useRef(true), running = useRef(false);

  const load = useCallback(async () => {
    try { setS(await api<Status>('/api/admin/flat')); }
    catch (e) { setErr((e as Error).message); }
  }, []);
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; }; }, [load]);

  async function start() {
    if (!s || running.current) return;
    running.current = true;
    setErr(''); setProblems([]);
    let moved = 0, idle = 0;
    setRun({ total: s.left, moved: 0 });
    try {
      while (alive.current) {
        const d = await api<Step>('/api/admin/flat', { method: 'POST' });
        moved += d.moved;
        setRun({ total: Math.max(moved + d.left, s.left), moved });
        setProblems([...new Set(d.failed.map(f => f.error))]);
        if (d.stop) throw new Error(d.stop);
        if (!d.left) break;
        idle = d.moved ? 0 : idle + 1;
        if (idle >= 3) throw new Error(`${d.left} files could not be moved. They still show on their boards; try again later`);
      }
    } catch (e) { setErr((e as Error).message); }
    running.current = false;
    if (alive.current) { setRun(null); void load(); }
  }

  if (!s) return err ? <p role="alert" className="gm-err">{err}</p> : <p className="muted">Looking through ImageKit…</p>;
  const real = s.folders.length;
  return (
    <div className="flat">
      <p className="muted">The gallery keeps boards in its own database, so ImageKit doesn’t need folders. This brings every picture, video and audio file to the top level of ImageKit ({s.root}). Boards, likes, tags, comments and locks stay as they are, and nothing is deleted.</p>

      {run ? (
        <div role="status" aria-live="polite">
          <progress value={run.moved} max={Math.max(1, run.total)} style={{ width: '100%', height: 12 }} aria-label="Files moved" />
          <p><b>{run.moved} of {run.total} files moved.</b> Keep this page open. If it closes, press the button again and it carries on.</p>
        </div>
      ) : s.left > 0 ? (
        <>
          <p><b>{s.left} file{s.left === 1 ? ' is' : 's are'} still in {real} ImageKit folder{real === 1 ? '' : 's'}.</b></p>
          <div className="ulist">{s.folders.filter(f => f.files).map(f => <div className="urow" key={f.path}><div className="umain"><div className="uname">{f.path.slice(1)}</div></div><span className="muted">{f.files} file{f.files === 1 ? '' : 's'}</span></div>)}</div>
          <p className="hint">Download a backup first (Settings, Backup). From now on, only the database knows which file is on which board.</p>
          <button className="btn btn-primary" onClick={() => void start()}><ArrowUpFromLine size={16} /> {s.done ? 'Move the rest' : 'Move everything to the top level'}</button>
        </>
      ) : (
        <>
          <p style={{ display: 'flex', gap: 8, alignItems: 'center' }}><CircleCheck size={20} /> <b>No files are left in folders.</b> <span className="muted">{s.done} files at the top level.</span></p>
          {real > 0 && !s.pool && <><p className="muted">{real} empty folder{real === 1 ? '' : 's'} left in ImageKit. An empty folder is removed once it has stayed empty for 10 minutes. This also happens by itself every night.</p>
            <button className="btn" onClick={() => void start()}>Remove empty folders</button></>}
        </>
      )}
      <p className="muted">{s.pool ? 'Managed uploads and new generated posters are written at the account root. Existing hidden folders and external/member upload flows are retained; physical folders are not deleted during pool migration.' : 'New uploads wait in a folder named after their board, and are moved to the top level every night. ImageKit also keeps five hidden folders the gallery needs: trash, archive, thumbnails, inbox and members’ uploads.'}</p>
      {err && <p role="alert" className="gm-err">{err}</p>}
      {problems.map(p => <p key={p} className="gm-err">{p}</p>)}
    </div>
  );
}
