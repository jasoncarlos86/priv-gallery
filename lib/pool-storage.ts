import { ImageKitClient, type IKFile } from './imagekit';
import { isPoolId, parsePoolReal, storageNodes } from './pool-config';
import type { Place } from './places';

/** The endpoint fingerprint is persisted alongside the physical filename in file_places.real_path.
 * Replacing an account's credentials cannot silently redirect an old asset to another account. */
export function poolClient(real: string) {
  const locator = parsePoolReal(real);
  if (!locator) return null;
  const node = storageNodes().find(n => n.identity === locator.identity);
  if (!node) throw Object.assign(new Error('The storage account for this file is unavailable or has changed'), { status: 503 });
  return { client: new ImageKitClient(node.privateKey, node.endpoint), node, path: '/' + locator.name };
}
export function rawPoolId(place: Place) {
  const parsed = /^p(\d+)_(.+)$/.exec(place.id);
  if (!parsed || !isPoolId(place.id)) throw new Error('Invalid storage ID');
  const location = poolClient(place.real);
  if (!location || location.node.slot !== Number(parsed[1])) throw new Error('Storage account identity mismatch');
  return { ...location, id: parsed[2] };
}
export async function poolDetails(place: Place): Promise<IKFile> {
  const loc = rawPoolId(place);
  const file = await loc.client.getFileDetails(loc.id) as IKFile;
  if (file.fileId !== loc.id || file.filePath !== loc.path) throw Object.assign(new Error('Stored asset location changed outside Priv Gallery'), {status: 409});
  return file;
}
export async function deletePoolFile(place: Place) {
  const loc = rawPoolId(place);
  await loc.client.deleteFile(loc.id).catch(e => { if ((e as {status?: number}).status !== 404) throw e; });
}
