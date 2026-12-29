import { NextResponse, after, type NextRequest } from 'next/server';
import { maybeCheckUsage, notices } from '@/lib/guard';
import { rescueStep } from '@/lib/rescue';
import { onlineNow } from '@/lib/presence';
import { getViewer } from '@/lib/users';
import { q, ensureSchema } from '@/lib/db';
import { ensureInboxTable } from '@/lib/inbox';
import { ALGO } from '@/lib/fingerprint';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=60;
const headers={'Cache-Control':'private, no-store'};

/** Lightweight DB-only update feed. No ImageKit list calls and no personal media metadata. */
export async function GET(req:NextRequest){
  try{
    if((await getViewer(req))?.role!=='admin')return NextResponse.json({error:'Forbidden'},{status:403,headers});
    if(req.nextUrl.searchParams.get('online')==='1')return NextResponse.json({online:await onlineNow()},{headers});
    await ensureSchema();await ensureInboxTable();
    const [counts]=await q<{reports:number;inbox:number;signups:number;indexed:number;revision:string}>`
      SELECT (SELECT count(DISTINCT file_id)::int FROM reports WHERE status='open') AS reports,
             (SELECT count(*)::int FROM inbox_items) AS inbox,
             (SELECT count(*)::int FROM gallery_users WHERE status='pending') AS signups,
             (SELECT count(*)::int FROM image_hashes WHERE algo=${ALGO}) AS indexed,
             concat_ws('|',
               (SELECT count(*)::text||':'||coalesce(max(seen_at)::text,'') FROM image_hashes WHERE algo=${ALGO}),
               (SELECT count(*)::text||':'||coalesce(max(linked_at)::text,'') FROM versions),
               (SELECT count(*)::text FROM dup_ignores),
               (SELECT coalesce(max(id),0)::text FROM activity_log WHERE action LIKE 'file_%' OR action LIKE 'inbox_%' OR action LIKE 'archive_%' OR action LIKE 'autoclean_%' OR action='folder_rename')
             ) AS revision`;
    const events=await q<{id:string;at:string;actor:string|null;action:string;target:string|null}>`
      SELECT id::text,at::text,actor,action,target FROM activity_log ORDER BY id DESC LIMIT 12`;
    after(()=>maybeCheckUsage().then(()=>rescueStep()).catch(e=>console.warn('[usage]',e)));
    const usage=await notices().catch(()=>[]);
    return NextResponse.json({ ...counts,events,notices:usage,online:await onlineNow().catch(()=>[]) },{headers});
  }catch(e){console.error('[admin live]',e);return NextResponse.json({error:'Live updates unavailable'},{status:503,headers});}
}
