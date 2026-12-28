import { r2 } from './r2';
import { loadHold } from './r2-hold';
import { q, ensureSchema } from './db';

/*
 * Where every file belongs, kept in the database instead of in ImageKit folders.
 *
 * In ImageKit the files sit side by side in the gallery's top folder. Each one has a row here with the board it is
 * on and the name people see. The rest of the gallery still works with one path, "/Family/beach.jpg" (board + name);
 * GalleryClient (lib/imagekit.ts) turns that into the real path and back. So locks, permissions, tags, likes and
 * thumbnails, which all go by that path, need to know nothing about it.
 *
 * A file without a row is simply where ImageKit has it. New uploads arrive in a folder named after their board, which
 * keeps a locked board locked from the first second, and are brought to the top folder later (lib/flatten.ts).
 */

export type PlaceData = { fileType: string; mime?: string; size?: number; width?: number; height?: number; createdAt?: string; isPrivateFile?: boolean;
  /** Bytes of the smaller copies the gallery made itself (files in R2 only). Not set: there are none. */
  copies?: number };
export type Place = { id: string; folder: string; name: string; real: string; data: PlaceData; settled: boolean };
type Row = { file_id: string; folder: string; name: string; real_path: string; data: PlaceData | string; settled: boolean; gone: boolean; rev: string | number };

export const TAKEN = 'A file with this name is already on that board';
export const dirOf = (p: string): string => p.slice(0, p.lastIndexOf('/'));
export const baseOf = (p: string): string => p.slice(p.lastIndexOf('/') + 1);
export const virtualPath = (p: Pick<Place, 'folder' | 'name'>): string => `${p.folder}/${p.name}`;
/** beach.jpg + ab12 -> beach_ab12.jpg */
export function tagged(name: string, tag: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? `${name.slice(0, dot)}_${tag}${name.slice(dot)}` : `${name}_${tag}`;
}
export const placeData = (f: PlaceData): PlaceData => ({
  fileType: f.fileType, mime: f.mime, size: f.size, width: f.width, height: f.height, createdAt: f.createdAt, isPrivateFile: f.isPrivateFile, copies: f.copies
});

let ready: Promise<void> | null = null;
export function ensurePlaceTables(): Promise<void> {
  ready ??= (async () => {
    await ensureSchema();
    await q`CREATE SEQUENCE IF NOT EXISTS file_places_rev`;
    await q`
      CREATE TABLE IF NOT EXISTS file_places (
        file_id   TEXT PRIMARY KEY,
        folder    TEXT NOT NULL,
        name      TEXT NOT NULL,
        real_path TEXT NOT NULL,
        data      JSONB NOT NULL,
        settled   BOOLEAN NOT NULL DEFAULT false,
        gone      BOOLEAN NOT NULL DEFAULT false,
        rev       BIGINT NOT NULL DEFAULT nextval('file_places_rev')
      )`;
    await q`CREATE UNIQUE INDEX IF NOT EXISTS file_places_path ON file_places (folder, name) WHERE NOT gone`;
    await q`CREATE INDEX IF NOT EXISTS file_places_rev_idx ON file_places (rev)`;
    await q`
      CREATE TABLE IF NOT EXISTS gallery_folders (
        path        TEXT PRIMARY KEY,
        empty_since TIMESTAMPTZ,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
  })().catch(e => { ready = null; throw e; });
  return ready;
}

const WINDOW_MS = 1500;
const OVERLAP = 200; // rows written at the same moment can become visible slightly out of order

/** This server's copy of the table. Only what changed since the last look is read. */
export class Places {
  private byId = new Map<string, Place>();
  private byPath = new Map<string, Place>();
  private rev = 0;
  private pending: Promise<void> | null = null;
  folders = new Set<string>();
  /** When the last completed look began. */
  since = 0;

  /**
   * Read the changes. An error is passed on: without this table a file from a locked board would look like
   * one that belongs nowhere, so showing nothing is the safe answer.
   */
  async sync(maxAge = WINDOW_MS): Promise<void> {
    if (r2()) await loadHold(); // links are made without waiting, so they need this at hand
    if (!process.env.DATABASE_URL || (this.since && Date.now() - this.since < maxAge)) return;
    if (this.pending) {
      await this.pending;
      if (maxAge > 0) return;
      // "now" was asked for, and the look that just ended may have begun too early
    }
    if (!this.pending) this.pending = this.read().finally(() => { this.pending = null; });
    await this.pending;
  }
  private async read(): Promise<void> {
    const began = Date.now();
    await ensurePlaceTables();
    const [rows, folders] = await Promise.all([
      q<Row>`SELECT * FROM file_places WHERE rev > ${this.rev - OVERLAP}::bigint ORDER BY rev`,
      q<{ path: string }>`SELECT path FROM gallery_folders`
    ]);
    for (const r of rows) this.apply(r);
    this.folders = new Set(folders.map(f => f.path));
    this.since = began;
  }
  private apply(r: Row): void {
    const old = this.byId.get(r.file_id);
    if (old && this.byPath.get(virtualPath(old))?.id === old.id) this.byPath.delete(virtualPath(old));
    this.rev = Math.max(this.rev, Number(r.rev));
    if (r.gone) { this.byId.delete(r.file_id); return; }
    const p: Place = {
      id: r.file_id, folder: r.folder, name: r.name, real: r.real_path, settled: r.settled,
      data: typeof r.data === 'string' ? JSON.parse(r.data) as PlaceData : r.data
    };
    this.byId.set(p.id, p);
    this.byPath.set(virtualPath(p), p);
  }

  get size(): number { return this.byId.size; }
  all(): Place[] { return [...this.byId.values()]; }
  get(id: string): Place | undefined { return this.byId.get(id); }
  at(path: string): Place | undefined { return this.byPath.get(path); }

  /** Add or change a row. Two files on one board can't have the same name. */
  async put(p: Place): Promise<void> {
    await ensurePlaceTables();
    if (p.folder) await q`INSERT INTO gallery_folders (path) VALUES (${p.folder}) ON CONFLICT (path) DO NOTHING`;
    const [r] = await q<Row>`
      INSERT INTO file_places (file_id, folder, name, real_path, data, settled)
      VALUES (${p.id}, ${p.folder}, ${p.name}, ${p.real}, ${JSON.stringify(p.data)}::jsonb, ${p.settled})
      ON CONFLICT (file_id) DO UPDATE
         SET folder = EXCLUDED.folder, name = EXCLUDED.name, real_path = EXCLUDED.real_path, data = EXCLUDED.data,
             settled = EXCLUDED.settled, gone = false, rev = nextval('file_places_rev')
      RETURNING *`.catch(e => { throw (e as { code?: string }).code === '23505' ? Object.assign(new Error(TAKEN), { status: 409 }) : e; });
    this.apply(r);
    if (p.folder) this.folders.add(p.folder);
  }
  /** Only where it is stored changed. The board and name are left alone, in case someone moved it meanwhile. */
  async stored(id: string, real: string, settled: boolean): Promise<void> {
    const [r] = await q<Row>`
      UPDATE file_places SET real_path = ${real}, settled = ${settled}, rev = nextval('file_places_rev')
       WHERE file_id = ${id} AND NOT gone RETURNING *`;
    if (r) this.apply(r);
  }
  async drop(id: string): Promise<void> {
    if (!this.byId.has(id)) return;
    const [r] = await q<Row>`UPDATE file_places SET gone = true, rev = nextval('file_places_rev') WHERE file_id = ${id} RETURNING *`;
    if (r) this.apply(r);
  }
  async addFolder(path: string): Promise<void> {
    await ensurePlaceTables();
    await q`INSERT INTO gallery_folders (path) VALUES (${path}) ON CONFLICT (path) DO NOTHING`;
    this.folders.add(path);
  }
  async dropFolder(path: string): Promise<void> {
    await ensurePlaceTables();
    await q`DELETE FROM gallery_folders WHERE path = ${path}`;
    this.folders.delete(path);
  }
}
