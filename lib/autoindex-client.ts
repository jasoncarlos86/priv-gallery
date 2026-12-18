/*
 * Right after an upload: the admin's browser reads each new picture (or a video's thumbnail)
 * straight from the file on this device, and saves its direction and auto tags —
 * so new uploads show up in Similar, smart search and tags without a separate run.
 */
import { loadClip } from './clip-client';
import { parseGroups, allPrompts, labelVectors, pickTags } from './autotag-groups';

export type ToIndex = { fileId: string; blob: Blob };
type Cfg = { groups: string; threshold: number; model: string; version: string };
type Result = { fileId: string; picks: { name: string; score: number }[]; vec: number[] };

async function send(version: string, results: Result[]) {
  if (!results.length) return;
  await fetch('/api/admin/autotag', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ op: 'apply', version, results })
  });
}

export async function indexNew(list: ToIndex[], onProgress: (msg: string) => void): Promise<number> {
  if (!list.length) return 0;
  const r = await fetch('/api/admin/autotag?config=1', { cache: 'no-store' });
  if (!r.ok) throw new Error('Could not read the auto-tag settings');
  const cfg = (await r.json()) as Cfg;

  const clip = await loadClip(cfg.model, onProgress);
  const groups = parseGroups(cfg.groups);
  let vecs = new Map<ReturnType<typeof parseGroups>[number]['labels'][number], Float32Array>();
  if (groups.length) {
    const prompts = allPrompts(groups);
    const embs = await clip.texts(prompts);
    vecs = labelVectors(groups, new Map(prompts.map((p, i) => [p, embs[i]])));
  }

  let done = 0;
  let batch: Result[] = [];
  for (const it of list) {
    onProgress(`Preparing Similar & tags… ${done + 1} of ${list.length}`);
    try {
      const img = await clip.imageBlob(it.blob);
      batch.push({
        fileId: it.fileId,
        picks: groups.length ? pickTags(img, groups, vecs, cfg.threshold) : [],
        vec: Array.from(img, x => Math.round(x * 1e5) / 1e5)
      });
      done++;
    } catch {
      // this one can be done later from Settings → Tags → Auto-tag
    }
    if (batch.length >= 10) { await send(cfg.version, batch); batch = []; }
  }
  await send(cfg.version, batch);
  onProgress('');
  return done;
}