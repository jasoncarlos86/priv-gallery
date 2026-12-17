import { createHash } from 'crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { q } from '@/lib/db';
import { getViewer } from '@/lib/users';
import { ikClient, mediaOf, signedUrl, dim, errMsg } from '@/lib/imagekit';
import { allFiles } from '@/lib/library';
import { ensureTagTables, cleanTag } from '@/lib/tags';
import { DEFAULT_GROUPS } from '@/lib/autotag-groups';
import { logEvent } from '@/lib/log';
import { clientIp } from '@/lib/ip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const PENDING_BATCH = 300;
const noStore = { headers: { 'Cache-Control': 'private, no-store' } };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function getConfig() {
  await ensureTagTables();
  const [r] = await q<{ groups: string; threshold: number }>`SELECT groups, threshold FROM autotag_config WHERE id = 1`;
  return r ?? { groups: DEFAULT_GROUPS, threshold: 0.6 };
}

/** Changing the label groups makes every picture worth another look; changing the threshold doesn't. */
const versionOf = (groups: string) => createHash('sha1').update(groups.trim()).digest('hex').slice(0, 12);

export async function GET(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Auto-tagging needs the database', 500);
    const ik = ikClient();
    if (!ik) return fail('ImageKit keys are not configured', 500);

    const cfg = await getConfig();
    const version = versionOf(cfg.groups);
    const images = (await allFiles(ik)).filter(f => mediaOf(f) === 'image');
    const done = new Set((await q<{ file_id: string }>`
      SELECT file_id FROM autotag_done WHERE version = ${version}`).map(r => r.file_id));
    const [auto] = await q<{ n: number }>`SELECT count(*)::int AS n FROM file_tags WHERE source = 'auto'`;

    const left = images.filter(f => !done.has(f.fileId));
    return NextResponse.json({
      groups: cfg.groups,
      threshold: cfg.threshold,
      version,
      total: images.length,
      done: images.length - left.length,
      autoTags: auto?.n ?? 0,
      pending: left.slice(0, PENDING_BATCH).map(f => ({
        id: f.fileId,
        name: f.name,
        thumb: signedUrl(ik, f.filePath, [{ width: '320', quality: '70' }])
      }))
    }, noStore);
  } catch (e) {
    console.error('[autotag get]', e);
    return fail(errMsg(e), 500);
  }
}

type Result = { fileId?: unknown; picks?: unknown };

export async function POST(req: NextRequest) {
  try {
    const v = await getViewer(req);
    if (v?.role !== 'admin') return fail('forbidden', 403);
    if (!process.env.DATABASE_URL) return fail('Auto-tagging needs the database', 500);
    await ensureTagTables();

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const op = String(body?.op ?? '');

    /* save the label groups and how sure the model must be */
    if (op === 'config') {
      const groups = String(body?.groups ?? '').slice(0, 8000);
      const threshold = Math.min(0.95, Math.max(0.3, Number(body?.threshold) || 0.6));
      if (!groups.trim()) return fail('Write at least one group');
      await q`
        INSERT INTO autotag_config (id, groups, threshold, updated_at) VALUES (1, ${groups}, ${threshold}, now())
        ON CONFLICT (id) DO UPDATE SET groups = EXCLUDED.groups, threshold = EXCLUDED.threshold, updated_at = now()`;
      return NextResponse.json({ ok: true, version: versionOf(groups) }, noStore);
    }

    /* tags the browser worked out for a batch of pictures */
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
        }
        await q`
          INSERT INTO autotag_done (file_id, version) VALUES (${fileId}, ${version})
          ON CONFLICT (file_id) DO UPDATE SET version = EXCLUDED.version, at = now()`;
      }
      return NextResponse.json({ ok: true, added }, noStore);
    }

    /* look at every picture again (e.g. after a better set of labels) */
    if (op === 'rescan') {
      await q`DELETE FROM autotag_done`;
      return NextResponse.json({ ok: true }, noStore);
    }

    /* undo everything the auto-tagger did */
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