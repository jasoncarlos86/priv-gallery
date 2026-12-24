'use client';

import { useEffect, useState } from 'react';
import { Clock, FileImage, FileVideo, FileAudio, File } from 'lucide-react';
import { useParams } from 'next/navigation';
import Mark from '../../components/Mark';
import ThemeSwitch from '../../components/ThemeSwitch';
import './share.css';

type State = 'loading' | 'ready' | 'mine' | 'used' | 'expired' | 'revoked' | 'missing' | 'open' | 'error';
type Opened = { url: string; media: string; name: string | null; expiresAt: string };

const GONE: Record<string, { title: string; text: string }> = {
  used: { title: 'This link has already been used', text: 'It could only be opened once.' },
  expired: { title: 'This link has expired', text: 'Shared links only work for 10 minutes.' },
  revoked: { title: 'This link was switched off', text: 'The link has been revoked or the file is no longer available to share.' },
  missing: { title: 'Link not found', text: 'Check that you copied the whole link.' },
  error: { title: 'Something went wrong', text: 'Please try again in a moment.' }
};

function left(iso: string, now: number) {
  const s = Math.max(0, Math.floor((new Date(iso).getTime() - now) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export default function SharedPage() {
  const { token } = useParams<{ token: string }>();
  const [state, setState] = useState<State>('loading');
  const [media, setMedia] = useState('');
  const [expiresAt, setExpiresAt] = useState('');
  const [opened, setOpened] = useState<Opened | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [mode, setMode] = useState<'once' | 'open'>('once');

  useEffect(() => {
    fetch(`/api/share/${encodeURIComponent(token)}`, { cache: 'no-store' })
      .then(r => r.json())
      .then((d: { state: State; media?: string; mode?: 'once' | 'open'; expiresAt?: string }) => {
        setState(d.state);
        setMedia(d.media || '');
        setMode(d.mode || 'once');
        setExpiresAt(d.expiresAt || '');
      })
      .catch(() => setState('error'));
  }, [token]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const timeUp = !!expiresAt && new Date(expiresAt).getTime() <= now;
  // Remove all media when the share expires.
  useEffect(() => {
    if (!timeUp) return;
    if (state === 'open' || state === 'ready' || state === 'mine') {
      setOpened(null);
      setState('expired');
    }
  }, [timeUp, state]);

  useEffect(() => {
    if (state !== 'open') return;
    let active = true;
    const check = async () => {
      try {
        const r = await fetch(`/api/share/${encodeURIComponent(token)}`, { cache: 'no-store' });
        const d = await r.json();
        if (active && ['revoked', 'expired', 'missing', 'used'].includes(d.state)) {
          setOpened(null);
          setState(d.state);
        }
      } catch { /* the local expiry timer still applies */ }
    };
    const timer = setInterval(() => void check(), 30_000);
    return () => { active = false; clearInterval(timer); };
  }, [token, state]);

  async function open() {
    setBusy(true);
    try {
      const r = await fetch(`/api/share/${encodeURIComponent(token)}`, { method: 'POST' });
      const d = await r.json();
      if (d.state === 'open') { setOpened(d); setExpiresAt(d.expiresAt); setState('open'); }
      else setState(d.state || 'error');
    } catch {
      setState('error');
    } finally {
      setBusy(false);
    }
  }

  const what = media === 'video' ? 'A video' : media === 'audio' ? 'A recording' : media === 'image' ? 'A picture' : 'A file';
  const MediaIcon = media === 'video' ? FileVideo : media === 'audio' ? FileAudio : media === 'image' ? FileImage : File;

  if (state === 'open' && opened) {
    return (
      <main className="shared open">
        <div className="shared-media">
          {opened.media === 'image' && (
            <img src={opened.url} alt={opened.name || "Shared picture"} referrerPolicy="no-referrer" />
          )}
          {opened.media === 'video' && (
            <video
              src={opened.url} controls autoPlay playsInline
             
            />
          )}
          {opened.media === 'audio' && (
            <audio src={opened.url} controls autoPlay />
          )}
          {opened.media === 'other' && (
            <a rel="noreferrer" href={opened.url} className="btn">Open the file</a>
          )}
        </div>
        <p className="shared-time"><Clock size={17} aria-hidden /> 
          {timeUp ? 'This link has expired.' : `This link stops working in ${left(opened.expiresAt, now)}`}
        </p>
      </main>
    );
  }

  return (
    <main className="shared">
      <div className="shared-theme"><ThemeSwitch /></div>
      <div className="shared-card">
        <Mark size={40} />
        {state === 'loading' && <p>Loading…</p>}

        {(state === 'ready' || state === 'mine') && (
          <>
            <span className="shared-ico"><MediaIcon size={34} aria-hidden /></span>
            <h1>{what} was shared with you</h1>
            <p>
              {state === 'mine' ? 'You opened this already — you can look again until it expires.' : mode === 'open' ? 'Anyone with this link can view it until it expires.' : 'It can be opened once, on this device.'}
            </p>
            <button className="btn btn-primary" onClick={() => void open()} disabled={busy}>{busy ? 'Opening…' : 'Open it'}</button>
            {expiresAt && <p className="shared-time"><Clock size={16} aria-hidden /> Expires in {left(expiresAt, now)}</p>}
          </>
        )}

        {GONE[state] && (
          <>
            <span className="shared-ico gone"><Clock size={34} aria-hidden /></span>
            <h1>{GONE[state].title}</h1>
            <p>{GONE[state].text}</p>
          </>
        )}
      </div>
    </main>
  );
}