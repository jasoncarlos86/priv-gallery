import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Review } from '@/lib/inbox-dupes';

export type Dup = Review['dups'][number];
const URL = '/api/admin/inbox/duplicates';

/** Admin, in the inbox: which files the gallery has already. Reading files happens only on `check`. */
export function useInboxDupes(on: boolean, count: number) {
  const [list, setList] = useState<Dup[]>([]);
  const [unchecked, setUnchecked] = useState(0);
  const [running, setRunning] = useState(false);
  const [text, setText] = useState('');
  const halt = useRef(false);

  const load = useCallback(async () => {
    const d = await fetch(URL, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null) as Review | null;
    if (d) { setList(d.dups); setUnchecked(d.unchecked); }
    return d;
  }, []);
  useEffect(() => { if (on && !running) void load(); }, [on, running, count, load]);
  useEffect(() => { if (!on) { setText(''); halt.current = true; } }, [on]);

  const check = useCallback(async () => {
    halt.current = false; setRunning(true);
    const ask = async (op: string) => {
      const r = await fetch(URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `Could not check (${r.status})`);
      return d;
    };
    let note = '';
    try {
      // board files nobody read yet come first: without them there is nothing to compare with
      setText('Getting the gallery ready to compare…');
      while (!halt.current) {
        const d = await ask('library') as { hashed: number; failed: number; left: number; complete: boolean };
        if (d.failed && !d.hashed) { note = ` ${d.failed} board ${d.failed === 1 ? 'file' : 'files'} could not be read just now, so a copy of ${d.failed === 1 ? 'it' : 'those'} may be missed.`; break; }
        if (!d.left || !d.hashed) break;
        setText(`Getting the gallery ready to compare… ${d.left} files to go, only this once`);
      }
      let checked = 0, found = 0;
      while (!halt.current) {
        const d = await ask('inbox') as { checked: number; found: number; failed: number; left: number };
        checked += d.checked; found += d.found;
        if (d.failed && !d.checked) { note += ` ${d.failed} could not be read. Try again later.`; break; }
        setText(`Checked ${checked}, ${d.left} to go…`);
        if (!d.left) break;
      }
      setText(`${halt.current ? 'Stopped. ' : ''}Checked ${checked}: ${found ? `${found} ${found === 1 ? 'is' : 'are'} probably here already` : 'no duplicates'}.${note}`);
    } catch (e) { setText((e as Error).message); }
    setRunning(false);
  }, []);
  const stop = useCallback(() => { halt.current = true; setText('Stopping…'); }, []);
  const drop = useCallback((ids: string[]) => { const gone = new Set(ids); setList(l => l.filter(d => !gone.has(d.file.id))); }, []);
  const byId = useMemo(() => new Map(on ? list.map(d => [d.file.id, d] as const) : []), [on, list]);
  return { list, byId, unchecked, running, text, check, stop, drop };
}
