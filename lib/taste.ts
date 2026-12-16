import { q } from './db';

export type TasteRow = {
  name: string; views: number; likes: number; dislikes: number; comments: number; seconds: number; score: number;
};

type Cell = { folder: string; media: string } & Omit<TasteRow, 'name'>;

/**
 * Everything we know about one user's taste, per folder and kind of file.
 *
 * Points: view +1 · comment +2 · like +3 · dislike −3, plus attention:
 *  - video/audio: share actually played — 80%+ → +3, 50% → +2, 25% → +1,
 *    left a 10s+ clip before 10% → −1
 *  - images: time compared with this user's own usual time on an image —
 *    4× → +3, 2× → +2, 1.2× → +1
 * Long-gone history comes from taste_rollup.
 */
export async function tasteCells(username: string): Promise<Cell[]> {
  return q<Cell>`
    WITH per_file AS (
      SELECT d.file_id,
             coalesce(d.media, m.media, 'image') AS media,
             m.folder,
             sum(d.ms)::float AS ms,
             max(CASE WHEN d.duration_ms > 0
                      THEN LEAST(1.0, coalesce(d.played_ms, 0)::float / d.duration_ms) END) AS frac,
             max(d.duration_ms) AS dur
        FROM dwell d JOIN file_meta m ON m.file_id = d.file_id
       WHERE d.username = ${username}
       GROUP BY d.file_id, coalesce(d.media, m.media, 'image'), m.folder
    ),
    usual AS (
      SELECT media, percentile_cont(0.5) WITHIN GROUP (ORDER BY ms) AS med
        FROM per_file GROUP BY media
    ),
    att AS (
      SELECT p.folder, p.media, p.ms,
             CASE
               WHEN p.frac IS NOT NULL THEN
                 CASE WHEN p.frac >= 0.8 THEN 3
                      WHEN p.frac >= 0.5 THEN 2
                      WHEN p.frac >= 0.25 THEN 1
                      WHEN p.frac < 0.1 AND p.dur > 10000 THEN -1
                      ELSE 0 END
               WHEN u.med > 0 THEN
                 CASE WHEN p.ms >= 4 * u.med THEN 3
                      WHEN p.ms >= 2 * u.med THEN 2
                      WHEN p.ms >= 1.2 * u.med THEN 1
                      ELSE 0 END
               ELSE 0
             END AS w
        FROM per_file p JOIN usual u ON u.media = p.media
    ),
    sig AS (
      SELECT m.folder, m.media, 1 AS v, 0 AS l, 0 AS d, 0 AS c, 0::float AS s, 1 AS w
        FROM file_views f JOIN file_meta m ON m.file_id = f.file_id
       WHERE f.username = ${username}
      UNION ALL
      SELECT coalesce(substring(i.file_path from '([^/]+)/[^/]+$'), 'root'), coalesce(i.media, 'image'),
             0, 1, 0, 0, 0, 3
        FROM fav_items i JOIN fav_lists l ON l.id = i.list_id
       WHERE l.owner = ${username} AND l.is_default
      UNION ALL
      SELECT coalesce(folder, 'root'), coalesce(media, 'image'), 0, 0, 1, 0, 0, -3
        FROM dislikes WHERE username = ${username}
      UNION ALL
      SELECT coalesce(folder, 'root'), coalesce(media, 'image'), 0, 0, 0, 1, 0, 2
        FROM comments WHERE username = ${username} AND deleted_at IS NULL
      UNION ALL
      SELECT folder, media, 0, 0, 0, 0, ms / 1000, w FROM att
      UNION ALL
      SELECT folder, media, views, 0, 0, 0, seconds::float, views + points
        FROM taste_rollup WHERE username = ${username} AND folder <> '?' AND media <> '?'
    )
    SELECT coalesce(folder, 'root') AS folder,
           coalesce(media, 'image') AS media,
           sum(v)::int AS views,
           sum(l)::int AS likes,
           sum(d)::int AS dislikes,
           sum(c)::int AS comments,
           sum(s)::int AS seconds,
           sum(w)::int AS score
      FROM sig GROUP BY 1, 2`;
}

function groupBy(cells: Cell[], key: 'folder' | 'media'): TasteRow[] {
  const m = new Map<string, TasteRow>();
  for (const c of cells) {
    const name = c[key];
    const r = m.get(name) || { name, views: 0, likes: 0, dislikes: 0, comments: 0, seconds: 0, score: 0 };
    r.views += c.views;
    r.likes += c.likes;
    r.dislikes += c.dislikes;
    r.comments += c.comments;
    r.seconds += c.seconds;
    r.score += c.score;
    m.set(name, r);
  }
  return [...m.values()].sort((a, b) => b.score - a.score);
}

/** Taste summed by folder and by kind (image / video / audio). */
export async function tasteFor(username: string, folderLimit = 10): Promise<{ folders: TasteRow[]; media: TasteRow[] }> {
  const cells = await tasteCells(username);
  return {
    folders: groupBy(cells, 'folder').slice(0, folderLimit),
    media: groupBy(cells, 'media')
  };
}