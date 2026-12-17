import { createHash } from 'crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { ikClient, mediaOf, signedUrl, dim, errMsg } from '@/lib/imagekit';
import { allFiles } from '@/lib/library';
import { ensureTagTables, cleanTag } from '@/lib/tags';
import { DEFAULT_GROUPS } from '@/lib/autotag-groups';
import { ensureEmbedTable, toVector, EMBED_MODELS } from '@/lib/embeds';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const PENDING_BATCH = 300;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

let colsReady = false;
async function getConfig() {
  await ensureTagTables();
  await ensureEmbedTable();
  if (!colsReady) {
    await q`ALTER TABLE autotag_config ADD COLUMN IF NOT EXISTS model TEXT NOT NULL DEFAULT 'Xenova/clip-vit-base-patch32'`;
    colsReady = true;
  }
  const [r] = await q<{ groups: string; threshold: number; model: string }>`
    SELECT groups, threshold, model FROM autotag_config WHERE id = 1`;
  return r ?? { groups: DEFAULT_GROUPS, threshold: 0.6, model: EMBED_MODELS[0] };
}

/** New label groups or a different model make every picture worth another look; the threshold doesn't. */
const versionOf = (groups: string, model: string) =>
  createHash('sha1').update(`${groups.trim()}|${model}`).digest('hex').slice(0, 12);

const thumbOf = (ik: NonNullable<ReturnType<typeof ikClient>>, path: string) =>
  signedUrl(ik, path, [{ width: '320', quality: '70' }]);

export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Auto-tagging needs the database', 500);
    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);

    const images = (await allFiles(ik)).filter(f => mediaOf(f) === 'image');

    /* a random handful for the preview — nothing is saved */
    const sample = Math.min(24, Math.max(0, parseInt(new URL(req.url).searchParams.get('sample') || '0', 10) || 0));
    if (sample) {
      const pool = [...images];
      const out = [];
      while (out.length < sample && pool.length) {
        const f = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
        out.push({ id: f.fileId, name: f.name, thumb: thumbOf(ik, f.filePath) });
      }
      return NextResponse.json({ sample: out }, noStore);
    }

    const cfg = await getConfig();
    const version = versionOf(cfg.groups, cfg.model);
    const done = new Set((await q<{ file_id: string }>`
      SELECT file_id FROM autotag_done WHERE version = ${version}`).map(r => r.file_id));
    const embedded = new Set((await q<{ file_id: string }>`
      SELECT file_id FROM image_embeds WHERE model = ${cfg.model}`).map(r => r.file_id));
    const [auto] = await q<{ n: number }>`SELECT count(*)::int AS n FROM file_tags WHERE source = 'auto'`;

    // a picture is finished once it's been tagged with these labels AND has its direction saved
    const left = images.filter(f => !done.has(f.fileId) || !embedded.has(f.fileId));
    return NextResponse.json({
      groups: cfg.groups,
      threshold: cfg.threshold,
      model: cfg.model,
      suggested: DEFAULT_GROUPS,
      version,
      total: images.length,
      done: images.length - left.length,
      indexed: images.filter(f => embedded.has(f.fileId)).length,
      autoTags: auto?.n ?? 0,
      pending: left.slice(0, PENDING_BATCH).map(f => ({ id: f.fileId, name: f.name, thumb: thumbOf(ik, f.filePath) }))
    }, noStore);
  } catch (e) {
    console.error('[autotag get]', e);
    return fail(errMsg(e), 500);
  }
}

type Result = { fileId?: unknown; picks?: unknown; vec?: unknown };

export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Auto-tagging needs the database', 500);
    const cfg = await getConfig();

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const op = String(body?.op ?? '');

    /* save the label groups, the model, and how sure it must be */
    if (op === 'config') {
      const groups = String(body?.groups ?? '').slice(0, 12000);
      const threshold = Math.min(0.95, Math.max(0.3, Number(body?.threshold) || 0.6));
      const model = EMBED_MODELS.includes(String(body?.model)) ? String(body?.model) : EMBED_MODELS[0];
      if (!groups.trim()) return fail('Write at least one group');
      await q`
        INSERT INTO autotag_config (id, groups, threshold, model, updated_at)
        VALUES (1, ${groups}, ${threshold}, ${model}, now())
        ON CONFLICT (id) DO UPDATE
           SET groups = EXCLUDED.groups, threshold = EXCLUDED.threshold, model = EXCLUDED.model, updated_at = now()`;
      return NextResponse.json({ ok: true, version: versionOf(groups, model) }, noStore);
    }

    /* tags (and the picture's direction) the browser worked out for a batch */
    if (op === 'apply') {
      const version = String(body?.version ?? '');
      if (!/^[0-9a-f]{12}$/.test(version)) return fail('Bad version');
      const results = (Array.isArray(body?.results) ? (body!.results as Result[]) : []).slice(0, 50);
      const ik = ikClient();
      if (!ik) return fail('ImageKit keys are not configured', 500);

      const byId = new Map((await allFiles(ik)).map(f => [f.fileId, f]));
      const tagIds = new Map<string, string>();
      let added = 0;

      for (const r of results) {
        const fileId = String(r.fileId ?? '');
        if (!ID_RE.test(fileId)) continue;
        const f = byId.get(fileId);
        const picks = (Array.isArray(r.picks) ? r.picks : [])
          .map(p => ({ name: cleanTag(String((p as { name?: unknown }).name ?? '')), score: Number((p as { score?: unknown }).score) || null }))
          .filter(p => p.name)
          .slice(0, 12);

        if (f) {
          for (const p of picks) {
            let tagId = tagIds.get(p.name);
            if (!tagId) {
              const [t] = await q<{ id: string }>`
                INSERT INTO tags (name) VALUES (${p.name})
                ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
                RETURNING id::text AS id`;
              tagId = t.id;
              tagIds.set(p.name, tagId);
            }
            const rows = await q`
              INSERT INTO file_tags (tag_id, file_id, file_path, file_name, media, width, height, size, created, source, score)
              SELECT ${tagId}::bigint, ${fileId}, ${f.filePath}, ${f.name}, 'image',
                     ${dim(f.width)}::int, ${dim(f.height)}::int,
                     ${typeof f.size === 'number' ? f.size : null}::bigint, ${f.createdAt ?? null}::timestamptz,
                     'auto', ${p.score}::real
               WHERE NOT EXISTS (SELECT 1 FROM autotag_rejects WHERE file_id = ${fileId} AND tag_id = ${tagId}::bigint)
              ON CONFLICT (tag_id, file_id) DO NOTHING
              RETURNING 1`;
            added += rows.length;
          }

          const vec = Array.isArray(r.vec) ? toVector(r.vec as number[]) : null;
          if (vec) {
            await q`
              INSERT INTO image_embeds (file_id, model, vec) VALUES (${fileId}, ${cfg.model}, ${vec}::vector)
              ON CONFLICT (file_id) DO UPDATE SET model = EXCLUDED.model, vec = EXCLUDED.vec, at = now()`;
          }
        }
        await q`
          INSERT INTO autotag_done (file_id, version) VALUES (${fileId}, ${version})
          ON CONFLICT (file_id) DO UPDATE SET version = EXCLUDED.version, at = now()`;
      }
      return NextResponse.json({ ok: true, added }, noStore);
    }

    /* look at every picture again */
    if (op === 'rescan') {
      await q`DELETE FROM autotag_done`;
      return NextResponse.json({ ok: true }, noStore);
    }

    /* undo everything the auto-tagger did (the pictures' directions stay for Similar and smart search) */
    if (op === 'clear') {
      const removed = await q`DELETE FROM file_tags WHERE source = 'auto' RETURNING 1`;
      await q`DELETE FROM autotag_done`;
      await q`DELETE FROM tags t WHERE NOT EXISTS (SELECT 1 FROM file_tags ft WHERE ft.tag_id = t.id)`;
      await logEvent({ actor: v.username, action: 'tag_delete', target: 'all auto tags', ip: clientIp(req), detail: `${removed.length} removed` });
      return NextResponse.json({ ok: true, removed: removed.length }, noStore);
    }

    return fail('Unknown operation');
  } catch (e) {
    console.error('[autotag action]', e);
    return fail(errMsg(e), 500);
  }
}