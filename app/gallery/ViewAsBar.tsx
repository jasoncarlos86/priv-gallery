'use client';

import { useEffect, useState } from 'react';
import { Eye, X } from 'lucide-react';

/** Admin: the gallery exactly as someone else gets it. */
export default function ViewAsBar({ who, onWho, onClose }: { who: string; onWho: (w: string) => void; onClose: () => void }) {
  const [users, setUsers] = useState<string[]>([]);
  useEffect(() => {
    fetch('/api/admin/users').then(r => (r.ok ? r.json() : null))
      .then((d: { users?: { username: string; status: string }[] } | null) => setUsers((d?.users ?? []).filter(u => u.status === 'active').map(u => u.username).sort()))
      .catch(() => {});
  }, []);
  return (
    <div className="viewas" role="status">
      <Eye size={20} aria-hidden />
      <label>You see what they see: <select value={who} onChange={e => onWho(e.target.value)}>
        <option value="*">Someone without a code</option>
        {users.map(u => <option key={u} value={u}>{u}</option>)}
      </select></label>
      <button type="button" className="btn" onClick={onClose}><X size={17} /> Back to my view</button>
    </div>
  );
}
