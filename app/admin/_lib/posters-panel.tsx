'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Film, Square, RotateCcw } from 'lucide-react';
import { makePoster } from '@/lib/poster-client';
import { api } from './ui';

type Missing = { id: string; name: string; path: string; src: string };
type Fail = Missing & { error: string };

export default function PostersPanel() {
  const [total, setTotal] = useState<number | null>(null);
  const [missing, setMissing] = useState<Missing[]>([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [runSize, setRunSize] = useState(0);
  const [made, setMade] = useState(0);
  const [fails, setFails] = useState<Fail[]>([]);
  const [slow, setSlow] = useState(false);
  const [err, setErr] = useState('');
  const stopRef = useRef(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const d = await api<{ total: number; missing: Missing[] }>('/api/admin/posters');
      setTotal(d.total);
      setMissing(d.missing);
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  /** Make thumbnails for a list. The careful way: one video at a time, waiting longer. */
  async function run(list: Missing[], careful: boolean) {
    if (!list.length) return;
    setRunning(true); setSlow(careful);
    setRunSize(list.length); setMade(0); setFails([]);
    stopRef.current = false;

    const queue = [...list];
    let i = 0;
    const worker = async () => {
      while (i < queue.length && !stopRef.current) {
        const m = queue[i++];
        try {
          await makePoster(m.src, m.path, careful ? 120_000 : 60_000);
          setMade(n => n + 1);
        } catch (e) {
          setFails(f => [...f, { ...m, error: (e as Error).message }]);
        }
      }
    };
    await Promise.all(careful ? [worker()] : [worker(), worker()]);
    setRunning(false);
    await refresh();
  }

  const done = made + fails.length;
  const pct = runSize ? Math.round((done / runSize) * 100) : 0;

  return (
    <>
      <div className="tools">
        <span className="muted">
          {loading ? 'Checking videos…' : total === null ? '' : `${total - missing.length} of ${total} videos have a thumbnail`}
        </span>
        <span style={{ marginLeft: 'auto' }} />
        {running ? (
          <button className="btn btn-ic" onClick={() => { stopRef.current = true; }}><Square size={13} /> Stop</button>
        ) : (
          <button className="btn btn-primary btn-ic" disabled={loading || !missing.length} onClick={() => void run(missing, false)}>
            <Film size={14} /> Make {missing.length || ''} thumbnail{missing.length === 1 ? '' : 's'}
          </button>
        )}
        <button className="btn" disabled={running || loading} onClick={() => void refresh()}>Refresh</button>
      </div>

      <p className="hint" style={{ background: '#1f6feb14', borderColor: '#1f6feb40', color: '#a5c8ff' }}>
        ImageKit won't make video thumbnails on this plan, so your browser makes them: it reads the start of each
        video and saves a frame as a small picture. New uploads get one automatically. Keep this tab open while it runs.
      </p>

      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}

      {(running || done > 0) && (
        <div className="progress">
          <div className="progress-bar"><i style={{ width: `${running ? Math.max(3, pct) : 100}%` }} /></div>
          <span className="muted">
            {slow ? 'Second try, one at a time · ' : ''}Made {made}{fails.length ? ` · ${fails.length} failed` : ''} of {runSize}
            {running ? ' — keep this open' : ''}
          </span>
        </div>
      )}

      {fails.length > 0 && !running && (
        <div className="gm-acts" style={{ justifyContent: 'flex-start' }}>
          <button className="btn btn-ic" onClick={() => void run(fails, true)}>
            <RotateCcw size={13} /> Try the {fails.length} failed one{fails.length === 1 ? '' : 's'} again — slower, one at a time
          </button>
        </div>
      )}

      {fails.length > 0 && (
        <div className="ucard" style={{ marginTop: 10 }}>
          <div className="uc-title">Couldn't make these</div>
          <div className="uc-rows">
            {fails.slice(0, 12).map((f, k) => (
              <div className="uc-row" key={k}><span>{f.name}</span><b style={{ fontWeight: 400, opacity: .7 }}>{f.error}</b></div>
            ))}
          </div>
          {fails.length > 12 && <span className="muted">+{fails.length - 12} more</span>}
        </div>
      )}

      {!loading && total !== null && missing.length === 0 && (
        <p className="okmsg">Every video has a thumbnail. 🎬</p>
      )}
    </>
  );
}