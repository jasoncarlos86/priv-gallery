import { createHash } from 'node:crypto';

export type StorageNode = { slot: number; name: string; endpoint: string; publicKey: string; privateKey: string; identity: string; maxBytes: number };
export const poolEnabled = (env: Record<string,string|undefined> = process.env) => env.IMAGEKIT_POOL_ENABLED === 'true';
export const POOL_PREFIX = 'pgpool_';
export const isPoolId = (id: string) => /^p\d+_/.test(id);
export const isPoolPhysicalName = (name: string) => name.startsWith(POOL_PREFIX);
export function storageNodes(env: Record<string,string|undefined> = process.env): StorageNode[] {
  const nodes: StorageNode[] = [];
  for (let slot = 1; slot <= 50; slot++) {
    const suffix = slot === 1 ? '' : '_' + slot;
    const get = (name: string) => (env[name + suffix] || '').trim();
    const endpoint = get('IMAGEKIT_URL_ENDPOINT').replace(/\/+$/, '');
    const publicKey = get('IMAGEKIT_PUBLIC_KEY'), privateKey = get('IMAGEKIT_PRIVATE_KEY');
    if (!endpoint || !publicKey || !privateKey || !/^https:\/\/ik\.imagekit\.io\/[\w-]+(?:\/[\w-]+)?$/.test(endpoint)) continue;
    if (nodes.some(n => n.endpoint.split('/')[3].toLowerCase() === endpoint.split('/')[3].toLowerCase() || n.publicKey === publicKey)) continue;
    const max = Number(get('IMAGEKIT_MAX_UPLOAD_BYTES'));
    nodes.push({ slot, name: get('IMAGEKIT_NAME') || 'Account ' + slot, endpoint, publicKey, privateKey,
      identity: createHash('sha256').update(endpoint + '\0' + publicKey).digest('hex').slice(0, 24),
      maxBytes: Number.isSafeInteger(max) && max > 0 ? max : Number.MAX_SAFE_INTEGER });
  }
  return nodes;
}
export const poolFileId = (slot: number, rawId: string) => 'p' + slot + '_' + rawId;
export const poolReal = (node: StorageNode, name: string) => '/__pgpool/' + node.identity + '/' + name;
export function parsePoolReal(path: string) {
  const m = /^\/__pgpool\/([a-f0-9]{24})\/(pgpool_[\w.-]+)$/.exec(path);
  return m ? { identity: m[1], name: m[2] } : null;
}
export function candidates(nodes: StorageNode[], bytes: number, excluded: number[]) {
  return nodes.filter(n => bytes <= n.maxBytes && !excluded.includes(n.slot));
}
