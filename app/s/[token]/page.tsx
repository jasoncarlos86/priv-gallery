'use client';

import { useEffect, useState } from 'react';
import { Clock, FileImage, FileVideo, FileAudio, File } from 'lucide-react';
import { useParams } from 'next/navigation';

type State = 'loading' | 'ready' | 'mine' | 'used' | 'expired' | 'revoked' | 'missing' | 'open' | 'error';
type Opened = { url: string; media: string; name: string | null; expiresAt: string };

const wrap: React.CSSProperties = {
  minHeight: '100dvh', display: 'grid', placeItems: 'center', padding: 16,
  background: 'radial-gradient(ellipse at top, #26344d, #101216 60%)', color: '#eee', fontFamily: 'system-ui'
};
const card: React.CSSProperties = {
  width: 'min(420px, 100%)', padding: '36px 26px', borderRadius: 18, textAlign: 'center',
  background: '#191e27', border: '1px solid #ffffff1f', boxShadow: '0 20px 60px #000a'
};
const btn: React.CSSProperties = {
  marginTop: 16, padding: '12px 22px', borderRadius: 12, border: 0, background: '#a8baff',
  color: '#15203e', font: '600 15px system-ui', cursor: 'pointer'
};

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
      <main style={{ ...wrap, alignContent: 'center', gap: 12 }}>
        <div style={{ maxWidth: '100%', display: 'grid', placeItems: 'center' }}>
          {opened.media === 'image' && (
            <img src={opened.url} alt={opened.name || "Shared picture"} referrerPolicy="no-referrer" style={{ maxWidth: 'min(1100px, 100%)', maxHeight: '82dvh', borderRadius: 12 }} />
          )}
          {opened.media === 'video' && (
            <video
              src={opened.url} controls autoPlay playsInline
              style={{ maxWidth: 'min(1100px, 100%)', maxHeight: '82dvh', borderRadius: 12 }}
            />
          )}
          {opened.media === 'audio' && (
            <audio src={opened.url} controls autoPlay />
          )}
          {opened.media === 'other' && (
            <a rel="noreferrer" href={opened.url} style={{ color: '#8ab4f8' }}>Open the file</a>
          )}
        </div>
        <p style={{ margin: 0, fontSize: 13, color: '#999', textAlign: 'center' }}>
          {timeUp ? 'This link has expired.' : `This link stops working in ${left(opened.expiresAt, now)}`}
        </p>
      </main>
    );
  }

  return (
    <main style={wrap}>
      <div style={card}>
        {state === 'loading' && <p style={{ margin: 0, color: '#999' }}>Loading…</p>}

        {(state === 'ready' || state === 'mine') && (
          <>
            <MediaIcon size={44} color="#a8baff" strokeWidth={1.5} aria-hidden />
            <h1 style={{ fontSize: 20, margin: '12px 0 6px' }}>{what} was shared with you</h1>
            <p style={{ margin: 0, color: '#aaa', fontSize: 14 }}>
              {state === 'mine' ? 'You opened this already — you can look again until it expires.' : mode === 'open' ? 'Anyone with this link can view it until it expires.' : 'It can be opened once, on this device.'}
            </p>
            <button style={btn} onClick={() => void open()} disabled={busy}>{busy ? 'Opening…' : 'Tap to view'}</button>
            {expiresAt && <p style={{ margin: '14px 0 0', color: '#aab4c5', fontSize: 12 }}>Expires in {left(expiresAt, now)}</p>}
          </>
        )}

        {GONE[state] && (
          <>
            <Clock size={40} color="#a8baff" strokeWidth={1.5} aria-hidden />
            <h1 style={{ fontSize: 20, margin: '12px 0 6px' }}>{GONE[state].title}</h1>
            <p style={{ margin: 0, color: '#aaa', fontSize: 14 }}>{GONE[state].text}</p>
          </>
        )}
      </div>
    </main>
  );
}