import { ImageResponse } from 'next/og';
import { Logo } from '../logo';

export const runtime = 'edge';

export async function GET(_req: Request, ctx: { params: Promise<{ size: string }> }) {
  const n = Number((await ctx.params).size);
  const size = n === 512 ? 512 : 192;
  return new ImageResponse(<Logo size={size} />, { width: size, height: size });
}