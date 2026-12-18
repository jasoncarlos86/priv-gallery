'use client';

import { useEffect, useRef, useState } from 'react';
import { isValidFolderPath, safeFolderName } from '@/lib/folder-names';
import { makePoster } from '@/lib/poster-client';
import { indexNew, type ToIndex } from '@/lib/autoindex-client';
import {
  fmtSize, UPLOAD_CONCURRENCY, MAX_VIDEO_BYTES, MAX_OTHER_BYTES,
  type Auth, type Folder
} from './types';

type Up = {
  key: string;
  file: File;
  progress: number;
  state: 'queued' | 'uploading' | 'done' | 'error';
  error?: string;
  blocked?: boolean;
  thumb?: boolean;
};

type Uploaded = { filePath: string; fileId: string };

function uploadOne(file: File, folder: string, auth: Auth, publicKey: string, onProgress: (p: number) => void): Promise<Uploaded> {
  return new Promise((resolve, reject) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('fileName', file.name);
    fd.append('publicKey', publicKey);
    fd.append('signature', auth.signature);
    fd.append('expire', String(auth.expire));
    fd.append('token', auth.token);
    fd.append('folder', folder || '/');
    fd.append('useUniqueFileName', 'true');

    const xhr = new XMLHttpRequest();
    xhr.open('POST', 'https://upload.imagekit.io/api/v1/files/upload');
    xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try { return resolve(JSON.parse(xhr.responseText) as Uploaded); }
        catch { return resolve({ filePath: '', fileId: '' }); }
      }
      let msg = `Upload failed (${xhr.status})`;
      try { msg = JSON.parse(xhr.responseText).message || msg; } catch {}
      reject(new Error(msg));
    };
    xhr.onerror = () => reject(new Error('Network error'));
    xhr.send(fd);
  });
}

export default function UploadSheet({ folders, current, onClose, onUploaded }: {
  folders: Folder[];
  current: string | null;
  onClose: () => void;
  onUploaded: (folder: string, isNew: boolean) => void;
}) {
  const writable = folders.filter(f => isValidFolderPath(f.path));
  const hasUnwritable = writable.length < folders.length;
  const initial = current && isValidFolderPath(current) && folders.some(f => f.path === current)
    ? current
    : writable[0]?.path ?? '__new';

  const [target, setTarget] = useState<string>(initial);
  const [newName, setNewName] = useState('');
  const [list, setList] = useState<Up[]>([]);
  const [running, setRunning] = useState(false);
  const [drag, setDrag] = useState(false);
  const [indexMsg, setIndexMsg] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<Up[]>([]);
  useEffect(() => { listRef.current = list; }, [list]);

  const creatingNew = target === '__new';
  const newSafe = safeFolderName(newName);
  const folderPath = creatingNew ? (newSafe ? `/${newSafe}` : '') : target;

  const add = (files: FileList | File[]) => {
    const arr: Up[] = Array.from(files).map(f => {
      const isVideo = f.type.startsWith('video/');
      const limit = isVideo ? MAX_VIDEO_BYTES : MAX_OTHER_BYTES;
      const tooBig = f.size > limit;
      return {
        key: `${f.name}-${f.size}-${f.lastModified}-${Math.random().toString(36).slice(2, 8)}`,
        file: f,
        progress: 0,
        state: tooBig ? 'error' : 'queued',
        error: tooBig ? `Too big — the free plan allows ${isVideo ? '100' : '25'} MB` : undefined,
        blocked: tooBig
      };
    });
    setList(prev => [...prev, ...arr]);
  };

  const patch = (key: string, p: Partial<Up>) =>
    setList(prev => prev.map(u => (u.key === key ? { ...u, ...p } : u)));

  async function start() {
    if (creatingNew && !folderPath) return;
    const queue = listRef.current.filter(u => !u.blocked && (u.state === 'queued' || u.state === 'error'));
    if (!queue.length) return;
    setRunning(true);
    queue.forEach(u => patch(u.key, { state: 'queued', progress: 0, error: undefined }));

    let ok = 0;
    let bad = 0;
    const uploadedIds: string[] = [];
    const toIndex: ToIndex[] = [];
    let i = 0;
    const worker = async () => {
      while (i < queue.length) {
        const u = queue[i++];
        patch(u.key, { state: 'uploading', progress: 0 });
        try {
          const a = await fetch('/api/admin/upload?n=1');
          const d = await a.json().catch(() => ({}));
          if (!a.ok) throw new Error((d as { error?: string }).error || 'Could not authorize upload');
          const { auth, publicKey } = d as { auth: Auth[]; publicKey: string };
          const res = await uploadOne(u.file, folderPath || '/', auth[0], publicKey, p => patch(u.key, { progress: p }));
          patch(u.key, { state: 'done', progress: 1 });
          ok++;
          if (res.fileId) uploadedIds.push(res.fileId);

          if (u.file.type.startsWith('image/') && res.fileId) {
            toIndex.push({ fileId: res.fileId, blob: u.file });
          }
          // a video gets its thumbnail straight away, made from the file on this device
          if (u.file.type.startsWith('video/') && res.filePath) {
            try {
              const poster = await makePoster(u.file, res.filePath);
              patch(u.key, { thumb: true });
              if (res.fileId) toIndex.push({ fileId: res.fileId, blob: poster });
            } catch (e) {
              console.warn('[poster]', u.file.name, (e as Error).message);
            }
          }
        } catch (e) {
          patch(u.key, { state: 'error', error: (e as Error).message });
          bad++;
        }
      }
    };
    await Promise.all(Array.from({ length: UPLOAD_CONCURRENCY }, worker));
    setRunning(false);

    // tell the server what just arrived, so it shows before ImageKit's list catches up
    if (uploadedIds.length) {
      await fetch('/api/admin/recent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: uploadedIds })
      }).catch(() => {});
    }

    fetch('/api/admin/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder: folderPath || '/', count: ok, failed: bad })
    }).catch(() => {});

    if (ok) onUploaded(folderPath, creatingNew);

    // last: get the new files ready for Similar, smart search and auto tags (keeps going if this window closes)
    if (toIndex.length) {
      indexNew(toIndex, setIndexMsg)
        .then(n => setIndexMsg(n ? `Ready for Similar & smart search: ${n} of ${toIndex.length}` : ''))
        .catch(e => setIndexMsg(`Could not prepare for Similar: ${(e as Error).message}`));
    }
  }

  const pending = list.filter(u => !u.blocked && (u.state === 'queued' || u.state === 'error')).length;
  const doneCount = list.filter(u => u.state === 'done').length;
  const failedCount = list.filter(u => !u.blocked && u.state === 'error').length;
  const blockedCount = list.filter(u => u.blocked).length;

  return (
    <div className="gm" onClick={() => { if (!running) onClose(); }}>
      <div className="gm-sheet wide" onClick={e => e.stopPropagation()}>
        <h3>Upload</h3>

        <div className="field">
          <label>Into folder</label>
          <select value={target} onChange={e => setTarget(e.target.value)} disabled={running}>
            {folders.map(f => {
              const ok = isValidFolderPath(f.path);
              return (
                <option key={f.path} value={f.path} disabled={!ok}>
                  {f.name}{ok ? '' : ' — rename to upload'}
                </option>
              );
            })}
            <option value="__new">+ New folder…</option>
          </select>
          {hasUnwritable && (
            <span className="muted">Folders with spaces or commas can't receive uploads — rename them in Settings → Folders.</span>
          )}
        </div>

        {creatingNew && (
          <div className="field">
            <label>New folder name</label>
            <input value={newName} onChange={e => setNewName(e.target.value)} placeholder="e.g. 13 Dec 2026" disabled={running} />
            {newName && <span className="muted">Will be created as “{newSafe || '…'}”</span>}
          </div>
        )}

        <div
          className={`drop${drag ? ' on' : ''}`}
          onClick={() => !running && inputRef.current?.click()}
          onDragOver={e => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={e => { e.preventDefault(); setDrag(false); if (!running && e.dataTransfer.files.length) add(e.dataTransfer.files); }}
        >
          Drop images, videos or audio here — or tap to choose
          <br /><span className="muted">Up to 25 MB per image or audio file, 100 MB per video</span>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept="image/*,video/*,audio/*"
            style={{ display: 'none' }}
            onChange={e => { if (e.target.files) add(e.target.files); e.target.value = ''; }}
          />
        </div>

        {list.length > 0 && (
          <div className="uplist">
            {list.map(u => (
              <div className={`upitem${u.state === 'done' ? ' done' : ''}`} key={u.key}>
                <span className="nm" title={u.file.name}>{u.file.name}</span>
                <span className={`st${u.state === 'done' ? ' ok' : u.state === 'error' ? ' bad' : ''}`}>
                  {u.state === 'done' ? (u.thumb ? '✓ + thumbnail' : '✓') : u.state === 'error' ? (u.blocked ? 'too big' : 'failed')
                    : u.state === 'uploading' ? `${Math.round(u.progress * 100)}%` : fmtSize(u.file.size)}
                </span>
                <span className="bar"><i style={{ width: `${Math.round(u.progress * 100)}%` }} /></span>
                {u.error && <span className="err">{u.error}</span>}
              </div>
            ))}
          </div>
        )}

        {list.length > 0 && (
          <p className="muted" style={{ margin: '4px 0 0' }}>
            {doneCount} uploaded
            {failedCount ? ` · ${failedCount} failed` : ''}
            {blockedCount ? ` · ${blockedCount} too big` : ''}
            {pending - failedCount > 0 ? ` · ${pending - failedCount} waiting` : ''}
            {running && ' — keep this window open'}
          </p>
        )}
        {indexMsg && <p className="muted" style={{ margin: '4px 0 0' }}>✨ {indexMsg}</p>}

        <div className="gm-acts">
          <button className="btn" onClick={onClose} disabled={running}>{doneCount && !pending ? 'Done' : 'Close'}</button>
          <button
            className="btn btn-primary"
            disabled={running || !pending || (creatingNew && !folderPath)}
            onClick={() => void start()}
          >
            {running ? 'Uploading…' : failedCount && pending === failedCount ? `Retry ${failedCount}` : `Upload ${pending || ''}`}
          </button>
        </div>
      </div>
    </div>
  );
}