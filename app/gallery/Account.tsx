'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { KeyRound, X, Hourglass } from 'lucide-react';
import type { Me } from './types';
import { SecurityFields, emptyQA, qaItems, qaProblem, type QAState } from './SecurityFields';
import './account.css';

type Acc = {
  role: 'user' | 'admin';
  username: string;
  pending?: boolean;
  signups?: boolean;
  passwordSetAt?: string | null;
  sqSetAt?: string | null;
  welcomeSeen?: boolean;
  showNag?: boolean;
  justApproved?: boolean;
};

const COLS = 8;
const POLL_MS = 20_000;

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

const loadAcc = () =>
  fetch('/api/account', { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : null))
    .then((d: Acc | null) => (d && d.role === 'user' ? d : null))
    .catch(() => null);

/** Strips at the top, the first-visit welcome, and "you're approved". Users only. */
export default function Account({ me }: { me: Me }) {
  const [acc, setAcc] = useState<Acc | null>(null);
  const [nagOpen, setNagOpen] = useState(true);
  const [welcome, setWelcome] = useState(false);
  const [approved, setApproved] = useState(false);

  useEffect(() => {
    if (me.role !== 'user') return;
    void loadAcc().then(d => {
      if (!d) return;
      setAcc(d);
      if (d.justApproved) setApproved(true);
      else if (!d.welcomeSeen) setWelcome(true);
    });
  }, [me.role, me.username]);

  // while waiting for approval, check now and then — the moment it comes, open everything up
  useEffect(() => {
    if (!acc?.pending) return;
    const t = setInterval(() => {
      if (document.hidden) return;
      void loadAcc().then(d => {
        if (!d || d.pending) return;
        setAcc(d);
        if (d.justApproved) setApproved(true);
        window.dispatchEvent(new Event('gallery:access'));
      });
    }, POLL_MS);
    return () => clearInterval(t);
  }, [acc?.pending]);

  const closeNag = () => {
    setNagOpen(false);
    post({ op: 'nag_close' }).catch(() => {});
  };

  const closeWelcome = useCallback((setUp: { sq: boolean }) => {
    setWelcome(false);
    post({ op: 'welcome_seen' }).catch(() => {});
    if (setUp.sq) setAcc(a => (a ? { ...a, sqSetAt: new Date().toISOString(), showNag: false } : a));
  }, []);

  const closeApproved = () => {
    setApproved(false);
    post({ op: 'approved_seen' }).catch(() => {});
    if (acc && !acc.welcomeSeen) setWelcome(true);
  };

  if (!acc) return null;

  return (
    <>
      {acc.pending && (
        <div className="acct-nag info" role="status">
          <Hourglass size={16} />
          <span className="grow">
            Your account is waiting for the admin’s approval. Until then you can look around a few folders.
          </span>
        </div>
      )}
      {!acc.pending && acc.signups && acc.showNag && !acc.sqSetAt && nagOpen && !welcome && !approved && (
        <div className="acct-nag" role="status">
          <KeyRound size={16} />
          <span className="grow">
            Set your security questions so you can reset your password yourself if you ever forget it.
          </span>
          <Link className="btn" href="/gallery/profile">Set up</Link>
          <button className="x" onClick={closeNag} aria-label="Remind me later"><X size={15} /></button>
        </div>
      )}
      {approved && <Approved username={acc.username} onClose={closeApproved} />}
      {welcome && !approved && (
        <Welcome
          username={acc.username}
          withQuestions={!!acc.signups}
          ownPassword={!!acc.passwordSetAt}
          onClose={closeWelcome}
        />
      )}
    </>
  );
}

/* ---------- the moving pictures ---------- */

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
          {[...list, ...list].map((src, j) => <img key={j} src={src} alt="" draggable={false} loading="lazy" />)}
        </div>
      ))}
    </div>
  );
}

/* ---------- approved ---------- */

function Approved({ username, onClose }: { username: string; onClose: () => void }) {
  return (
    <div className="wl" role="dialog" aria-modal="true" aria-label="Your account was approved">
      <div className="wl-box">
        <Collage />
        <div className="wl-shade" />
        <div className="wl-card" style={{ textAlign: 'center' }}>
          <div style={{ fontSize: 46, lineHeight: 1, marginBottom: 10 }}>🎉</div>
          <h2>You’re in, {username}!</h2>
          <p>
            The admin approved your account. The folders shared with you are open now — have a look around.
          </p>
          <p style={{ fontSize: 14 }}>
            A folder with a lock still needs its own code.
          </p>
          <div className="wl-acts" style={{ justifyContent: 'center' }}>
            <button className="btn btn-primary" onClick={onClose} autoFocus>Let’s go</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------- first visit ---------- */

function Welcome({ username, withQuestions, ownPassword, onClose }: {
  username: string;
  withQuestions: boolean;
  /** People who signed up chose their password already. */
  ownPassword: boolean;
  onClose: (s: { sq: boolean }) => void;
}) {
  const [step, setStep] = useState<'hello' | 'setup' | 'done'>('hello');
  const [current, setCurrent] = useState('');
  /** Set once the server says too long has passed since signing in. */
  const [askCurrent, setAskCurrent] = useState(false);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [withQs, setWithQs] = useState(withQuestions);
  const [qa, setQa] = useState<QAState>(emptyQA());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [savedQs, setSavedQs] = useState(false);

  const nothingToSet = ownPassword && !withQuestions;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    if (!ownPassword) {
      if (pw.length < 8) return setErr('Use at least 8 characters for your password');
      if (pw !== pw2) return setErr('The two passwords are different');
    }
    if (withQs) {
      const p = qaProblem(qa);
      if (p) return setErr(p);
    }
    setBusy(true);
    try {
      if (withQs) { await post({ op: 'questions', items: qaItems(qa), current }); setSavedQs(true); }
      if (!ownPassword) await post({ op: 'password', next: pw, current });
      setStep('done');
    } catch (x) {
      const m = (x as Error).message;
      if (/current password/i.test(m)) setAskCurrent(true);
      setErr(m);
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
              <h2>Welcome, {username}</h2>
              <p>
                This is your private gallery.
                {ownPassword
                  ? withQuestions && ' You can pick three security questions now, so you can reset your password yourself if you ever forget it.'
                  : ` The password you were given was chosen for you. Would you like to set your own?${withQuestions ? ' You can also pick three security questions, so you can reset it yourself if you ever forget it.' : ''}`}
              </p>
              <div className="wl-acts">
                {nothingToSet ? (
                  <button className="btn btn-primary" onClick={() => onClose({ sq: false })} autoFocus>Start exploring</button>
                ) : (
                  <>
                    <button className="btn" onClick={() => onClose({ sq: false })}>Maybe later</button>
                    <button className="btn btn-primary" onClick={() => setStep('setup')} autoFocus>
                      {ownPassword ? 'Set my questions' : 'Set my password'}
                    </button>
                  </>
                )}
              </div>
            </>
          )}

          {step === 'setup' && (
            <form onSubmit={save}>
              {!ownPassword && (
                <>
                  <h2>Your own password</h2>
                  <div className="field">
                    <label>New password</label>
                    <input type="password" value={pw} onChange={e => setPw(e.target.value)} autoComplete="new-password" autoFocus disabled={busy} />
                  </div>
                  <div className="field">
                    <label>Type it again</label>
                    <input type="password" value={pw2} onChange={e => setPw2(e.target.value)} autoComplete="new-password" disabled={busy} />
                  </div>
                </>
              )}

              {withQuestions && (
                <>
                  {ownPassword ? <h2>Security questions</h2> : (
                    <label className="wl-check">
                      <input type="checkbox" checked={withQs} onChange={e => setWithQs(e.target.checked)} disabled={busy} />
                      Also set security questions (recommended)
                    </label>
                  )}
                  {withQs && <SecurityFields value={qa} onChange={setQa} disabled={busy} />}
                </>
              )}

              {askCurrent && (
                <label className="field">
                  <span>The password you signed in with</span>
                  <input type="password" value={current} onChange={e => setCurrent(e.target.value)} autoComplete="current-password" autoFocus disabled={busy} />
                </label>
              )}
              {err && <p role="alert" className="gm-err" style={{ marginTop: 10 }}>{err}</p>}
              <div className="wl-acts">
                <button type="button" className="btn" onClick={() => onClose({ sq: false })} disabled={busy}>Skip for now</button>
                <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
              </div>
            </form>
          )}

          {step === 'done' && (
            <>
              <h2>All set</h2>
              <p>
                {ownPassword ? 'Your security questions are saved.' : `Your password is saved${savedQs ? ', and so are your security questions' : ''}.`}
                {' '}You can change them any time from your account page.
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