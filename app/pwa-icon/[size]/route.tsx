import sharp from 'sharp';

export const runtime = 'nodejs';

// the app's dark background — also fills the "maskable" icon Android crops into shapes
const BG = '#111111';
const SIZES = new Set([32, 180, 192, 512]);

/** App icons in any needed size, made from /public/logo.png. ?maskable=1 adds a safe margin. */
export async function GET(req: Request, ctx: { params: Promise<{ size: string }> }) {
  const { size: raw } = await ctx.params;
  const size = Number(raw);
  if (!SIZES.has(size)) return new Response('Not found', { status: 404 });
  const maskable = new URL(req.url).searchParams.get('maskable') === '1';

  const src = await fetch(new URL('/logo.png', req.url));
  if (!src.ok) return new Response('public/logo.png is missing', { status: 404 });
  const input = Buffer.from(await src.arrayBuffer());

  // Android may cut a maskable icon into a circle — keep the logo inside the middle ~72%
  const inner = maskable ? Math.round(size * 0.72) : size;
  const logo = await sharp(input)
    .resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();

  const out = await sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: maskable ? BG : { r: 0, g: 0, b: 0, alpha: 0 }
    }
  })
    .composite([{ input: logo, gravity: 'center' }])
    .png()
    .toBuffer();

  return new Response(new Uint8Array(out), {
    headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400, s-maxage=604800' }
  });
}