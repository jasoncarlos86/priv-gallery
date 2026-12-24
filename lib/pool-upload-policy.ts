/** Explicit capacity rejection only. Timeout, unknown response and 5xx can mean a write succeeded. */
export function canTryAnotherNode(status: number, message = '') {
  return status === 413 || status === 507 ||
    (status === 400 || status === 403) && /storage (?:limit|quota|capacity)|upload (?:size|limit)|file (?:size|too large)|maximum (?:file|upload) size|quota (?:exceeded|reached)/i.test(message);
}
