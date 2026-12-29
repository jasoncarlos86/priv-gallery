'use client';

import { useEffect, useRef, useState } from 'react';
import { isConnectedPath, isValidFolderPath, safeFolderName } from '@/lib/folder-names';
import { noRoom, send, storageMode, uploadToPool, type Storage } from '@/lib/pool-upload-client';
import { makePoster } from '@/lib/poster-client';
import { isVideo, videoTypeOf, VIDEO_NEEDS_R2 } from '@/lib/video-rule';
import { indexNew, type ToIndex } from '@/lib/autoindex-client';
import { GroupPicker, assignGroup } from './GroupSheets';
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

type Uploaded = { filePath: string; fileId: string; name?: string };

const RENAME_KEY = 'g.cameraNames';
const pad = (n: number) => String(n).padStart(2, '0');

/** IMG_20261220_143022.jpg — from the file's own date; the kind decides IMG / VID / AUD. */
function cameraName(f: File): string {
  const d = new Date(f.lastModified || Date.now());
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const prefix = f.type.startsWith('video/') ? 'VID' : f.type.startsWith('audio/') ? 'AUD' : f.type.startsWith('image/') ? 'IMG' : 'FILE';
  const dot = f.name.lastIndexOf('.');
  let ext = dot > 0 ? f.name.slice(dot + 1).toLowerCase() : (f.type.split('/')[1] || 'bin');
  if (ext === 'jpeg') ext = 'jpg';
  return `${prefix}_${stamp}.${ext}`;
}

const withSuffix = (name: string, n: number) => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? `${name.slice(0, dot)}_${n}${name.slice(dot)}` : `${name}_${n}`;
};

async function uploadOne(
  file: File, fileName: string, exact: boolean, folder: string, auth: Auth, publicKey: string,
  onProgress: (p: number) => void
): Promise<Uploaded> {
  const fd = new FormData();
  fd.append('file', file);
  fd.append('fileName', fileName);
  fd.append('publicKey', publicKey);
  fd.append('signature', auth.signature);
  fd.append('expire', String(auth.expire));
  fd.append('token', auth.token);
  fd.append('folder', folder || '/');
  // exact camera names: never overwrite — a clash comes back as an error and we try _2, _3…
  fd.append('useUniqueFileName', exact ? 'false' : 'true');
  if (exact) fd.append('overwriteFile', 'false');
  const r = await send({ method: 'POST', url: 'https://upload.imagekit.io/api/v1/files/upload', body: fd, progress: onProgress })
    .catch(e => { throw new Error(`${(e as Error).message}. Check the gallery before retrying.`); });
  let d: Partial<Uploaded> & { message?: string } = {};
  try { d = JSON.parse(r.text); } catch { /* handled below */ }
  if (r.status < 200 || r.status >= 300) throw Object.assign(new Error(d.message || `Upload failed (${r.status})`), { status: r.status });
  if (!d.fileId || !d.filePath) throw new Error('Upload response could not be read. Check the gallery before retrying.');
  return d as Uploaded;
}

const clash = (e: unknown) => /already exists|same name/i.test((e as Error)?.message || '');

export default function UploadSheet({ folders, current, onClose, onUploaded }: {
  folders: Folder[];
  current: string | null;
  onClose: () => void;
  onUploaded: (folder: string, isNew: boolean) => void;
}) {
  const writable = folders.filter(f => isValidFolderPath(f.path));
  const hasUnwritable = folders.some(f => !isValidFolderPath(f.path) && !isConnectedPath(f.path));
  const initial = current && isValidFolderPath(current) && folders.some(f => f.path === current)
    ? current
    : writable[0]?.path ?? '__new';

  const [target, setTarget] = useState<string>(initial);
  const [newName, setNewName] = useState('');
  const [group, setGroup] = useState('__main');
  const [groupName, setGroupName] = useState('');
  const [rename, setRename] = useState(true);
  const [list, setList] = useState<Up[]>([]);
  const [running, setRunning] = useState(false);
  const [drag, setDrag] = useState(false);
  const [indexMsg, setIndexMsg] = useState('');
  const [limits, setLimits] = useState<Storage['r2']>(null);
  useEffect(() => { storageMode().then(s => setLimits(s.r2)).catch(() => {}); }, []);
  const starting = useRef(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<Up[]>([]);
  useEffect(() => { listRef.current = list; }, [list]);

  useEffect(() => {
    try { setRename(localStorage.getItem(RENAME_KEY) !== '0'); } catch {}
  }, []);
  useEffect(() => { setGroup('__main'); setGroupName(''); }, [target]);

  const creatingNew = target === '__new';
  const newSafe = safeFolderName(newName);
  const folderPath = creatingNew ? (newSafe ? `/${newSafe}` : '') : target;

  const add = (files: FileList | File[]) => {
    const arr: Up[] = Array.from(files).map(given => {
      // some browsers leave the type of a .mkv or .mov empty
      const type = given.type ? '' : videoTypeOf(given.name), f = type ? new File([given], given.name, { type, lastModified: given.lastModified }) : given;
      const isVideo = f.type.startsWith('video/');
      const kind = isVideo ? 'video' : f.type.startsWith('audio/') ? 'audio' : 'image';
      const limit = limits?.[kind] ?? (isVideo ? MAX_VIDEO_BYTES : MAX_OTHER_BYTES);
      const tooBig = f.size > limit;
      const unsupported = !/^(image|video|audio)\//.test(f.type);
      const blocked = tooBig || unsupported || f.size === 0;
      return {
        key: `${f.name}-${f.size}-${f.lastModified}-${Math.random().toString(36).slice(2, 8)}`,
        file: f,
        progress: 0,
        state: blocked ? 'error' : 'queued',
        error: tooBig ? `Too big: ${fmtSize(limit)} is the most` : unsupported ? 'Unsupported file type' : f.size === 0 ? 'Empty file' : undefined,
        blocked
      };
    });
    setList(prev => {
      const seen = new Set(prev.map(u => `${u.file.name}:${u.file.size}:${u.file.lastModified}`));
      return [...prev, ...arr.filter(u => {
        const id = `${u.file.name}:${u.file.size}:${u.file.lastModified}`;
        if (seen.has(id)) return false;
        seen.add(id); return true;
      })];
    });
  };

  const patch = (key: string, p: Partial<Up>) =>
    setList(prev => prev.map(u => (u.key === key ? { ...u, ...p } : u)));

  async function start() {
    if (starting.current || (creatingNew && !folderPath)) return;
    if (group === '__new' && !groupName.trim()) return;
    const queue = listRef.current.filter(u => !u.blocked && (u.state === 'queued' || u.state === 'error'));
    if (!queue.length) return;
    starting.current = true;
    setRunning(true);
    try { localStorage.setItem(RENAME_KEY, rename ? '1' : '0'); } catch {}
    queue.forEach(u => patch(u.key, { state: 'queued', progress: 0, error: undefined }));

    let ok = 0;
    let bad = 0;
    const uploadedIds: string[] = [];
    const toIndex: ToIndex[] = [];
    const taken = new Set<string>(); // camera names used in this batch
    let i = 0;

    const nameFor = (f: File) => {
      if (!rename) return f.name;
      let n = cameraName(f);
      for (let k = 2; taken.has(n); k++) n = withSuffix(cameraName(f), k);
      taken.add(n);
      return n;
    };

    const worker = async () => {
      while (i < queue.length) {
        const u = queue[i++];
        patch(u.key, { state: 'uploading', progress: 0 });
        try {
          let name = nameFor(u.file);
          const first = name;
          let res: Uploaded | null = null;
          const managed = async (excluded: number[] = []) => {
            for (let attempt = 0; ; attempt++) {
              try { return await uploadToPool(u.file, name, folderPath || '/', 'media', p => patch(u.key, { progress: p }), excluded); }
              catch (e) { if ((e as { status?: number }).status !== 409 || !/already exists/.test((e as Error).message) || attempt >= 8) throw e; name = withSuffix(first, attempt + 2); }
            }
          };
          const store = await storageMode(), video = isVideo(u.file.type, u.file.name);
          if ((video || store.enabled || store.r2) && /^(image|video|audio)\//.test(u.file.type)) res = await managed();
          for (let attempt = 0; !res; attempt++) {
            if (video) throw new Error(VIDEO_NEEDS_R2); // never the ordinary ImageKit upload
            const a = await fetch(`/api/admin/upload?${new URLSearchParams({ n: '1', type: u.file.type, ...(rename ? { name, folder: folderPath || '/' } : {}) })}`);
            const d = await a.json().catch(() => ({}));
            if (!a.ok) throw new Error((d as { error?: string }).error || 'Could not authorize upload');
            if ((d as { taken?: boolean }).taken) {
              if (attempt >= 20) throw new Error('Too many files with this name on the board');
              name = withSuffix(cameraName(u.file), attempt + 2);
              continue;
            }
            const { auth, publicKey } = d as { auth: Auth[]; publicKey: string };
            try {
              res = await uploadOne(u.file, name, rename, folderPath || '/', auth[0], publicKey, p => patch(u.key, { progress: p }));
            } catch (e) {
              if (store.r2 && noRoom(e)) { res = await managed([1]); break; } // ImageKit has no room: R2 takes it
              if (!rename || !clash(e) || attempt >= 8) throw e;
              name = withSuffix(cameraName(u.file), attempt + 2);
            }
          }
          if (!res) throw new Error('No storage took this file');
          patch(u.key, { state: 'done', progress: 1 });
          ok++;
          if (res.fileId) uploadedIds.push(res.fileId);

          if (u.file.type.startsWith('image/') && res.fileId) {
            toIndex.push({ fileId: res.fileId, blob: u.file });
          }
          // a video gets its thumbnail straight away, made from the file on this device
          if (u.file.type.startsWith('video/') && res.filePath) {
            try {
              const poster = await makePoster(u.file, res.filePath, undefined, res.fileId);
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

    // into the chosen group
    if (uploadedIds.length && group !== '__main' && folderPath) {
      await assignGroup(folderPath, uploadedIds, group, groupName.trim()).catch(e => {
        setIndexMsg(`Uploaded, but could not add them to the group: ${(e as Error).message}`);
      });
    }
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

    starting.current = false;
    setRunning(false);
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
          <label>Into board</label>
          <select value={target} onChange={e => setTarget(e.target.value)} disabled={running}>
            {folders.map(f => {
              const ok = isValidFolderPath(f.path);
              return (
                <option key={f.path} value={f.path} disabled={!ok}>
                  {f.name}{ok ? '' : isConnectedPath(f.path) ? ' (a friend’s own account)' : ' (rename to upload)'}
                </option>
              );
            })}
            <option value="__new">+ New board…</option>
          </select>
          {hasUnwritable && (
            <span className="muted">Boards with spaces or commas can't receive uploads — rename them in Settings → Boards.</span>
          )}
        </div>

        {creatingNew && (
          <div className="field">
            <label>New board name</label>
            <input value={newName} onChange={e => setNewName(e.target.value)} placeholder="e.g. 13 Dec 2026" disabled={running} />
            {newName && <span className="muted">Will be created as “{newSafe || '…'}”</span>}
          </div>
        )}

        {folderPath && (
          <GroupPicker
            folder={creatingNew ? '' : folderPath}
            value={group}
            onChange={setGroup}
            newName={groupName}
            onNewName={setGroupName}
            disabled={running}
          />
        )}

        <label className="check-row">
          <input type="checkbox" checked={rename} onChange={e => setRename(e.target.checked)} disabled={running} />
          <span>
            <b>Camera-style names</b>
            <br /><span className="muted">IMG_20261220_143022.jpg · VID_… · AUD_… — from each file’s own date</span>
          </span>
        </label>

        <div
          role="button" tabIndex={running ? -1 : 0} aria-label="Choose files to upload" aria-disabled={running}
          onKeyDown={e => { if (!running && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); inputRef.current?.click(); } }}
          className={`drop${drag ? ' on' : ''}`}
          onClick={() => !running && inputRef.current?.click()}
          onDragOver={e => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={e => { e.preventDefault(); setDrag(false); if (!running && e.dataTransfer.files.length) add(e.dataTransfer.files); }}
        >
          Drop images, videos or audio here — or tap to choose
          <br /><span className="muted">{limits ? 'Pictures up to 60 MB, videos and audio up to 2 GB' : 'Up to 20 MB per picture or audio file. Videos need Cloudflare R2 (Settings, Cloudflare R2)'}</span>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept="image/*,video/*,audio/*"
            hidden
            onChange={e => { if (e.target.files) add(e.target.files); e.target.value = ''; }}
          />
        </div>

        {list.length > 0 && (
          <div className="uplist">
            {list.map(u => (
              <div className={`upitem${u.state === 'done' ? ' done' : ''}`} key={u.key}>
                <span className="nm" title={u.file.name}>{u.file.name}</span>
                {!running && u.state !== 'done' && <button type="button" className="btn" title="Remove file" aria-label={`Remove ${u.file.name}`} onClick={() => setList(prev => prev.filter(item => item.key !== u.key))}>×</button>}
                <span className={`st${u.state === 'done' ? ' ok' : u.state === 'error' ? ' bad' : ''}`}>
                  {u.state === 'done' ? (u.thumb ? '✓ + thumbnail' : '✓') : u.state === 'error' ? (u.blocked ? 'blocked' : 'failed')
                    : u.state === 'uploading' ? `${Math.round(u.progress * 100)}%` : fmtSize(u.file.size)}
                </span>
                <span className="bar"><i style={{ width: `${Math.round(u.progress * 100)}%` }} /></span>
                {u.error && <span className="err">{u.error}</span>}
              </div>
            ))}
          </div>
        )}

        {list.length > 0 && (
          <p className="muted" role="status">
            {doneCount} uploaded
            {failedCount ? ` · ${failedCount} failed` : ''}
            {blockedCount ? ` · ${blockedCount} blocked` : ''}
            {pending - failedCount > 0 ? ` · ${pending - failedCount} waiting` : ''}
            {running && ' — keep this window open'}
          </p>
        )}
        {indexMsg && <p className="muted">✨ {indexMsg}</p>}

        <div className="gm-acts">
          <button className="btn" onClick={onClose} disabled={running}>{doneCount && !pending ? 'Done' : 'Close'}</button>
          <button
            className="btn btn-primary"
            disabled={running || !pending || (creatingNew && !folderPath) || (group === '__new' && !groupName.trim())}
            onClick={() => void start()}
          >
            {running ? 'Uploading…' : failedCount && pending === failedCount ? `Retry ${failedCount}` : `Upload ${pending || ''}`}
          </button>
        </div>
      </div>
    </div>
  );
}