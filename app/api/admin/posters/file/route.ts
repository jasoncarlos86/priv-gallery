import { NextResponse, type NextRequest } from 'next/server';
import { getViewer } from '@/lib/users';
import { gallery, ikClient, ikx, errMsg, mediaOf, originalUrl, type IKFile } from '@/lib/imagekit';
import { isR2 } from '@/lib/r2';
import { loadHold } from '@/lib/r2-hold';
import { pieceOf } from '@/lib/pieces';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const fail = (error: string, status: number) => NextResponse.json({ error }, { status, headers });

/**
 * Admin: a video from our own address, a few MB per request. The thumbnail maker needs it when the browser may not
 * read the video straight from the storage (no CORS rule), and it is where the real reason comes from when nothing works.
 */
export async function GET(req: NextRequest) {
  try {
    if ((await getViewer(req))?.role !== 'admin') return fail('forbidden', 403);
    const id = req.nextUrl.searchParams.get('id') ?? '', ik = ikClient();
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(id)) return fail('Unknown file', 400);
    if (!ik) return fail('ImageKit keys are not configured', 500);
    const hold = await loadHold();
    const f = await ikx(ik).getFileDetails(id).catch(e => { if ((e as { status?: number }).status === 404) return null; throw e; }) as IKFile | null;
    if (!f?.filePath) return fail('This video is not in the storage any more', 404);
    if (mediaOf(f) !== 'video') return fail('This is not a video', 400);
    const inR2 = isR2(gallery()?.g.places.get(id)?.real), where = inR2 ? 'Cloudflare R2' : 'ImageKit';
    if (inR2 && hold.reads) return fail(`${hold.reads}, so nothing in R2 can be opened right now`, 503);
    const src = originalUrl(ik, f.filePath);
    if (!src) return fail('This video is in Cloudflare R2, but the R2 settings of this site do not match its bucket', 503);

    const p = pieceOf(req.headers.get('range'));
    if (!p) return fail('Bad range', 416);
    const r = await fetch(src, { headers: { Range: `bytes=${p.from}-${p.to}` }, cache: 'no-store', signal: AbortSignal.timeout(50_000) });
    if (r.status === 416) return new NextResponse(null, { status: 416, headers });
    if (!r.ok || !r.body) {
      const said = (await r.text().catch(() => '')).slice(0, 300), more = /<Code>(\w+)<\/Code>/.exec(said)?.[1] ?? /"message"\s*:\s*"([^"]{1,120})/.exec(said)?.[1] ?? '';
      const why = r.status === 404 ? `This video is not in ${where} any more`
        : !inR2 && [402, 403, 429].includes(r.status) ? `ImageKit refuses to hand out its videos (${r.status}). Usually its free month is used up`
        : `${where} did not hand over the video (${r.status})`;
      return fail(more ? `${why}: ${more}` : why, r.status === 404 ? 404 : 502);
    }
    const part = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(r.headers.get('content-range') ?? '');
    if (r.status !== 206 || !part) { // the storage gave everything: cut the piece out here
      const total = Number(r.headers.get('content-length')) || Number(f.size) || 0;
      if (!total || p.from >= total) { await r.body.cancel(); return new NextResponse(null, { status: 416, headers }); }
      const to = Math.min(p.to, total - 1);
      return new NextResponse(cut(r.body, p.from, to), { status: 206, headers: { ...headers, 'Content-Type': f.mime || 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${p.from}-${to}/${total}`, 'Content-Length': String(to - p.from + 1) } });
    }
    return new NextResponse(r.body, {
      status: 206,
      headers: { ...headers, 'Content-Type': f.mime || 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Range': part[0], 'Content-Length': String(Number(part[2]) - Number(part[1]) + 1) }
    });
  } catch (e) {
    console.error('[poster source]', errMsg(e));
    return fail(errMsg(e), 502);
  }
}

function cut(body: ReadableStream<Uint8Array>, from: number, to: number): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let at = 0;
  return new ReadableStream({
    async pull(c) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return c.close();
        const a = Math.max(0, from - at), b = Math.min(value.length, to + 1 - at);
        at += value.length;
        if (a < b) c.enqueue(value.subarray(a, b));
        if (at > to) { c.close(); void reader.cancel().catch(() => {}); return; }
        if (a < b) return;
      }
    },
    cancel: () => reader.cancel()
  });
}
