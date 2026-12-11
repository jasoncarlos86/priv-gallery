const ITERATIONS = 310_000;

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.length % 2 === 0 ? hex : '0' + hex;
  const out = new Uint8Array(new ArrayBuffer(clean.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function bytesToHex(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, '0');
  return s;
}

function toBuffer(u: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(u.byteLength);
  new Uint8Array(copy).set(u);
  return copy;
}

export async function derive(password: string, salt: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw', toBuffer(new TextEncoder().encode(password)), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: toBuffer(salt), iterations: ITERATIONS, hash: 'SHA-256' }, key, 256);
  return new Uint8Array(bits);
}

export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export function randomHex(n: number): string {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return bytesToHex(b);
}

export async function hashPassword(password: string): Promise<{ salt: string; hash: string }> {
  const salt = randomHex(16);
  const h = await derive(password, hexToBytes(salt));
  return { salt, hash: bytesToHex(h) };
}

/** Always does the full work, even for a missing user, so timing reveals nothing. */
export async function checkPassword(password: string, saltHex: string, hashHex: string): Promise<boolean> {
  const got = await derive(password, hexToBytes(saltHex || '00'.repeat(16)));
  return !!hashHex && sameBytes(got, hexToBytes(hashHex));
}