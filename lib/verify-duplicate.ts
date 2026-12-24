import { createHash } from 'node:crypto';
import type ImageKit from 'imagekit';
import { ikx, signedUrl, isTrashPath, type IKFile } from './imagekit';

export const MAX_VERIFY_BYTES = 32 * 1024 * 1024;

/** Never infer byte identity from a perceptual hash or sampled video bytes. */
export async function digestOriginal(ik: ImageKit, file: IKFile): Promise<string> {
  const res = await fetch(signedUrl(ik, file.filePath, [{ original: 'true' }]), { cache: 'no-store', signal: AbortSignal.timeout(12000), redirect: 'error' });
  if (!res.ok || !res.body) throw new Error('Could not read original file');
  const reader = res.body.getReader();
  const hash = createHash('sha256');
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_VERIFY_BYTES || size > (file.size ?? 0)) throw new Error('Original exceeds verification limit');
      hash.update(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  if (size !== file.size) throw new Error('Original size changed; scan again');
  return hash.digest('hex');
}

export async function verifyDuplicate(ik: ImageKit, a: string, b: string, expected?: [string, string]): Promise<'identical' | 'different' | 'too-large'> {
  const [left,right] = await Promise.all([ikx(ik).getFileDetails(a), ikx(ik).getFileDetails(b)]) as IKFile[];
  if (!left.filePath || !right.filePath || isTrashPath(left.filePath) || isTrashPath(right.filePath)) throw new Error('File unavailable');
  if (expected && (left.filePath !== expected[0] || right.filePath !== expected[1])) throw new Error('File moved; scan again');
  if (!left.size || !right.size) throw new Error('Original size unavailable');
  if (left.size !== right.size) return 'different';
  if (left.size > MAX_VERIFY_BYTES) return 'too-large';
  const [x,y] = await Promise.all([digestOriginal(ik,left), digestOriginal(ik,right)]);
  return x === y ? 'identical' : 'different';
}
