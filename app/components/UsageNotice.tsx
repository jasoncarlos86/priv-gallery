'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Gauge } from 'lucide-react';

export type UsageNews = { key: string; level: number; text: string; at: string; seen: boolean };

/** Admins, on every page: a free plan is getting full. Stays until it is read, also after closing the browser. */
export default function UsageNotice({ news }: { news: UsageNews[] }) {
  const [closed, setClosed] = useState('');
  const fresh = news.filter(n => !n.seen), id = fresh.map(n => `${n.key}${n.level}`).join();
  if (!fresh.length || closed === id) return null;
  const seen = () => {
    setClosed(id);
    void fetch('/api/admin/usage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'seen' }), keepalive: true }).catch(() => {});
  };
  return (
    <section className={`usage-notice l${fresh[0].level}`} role="status" aria-label="Free plan limits">
      <Gauge size={22} aria-hidden />
      <div>
        <b>{fresh[0].level === 3 ? 'A free limit is reached' : fresh[0].level === 2 ? 'A free limit is close' : 'Keep an eye on your free limits'}</b>
        <p>{fresh[0].text}</p>
        {fresh.length > 1 && <p>And {fresh.length - 1} more.</p>}
        <div>
          <Link className="btn btn-primary" href="/admin/settings?tab=system&sub=usage" onClick={seen}>See usage</Link>
          <button type="button" className="btn" onClick={seen}>OK</button>
        </div>
      </div>
    </section>
  );
}
