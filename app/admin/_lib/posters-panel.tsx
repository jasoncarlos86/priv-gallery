'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Film, Square, RotateCcw } from 'lucide-react';
import { blockedHosts, makePoster, type PosterError } from '@/lib/poster-client';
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
  const [ended, setEnded] = useState('');
  const [detour, setDetour] = useState(false);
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
    setRunSize(list.length); setMade(0); setFails([]); setEnded('');
    stopRef.current = false;

    const queue = [...list];
    let i = 0, sameNo = 0;
    const worker = async () => {
      while (i < queue.length && !stopRef.current) {
        const m = queue[i++];
        try {
          await makePoster(m.src, m.path, careful ? 120_000 : 60_000, m.id);
          setMade(n => n + 1); sameNo = 0;
        } catch (e) {
          const no = e as PosterError;
          setFails(f => [...f, { ...m, error: no.message }]);
          // the storage itself says no: asking for hundreds more would only cost time
          sameNo = no.all ? sameNo + 1 : 0;
          if (sameNo >= 4 && !stopRef.current) { stopRef.current = true; setEnded('Stopped early: the storage gives the same answer for every video.'); }
        }
      }
    };
    await Promise.all(careful ? [worker()] : [worker(), worker()]);
    setRunning(false);
    setDetour(blockedHosts().some(h => h.endsWith('.r2.cloudflarestorage.com')));
    await refresh();
  }

  // one line per reason, not one per video
  const reasons = [...fails.reduce((m, f) => m.set(f.error, [...(m.get(f.error) ?? []), f.name]), new Map<string, string[]>())].sort((a, b) => b[1].length - a[1].length);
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

      <p className="hint" style={{ background: 'var(--lens-soft)', color: 'var(--lens)' }}>
        Your browser makes the thumbnails: it reads the start of each
        video and saves a frame as a small picture. New uploads get one automatically. Keep this tab open while it runs.
      </p>

      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}

      {(running || done > 0) && (
        <div className="progress">
          <div className="progress-bar"><i style={{ width: `${running ? Math.max(3, pct) : 100}%` }} /></div>
          <span className="muted">
            {slow ? 'Second try, one at a time · ' : ''}Made {made}{fails.length ? ` · ${fails.length} failed` : ''} of {runSize}
            {running ? '. Keep this open' : ''}
          </span>
        </div>
      )}

      {ended && <p className="gm-err" role="status">{ended}</p>}
      {detour && !running && (
        <p className="hint">
          Your browser may not read videos straight from Cloudflare R2, so they went through the gallery instead. That works, only slower.
          To fix it, open Settings, Cloudflare R2 and add the CORS rule shown there.
        </p>
      )}

      {fails.length > 0 && !running && (
        <div className="gm-acts" style={{ justifyContent: 'flex-start' }}>
          <button className="btn btn-ic" onClick={() => void run(fails, true)}>
            <RotateCcw size={13} /> Try {fails.length === 1 ? 'it' : `these ${fails.length}`} again, slowly
          </button>
        </div>
      )}

      {fails.length > 0 && (
        <div className="ucard" style={{ marginTop: 10 }}>
          <div className="uc-title">Couldn't make these</div>
          <div className="uc-rows">
            {reasons.slice(0, 8).map(([why, names]) => (
              <div className="uc-row poster-why" key={why}>
                <b>{why}</b>
                <span className="muted">{names.length === 1 ? names[0] : `${names.length} videos: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ' and more' : ''}`}</span>
              </div>
            ))}
          </div>
          {reasons.length > 8 && <span className="muted">+{reasons.length - 8} more reasons</span>}
        </div>
      )}

      {!loading && total !== null && missing.length === 0 && (
        <p className="okmsg">Every video has a thumbnail. 🎬</p>
      )}
    </>
  );
}