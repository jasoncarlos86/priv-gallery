'use client';

import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import './accounts.css';

type Account = { id: number; name: string; endpoint: string; base: string; files: number | null; bytes: number | null; error: string | null };
const size = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(0.1, b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB`);

/** Admin: friends' ImageKit accounts, as set in Vercel, and whether each one works. */
export default function Accounts() {
  const [list, setList] = useState<Account[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(async (fresh: boolean) => {
    setBusy(true); setErr('');
    try {
      if (fresh) await fetch('/api/storage', { method: 'POST' });
      const r = await fetch('/api/storage', { cache: 'no-store' });
      if (!r.ok) throw new Error(`Could not load the accounts (${r.status})`);
      setList((await r.json() as { accounts: Account[] }).accounts);
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { void load(false); }, [load]);

  return (
    <div className="accts">
      <p className="muted">Each friend’s ImageKit account appears in the gallery as a board called @name. Nothing is copied, and nothing in their account is ever changed. You can put their files on other boards here: only the gallery’s database remembers that.</p>
      {list === null && !err && <p className="muted">Checking the accounts…</p>}
      {list?.map(a => (
        <div className="acct" key={a.id}>
          <div>
            <b>@{a.name}</b> <span className={`pill${a.error ? '' : ' pill-active'}`}>{a.error ? 'Needs a look' : 'Working'}</span>
            <small className="muted">Number {a.id}{a.files !== null && ` · ${a.files} files · ${size(a.bytes ?? 0)}`}{a.base && ` · only ${a.base}`}</small>
            {a.error && <small className="gm-err">{a.error}</small>}
          </div>
        </div>
      ))}
      {err && <p role="alert" className="gm-err">{err}</p>}
      <div className="accts-acts"><button className="btn" disabled={busy} onClick={() => void load(true)}><RefreshCw size={16} /> {busy ? 'Checking…' : 'Look for new files'}</button></div>
      <div className="hint">
        <b>To add a friend</b>, add these in Vercel (Settings, Environment Variables), then redeploy. The next friend gets _3, then _4, up to _50.
        <pre>{`IMAGEKIT_NAME_2=ali\nIMAGEKIT_URL_ENDPOINT_2=https://ik.imagekit.io/ali_id\nIMAGEKIT_PRIVATE_KEY_2=private_...`}</pre>
        Keep each friend’s number: likes, tags and boards belong to it. Add <code>IMAGEKIT_FOLDER_2=/Folder</code> to show only one of their folders.
      </div>
    </div>
  );
}
