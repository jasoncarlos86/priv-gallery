'use client';

import { useEffect, useState } from 'react';
import { Download, ShieldAlert, FileCheck2 } from 'lucide-react';
import { BACKUP_GROUPS, backupDigestInput, validateBackupShape } from '@/lib/backup-format';

const KEY = 'g.lastBackup';

export default function BackupPanel() {
  const [last, setLast] = useState(0);
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState('core');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [verify, setVerify] = useState('');
  const [checking, setChecking] = useState(false);

  useEffect(() => { try { setLast(Number(localStorage.getItem(KEY) || 0)); } catch {} }, []);

  async function download() {
    setBusy(true); setErr(''); setMsg('');
    try {
      const groups = ['core', 'all', 'history', 'derived'];
      const param = groups.includes(choice) ? 'scope' : 'table';
      const r = await fetch(`/api/admin/backup?${param}=${encodeURIComponent(choice)}`, { cache: 'no-store' });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Backup failed');
      const blob = await r.blob();
      const data: unknown = JSON.parse(await blob.text());
      if (!validateBackupShape(data)) throw new Error('Unexpected backup format');
      const name = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '')?.[1] || 'gallery-backup.json';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      if (choice === 'core' || choice === 'all') {
        const t = Date.now();
        try { localStorage.setItem(KEY, String(t)); } catch {}
        setLast(t);
      }
      setMsg(`Prepared ${name} · ${Object.keys(data.tables).length} tables · ${(blob.size / 1024).toFixed(0)} KB. ${data.absent.length} not initialized.`);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  async function check(file: File) {
    setChecking(true); setVerify('');
    try {
      if (file.size > 4_100_000) throw new Error('File is larger than the supported web export.');
      const data: unknown = JSON.parse(await file.text());
      if (!validateBackupShape(data)) throw new Error('Invalid, incomplete, or unsupported backup format.');
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(backupDigestInput(data)));
      const hex = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
      if (hex !== data.sha256) throw new Error('Checksum mismatch: file contents may have changed.');
      setVerify(`Verified checksum and manifest: ${Object.keys(data.tables).length} tables, ${Object.values(data.counts).reduce((a,b) => a+b, 0)} rows, ${data.absent.length} uninitialized tables. Created ${new Date(data.createdAt).toLocaleString()}. No data was uploaded or restored.`);
    } catch (e) { setVerify(`Cannot verify: ${(e as Error).message}`); }
    finally { setChecking(false); }
  }

  const days = last ? Math.floor((Date.now() - last) / 86400000) : null;
  return (
    <>
      <div className="ucards">
        <div className="ucard">
          <div className="uc-title">Database export</div>
          <p className="muted">{days === null ? 'No core backup requested on this browser.' : `Last core export requested ${days} day(s) ago.`} Download regularly.</p>
          <label className="field">Export scope
            <select value={choice} onChange={e => setChoice(e.target.value)} disabled={busy}>
              <option value="core">Core data and access settings</option><option value="all">Core + activity history</option>
              <option value="history">History only</option><option value="derived">Indexes and rebuildable data</option>
              {Object.entries(BACKUP_GROUPS).map(([group, tables]) => <optgroup key={group} label={`Individual tables: ${group}`}>{tables.map(t => <option key={t} value={t}>{t}</option>)}</optgroup>)}
            </select>
          </label>
          <button className="btn btn-primary btn-ic" disabled={busy} onClick={() => void download()}><Download size={15} />{busy ? 'Preparing…' : 'Download JSON'}</button>
          {msg && <p role="status" className="okmsg">{msg}</p>}{err && <p role="alert" className="gm-err">{err}</p>}
        </div>
        <div className="ucard">
          <div className="uc-title"><FileCheck2 size={16} /> Verify a backup</div>
          <p className="muted">Check the manifest and SHA-256 checksum locally. This never sends the file to the server or modifies the database.</p>
          <input aria-label="Choose a backup JSON file to verify" type="file" accept=".json,application/json" disabled={checking} onChange={e => { const file = e.target.files?.[0]; if (file) void check(file); e.target.value = ''; }} />
          {checking && <p role="status" className="muted">Checking…</p>}
          {verify && <p role="status">{verify}</p>}
        </div>
      </div>
      <p className="hint"><ShieldAlert size={16} /> Exports contain credentials hashes, account settings and private metadata. Store encrypted and never commit them. Not a media backup or a point-in-time database snapshot. For recovery, use a separate Neon database and an independent ImageKit media backup. Never restore directly over production without a tested recovery plan.</p>
    </>
  );
}