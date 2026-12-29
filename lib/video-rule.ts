/*
 * The rule: a video never goes to ImageKit, whoever sends it and whatever state R2 is in. Without room in
 * R2 the upload is refused and says why. Every place that hands out an ImageKit upload asks here first.
 */

const TYPES: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo',
  wmv: 'video/x-ms-wmv', flv: 'video/x-flv', mpg: 'video/mpeg', mpeg: 'video/mpeg', '3gp': 'video/3gpp', ogv: 'video/ogg', mts: 'video/mp2t', m2ts: 'video/mp2t'
};
/** The type a video's name stands for, for browsers that leave it empty. '' when the name is not a video's. */
export const videoTypeOf = (name: string): string => TYPES[/\.([a-z0-9]{2,5})$/i.exec(name.trim())?.[1]?.toLowerCase() ?? ''] ?? '';
export const isVideo = (mime: string, name = ''): boolean =>
  /^video\//i.test(mime.trim()) || (!/^(image|audio)\//i.test(mime.trim()) && !!videoTypeOf(name));
export const VIDEO_NEEDS_R2 = 'Videos are only kept in Cloudflare R2, never in ImageKit';
