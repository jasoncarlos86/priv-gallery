'use client';

import { useEffect, useRef, useState } from 'react';
import { FolderUp, Square } from 'lucide-react';
import { putToR2 } from '@/lib/pool-upload-client';
import { api } from './ui';

type Grant = { uuid: string; url: string; headers: Record<string, string> };
type Run = { done: number; total: number; unknown: number; over: boolean };
const post = <T,>(body: unknown) => api<T>('/api/admin/r2', { method: 'POST', body: JSON.stringify(body) });

/** Files downloaded from ImageKit's website, matched with the ones still waiting and put into R2. */
export default function R2Bring({ left, onDone }: { left: number; onDone: () => void }) {
  const [run, setRun] = useState<Run | null>(null);
  const [err, setErr] = useState('');
  const [bad, setBad] = useState<string[]>([]);
  const folder = useRef<HTMLInputElement>(null), stop = useRef(false);
  useEffect(() => { folder.current?.setAttribute('webkitdirectory', ''); return () => { stop.current = true; }; }, []);

  async function take(list: FileList | null) {
    const all = [...(list ?? [])].filter(f => f.size > 0 && !f.name.startsWith('.'));
    if (!all.length) return;
    stop.current = false; setErr(''); setBad([]); setRun({ done: 0, total: 0, unknown: 0, over: false });
    let moved = 0;
    try {
      const todo: { id: string; file: File }[] = [], seen = new Set<string>();
      for (let i = 0; i < all.length; i += 5000) {
        const part = all.slice(i, i + 5000);
        const { ids } = await post<{ ids: (string | null)[] }>({ op: 'find', files: part.map(f => ({ name: f.name, path: f.webkitRelativePath || f.name, size: f.size })) });
        ids.forEach((id, k) => { if (id && !seen.has(id)) { seen.add(id); todo.push({ id, file: part[k] }); } });
      }
      setRun({ done: 0, total: todo.length, unknown: all.length - todo.length, over: false });
      let at = 0, inRow = 0;
      await Promise.all([0, 1, 2].map(async () => {
        while (at < todo.length && !stop.current) {
          const { id, file } = todo[at++];
          try {
            const { grant } = await post<{ grant: Grant | null }>({ op: 'give', id });
            if (grant) { await putToR2(file, grant); await post({ op: 'given', id, uuid: grant.uuid }); moved++; }
            inRow = 0;
            setRun(r => r && { ...r, done: r.done + 1 });
          } catch (e) {
            const m = (e as Error).message;
            setBad(b => [...b, `${file.name}: ${m}`]);
            if (++inRow >= 5 && !stop.current) { stop.current = true; setErr(`Stopped, because 5 in a row did not work: ${m}`); }
          }
        }
      }));
    } catch (e) { setErr((e as Error).message); }
    if (moved) await post({ op: 'brought', n: moved }).catch(() => {});
    setRun(r => r && { ...r, over: true });
    onDone();
  }

  const busy = !!run && !run.over;
  return (
    <section className="r2-bring" aria-labelledby="r2-bring">
      <h3 id="r2-bring">ImageKit won’t hand files over? Bring them yourself</h3>
      <ol>
        <li>On imagekit.io, open Media Library, select files, right-click and choose Download (as zip). Leave the transformation empty. One zip holds up to 2,000 files or 10 GB.</li>
        <li>Unzip on your computer. Keep the file names as they are.</li>
        <li>Choose that folder here. The gallery recognises each file by its name and size and puts it in R2. Boards, likes, tags and locks stay.</li>
      </ol>
      <input ref={folder} type="file" multiple hidden onChange={e => { void take(e.target.files); e.target.value = ''; }} />
      <div className="r2-row">
        {busy
          ? <button className="btn" onClick={() => { stop.current = true; }}><Square size={14} /> Stop</button>
          : <button className="btn" onClick={() => folder.current?.click()}><FolderUp size={16} /> Choose the folder</button>}
        <span className="muted">{left} file{left === 1 ? '' : 's'} still in ImageKit</span>
      </div>
      {run && (
        <div role="status" aria-live="polite">
          {busy && <progress max={Math.max(1, run.total)} value={run.done} aria-label="Files brought over" />}
          <p><b>{run.done} of {run.total} in R2.</b>{run.unknown > 0 && ` ${run.unknown} in this folder are not waiting: already moved, changed, or not from this gallery.`}{busy && ' Keep this page open.'}</p>
        </div>
      )}
      {err && <p role="alert" className="gm-err">{err}</p>}
      {bad.slice(0, 5).map(b => <p key={b} className="gm-err">{b}</p>)}
      {bad.length > 5 && <p className="muted">and {bad.length - 5} more. Choose the folder again to try those.</p>}
    </section>
  );
}
