'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Film, Square } from 'lucide-react';
import { makePoster } from '@/lib/poster-client';
import { api } from './ui';

type Missing = { id: string; name: string; path: string; src: string };

export default function PostersPanel() {
  const [total, setTotal] = useState<number | null>(null);
  const [missing, setMissing] = useState<Missing[]>([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [made, setMade] = useState(0);
  const [fails, setFails] = useState<{ name: string; error: string }[]>([]);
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

  async function run() {
    setRunning(true); setMade(0); setFails([]); stopRef.current = false;
    const queue = [...missing];
    let i = 0;
    const worker = async () => {
      while (i < queue.length && !stopRef.current) {
        const m = queue[i++];
        try {
          await makePoster(m.src, m.path);
          setMade(n => n + 1);
        } catch (e) {
          setFails(f => [...f, { name: m.name, error: (e as Error).message }]);
        }
      }
    };
    await Promise.all([worker(), worker()]);
    setRunning(false);
    await refresh();
  }

  const done = made + fails.length;
  const pct = missing.length ? Math.round((done / missing.length) * 100) : 0;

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
          <button className="btn btn-primary btn-ic" disabled={loading || !missing.length} onClick={() => void run()}>
            <Film size={14} /> Make {missing.length || ''} thumbnail{missing.length === 1 ? '' : 's'}
          </button>
        )}
        <button className="btn" disabled={running || loading} onClick={() => void refresh()}>Refresh</button>
      </div>

      <p className="hint" style={{ background: '#1f6feb14', borderColor: '#1f6feb40', color: '#a5c8ff' }}>
        ImageKit won't make video thumbnails on this plan, so your browser makes them: it reads a little of each
        video, takes a frame about 10% in, and saves it as a small picture. New uploads get one automatically.
        Keep this tab open while it runs.
      </p>

      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}

      {(running || done > 0) && (
        <div className="progress">
          <div className="progress-bar"><i style={{ width: `${running ? Math.max(3, pct) : 100}%` }} /></div>
          <span className="muted">
            Made {made}{fails.length ? ` · ${fails.length} failed` : ''} of {missing.length}
            {running ? ' — keep this open' : ''}
          </span>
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