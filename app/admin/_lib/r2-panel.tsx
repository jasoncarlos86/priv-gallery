'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRightLeft, CircleCheck, CircleX, Copy, PlugZap } from 'lucide-react';
import { api, copyText } from './ui';
import R2Bring from './r2-bring';

type Sum = { files: number; bytes: number };
type Which = 'videos' | 'big' | 'all';
type Status = { on: false; problems: string[] | null } | {
  on: true; bucket: string; mode: 'auto' | 'r2'; waiting: Sum;
  r2: Sum & { limit: number }; imagekit: { used: number | null; limit: number; error: string | null }; can: Record<Which, Sum>;
};
type Step = { moved: number; left: number; failed: { name: string; error: string }[]; stop: string };
/** In the units storage is sold in: 1 GB is 1000 MB. */
const fmtBytes = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${b && b < 1e6 ? '<1' : Math.round(b / 1e6)} MB`);
const files = (n: number) => `${n} file${n === 1 ? '' : 's'}`;

function Bar({ label, used, limit, note }: { label: string; used: number | null; limit: number; note: string }) {
  const part = used === null ? 0 : Math.min(1, used / limit);
  return (
    <div className="r2-bar">
      <div><b>{label}</b><span className="muted">{used === null ? 'unknown' : `${fmtBytes(used)} of ${fmtBytes(limit)}`}</span></div>
      <progress max={1} value={part} aria-label={`${label}: ${Math.round(part * 100)}% full`} />
      <small className="muted">{note}</small>
    </div>
  );
}

/** Admin: Cloudflare R2, the second storage. */
export default function R2Panel() {
  const [s, setS] = useState<Status | null>(null);
  const [err, setErr] = useState('');
  const [check, setCheck] = useState<{ ok: boolean; text: string } | 'busy' | null>(null);
  const [what, setWhat] = useState<Which>('videos');
  const [run, setRun] = useState<{ done: number; total: number } | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  const [origin, setOrigin] = useState('https://your-gallery.vercel.app');
  const alive = useRef(true), busy = useRef(false);

  const load = useCallback(async () => {
    try { setS(await api<Status>('/api/admin/r2')); } catch (e) { setErr((e as Error).message); }
  }, []);
  useEffect(() => { alive.current = true; setOrigin(window.location.origin); void load(); return () => { alive.current = false; }; }, [load]);

  const post = <T,>(body: unknown) => api<T>('/api/admin/r2', { method: 'POST', body: JSON.stringify(body) });
  const cors = JSON.stringify([{ AllowedOrigins: [origin], AllowedMethods: ['GET', 'HEAD', 'PUT'], AllowedHeaders: ['content-type', 'if-none-match'], ExposeHeaders: ['ETag'], MaxAgeSeconds: 3600 }], null, 2);

  async function test() {
    setCheck('busy');
    try {
      const t = await post<{ name: string; put: { url: string; headers: Record<string, string> }; get: string }>({ op: 'check' });
      try {
        const up = await fetch(t.put.url, { method: 'PUT', headers: t.put.headers, body: 'priv gallery' });
        if (!up.ok) throw new Error(`Cloudflare answered ${up.status}`);
        if (await (await fetch(t.get)).text() !== 'priv gallery') throw new Error('it gave back something else');
      } catch (e) {
        const net = e instanceof TypeError;
        setCheck({ ok: false, text: net ? 'The keys work, but your browser may not upload yet. Add the CORS rule below to the bucket, wait a minute and check again.' : `The keys work, but uploading from the browser failed: ${(e as Error).message}.` });
        return;
      } finally { void post({ op: 'checked', name: t.name }).catch(() => {}); }
      setCheck({ ok: true, text: 'Everything works: keys, bucket and uploads from the browser.' });
    } catch (e) { setCheck({ ok: false, text: (e as Error).message }); }
  }

  async function move() {
    if (!s?.on || busy.current) return;
    busy.current = true; setErr(''); setProblems([]);
    let done = 0;
    setRun({ done: 0, total: s.can[what].files });
    try {
      while (alive.current) {
        const d = await post<Step>({ op: 'move', what });
        done += d.moved;
        setRun({ done, total: done + d.left });
        setProblems([...new Set(d.failed.map(f => `${f.name}: ${f.error}`))]);
        if (d.stop) throw new Error(d.stop);
        if (!d.left || !d.moved) break;
      }
    } catch (e) { setErr((e as Error).message); }
    busy.current = false;
    if (alive.current) { setRun(null); void load(); }
  }

  const rule = (
    <details className="r2-cors" open={check !== null && check !== 'busy' && !check.ok}>
      <summary>CORS rule for the bucket</summary>
      <p className="muted">In Cloudflare: R2, your bucket, Settings, CORS Policy, Add. Paste this and save.</p>
      <pre>{cors}</pre>
      <button className="btn" onClick={() => void copyText(cors).then(() => setCopied(true))}><Copy size={16} /> {copied ? 'Copied' : 'Copy'}</button>
    </details>
  );

  if (!s) return err ? <p role="alert" className="gm-err">{err}</p> : <p className="muted">Looking at both storages…</p>;
  if (!s.on) return (
    <div className="r2">
      <p className="muted">Cloudflare R2 is the second storage. Videos are only kept there, never in ImageKit, so until R2 is set up no video can be uploaded. Other files go to R2 when ImageKit is full or they are too big for it.</p>
      {s.problems?.map(p => <p key={p} className="gm-err">{p}</p>)}
      <p>Add these in Vercel (Settings, Environment Variables), then redeploy:</p>
      <pre>{'R2_ACCOUNT_ID=\nR2_BUCKET=\nR2_ACCESS_KEY_ID=\nR2_SECRET_ACCESS_KEY=\nCLOUDFLARE_ANALYTICS_TOKEN='}</pre>
      {rule}
    </div>
  );

  return (
    <div className="r2">
      <Bar label="ImageKit" used={s.imagekit.used} limit={s.imagekit.limit} note={s.imagekit.error ? `ImageKit did not say how full it is (${s.imagekit.error}). If it refuses a file, R2 takes it.` : 'At 95% full, or 85% of the month’s bandwidth, new files go to R2. At 80% full the biggest files move over at night.'} />
      <Bar label={`Cloudflare R2 (${s.bucket})`} used={s.r2.bytes} limit={s.r2.limit} note={`${files(s.r2.files)}. New files stop at 95%.`} />

      <div className="r2-row">
        <button className="btn" disabled={check === 'busy'} onClick={() => void test()}><PlugZap size={16} /> {check === 'busy' ? 'Checking…' : 'Check the connection'}</button>
        {check && check !== 'busy' && <span role="status" className={check.ok ? 'r2-ok' : 'gm-err'}>{check.ok ? <CircleCheck size={18} /> : <CircleX size={18} />} {check.text}</span>}
      </div>
      {rule}

      <h3>New files</h3>
      <p className="muted">Videos always go to R2, never to ImageKit. When R2 has no room or is paused, a video is refused and says why.{s.can.videos.files > 0 && ` Still in ImageKit from before: ${s.can.videos.files} video${s.can.videos.files === 1 ? '' : 's'}. You can move them below.`}</p>
      <label className="r2-pick"><input type="radio" name="r2mode" checked={s.mode === 'auto'} onChange={() => void post({ op: 'mode', mode: 'auto' }).then(load, e => setErr((e as Error).message))} /> <span><b>Pictures to ImageKit first, R2 when needed</b><small className="muted">Recommended</small></span></label>
      <label className="r2-pick"><input type="radio" name="r2mode" checked={s.mode === 'r2'} onChange={() => void post({ op: 'mode', mode: 'r2' }).then(load, e => setErr((e as Error).message))} /> <span><b>Always R2</b><small className="muted">As if ImageKit were full. Good for showing how it takes over</small></span></label>

      <h3>Move files to R2</h3>
      <p className="muted">They keep their boards, likes, tags, comments and locks. The original leaves ImageKit in the nights after, once older links have run out.{s.waiting.files > 0 && ` Waiting now: ${files(s.waiting.files)}, ${fmtBytes(s.waiting.bytes)}.`}</p>
      {run ? (
        <div role="status" aria-live="polite">
          <progress max={Math.max(1, run.total)} value={run.done} aria-label="Files moved" />
          <p><b>{run.done} of {files(run.total)} moved.</b> Keep this page open. If it closes, press the button again and it carries on.</p>
        </div>
      ) : (
        <div className="r2-row">
          <select aria-label="Which files" value={what} onChange={e => setWhat(e.target.value as Which)}>
            <option value="videos">Videos ({files(s.can.videos.files)}, {fmtBytes(s.can.videos.bytes)})</option>
            <option value="big">Over 10 MB ({files(s.can.big.files)}, {fmtBytes(s.can.big.bytes)})</option>
            <option value="all">Everything ({files(s.can.all.files)}, {fmtBytes(s.can.all.bytes)})</option>
          </select>
          <button className="btn btn-primary" disabled={!s.can[what].files} onClick={() => void move()}><ArrowRightLeft size={16} /> Move to R2</button>
        </div>
      )}
      {err && <p role="alert" className="gm-err">{err}</p>}
      {problems.map(p => <p key={p} className="gm-err">{p}</p>)}
      {s.can.all.files > 0 && <R2Bring left={s.can.all.files} onDone={() => void load()} />}
    </div>
  );
}
