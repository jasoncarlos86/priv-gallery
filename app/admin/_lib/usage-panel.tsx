'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, fmtBytes, USAGE_KEY, USAGE_EVERY_DAYS } from './ui';

type UsageResp = {
  dbBytes: number | null;
  dbLimitBytes: number;
  counts: { users: number; trash: number; reports: number; activity: number } | null;
  imagekit: Record<string, number> | null;
  imagekitError: string | null;
  period: { start: string; end: string };
};

const IK_LABEL: Record<string, string> = {
  bandwidthBytes: 'Bandwidth used',
  mediaLibraryStorageBytes: 'Media library storage',
  originalCacheStorageBytes: 'Original cache storage',
  videoProcessingUnitsCount: 'Video processing units',
  extensionUnitsCount: 'Extension units'
};

export default function UsagePanel() {
  const [data, setData] = useState<UsageResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [lastChecked, setLastChecked] = useState(0);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api<UsageResp>('/api/admin/usage'));
      setErr('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    try { setLastChecked(Number(localStorage.getItem(USAGE_KEY) || 0)); } catch {}
  }, [refresh]);

  function markChecked() {
    const t = Date.now();
    try { localStorage.setItem(USAGE_KEY, String(t)); } catch {}
    setLastChecked(t);
  }

  const dbPct = data?.dbBytes ? Math.min(100, (data.dbBytes / data.dbLimitBytes) * 100) : 0;
  const daysAgo = lastChecked ? Math.floor((Date.now() - lastChecked) / 86_400_000) : null;
  const overdue = daysAgo === null || daysAgo > USAGE_EVERY_DAYS;

  return (
    <>
      <div className="tools">
        <span className="muted">
          {daysAgo === null ? 'Dashboards never reviewed here'
            : `Dashboards last reviewed ${daysAgo === 0 ? 'today' : `${daysAgo} day${daysAgo === 1 ? '' : 's'} ago`}`}
        </span>
        <button className="btn" style={{ marginLeft: 'auto' }} onClick={() => void refresh()}>Refresh</button>
      </div>

      {overdue && (
        <p className="hint">
          All three services are on free plans. Once a month, open each dashboard below and check nothing is close to
          its limit — ImageKit bandwidth usually fills first if videos get watched a lot.
        </p>
      )}

      {err && <p className="gm-err" style={{ marginBottom: 12 }}>{err}</p>}
      {loading && !data && <p className="muted">Loading…</p>}

      {data && (
        <div className="ucards">
          <div className="ucard">
            <div className="uc-title">Database (Neon)</div>
            {data.dbBytes !== null ? (
              <>
                <div className="uc-big">{fmtBytes(data.dbBytes)}</div>
                <div className="progress-bar"><i style={{ width: `${Math.max(2, dbPct)}%` }} /></div>
                <div className="muted">{dbPct.toFixed(1)}% of the 1 GB free storage</div>
              </>
            ) : (
              <div className="muted">Not available</div>
            )}
            {data.counts && (
              <div className="uc-list">
                <span>{data.counts.users} users</span>
                <span>{data.counts.activity} log entries</span>
                <span>{data.counts.trash} in trash</span>
                <span>{data.counts.reports} open reports</span>
              </div>
            )}
          </div>

          <div className="ucard">
            <div className="uc-title">ImageKit · {data.period.start} → {data.period.end}</div>
            {data.imagekit && Object.keys(data.imagekit).length > 0 ? (
              <div className="uc-rows">
                {Object.entries(data.imagekit).map(([k, v]) => (
                  <div className="uc-row" key={k}>
                    <span>{IK_LABEL[k] || k}</span>
                    <b>{k.endsWith('Bytes') ? fmtBytes(v) : v.toLocaleString()}</b>
                  </div>
                ))}
              </div>
            ) : (
              <div className="muted">
                Couldn't read usage from ImageKit{data.imagekitError ? ` (${data.imagekitError})` : ''}. Check the dashboard instead.
              </div>
            )}
            <div className="muted" style={{ marginTop: 6 }}>Compare these with your plan's limits in the ImageKit dashboard.</div>
          </div>
        </div>
      )}

      <div className="ucard" style={{ marginTop: 10 }}>
        <div className="uc-title">Dashboards</div>
        <div className="uc-links">
          <a className="btn" href="https://imagekit.io/dashboard" target="_blank" rel="noopener noreferrer">ImageKit ↗</a>
          <a className="btn" href="https://console.neon.tech" target="_blank" rel="noopener noreferrer">Neon ↗</a>
          <a className="btn" href="https://vercel.com/dashboard" target="_blank" rel="noopener noreferrer">Vercel ↗</a>
          <button className="btn btn-primary" onClick={markChecked} style={{ marginLeft: 'auto' }}>✓ I checked them</button>
        </div>
      </div>
    </>
  );
}