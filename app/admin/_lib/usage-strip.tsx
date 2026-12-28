'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { levelOf, part, type Account } from '@/lib/guard-rules';
import { api } from './ui';

/** Dashboard: one line per storage account, with its fullest number. */
export default function UsageStrip() {
  const [list, setList] = useState<Account[]>([]);
  useEffect(() => { void api<{ accounts: Account[] }>('/api/admin/usage').then(d => setList(d.accounts)).catch(() => {}); }, []);
  if (!list.length) return null;
  return (
    <Link href="/admin/settings?tab=system&sub=usage" className="usage-strip" aria-label="Storage accounts and free limits">
      {list.map(a => {
        const known = a.meters.filter(m => m.used !== null), top = known.sort((x, y) => part(y) - part(x))[0], p = top ? part(top) : 0;
        return (
          <span key={a.id} className={`limit l${levelOf(p)}`}>
            <span><b>{a.name}</b><span>{top ? `${Math.round(p * 100)}%` : '?'}</span></span>
            <span className="limit-bar"><i style={{ width: `${Math.min(100, p * 100)}%` }} /></span>
            <small>{top ? top.label : 'Could not read it'}</small>
          </span>
        );
      })}
    </Link>
  );
}
