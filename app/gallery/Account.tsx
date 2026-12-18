'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { KeyRound, X } from 'lucide-react';
import type { Me } from './types';
import { SecurityFields, emptyQA, qaItems, qaProblem, type QAState } from './SecurityFields';
import './account.css';

type Acc = {
  role: 'user' | 'admin';
  username: string;
  passwordSetAt?: string | null;
  sqSetAt?: string | null;
  welcomeSeen?: boolean;
  showNag?: boolean;
};

const COLS = 8;

async function post(body: Record<string, unknown>) {
  const r = await fetch('/api/account', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as { error?: string }).error || `Could not save (${r.status})`);
  return d;
}

/** The reminder strip, and the welcome on a person's very first visit. Users only. */
export default function Account({ me }: { me: Me }) {
  const [acc, setAcc] = useState<Acc | null>(null);
  const [nagOpen, setNagOpen] = useState(true);
  const [welcome, setWelcome] = useState(false);

  useEffect(() => {
    if (me.role !== 'user') return;
    fetch('/api/account', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((d: Acc | null) => {
        if (!d || d.role !== 'user') return;
        setAcc(d);
        if (!d.welcomeSeen) setWelcome(true);
      })
      .catch(() => {});
  }, [me.role, me.username]);

  const closeNag = () => {
    setNagOpen(false);
    post({ op: 'nag_close' }).catch(() => {});
  };

  const closeWelcome = useCallback((setUp: { sq: boolean }) => {
    setWelcome(false);
    post({ op: 'welcome_seen' }).catch(() => {});
    if (setUp.sq) setAcc(a => (a ? { ...a, sqSetAt: new Date().toISOString(), showNag: false } : a));
  }, []);

  if (!acc) return null;

  return (
    <>
      {acc.showNag && !acc.sqSetAt && nagOpen && !welcome && (
        <div className="acct-nag" role="status">
          <KeyRound size={16} />
          <span className="grow">
            Set your security questions so you can reset your password yourself if you ever forget it.
          </span>
          <Link className="btn" href="/gallery/profile">Set up</Link>
          <button className="x" onClick={closeNag} aria-label="Remind me later"><X size={15} /></button>
        </div>
      )}
      {welcome && <Welcome username={acc.username} onClose={closeWelcome} />}
    </>
  );
}

/* ---------- first visit ---------- */

function Collage() {
  const [photos, setPhotos] = useState<string[]>([]);

  useEffect(() => {
    fetch('/api/account?photos=1')
      .then(r => (r.ok ? r.json() : { photos: [] }))
      .then((d: { photos?: string[] }) => setPhotos(d.photos ?? []))
      .catch(() => {});
  }, []);

  const cols = useMemo(() => {
    if (!photos.length) return [];
    // enough pictures that every column is taller than the window, even with few photos
    let pool = photos;
    while (pool.length < COLS * 8) pool = [...pool, ...photos];
    const out: string[][] = Array.from({ length: COLS }, () => []);
    pool.forEach((p, i) => out[i % COLS].push(p));
    return out;
  }, [photos]);

  return (
    <div className="wl-cols" aria-hidden>
      {cols.map((list, i) => (
        <div
          key={i}
          className={`wl-col${i % 2 === 0 ? ' down' : ''}`}
          style={{ animationDuration: `${38 + (i % 4) * 6 + Math.floor(i / 4) * 4}s` }}
        >
          {/* twice in a row, so the loop is seamless */}
          {[...list, ...list].map((src, j) => <img key={j} src={src} alt="" draggable={false} loading="lazy" />)}
        </div>
      ))}
    </div>
  );
}

function Welcome({ username, onClose }: { username: string; onClose: (s: { sq: boolean }) => void }) {
  const [step, setStep] = useState<'hello' | 'setup' | 'done'>('hello');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [withQs, setWithQs] = useState(true);
  const [qa, setQa] = useState<QAState>(emptyQA());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [savedQs, setSavedQs] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    if (pw.length < 8) return setErr('Use at least 8 characters for your password');
    if (pw !== pw2) return setErr('The two passwords are different');
    if (withQs) {
      const p = qaProblem(qa);
      if (p) return setErr(p);
    }
    setBusy(true);
    try {
      // questions first: before a password of your own is set, being signed in is enough
      if (withQs) { await post({ op: 'questions', items: qaItems(qa) }); setSavedQs(true); }
      await post({ op: 'password', next: pw });
      setStep('done');
    } catch (x) {
      setErr((x as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="wl" role="dialog" aria-modal="true" aria-label="Welcome">
      <div className="wl-box">
        <Collage />
        <div className="wl-shade" />
        <div className="wl-card">
          {step === 'hello' && (
            <>
              <h2>Welcome, {username} 👋</h2>
              <p>
                This is your private gallery. Before you start: the password you were given was chosen for you.
                Would you like to set your own? You can also pick three security questions, so you can reset your
                password yourself if you ever forget it.
              </p>
              <div className="wl-acts">
                <button className="btn" onClick={() => onClose({ sq: false })}>Maybe later</button>
                <button className="btn btn-primary" onClick={() => setStep('setup')} autoFocus>Set my password</button>
              </div>
            </>
          )}

          {step === 'setup' && (
            <form onSubmit={save}>
              <h2>Your own password</h2>
              <div className="field">
                <label>New password</label>
                <input type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password" autoFocus disabled={busy} />
              </div>
              <div className="field">
                <label>Type it again</label>
                <input type="password" value={pw2} onChange={e => setPw2(e.target.value)} autoComplete="new-password" disabled={busy} />
              </div>

              <label className="wl-check">
                <input type="checkbox" checked={withQs} onChange={e => setWithQs(e.target.checked)} disabled={busy} />
                Also set security questions (recommended)
              </label>
              {withQs && <SecurityFields value={qa} onChange={setQa} disabled={busy} />}

              {err && <p className="gm-err" style={{ marginTop: 10 }}>{err}</p>}
              <div className="wl-acts">
                <button type="button" className="btn" onClick={() => onClose({ sq: false })} disabled={busy}>Skip for now</button>
                <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
              </div>
            </form>
          )}

          {step === 'done' && (
            <>
              <h2>All set ✓</h2>
              <p>
                Your password is saved{savedQs ? ', and so are your security questions' : ''}.
                You can change them any time — tap your name at the top of the gallery.
              </p>
              <div className="wl-acts">
                <button className="btn btn-primary" onClick={() => onClose({ sq: savedQs })} autoFocus>Start exploring</button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}