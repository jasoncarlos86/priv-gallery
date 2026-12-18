/*
 * Each folder can have a hidden "locked items" corner: a subfolder named _locked that carries
 * an ordinary folder lock. Everything that already respects folder locks respects it too.
 */
export const CORNER = '_locked';
export const cornerOf = (folder: string) => `${folder}/${CORNER}`;
export const isCorner = (path: string) => path.endsWith(`/${CORNER}`);