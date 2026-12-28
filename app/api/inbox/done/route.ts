import { NextResponse } from 'next/server';
import { takeRateLimit, limited } from '@/lib/rate-limit';
import { clientIp } from '@/lib/ip';
import { q } from '@/lib/db';
import { ikClient, ikx, INBOX, isInboxPath, type IKFile } from '@/lib/imagekit';
import { keyOk, ensureInboxTable } from '@/lib/inbox';
import { verifyInboxPool } from '@/lib/inbox-pool';
import { arrivedFile } from '@/lib/inbox-place';
import { ensurePlaceTables, placeData } from '@/lib/places';
import { gallery } from '@/lib/imagekit';
import { invalidateCounts } from '@/lib/counts';
import { isPoolId } from '@/lib/pool-config';
import { recordFiles } from '@/lib/recent';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60; // makes the small copies of a picture in R2

const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;

/** Short labels: tidied up. */
const clip = (v: unknown, n: number) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  return s || null;
};
/** Prompts: kept exactly as written — spaces, tabs and line breaks included. */
const exact = (v: unknown, n: number) => {
  if (typeof v !== 'string') return null;
  const s = v.slice(0, n);
  return s.trim() ? s : null;
};

/** The Grok script reports a finished upload: { fileId, note?, source?, batch?, batchLabel?, prompt? }. */
export async function POST(req: Request) {
  try {
    const ipLimit = await takeRateLimit('inbox-done-ip', clientIp(req), 240, 60);
    if (!ipLimit.allowed) return limited(ipLimit.retryAfter);
    if (!(await keyOk(req))) return NextResponse.json({ error: 'Wrong or missing inbox key' }, { status: 401 });
    const quota = await takeRateLimit('inbox-done', 'active-key', 180, 60);
    if (!quota.allowed) return limited(quota.retryAfter);
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const found = body?.protocol === 3 ? await arrivedFile(req, body.ticket) : null;
    const fileId = found ? found.id : String(body?.fileId ?? '');
    if (!ID_RE.test(fileId)) return NextResponse.json({ error: 'Bad file' }, { status: 400 });

    if (found ? found.real : typeof body?.ticket === 'string' && body.ticket) {
      const p = found ? { id: found.id, folder: INBOX, name: found.name, real: found.real!, file: found.data } : await verifyInboxPool(req,String(body?.ticket),fileId);
      await ensurePlaceTables();
      await ensureInboxTable();
      // Never overwrite an existing row: a duplicate or delayed completion must not move
      // a filed/deleted asset back into the inbox. Metadata and placement commit together.
      const rows = await q<{file_id:string}>`
        WITH inserted AS (
          INSERT INTO file_places(file_id,folder,name,real_path,data,settled)
          VALUES (${p.id},${p.folder},${p.name},${p.real},${JSON.stringify(placeData(p.file))}::jsonb,true)
          ON CONFLICT (file_id) DO NOTHING RETURNING file_id
        ), eligible AS (
          SELECT file_id FROM inserted
          UNION
          SELECT file_id FROM file_places WHERE file_id=${p.id} AND NOT gone AND folder=${p.folder} AND real_path=${p.real}
        )
        INSERT INTO inbox_items(file_id,note,source,batch,batch_label,prompt)
        SELECT file_id,${clip(body?.note,200)},${clip(body?.source,500)},${clip(body?.batch,80)},${clip(body?.batchLabel,60)},${exact(body?.prompt,4000)} FROM eligible
        ON CONFLICT (file_id) DO UPDATE SET note=COALESCE(EXCLUDED.note,inbox_items.note),source=COALESCE(EXCLUDED.source,inbox_items.source),
          batch=COALESCE(EXCLUDED.batch,inbox_items.batch),batch_label=COALESCE(EXCLUDED.batch_label,inbox_items.batch_label),prompt=COALESCE(EXCLUDED.prompt,inbox_items.prompt)
        RETURNING file_id`;
      if (!rows.length) return NextResponse.json({error:'Upload already filed, deleted, or conflicting; check the inbox before retrying'},{status:409});
      await found?.after();
      const g=gallery()?.g;
      await g?.places.sync(0);
      g?.forget();
      await invalidateCounts().catch(()=>{});
      return NextResponse.json({ok:true,fileId:p.id},{headers:{'Cache-Control':'no-store'}});
    }
    if (!found && isPoolId(fileId)) return NextResponse.json({error:'Pooled upload requires its completion ticket'},{status:400});
    const ik = ikClient();
    if (!ik) return NextResponse.json({ error: 'ImageKit is not configured' }, { status: 500 });
    const d = (await ikx(ik).getFileDetails(fileId).catch(() => null)) as IKFile | null;
    if (!d?.filePath || d.fileId !== fileId || !isInboxPath(d.filePath)) return NextResponse.json({ error: 'Not an inbox file' }, { status: 400 });

    await ensureInboxTable();
    await q`
      INSERT INTO inbox_items (file_id, note, source, batch, batch_label, prompt)
      VALUES (${fileId}, ${clip(body?.note, 200)}, ${clip(body?.source, 500)},
              ${clip(body?.batch, 80)}, ${clip(body?.batchLabel, 60)}, ${exact(body?.prompt, 4000)})
      ON CONFLICT (file_id) DO UPDATE
         SET note = COALESCE(EXCLUDED.note, inbox_items.note),
             source = COALESCE(EXCLUDED.source, inbox_items.source),
             batch = COALESCE(EXCLUDED.batch, inbox_items.batch),
             prompt = COALESCE(EXCLUDED.prompt, inbox_items.prompt),
             batch_label = COALESCE(EXCLUDED.batch_label, inbox_items.batch_label)`;
    await recordFiles(ik, [fileId]).catch(() => {}); // shows in the inbox before ImageKit's list catches up
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    const status = (e as {status?:number}).status;
    if (status === 404 && (e as {missing?:boolean}).missing) return NextResponse.json({error:(e as Error).message,missing:true},{status,headers:{'Cache-Control':'no-store'}});
    if (status && [400,403,409,503].includes(status)) return NextResponse.json({error:status===503?'Storage unavailable; retry completion only':(e as Error).message},{status,headers:{'Cache-Control':'no-store'}});
    console.error('[inbox done]', e);
    return NextResponse.json({ error: 'Could not record' }, { status: 500 });
  }
}