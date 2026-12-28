import { createHash } from 'crypto';
import { verifyDuplicate } from './verify-duplicate';
import { allLocked, ensureFileLockTables } from './filelocks';
import type ImageKit from 'imagekit';
import { q } from './db';
import { cleanPath, mediaOf, folderOf, dim, errMsg, signedUrl, type Media } from './imagekit';
import { allFolders, filesIn, pool } from './walk';
import { ALGO, fingerprint, thumbUrlFor, split, bitsDiff, similarity, type Bits } from './fingerprint';
import { moveToTrash } from './trash';
import { isConnectedPath } from './folder-names';
import { ensureArchiveTables, moveToArchive } from './archive';
import { ensureEngageTables } from './engage';
import { ensureTrackingTables } from './devices';
import { invalidateCounts } from './counts';
import { logEvent } from './log';

export type Mode = 'off' | 'report' | 'on';
export const ACTOR = 'auto-clean';
export const SIM_MIN = 90;
const MAX_DIFF = Math.floor((64 * (100 - SIM_MIN)) / 100);  // 6 of 64 bits
const WEEK_MS = 6.5 * 86_400_000;                            // a little under a week, so cron drift can't skip one
const BUDGET_MS = 40_000;                                    // stay inside a 60s function
const MAX_ACTIONS = 300;
const HASH_CONCURRENCY = 4;
const MAX_TRIES = 3;                                         // give up on a file after this many failed runs
const VIDEO_CHUNK = 64 * 1024;                               // bytes read from each end of a video

export type Ref = { id: string; name: string; path: string; media: Media };
export type Entry = Ref & { keep: Ref; sim: number; why: string };
export type Plan = {
  at: string;
  applied: boolean;
  files: number;
  trash: Entry[];
  archive: Entry[];
  flagged: Entry[];
  result?: { trashed: number; archived: number; failed: number; unfinished: boolean };
};

type Live = Ref & { size: number | null; w: number | null; h: number | null; created: string | null; folder: string };

let ready = false;
export async function ensureAutoCleanTables(): Promise<void> {
  if (ready) return;
  await ensureTrackingTables();
  await ensureEngageTables();
  await ensureArchiveTables();
  await q`
    CREATE TABLE IF NOT EXISTS autoclean_state (
      id         INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      mode       TEXT NOT NULL DEFAULT 'report',
      last_clean TIMESTAMPTZ,
      pending    BOOLEAN NOT NULL DEFAULT false,
      plan       TEXT
    )`;
  await q`INSERT INTO autoclean_state (id) VALUES (1) ON CONFLICT DO NOTHING`;
  await q`
    CREATE TABLE IF NOT EXISTS autoclean_runs (
      id       BIGSERIAL PRIMARY KEY,
      at       TIMESTAMPTZ NOT NULL DEFAULT now(),
      trigger  TEXT,
      mode     TEXT,
      hashed   INT NOT NULL DEFAULT 0,
      trashed  INT NOT NULL DEFAULT 0,
      archived INT NOT NULL DEFAULT 0,
      flagged  INT NOT NULL DEFAULT 0,
      failed   INT NOT NULL DEFAULT 0,
      note     TEXT
    )`;
  // files whose fingerprint keeps failing, and why
  await q`
    CREATE TABLE IF NOT EXISTS hash_failures (
      file_id    TEXT PRIMARY KEY,
      media      TEXT,
      tries      INT NOT NULL DEFAULT 0,
      last_error TEXT,
      at         TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  // videos are matched by their bytes (start + end + size), not by a picture
  await q`
    CREATE TABLE IF NOT EXISTS video_sums (
      file_id   TEXT PRIMARY KEY,
      file_path TEXT NOT NULL,
      size      BIGINT NOT NULL,
      sum       TEXT NOT NULL,
      at        TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  ready = true;
}

export async function getState(): Promise<{ mode: Mode; lastClean: string | null; pending: boolean; plan: Plan | null }> {
  await ensureAutoCleanTables();
  const [s] = await q<{ mode: string; last_clean: string | Date | null; pending: boolean; plan: string | null }>`
    SELECT mode, last_clean, pending, plan FROM autoclean_state WHERE id = 1`;
  let plan: Plan | null = null;
  try { plan = s?.plan ? (JSON.parse(s.plan) as Plan) : null; } catch { plan = null; }
  const mode = (s?.mode === 'off' || s?.mode === 'on' ? s.mode : 'report') as Mode;
  return {
    mode,
    lastClean: s?.last_clean ? new Date(s.last_clean).toISOString() : null,
    pending: !!s?.pending,
    plan
  };
}

export async function setMode(mode: Mode): Promise<void> {
  await ensureAutoCleanTables();
  await q`UPDATE autoclean_state SET mode = ${mode} WHERE id = 1`;
}

export async function savePlan(plan: Plan | null): Promise<void> {
  await q`UPDATE autoclean_state SET plan = ${plan ? JSON.stringify(plan) : null} WHERE id = 1`;
}

/* ---------- 1. what's in the library right now ---------- */

async function listLive(ik: ImageKit, deadline: number): Promise<{ live: Map<string, Live>; complete: boolean }> {
  const root = cleanPath(process.env.IMAGEKIT_FOLDER || '/');
  // members' own accounts are never cleaned, nor compared with
  const folders = (await allFolders(ik, root, true)).filter(f => !isConnectedPath(f));
  const live = new Map<string, Live>();
  for (const folder of folders) {
    for (let skip = 0; skip < 100_000; skip += 1000) {
      if (Date.now() > deadline) return { live, complete: false };
      const { files, raw } = await filesIn(ik, folder, { skip, limit: 1000 });
      for (const f of files) {
        const media = mediaOf(f);
        if ((media !== 'image' && media !== 'video') || /^c\d+_/.test(f.fileId)) continue;
        live.set(f.fileId, {
          id: f.fileId,
          name: f.name,
          path: f.filePath,
          media,
          size: typeof f.size === 'number' ? f.size : null,
          w: dim(f.width),
          h: dim(f.height),
          created: f.createdAt ?? null,
          folder: folderOf(f.filePath)
        });
      }
      if (raw < 1000) break;
    }
  }
  return { live, complete: true };
}

/* ---------- 2. fingerprint anything new ---------- */

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** One retry after a pause when ImageKit says "slow down" or has a hiccup. */
async function patiently<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const m = errMsg(e);
    if (/HTTP (429|5\d\d)/.test(m) || /fetch failed|timed? ?out|ECONNRESET/i.test(m)) {
      await sleep(1500);
      return fn();
    }
    throw e;
  }
}

/** Read at most `len` bytes starting at `start`, then hang up — never pulls the whole video. */
async function readRange(url: string, start: number, len: number): Promise<Buffer> {
  const r = await fetch(url, {
    headers: { Range: `bytes=${start}-${start + len - 1}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000)
  });
  if (r.status !== 206 && r.status !== 200) throw new Error(`video HTTP ${r.status}`);
  if (r.status === 200 && start > 0) {
    await r.body?.cancel().catch(() => {});
    throw new Error('video server ignored the byte range');
  }
  const reader = r.body?.getReader();
  if (!reader) throw new Error('video: empty response');
  const parts: Buffer[] = [];
  let got = 0;
  while (got < len) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    parts.push(Buffer.from(value));
    got += value.length;
  }
  await reader.cancel().catch(() => {});
  return Buffer.concat(parts).subarray(0, len);
}

/** Exact-copy fingerprint of a video: its size plus its first and last 64 KB. */
export async function videoSum(ik: ImageKit, path: string, size: number): Promise<string> {
  const url = signedUrl(ik, path);
  const n = Math.min(size, VIDEO_CHUNK);
  const head = await readRange(url, 0, n);
  const tail = size > VIDEO_CHUNK * 2 ? await readRange(url, size - VIDEO_CHUNK, VIDEO_CHUNK) : Buffer.alloc(0);
  return createHash('sha1').update(String(size)).update(head).update(tail).digest('hex');
}

/** "video: video HTTP 403 ×12; image: thumbnail HTTP 429 ×3" */
function summarize(reasons: Map<string, number>): string {
  return [...reasons.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([why, n]) => `${why} ×${n}`)
    .join('; ');
}

async function hashMissing(ik: ImageKit, live: Map<string, Live>, deadline: number, remember = true) {
  const all = [...live.values()];
  const imageIds = all.filter(f => f.media === 'image').map(f => f.id);
  const videoIds = all.filter(f => f.media === 'video').map(f => f.id);

  /* images: picture fingerprints, shared with the Duplicates page */
  const known = imageIds.length
    ? await q<{ file_id: string; file_path: string }>`
        SELECT file_id, file_path FROM image_hashes WHERE algo = ${ALGO} AND file_id = ANY(${imageIds}::text[])`
    : [];
  const km = new Map(known.map(k => [k.file_id, k.file_path]));
  for (const [id, path] of km) {
    const f = live.get(id)!;
    if (f.path !== path) await q`UPDATE image_hashes SET file_path = ${f.path}, name = ${f.name} WHERE file_id = ${id}`;
  }
  if (known.length) await q`UPDATE image_hashes SET seen_at = now() WHERE file_id = ANY(${[...km.keys()]}::text[])`;

  /* videos: byte sums; a changed size means a different file */
  const sums = videoIds.length
    ? await q<{ file_id: string; file_path: string; size: string | number }>`
        SELECT file_id, file_path, size FROM video_sums WHERE file_id = ANY(${videoIds}::text[])`
    : [];
  const sm = new Map(sums.map(s => [s.file_id, s]));
  for (const s of sums) {
    const f = live.get(s.file_id)!;
    if (f.path !== s.file_path) await q`UPDATE video_sums SET file_path = ${f.path} WHERE file_id = ${s.file_id}`;
  }

  // old thumbnail-based video failures no longer apply
  await q`DELETE FROM hash_failures WHERE media = 'video' AND last_error LIKE 'thumbnail%'`;

  const ids = [...imageIds, ...videoIds];
  const prior = ids.length
    ? await q<{ file_id: string; tries: number }>`
        SELECT file_id, tries FROM hash_failures WHERE file_id = ANY(${ids}::text[])`
    : [];
  const hadFailed = new Set(prior.map(p => p.file_id));
  const gaveUp = new Set(prior.filter(p => p.tries >= MAX_TRIES).map(p => p.file_id));

  const todo = all.filter(f => {
    if (gaveUp.has(f.id)) return false;
    if (f.media === 'image') return !km.has(f.id);
    if (!f.size) return false; // can't sum a video of unknown size
    const s = sm.get(f.id);
    return !s || Number(s.size) !== f.size;
  });

  let hashed = 0;
  let failed = 0;
  const reasons = new Map<string, number>();

  await pool(todo, HASH_CONCURRENCY, async f => {
    if (Date.now() > deadline) return;
    try {
      if (f.media === 'image') {
        const hash = await patiently(() => fingerprint(thumbUrlFor(ik, f.path, 'image')));
        await q`
          INSERT INTO image_hashes (file_id, name, file_path, media, size, width, height, hash, algo, seen_at)
          VALUES (${f.id}, ${f.name.slice(0, 300)}, ${f.path}, 'image', ${f.size}, ${f.w}, ${f.h}, ${hash}, ${ALGO}, now())
          ON CONFLICT (file_id) DO UPDATE
             SET name = EXCLUDED.name, file_path = EXCLUDED.file_path, media = EXCLUDED.media,
                 size = EXCLUDED.size, width = EXCLUDED.width, height = EXCLUDED.height,
                 hash = EXCLUDED.hash, algo = EXCLUDED.algo, seen_at = now()`;
      } else {
        const sum = await patiently(() => videoSum(ik, f.path, f.size!));
        await q`
          INSERT INTO video_sums (file_id, file_path, size, sum)
          VALUES (${f.id}, ${f.path}, ${f.size}, ${sum})
          ON CONFLICT (file_id) DO UPDATE
             SET file_path = EXCLUDED.file_path, size = EXCLUDED.size, sum = EXCLUDED.sum, at = now()`;
      }
      if (hadFailed.has(f.id)) await q`DELETE FROM hash_failures WHERE file_id = ${f.id}`;
      hashed++;
    } catch (e) {
      failed++;
      const why = `${f.media}: ${errMsg(e).slice(0, 70)}`;
      reasons.set(why, (reasons.get(why) ?? 0) + 1);
      if (remember) await q`
        INSERT INTO hash_failures (file_id, media, tries, last_error)
        VALUES (${f.id}, ${f.media}, 1, ${errMsg(e).slice(0, 300)})
        ON CONFLICT (file_id) DO UPDATE
           SET tries = hash_failures.tries + 1, last_error = EXCLUDED.last_error, at = now()`;
    }
  });

  return {
    hashed,
    failed,
    remaining: todo.length - hashed - failed,
    skipped: gaveUp.size,
    why: summarize(reasons)
  };
}

/**
 * Read whatever in the library has no fingerprint yet, for a while. Used by the inbox check, which has nothing to compare with otherwise.
 * A failure here isn't counted against the file: only the nightly run decides to give up on one.
 */
export async function fingerprintLibrary(ik: ImageKit, ms: number) {
  await ensureAutoCleanTables();
  const deadline = Date.now() + ms;
  const { live, complete } = await listLive(ik, deadline);
  const r = await hashMissing(ik, live, deadline, false);
  return { total: live.size, hashed: r.hashed, failed: r.failed, left: r.remaining, complete, why: r.why };
}

/* ---------- 3. decide ---------- */

type It = Live & { bits: Bits; hash: string; score: number; engaged: boolean; px: number };

const ref = (x: Live): Ref => ({ id: x.id, name: x.name, path: x.path, media: x.media });

/** Keep the one people engage with most, then the biggest picture, then the biggest file, then the oldest. */
function better(a: It, b: It): boolean {
  if (a.score !== b.score) return a.score > b.score;
  if (a.px !== b.px) return a.px > b.px;
  if ((a.size ?? 0) !== (b.size ?? 0)) return (a.size ?? 0) > (b.size ?? 0);
  const ta = a.created ? Date.parse(a.created) : Infinity;
  const tb = b.created ? Date.parse(b.created) : Infinity;
  return ta < tb;
}

export async function buildPlan(live: Map<string, Live>): Promise<Plan> {
  const ids = [...live.keys()];
  await ensureFileLockTables();
  const protectedFiles = new Set((await allLocked()).map(r => r.file_id));
  const versioned = new Set((await q<{ file_id: string }>`SELECT file_id FROM versions`).map(r => r.file_id));
  const ign = new Set((await q<{ a: string; b: string }>`SELECT a, b FROM dup_ignores`).map(r => `${r.a}|${r.b}`));
  const ignored = (x: string, y: string) => ign.has(x < y ? `${x}|${y}` : `${y}|${x}`);

  const saves = await q<{ file_id: string; likes: number; saves: number }>`
    SELECT i.file_id, count(DISTINCT l.owner) FILTER (WHERE l.is_default)::int AS likes, count(*)::int AS saves
      FROM fav_items i JOIN fav_lists l ON l.id = i.list_id
     WHERE i.file_id = ANY(${ids}::text[]) GROUP BY i.file_id`;
  const comments = await q<{ file_id: string; n: number }>`
    SELECT file_id, count(*)::int AS n FROM comments
     WHERE deleted_at IS NULL AND file_id = ANY(${ids}::text[]) GROUP BY file_id`;
  const views = await q<{ file_id: string; n: number }>`
    SELECT file_id, count(*)::int AS n FROM file_views WHERE file_id = ANY(${ids}::text[]) GROUP BY file_id`;
  const sm = new Map(saves.map(s => [s.file_id, s]));
  const cm = new Map(comments.map(c => [c.file_id, c.n]));
  const vm = new Map(views.map(v => [v.file_id, v.n]));

  const make = (f: Live, hash: string, bits: Bits): It => {
    const s = sm.get(f.id);
    const c = cm.get(f.id) ?? 0;
    return {
      ...f,
      hash,
      bits,
      score: (s?.likes ?? 0) * 3 + (s?.saves ?? 0) + c * 2 + (vm.get(f.id) ?? 0) * 0.1,
      engaged: (s?.saves ?? 0) > 0 || c > 0,
      px: (f.w ?? 0) * (f.h ?? 0)
    };
  };

  const imageIds = ids.filter(id => live.get(id)!.media === 'image');
  const videoIds = ids.filter(id => live.get(id)!.media === 'video');

  const imgRows = imageIds.length
    ? await q<{ file_id: string; hash: string }>`
        SELECT file_id, hash FROM image_hashes WHERE algo = ${ALGO} AND file_id = ANY(${imageIds}::text[])`
    : [];
  const vidRows = videoIds.length
    ? await q<{ file_id: string; sum: string; size: string | number }>`
        SELECT file_id, sum, size FROM video_sums WHERE file_id = ANY(${videoIds}::text[])`
    : [];

  const images: It[] = imgRows
    .filter(r => !versioned.has(r.file_id))
    .map(r => make(live.get(r.file_id)!, r.hash, split(r.hash)));
  const videos: It[] = vidRows
    .filter(r => !versioned.has(r.file_id) && Number(r.size) === live.get(r.file_id)!.size)
    .map(r => make(live.get(r.file_id)!, r.sum, [0, 0]));

  const trash: Entry[] = [];
  const archive: Entry[] = [];
  const flagged: Entry[] = [];
  const gone = new Set<string>();

  /* Candidate copies only: matching visual or sampled-byte hashes are not proof of byte identity. */
  const exact = new Map<string, It[]>();
  for (const it of [...images, ...videos]) {
    if (!it.size) continue;
    const k = `${it.media}|${it.hash}|${it.size}`;
    const g = exact.get(k);
    if (g) g.push(it); else exact.set(k, [it]);
  }
  for (const g of exact.values()) {
    if (g.length < 2) continue;
    const keep = g.reduce((a, b) => (better(b, a) ? b : a));
    for (const o of g) {
      if (o === keep || ignored(o.id, keep.id)) continue;
      const e: Entry = { ...ref(o), keep: ref(keep), sim: 100, why: 'Matching fingerprint and size; byte verification required' };
      if (o.folder !== keep.folder) flagged.push({ ...e, why: 'Matching fingerprint in another board; review manually' });
      else if (protectedFiles.has(o.id) || protectedFiles.has(keep.id)) flagged.push({ ...e, why: 'Locked file; review manually' });
      else if (o.engaged) flagged.push({ ...e, why: 'Matching fingerprint; saved or commented on' });
      else { trash.push(e); gone.add(o.id); }
    }
  }

  /* look-alikes (images only — videos have no picture to compare) */
  const rest = images.filter(i => !gone.has(i.id));
  const parent = rest.map((_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (let i = 0; i < rest.length; i++) {
    for (let j = i + 1; j < rest.length; j++) {
      const a = rest[i];
      const b = rest[j];
      const d = bitsDiff(a.bits, b.bits);
      if (d > MAX_DIFF) continue;
      if (d === 0 && a.size && a.size === b.size) continue; // exact pair already decided
      if (ignored(a.id, b.id)) continue;
      parent[find(i)] = find(j);
    }
  }
  const groups = new Map<number, It[]>();
  rest.forEach((it, i) => {
    const r = find(i);
    const g = groups.get(r);
    if (g) g.push(it); else groups.set(r, [it]);
  });
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const keep = g.reduce((a, b) => (better(b, a) ? b : a));
    for (const m of g) {
      if (m === keep || ignored(m.id, keep.id)) continue;
      const d = bitsDiff(m.bits, keep.bits);
      if (d > MAX_DIFF) continue;             // only archive what directly resembles the one kept
      if (d === 0 && m.size && m.size === keep.size) continue;
      const sim = similarity(d);
      const e: Entry = { ...ref(m), keep: ref(keep), sim, why: d === 0 ? 'Looks identical (different file)' : `${sim}% similar` };
      if (m.folder !== keep.folder) flagged.push({ ...e, why: `${e.why}, in another board` });
      else if (m.engaged) flagged.push({ ...e, why: `${e.why}, but someone liked or commented on it` });
      else flagged.push({ ...e, why: `${e.why}; review visually before moving` });
    }
  }

  return {
    at: new Date().toISOString(),
    applied: false,
    files: images.length + videos.length,
    trash: trash.slice(0, MAX_ACTIONS),
    archive: archive.sort((a, b) => b.sim - a.sim).slice(0, MAX_ACTIONS),
    flagged: flagged.slice(0, 200)
  };
}

/* ---------- 4. act ---------- */

async function applyPlan(ik: ImageKit, plan: Plan, deadline: number) {
  let trashed = 0;
  let archived = 0;
  let failed = 0;
  let unfinished = false;

  const confirmed: Entry[] = [];
  for (const e of plan.trash) {
    if (Date.now() > deadline) { unfinished = true; break; }
    try {
      const verification = await verifyDuplicate(ik, e.id, e.keep.id, [e.path, e.keep.path]);
      if (verification !== 'identical') {
        plan.flagged.push({ ...e, why: verification === 'too-large' ? 'Over 32 MB; review manually' : 'Original bytes differ; review manually' });
        continue;
      }
      if (Date.now() > deadline) { unfinished = true; break; }
      // Trash is recoverable; do not transfer or delete user engagement metadata.
      await moveToTrash(ik, e.id, ACTOR);
      confirmed.push({ ...e, why: 'SHA-256 verified byte-identical original' });
      trashed++;
    } catch (err) {
      failed++;
      plan.flagged.push({ ...e, why: 'Verification or move failed; review manually' });
      console.warn('[autoclean trash]', e.name, errMsg(err));
    }
  }
  plan.trash = confirmed;
  for (const e of plan.archive) {
    if (unfinished || Date.now() > deadline) { unfinished = true; break; }
    try {
      await moveToArchive(ik, e, { keptId: e.keep.id, similarity: e.sim, reason: e.why, actor: ACTOR });
      archived++;
    } catch (err) {
      failed++;
      console.warn('[autoclean archive]', e.name, errMsg(err));
    }
  }

  if (trashed || archived) await invalidateCounts();
  if (trashed) await logEvent({ actor: ACTOR, action: 'autoclean_trash', target: `${trashed} exact copies`, ip: 'auto' });
  if (archived) await logEvent({ actor: ACTOR, action: 'autoclean_archive', target: `${archived} look-alikes`, ip: 'auto' });
  return { trashed, archived, failed, unfinished };
}

/* ---------- the whole run ---------- */

export type RunResult = {
  stage: 'off' | 'listing' | 'fingerprinting' | 'waiting' | 'previewed' | 'cleaned';
  message: string;
  hashed: number;
  remaining: number;
};

export async function runAutoClean(
  ik: ImageKit,
  opts: { trigger: 'cron' | 'manual'; preview?: boolean }
): Promise<RunResult> {
  await ensureAutoCleanTables();
  const deadline = Date.now() + BUDGET_MS;
  const st = await getState();

  const record = (r: { hashed?: number; trashed?: number; archived?: number; flagged?: number; failed?: number; note: string }) =>
    q`INSERT INTO autoclean_runs (trigger, mode, hashed, trashed, archived, flagged, failed, note)
      VALUES (${opts.trigger}, ${opts.preview ? 'preview' : st.mode}, ${r.hashed ?? 0}, ${r.trashed ?? 0},
              ${r.archived ?? 0}, ${r.flagged ?? 0}, ${r.failed ?? 0}, ${r.note.slice(0, 500)})`;

  if (st.mode === 'off' && opts.trigger === 'cron') {
    return { stage: 'off', message: 'Auto-clean is off.', hashed: 0, remaining: 0 };
  }

  const { live, complete } = await listLive(ik, deadline - 25_000);
  if (!complete) {
    await record({ note: 'Library listing ran out of time' });
    return { stage: 'listing', message: 'The library took too long to list — it will carry on next run.', hashed: 0, remaining: 0 };
  }

  const h = await hashMissing(ik, live, deadline - 15_000);
  const failNote = h.failed ? ` · failed: ${h.why}` : '';
  const skipNote = h.skipped ? ` · ${h.skipped} skipped (failed ${MAX_TRIES} times)` : '';

  if (h.remaining > 0) {
    await record({ hashed: h.hashed, failed: h.failed, note: `${h.remaining} still to fingerprint${failNote}${skipNote}` });
    return {
      stage: 'fingerprinting',
      message: `Fingerprinted ${h.hashed}; ${h.remaining} to go${h.failed ? `, ${h.failed} failed (${h.why})` : ''}. Press again (or it continues tonight).`,
      hashed: h.hashed,
      remaining: h.remaining
    };
  }

  const due = opts.trigger === 'manual' || st.pending || !st.lastClean || Date.now() - Date.parse(st.lastClean) > WEEK_MS;
  if (!due) {
    if (h.hashed || h.failed) await record({ hashed: h.hashed, failed: h.failed, note: `Fingerprinted new uploads${failNote}${skipNote}` });
    return { stage: 'waiting', message: 'Up to date. The weekly clean is not due yet.', hashed: h.hashed, remaining: 0 };
  }

  const plan = await buildPlan(live);
  const act = st.mode === 'on' && !opts.preview;
  const notChecked = live.size - plan.files;

  if (act) {
    const r = await applyPlan(ik, plan, deadline);
    plan.applied = true;
    plan.result = r;
    await savePlan(plan);
    await q`UPDATE autoclean_state SET pending = ${r.unfinished}, last_clean = now() WHERE id = 1`;
    await record({
      hashed: h.hashed, trashed: r.trashed, archived: r.archived, flagged: plan.flagged.length, failed: r.failed + h.failed,
      note: (r.unfinished ? 'Ran out of time — continues next run' : 'Cleaned') + failNote + skipNote
    });
    return {
      stage: 'cleaned',
      message: `Moved ${r.trashed} exact copies to Trash and ${r.archived} look-alikes to Archive.` +
        (r.failed ? ` ${r.failed} failed.` : '') + (r.unfinished ? ' More next run.' : '') +
        (notChecked ? ` ${notChecked} files couldn't be fingerprinted and were left alone.` : ''),
      hashed: h.hashed,
      remaining: 0
    };
  }

  await savePlan(plan);
  if (!opts.preview) await q`UPDATE autoclean_state SET last_clean = now(), pending = false WHERE id = 1`;
  await record({
    hashed: h.hashed, flagged: plan.flagged.length, failed: h.failed,
    note: `Report: would verify ${plan.trash.length} trash candidates, archive ${plan.archive.length}${failNote}${skipNote}`
  });
  return {
    stage: 'previewed',
    message: `Report ready: ${plan.trash.length} candidates to verify, ${plan.archive.length} to Archive, ${plan.flagged.length} need your look. Nothing was moved.` +
      (notChecked ? ` (${notChecked} files couldn't be fingerprinted and aren't included.)` : ''),
    hashed: h.hashed,
    remaining: 0
  };
}