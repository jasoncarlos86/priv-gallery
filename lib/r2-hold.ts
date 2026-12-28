import { getSetting, setSetting } from './settings';
import type { Hold, Pause } from './guard-rules';

/* Whether R2 may be used right now. Kept apart from lib/guard.ts because making a link can't wait for a question. */

type Kept = Hold & { pause: Pause };
const NONE: Kept = { writes: '', reads: '', pause: 'none' };
let now: Kept = NONE, at = 0;

export async function loadHold(maxAge = 30_000): Promise<Kept> {
  if (Date.now() - at >= maxAge) { now = await getSetting<Kept>('r2_hold', NONE, true); at = Date.now(); }
  return now;
}
export async function saveHold(h: Kept): Promise<void> { await setSetting('r2_hold', h); now = h; at = Date.now(); }
/** As last read by loadHold. */
export const readsHeld = () => !!now.reads;
