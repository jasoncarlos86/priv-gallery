import { canTryAnotherNode } from './pool-upload-policy';

/*
 * Uploads from the admin's browser. The server decides where a file goes and hands out a place for it:
 * Cloudflare R2 (a signed PUT), an ImageKit account of the pool (a signed form), or null for the
 * gallery's ordinary ImageKit upload. File bytes never pass through our own server.
 */

export type Uploaded = { fileId: string; filePath: string; name?: string };
export type Storage = { enabled: boolean; r2: { image: number; video: number; audio: number } | null };
type Grant = { existing?: boolean; imagekit?: boolean; slot: number; url: string; fields?: Record<string, string>; headers?: Record<string, string>; fileId?: string; ticket: string };
type Fail = Error & { status?: number };
const error = (message: string, status = 0): Fail => Object.assign(new Error(message), { status });

async function call<T>(body: unknown): Promise<T> {
  const r = await fetch('/api/admin/pool', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw error((data as { error?: string }).error || 'Storage request failed', r.status);
  return data as T;
}
export async function storageMode(): Promise<Storage> {
  const r = await fetch('/api/admin/pool', { cache: 'no-store' });
  if (!r.ok) throw new Error('Could not check where files are stored');
  const d = await r.json() as Partial<Storage>;
  return { enabled: d.enabled === true, r2: d.r2 ?? null };
}

/** ImageKit said no because of size or space, not because something is wrong with the request. Nothing was stored. */
export const noRoom = (e: unknown): boolean => {
  const { status = 0, message = '' } = e as Fail;
  return [402, 413, 507].includes(status) || ([400, 403].includes(status) && /limit|quota|exceed|storage|too large|file size|upgrade/i.test(message));
};

const STALL_MS = 90_000;
/** Send with progress. It is given up only when nothing has moved for a while, however long a big file takes. */
export function send(o: { method: 'POST' | 'PUT'; url: string; body: XMLHttpRequestBodyInit; headers?: Record<string, string>; progress?: (p: number) => void }): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let timer: ReturnType<typeof setTimeout>, stalled = false;
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => { stalled = true; xhr.abort(); }, STALL_MS); };
    xhr.open(o.method, o.url);
    for (const [k, v] of Object.entries(o.headers ?? {})) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = e => { alive(); if (e.lengthComputable) o.progress?.(e.loaded / e.total); };
    xhr.onload = () => { clearTimeout(timer); resolve({ status: xhr.status, text: xhr.responseText }); };
    xhr.onabort = xhr.onerror = () => { clearTimeout(timer); reject(error(stalled ? 'The connection stopped during the upload' : 'The upload was interrupted')); };
    alive();
    xhr.send(o.body);
  });
}

/** PUT into R2. Trying again is safe: the link never overwrites, so "already there" means the first try did arrive. */
export async function putToR2(blob: Blob, grant: { url: string; headers?: Record<string, string> }, progress?: (p: number) => void): Promise<void> {
  for (let n = 0; ; n++) {
    let r: { status: number; text: string };
    try { r = await send({ method: 'PUT', url: grant.url, headers: grant.headers, body: blob, progress }); }
    catch (e) {
      if (n >= 2) throw error(`${(e as Error).message}. If this keeps happening, run the check in Settings, Cloudflare R2`);
      await new Promise(x => setTimeout(x, 1500 * (n + 1)));
      continue;
    }
    if ((r.status >= 200 && r.status < 300) || r.status === 412) return;
    if (r.status >= 500 && n < 2) { await new Promise(x => setTimeout(x, 1500 * (n + 1))); continue; }
    throw error(`Cloudflare R2 did not take the file (${r.status}${/<Code>(\w+)/.exec(r.text)?.[1] ? `, ${/<Code>(\w+)/.exec(r.text)![1]}` : ''})`, r.status);
  }
}

/** Width and height of a video, so its tile has the right shape from the start. */
export function videoSize(blob: Blob): Promise<{ width?: number; height?: number }> {
  if (!blob.type.startsWith('video/')) return Promise.resolve({});
  return new Promise(resolve => {
    const v = document.createElement('video'), url = URL.createObjectURL(blob);
    const done = (x: { width?: number; height?: number }) => { clearTimeout(t); v.removeAttribute('src'); URL.revokeObjectURL(url); resolve(x); };
    const t = setTimeout(() => done({}), 5000);
    v.preload = 'metadata'; v.muted = true;
    v.onloadedmetadata = () => done(v.videoWidth && v.videoHeight ? { width: v.videoWidth, height: v.videoHeight } : {});
    v.onerror = () => done({});
    v.src = url;
  });
}

async function complete(body: Record<string, unknown>): Promise<Uploaded> {
  for (let n = 0; ; n++) {
    try { return await call<Uploaded>({ op: 'complete', ...body }); }
    catch (e) {
      const s = (e as Fail).status ?? 0;
      if (n >= 2 || (s > 0 && s < 500)) throw e;
      await new Promise(x => setTimeout(x, 1500 * (n + 1)));
    }
  }
}

/** Null: use the gallery's ordinary ImageKit upload. `excluded` 1: ImageKit has already refused this file. */
export async function uploadToPool(blob: Blob, name: string, folder: string, kind: 'media' | 'poster', progress: (p: number) => void = () => {}, excluded: number[] = []): Promise<Uploaded | null> {
  const tried = [...excluded];
  for (let n = 0; n < 50; n++) {
    const grant = await call<Grant>({ op: 'prepare', name, folder, kind, mime: blob.type || 'application/octet-stream', bytes: blob.size, excluded: tried });
    if (grant.imagekit) return null;
    if (grant.existing && kind === 'poster') return { fileId: '', filePath: `${folder}/${name}`, name };
    let fileId: string;
    if (grant.slot === 0) {
      await putToR2(blob, grant, progress);
      fileId = grant.fileId!;
    } else {
      const fd = new FormData();
      fd.append('file', blob, name);
      for (const [k, v] of Object.entries(grant.fields ?? {})) fd.append(k, v);
      const r = await send({ method: 'POST', url: grant.url, body: fd, progress }).catch(e => { throw error(`${(e as Error).message}. Check the gallery before trying again`); });
      let d: { fileId?: string; message?: string } = {};
      try { d = JSON.parse(r.text); } catch { /* not an answer we know */ }
      if (r.status < 200 || r.status >= 300 || !d.fileId) {
        const e = error(d.message || `Unconfirmed upload response (${r.status})`, r.status);
        if (!canTryAnotherNode(r.status, e.message) && !(grant.slot === 1 && noRoom(e))) throw e;
        tried.push(grant.slot);
        continue;
      }
      fileId = d.fileId;
    }
    // From here the file is stored: only the registration is tried again, never the upload.
    try { return await complete({ ticket: grant.ticket, fileId, ...(grant.slot === 0 && kind === 'media' ? await videoSize(blob) : {}) }); }
    catch (e) {
      try { localStorage.setItem(`priv-gallery-pool-pending:${fileId}`, JSON.stringify({ ticket: grant.ticket, fileId })); } catch { /* private window */ }
      throw e;
    }
  }
  throw new Error('No storage has room for this file');
}
