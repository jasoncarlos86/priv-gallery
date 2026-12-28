/* Is a file in the inbox already in the gallery? The decisions, without the database, so they can be tested. */

export const LOOK_MAX = 3; // of 64 bits: 95% and up. Pictures made from one prompt are close to each other, so this is strict
export type Sized = { size: number | null; width: number | null; height: number | null };
export type Candidate = Sized & { id: string; path: string; diff: number };

const bitsOn = (hash: string) => [...hash].reduce((n, c) => n + [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4][parseInt(c, 16)], 0);
/** A plain or nearly plain picture (a black frame, a white page) has a fingerprint that fits everything plain. */
export const tooPlain = (hash: string) => { const n = bitsOn(hash); return n <= 3 || n >= 61; };
export const sameShape = (a: Sized, b: Sized) =>
  !a.width || !a.height || !b.width || !b.height || Math.abs(Math.log((a.width / a.height) / (b.width / b.height))) <= 0.1;

/** The candidates worth looking at, best first: the closest picture, then the one with the same number of bytes. */
export function rank(file: Sized & { hash: string }, list: Candidate[]): Candidate[] {
  const plain = tooPlain(file.hash);
  return list.filter(c => c.diff <= LOOK_MAX && sameShape(file, c) && (!plain || (c.diff === 0 && !!c.size && c.size === file.size)))
    .sort((a, b) => a.diff - b.diff || Number(b.size === file.size) - Number(a.size === file.size));
}
