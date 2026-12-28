import type ImageKit from 'imagekit';
import { q } from './db';
import { ensureFlowTable } from './flow';
import { PLACES } from './flow-rules';
import { ensureEngageTables } from './engage';
import { ensureTagTables } from './tags';
import { allFiles } from './library';
import { cleanPath, folderOf, mediaOf, type Media } from './imagekit';
import { DAY, dayOf, favouriteHours, findings, flowMap, median, stopsOf, weekGrid, weekdayOf, type Finding, type FlowMap, type Session } from './insight-rules';

const RAW_MAX = 20_000; // opened pictures read one by one, for the order they were opened in
const num = (x: unknown) => Number(x) || 0;

export type Person = {
  name: string; status: string; joined: number | null; visits: number; before: number; activeDays: number; opened: number; files: number;
  minutes: number; typical: number; likes: number; saved: number; comments: number; dislikes: number; shares: number;
  hours: number[]; peak: { from: number; share: number } | null; weekend: number | null;
  boards: { name: string; n: number }[]; media: { image: number; video: number; other: number };
  devices: string[]; places: string[]; lastDay: number | null; days: number[]; weeks: number[];
  state: 'never' | 'new' | 'back' | 'regular' | 'now and then' | 'quiet';
};
export type BoardRow = { name: string; files: number; opened: number; views: number; people: number; minutes: number; likes: number; added: number; fans: string[] };
export type Report = {
  days: number; tz: string; today: number; first: number | null; comparable: boolean; cut: boolean; flowSince: number | null;
  totals: { visits: number; people: number; opened: number; minutes: number; typical: number; perVisit: number; looksOnly: number; signedUp: number };
  before: { opened: number; minutes: number; visits: number | null } | null;
  findings: Finding[];
  daily: { day: number; visits: number; people: number }[];
  grid: number[][];
  lengths: { label: string; n: number }[];
  people: Person[];
  pairs: { a: string; b: string; both: number; share: number }[];
  steps: {
    visits: number; map: FlowMap; sources: { name: string; n: number }[]; moves: { from: string; to: string; n: number }[];
    places: { name: string; stops: number; people: number; typical: number; left: number }[];
    searches: { text: string; n: number; people: number; found: number | null }[]; emptySearches: { text: string; n: number }[];
    recent: { user: string; at: number; src: string; minutes: number; opened: number; stops: { name: string; seconds: number; note: string | null }[] }[];
  };
  opened: { visits: number; map: FlowMap };
  library: null | {
    files: number; bytes: number; reached: number; media: { kind: Media; files: number; opened: number; views: number }[];
    boards: BoardRow[]; ages: { label: string; files: number; views: number }[]; weeks: { day: number; n: number }[]; focus: number | null;
  };
  tags: { name: string; views: number; people: number; files: number }[];
  videos: { plays: number; finished: number; parts: { label: string; n: number }[]; lengths: { label: string; plays: number; watched: number }[] };
  system: {
    devices: { name: string; n: number }[]; browsers: { name: string; n: number }[]; systems: { name: string; n: number }[]; cities: { name: string; n: number }[];
    signins: number; failed: number; shares: number; shareOpens: number; unlocks: number; unlockFails: number; reports: number; signups: number;
    dbBytes: number | null; rows: { name: string; n: number }[];
  };
};

const tally = (list: string[]) => {
  const m = new Map<string, number>();
  for (const x of list) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
};
const bucket = <T,>(list: T[], of: (x: T) => number, labels: string[]) => labels.map((label, i) => ({ label, n: list.filter(x => of(x) === i).length }));
const later = async <T,>(p: Promise<T>, none: T): Promise<T> => { try { return await p; } catch (e) { console.warn('[insights]', e); return none; } };

export async function buildReport(ik: ImageKit | null, days: number): Promise<Report> {
  await Promise.all([ensureFlowTable(), ensureEngageTables(), ensureTagTables()]);
  const tzRaw = process.env.GALLERY_TZ || 'UTC';
  let tz = /^[A-Za-z0-9_+\-/]{1,40}$/.test(tzRaw) ? tzRaw : 'UTC';
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); } catch { tz = 'UTC'; }

  const [clock] = await q<{ local: unknown; since: string | Date }>`
    SELECT extract(epoch FROM (now() AT TIME ZONE ${tz}::text)) AS local,
           ((date_trunc('day', now() AT TIME ZONE ${tz}::text) - make_interval(days => ${days - 1}::int)) AT TIME ZONE ${tz}::text) AS since`;
  const today = dayOf(num(clock.local)), firstDay = today - days + 1;
  const since = new Date(clock.since).toISOString();

  const sessionsQ = q<{ username: string; f: unknown; t: unknown; opened: number }>`
    WITH ev AS (
      SELECT username, viewed_at AS at, 1 AS v FROM file_views WHERE viewed_at > now() - interval '91 days'
      UNION ALL SELECT username, at, 0 FROM dwell WHERE at > now() - interval '91 days'
      UNION ALL SELECT username, at - make_interval(secs => ms / 1000.0), 0 FROM dwell WHERE at > now() - interval '91 days'
      UNION ALL SELECT username, at, 0 FROM flow_steps
      UNION ALL SELECT username, until, 0 FROM flow_steps WHERE until IS NOT NULL
      UNION ALL SELECT actor, at, 0 FROM activity_log WHERE action = 'login' AND at > now() - interval '91 days'
    ), known AS (
      SELECT ev.* FROM ev JOIN gallery_users u ON u.username = ev.username
    ), marked AS (
      SELECT *, CASE WHEN at - lag(at) OVER (PARTITION BY username ORDER BY at) <= interval '30 minutes' THEN 0 ELSE 1 END AS fresh FROM known
    ), numbered AS (
      SELECT *, sum(fresh) OVER (PARTITION BY username ORDER BY at) AS visit FROM marked
    )
    SELECT username, extract(epoch FROM (min(at) AT TIME ZONE ${tz}::text)) AS f, extract(epoch FROM (max(at) AT TIME ZONE ${tz}::text)) AS t,
           sum(v)::int AS opened
      FROM numbered GROUP BY username, visit ORDER BY 2`;
  const usersQ = q<{ username: string; status: string; joined: unknown; fresh: boolean }>`
    SELECT username, status, extract(epoch FROM (created_at AT TIME ZONE ${tz}::text)) AS joined, created_at >= ${since}::timestamptz AS fresh
      FROM gallery_users WHERE status <> 'pending' ORDER BY username`;
  const viewsQ = q<{ username: string; file_id: string; n: number }>`
    SELECT v.username, v.file_id, count(*)::int AS n FROM file_views v JOIN gallery_users u ON u.username = v.username
     WHERE v.viewed_at >= ${since}::timestamptz GROUP BY 1, 2`;
  const timeQ = q<{ username: string; file_id: string; ms: unknown }>`
    SELECT d.username, d.file_id, sum(d.ms)::bigint AS ms FROM dwell d JOIN gallery_users u ON u.username = d.username
     WHERE d.at >= ${since}::timestamptz GROUP BY 1, 2`;
  const beforeTimeQ = q<{ ms: unknown; opened: number }>`
    SELECT (SELECT coalesce(sum(d.ms), 0)::bigint FROM dwell d JOIN gallery_users u ON u.username = d.username
             WHERE d.at < ${since}::timestamptz AND d.at >= ${since}::timestamptz - make_interval(days => ${days}::int)) AS ms,
           (SELECT count(*)::int FROM file_views v JOIN gallery_users u ON u.username = v.username
             WHERE v.viewed_at < ${since}::timestamptz AND v.viewed_at >= ${since}::timestamptz - make_interval(days => ${days}::int)) AS opened`;
  const orderQ = q<{ username: string; file_id: string; t: unknown }>`
    SELECT v.username, v.file_id, extract(epoch FROM (v.viewed_at AT TIME ZONE ${tz}::text)) AS t
      FROM file_views v JOIN gallery_users u ON u.username = v.username
     WHERE v.viewed_at >= ${since}::timestamptz ORDER BY v.id DESC LIMIT ${RAW_MAX}`;
  const stepsQ = q<{ username: string; visit: string; t: unknown; u: unknown; place: string; note: string | null; found: number | null; src: string | null }>`
    SELECT s.username, s.visit, extract(epoch FROM (s.at AT TIME ZONE ${tz}::text)) AS t,
           extract(epoch FROM (s.until AT TIME ZONE ${tz}::text)) AS u, s.place, s.note, s.found, s.src
      FROM flow_steps s JOIN gallery_users g ON g.username = s.username
     WHERE s.at >= ${since}::timestamptz ORDER BY s.id DESC LIMIT ${RAW_MAX}`;
  const flowFirstQ = q<{ t: unknown }>`SELECT extract(epoch FROM (min(at) AT TIME ZONE ${tz}::text)) AS t FROM flow_steps`;
  const didQ = q<{ username: string; what: string; n: number }>`
    SELECT l.owner AS username, CASE WHEN l.is_default THEN 'likes' ELSE 'saved' END AS what, count(*)::int AS n
      FROM fav_items i JOIN fav_lists l ON l.id = i.list_id WHERE i.added_at >= ${since}::timestamptz GROUP BY 1, 2
    UNION ALL SELECT username, 'comments', count(*)::int FROM comments WHERE deleted_at IS NULL AND created_at >= ${since}::timestamptz GROUP BY 1
    UNION ALL SELECT username, 'dislikes', count(*)::int FROM dislikes WHERE created_at >= ${since}::timestamptz GROUP BY 1`;
  const likesQ = q<{ file_id: string; n: number }>`
    SELECT i.file_id, count(DISTINCT l.owner)::int AS n FROM fav_items i JOIN fav_lists l ON l.id = i.list_id
     WHERE l.is_default AND i.added_at >= ${since}::timestamptz GROUP BY 1`;
  const videosQ = q<{ part: number; len: number; n: number; watched: unknown }>`
    SELECT least(3, floor(4.0 * played_ms / duration_ms))::int AS part,
           CASE WHEN duration_ms < 15000 THEN 0 WHEN duration_ms < 60000 THEN 1 WHEN duration_ms < 300000 THEN 2 ELSE 3 END AS len,
           count(*)::int AS n, sum(least(1.0, played_ms::float / duration_ms)) AS watched
      FROM dwell d JOIN gallery_users u ON u.username = d.username
     WHERE d.duration_ms > 0 AND d.played_ms IS NOT NULL AND d.at >= ${since}::timestamptz GROUP BY 1, 2`;
  const finishedQ = q<{ n: number }>`
    SELECT count(*)::int AS n FROM dwell d JOIN gallery_users u ON u.username = d.username
     WHERE d.duration_ms > 0 AND d.played_ms >= 0.9 * d.duration_ms AND d.at >= ${since}::timestamptz`;
  const devicesQ = q<{ username: string; kind: string | null; browser: string | null; os: string | null; city: string | null; country: string | null }>`
    SELECT d.username, d.kind, d.browser, d.os, d.city, d.country FROM user_devices d JOIN gallery_users u ON u.username = d.username
     WHERE d.last_seen >= ${since}::timestamptz ORDER BY d.last_seen DESC`;
  const logQ = q<{ action: string; n: number }>`
    SELECT action, count(*)::int AS n FROM activity_log WHERE at >= ${since}::timestamptz GROUP BY 1`;
  const sharesQ = later(q<{ username: string; n: number }>`
    SELECT created_by AS username, count(*)::int AS n FROM shares WHERE created_at >= ${since}::timestamptz GROUP BY 1`, []);
  const tagsQ = q<{ name: string; views: number; people: number; files: number }>`
    SELECT t.name, count(*)::int AS views, count(DISTINCT v.username)::int AS people, count(DISTINCT v.file_id)::int AS files
      FROM file_views v JOIN gallery_users u ON u.username = v.username JOIN file_tags ft ON ft.file_id = v.file_id JOIN tags t ON t.id = ft.tag_id
     WHERE v.viewed_at >= ${since}::timestamptz GROUP BY t.name ORDER BY 2 DESC, 1 LIMIT 20`;
  const tagNamesQ = q<{ id: string; name: string }>`SELECT id::text AS id, name FROM tags`;
  const sizeQ = later(q<{ b: unknown }>`SELECT pg_database_size(current_database()) AS b`, []);
  const rowsQ = q<{ name: string; n: number }>`
    SELECT 'Pictures opened' AS name, count(*)::int AS n FROM file_views UNION ALL SELECT 'Time on pictures', count(*)::int FROM dwell
    UNION ALL SELECT 'Places visited', count(*)::int FROM flow_steps UNION ALL SELECT 'Activity log', count(*)::int FROM activity_log`;
  const libraryQ = ik ? later(allFiles(ik), null) : Promise.resolve(null);

  const [rawSessions, users, views, times, [old], order, rawSteps, [flowFirst], did, likes, videos, [done], devices, log, shares, tags, tagNames, size, rows, files] =
    await Promise.all([sessionsQ, usersQ, viewsQ, timeQ, beforeTimeQ, orderQ, stepsQ, flowFirstQ, didQ, likesQ, videosQ, finishedQ, devicesQ, logQ, sharesQ, tagsQ, tagNamesQ, sizeQ, rowsQ, libraryQ]);

  /* ---------- the library: which board each file is on ---------- */
  const root = cleanPath(process.env.IMAGEKIT_FOLDER || '/');
  const boardName = (path: string) => (path === root || path === '/' || !path ? 'Everything else' : (path.split('/').filter(Boolean).pop() || path).replace(/[-_]+/g, ' '));
  const lib = new Map((files ?? []).map(f => [f.fileId, { board: boardName(folderOf(f.filePath)), media: mediaOf(f), at: Date.parse(f.createdAt || '') || 0, size: num(f.size) }]));

  /* ---------- visits ---------- */
  const sessions: Session[] = rawSessions.map(r => ({ user: r.username, from: num(r.f), to: num(r.t), opened: num(r.opened) }));
  const now = sessions.filter(s => dayOf(s.from) >= firstDay);
  const then = sessions.filter(s => dayOf(s.from) < firstDay && dayOf(s.from) >= firstDay - days);
  const first = sessions.length ? dayOf(sessions[0].from) : null;
  // a fair comparison needs the whole period before, and history goes back 90 days
  const comparable = days * 2 <= 90 && first !== null && first <= firstDay - days;
  const mins = (l: Session[]) => l.map(s => (s.to - s.from) / 60);

  const sum = (l: { ms: unknown }[]) => l.reduce((a, r) => a + num(r.ms), 0) / 60_000;
  const openedAll = views.reduce((a, r) => a + r.n, 0);
  const totals = {
    visits: now.length, people: new Set(now.map(s => s.user)).size, opened: openedAll, minutes: sum(times), typical: median(mins(now)),
    perVisit: now.length ? openedAll / now.length : 0, looksOnly: now.filter(s => !s.opened).length, signedUp: users.length
  };
  // visits without an opened picture only show up since places are recorded, so older periods would look emptier than they were
  const flowSince = flowFirst?.t ? dayOf(num(flowFirst.t)) : null;
  const sameCount = comparable && flowSince !== null && flowSince <= firstDay - days;
  const before = comparable ? { visits: sameCount ? then.length : null, opened: num(old?.opened), minutes: num(old?.ms) / 60_000 } : null;
  const daily = Array.from({ length: days }, (_, i) => {
    const l = now.filter(s => dayOf(s.from) === firstDay + i);
    return { day: firstDay + i, visits: l.length, people: new Set(l.map(s => s.user)).size };
  });
  const lengths = bucket(now, s => { const m = (s.to - s.from) / 60; return m < 1 ? 0 : m < 5 ? 1 : m < 15 ? 2 : m < 45 ? 3 : 4; },
    ['Under a minute', '1 to 5 min', '5 to 15 min', '15 to 45 min', 'Longer']);

  /* ---------- people ---------- */
  const by = <T extends { username: string }>(l: T[]) => { const m = new Map<string, T[]>(); for (const r of l) { const a = m.get(r.username); if (a) a.push(r); else m.set(r.username, [r]); } return m; };
  const viewsBy = by(views), timesBy = by(times), devBy = by(devices), didBy = by(did), sharesBy = by(shares);
  const kinds: Record<string, string> = { phone: 'Phone', tablet: 'Tablet', desktop: 'Computer' };
  const thisWeek = Math.floor((today + 3) / 7);
  const people: Person[] = users.map(u => {
    const mine = now.filter(s => s.user === u.username), ever = sessions.filter(s => s.user === u.username);
    const vs = viewsBy.get(u.username) ?? [];
    const hours = new Array<number>(24).fill(0);
    for (const row of weekGrid(mine)) row.forEach((n, h) => { hours[h] += n; });
    const boards = new Map<string, number>(), media = { image: 0, video: 0, other: 0 };
    for (const r of vs) {
      const f = lib.get(r.file_id);
      if (!f) continue;
      boards.set(f.board, (boards.get(f.board) ?? 0) + r.n);
      media[f.media === 'image' || f.media === 'video' ? f.media : 'other'] += r.n;
    }
    const got = (what: string) => didBy.get(u.username)?.find(d => d.what === what)?.n ?? 0;
    const lastDay = ever.length ? dayOf(ever[ever.length - 1].from) : null;
    const activeDays = new Set(mine.map(s => dayOf(s.from))).size;
    const early = ever.filter(s => dayOf(s.from) < firstDay);
    const gap = mine.length && early.length ? dayOf(mine[0].from) - dayOf(early[early.length - 1].from) : 0;
    const state: Person['state'] = lastDay === null ? 'never' : u.fresh ? 'new' : today - lastDay >= 14 ? 'quiet' : gap >= 14 ? 'back'
      : activeDays / Math.min(days, 28) >= 0.25 || (days <= 7 && activeDays >= 2) ? 'regular' : 'now and then';
    return {
      name: u.username, status: u.status, joined: u.joined ? num(u.joined) : null, visits: mine.length, before: then.filter(s => s.user === u.username).length, activeDays,
      opened: vs.reduce((a, r) => a + r.n, 0), files: vs.length, minutes: sum(timesBy.get(u.username) ?? []), typical: median(mins(mine)),
      likes: got('likes'), saved: got('saved'), comments: got('comments'), dislikes: got('dislikes'), shares: sharesBy.get(u.username)?.[0]?.n ?? 0,
      hours, peak: favouriteHours(hours), weekend: mine.length >= 4 ? mine.filter(s => weekdayOf(s.from) >= 5).length / mine.length : null,
      boards: [...boards].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n).slice(0, 5), media,
      devices: tally((devBy.get(u.username) ?? []).map(d => kinds[d.kind ?? ''] ?? 'Computer')).map(x => x.name),
      places: [...new Set((devBy.get(u.username) ?? []).map(d => d.city).filter((x): x is string => !!x))].slice(0, 3),
      lastDay, days: daily.map(d => mine.filter(s => dayOf(s.from) === d.day).length),
      weeks: Array.from({ length: 12 }, (_, i) => new Set(ever.map(s => dayOf(s.from)).filter(d => Math.floor((d + 3) / 7) === thisWeek - 11 + i)).size),
      state
    };
  }).sort((a, b) => b.visits - a.visits || b.opened - a.opened || a.name.localeCompare(b.name));

  // whose taste is alike: of the files the less busy one opened, how many did the other open too
  const sets = [...viewsBy].map(([name, l]) => ({ name, ids: new Set(l.map(r => r.file_id)) })).filter(s => s.ids.size >= 10);
  const pairs: Report['pairs'] = [];
  sets.forEach((a, i) => sets.slice(i + 1).forEach(b => {
    const [s, l] = a.ids.size <= b.ids.size ? [a, b] : [b, a];
    const both = [...s.ids].filter(x => l.ids.has(x)).length;
    if (both >= 3) pairs.push({ a: a.name, b: b.name, both, share: both / s.ids.size });
  }));
  pairs.sort((a, b) => b.share - a.share);

  /* ---------- paths: the places people opened ---------- */
  const tagName = new Map(tagNames.map(t => [t.id, t.name]));
  const placeName = (p: string) => p.startsWith('board:') ? boardName(p.slice(6)) : p.startsWith('tag:') ? `#${tagName.get(p.slice(4)) ?? 'old tag'}` : PLACES[p] ?? p;
  type Step = { t: number; u: number | null; name: string; place: string; note: string | null; found: number | null; src: string | null };
  const walks = new Map<string, { user: string; steps: Step[] }>();
  for (const r of [...rawSteps].reverse()) {
    const key = `${r.username}\n${r.visit}`, w = walks.get(key) ?? { user: r.username, steps: [] };
    w.steps.push({ t: num(r.t), u: r.u === null ? null : num(r.u), name: placeName(r.place), place: r.place, note: r.note, found: r.found, src: r.src });
    walks.set(key, w);
  }
  const spent = (w: { steps: Step[] }, i: number) => {
    const s = w.steps[i], next = w.steps[i + 1]?.t ?? null;
    const end = s.u !== null && (next === null || s.u < next) ? s.u : next;
    return end === null ? null : Math.max(0, Math.min(end - s.t, 1800));
  };
  const sourceName = (s: string | null) => (s === 'app' ? 'The installed app' : !s || s === 'direct' ? 'Straight here' : s);
  const list = [...walks.values()];
  const at = new Map<string, { stops: number; people: Set<string>; secs: number[]; left: number }>();
  const moves = new Map<string, { from: string; to: string; n: number }>();
  for (const w of list) {
    const names = stopsOf(w.steps.map(s => s.name));
    names.forEach((n, i) => {
      const p = at.get(n) ?? { stops: 0, people: new Set<string>(), secs: [], left: 0 };
      p.stops++; p.people.add(w.user); if (i === names.length - 1) p.left++;
      at.set(n, p);
      if (i) { const k = `${names[i - 1]}\n${n}`, m = moves.get(k); if (m) m.n++; else moves.set(k, { from: names[i - 1], to: n, n: 1 }); }
    });
    w.steps.forEach((s, i) => { const x = spent(w, i); if (x !== null) at.get(s.name)!.secs.push(x); });
  }
  const words = new Map<string, { n: number; people: Set<string>; found: number | null }>();
  for (const w of list) for (const s of w.steps) if (s.note) {
    const e = words.get(s.note) ?? { n: 0, people: new Set<string>(), found: null };
    e.n++; e.people.add(w.user); e.found = s.found ?? e.found; words.set(s.note, e);
  }
  const searches = [...words].map(([text, e]) => ({ text, n: e.n, people: e.people.size, found: e.found })).sort((a, b) => b.n - a.n);
  const emptySearches = searches.filter(s => s.found === 0).map(({ text, n }) => ({ text, n })).slice(0, 12);
  const recent = [...list].sort((a, b) => b.steps[0].t - a.steps[0].t).slice(0, 25).map(w => {
    const from = w.steps[0].t, end = w.steps.reduce((m, s) => Math.max(m, s.u ?? s.t), from);
    const s = now.find(x => x.user === w.user && x.from <= from + 1 && x.to >= from - 1);
    return {
      user: w.user, at: from, src: sourceName(w.steps[0].src), minutes: ((s ? Math.max(s.to, end) : end) - from) / 60, opened: s?.opened ?? 0,
      stops: w.steps.reduce<{ name: string; seconds: number; note: string | null }[]>((out, x, i) => {
        const last = out[out.length - 1], seconds = Math.round(spent(w, i) ?? 0);
        if (last && last.name === x.name && last.note === x.note) last.seconds += seconds; else out.push({ name: x.name, seconds, note: x.note });
        return out;
      }, []).slice(0, 14)
    };
  });

  /* ---------- paths before places were recorded: the boards of the pictures they opened ---------- */
  const trails: string[][] = [];
  const lastOf = new Map<string, { t: number; trail: string[] }>();
  for (const r of [...order].reverse()) {
    const b = lib.get(r.file_id)?.board;
    if (!b) continue;
    const t = num(r.t), l = lastOf.get(r.username);
    if (l && t - l.t <= 1800) { if (l.trail[l.trail.length - 1] !== b) l.trail.push(b); l.t = t; }
    else { const trail = [b]; trails.push(trail); lastOf.set(r.username, { t, trail }); }
  }

  /* ---------- boards and pictures ---------- */
  const likeOf = new Map(likes.map(l => [l.file_id, l.n]));
  const DAY_MS = DAY * 1000, nowMs = Date.now();
  let library: Report['library'] = null, newShare: number | null = null, newFiles = 0;
  if (files) {
    const boards = new Map<string, BoardRow & { who: Map<string, number> }>();
    const row = (name: string) => { let b = boards.get(name); if (!b) { b = { name, files: 0, opened: 0, views: 0, people: 0, minutes: 0, likes: 0, added: 0, fans: [], who: new Map() }; boards.set(name, b); } return b; };
    const perFile = new Map<string, number>();
    const media: Record<Media, { files: number; opened: number; views: number }> = { image: { files: 0, opened: 0, views: 0 }, video: { files: 0, opened: 0, views: 0 }, audio: { files: 0, opened: 0, views: 0 }, other: { files: 0, opened: 0, views: 0 } };
    for (const v of views) {
      const f = lib.get(v.file_id);
      if (!f) continue;
      perFile.set(v.file_id, (perFile.get(v.file_id) ?? 0) + v.n);
      const b = row(f.board); b.views += v.n; b.who.set(v.username, (b.who.get(v.username) ?? 0) + v.n);
      media[f.media].views += v.n;
    }
    for (const t of times) { const f = lib.get(t.file_id); if (f) row(f.board).minutes += num(t.ms) / 60_000; }
    const ageLabels = ['This week', 'This month', '1 to 3 months', '3 to 12 months', 'Older'];
    const ages = ageLabels.map(label => ({ label, files: 0, views: 0 }));
    const weekStart = (thisWeek - 11) * 7 - 3, weeks = Array.from({ length: 12 }, (_, i) => ({ day: weekStart + i * 7, n: 0 }));
    const shift = num(clock.local) - nowMs / 1000;
    let bytes = 0;
    for (const [id, f] of lib) {
      const n = perFile.get(id) ?? 0, old = (nowMs - f.at) / DAY_MS, b = row(f.board);
      bytes += f.size; b.files++; if (n) { b.opened++; media[f.media].opened++; } media[f.media].files++;
      b.likes += likeOf.get(id) ?? 0; if (f.at && old < days) b.added++;
      const a = ages[!f.at ? 4 : old < 7 ? 0 : old < 30 ? 1 : old < 91 ? 2 : old < 365 ? 3 : 4]; a.files++; a.views += n;
      const w = f.at ? Math.floor((dayOf(f.at / 1000 + shift) - weekStart) / 7) : -1; if (weeks[w]) weeks[w].n++;
    }
    newFiles = ages[0].files + ages[1].files;
    const seen = [...perFile.values()].sort((a, b) => b - a), all = seen.reduce((a, b) => a + b, 0);
    newShare = all ? (ages[0].views + ages[1].views) / all : null;
    const tenth = Math.max(1, Math.round(seen.length / 10));
    library = {
      files: lib.size, bytes, reached: perFile.size,
      media: (['image', 'video', 'audio', 'other'] as Media[]).map(kind => ({ kind, ...media[kind] })).filter(m => m.files),
      boards: [...boards.values()].map(({ who, ...b }) => ({ ...b, people: who.size, fans: [...who].sort((x, y) => y[1] - x[1]).slice(0, 3).map(x => x[0]) })).sort((a, b) => b.views - a.views || b.files - a.files),
      ages, weeks, focus: seen.length >= 20 ? seen.slice(0, tenth).reduce((a, b) => a + b, 0) / all : null
    };
  }

  /* ---------- videos, devices, access ---------- */
  const plays = videos.reduce((a, r) => a + r.n, 0);
  const vids: Report['videos'] = {
    plays, finished: done?.n ?? 0,
    parts: ['First quarter', 'Up to half', 'Up to three quarters', 'To the end or close'].map((label, i) => ({ label, n: videos.filter(r => r.part === i).reduce((a, r) => a + r.n, 0) })),
    lengths: ['Under 15 s', '15 s to 1 min', '1 to 5 min', 'Over 5 min'].map((label, i) => {
      const l = videos.filter(r => r.len === i), n = l.reduce((a, r) => a + r.n, 0);
      return { label, plays: n, watched: n ? l.reduce((a, r) => a + num(r.watched), 0) / n : 0 };
    })
  };
  const did1 = (...a: string[]) => log.filter(l => a.includes(l.action)).reduce((s, l) => s + l.n, 0);
  const plain = (s: string | null) => (s || 'Unknown').replace(/ [\d./]+$/, '');
  const grid = weekGrid(now);
  const hours = grid.reduce((a, r) => a.map((x, h) => x + r[h]), new Array<number>(24).fill(0));

  return {
    days, tz, today, first, comparable, cut: order.length >= RAW_MAX || rawSteps.length >= RAW_MAX, flowSince,
    totals, before, daily, grid, lengths, people, pairs: pairs.slice(0, 8),
    findings: findings({
      days, visits: totals.visits, before: before?.visits ?? null, minutes: totals.minutes, opened: totals.opened, looksOnly: totals.looksOnly,
      people: people.filter(p => p.status === 'active').map(p => ({ name: p.name, opened: p.opened, visits: p.visits, quietDays: p.lastDay === null ? null : today - p.lastDay })),
      hours, weekdays: grid.map((_, d) => now.filter(s => weekdayOf(s.from) === d).length), boards: library?.boards ?? [],
      files: library?.files ?? 0, reached: library?.reached ?? 0, newFiles, newShare, videos: vids, empty: emptySearches, failed: did1('login_failed')
    }),
    steps: {
      visits: list.length, map: flowMap(list.map(w => [sourceName(w.steps[0].src), ...stopsOf(w.steps.map(s => s.name))]), 5),
      sources: tally(list.map(w => sourceName(w.steps[0].src))).slice(0, 8), moves: [...moves.values()].sort((a, b) => b.n - a.n).slice(0, 12),
      places: [...at].map(([name, p]) => ({ name, stops: p.stops, people: p.people.size, typical: median(p.secs), left: p.left })).sort((a, b) => b.stops - a.stops).slice(0, 20),
      searches: searches.slice(0, 20), emptySearches, recent
    },
    opened: { visits: trails.length, map: flowMap(trails, 4) },
    library, tags, videos: vids,
    system: {
      devices: tally(devices.map(d => kinds[d.kind ?? ''] ?? 'Computer')), browsers: tally(devices.map(d => plain(d.browser))), systems: tally(devices.map(d => plain(d.os))),
      cities: tally(devices.filter(d => d.city || d.country).map(d => [d.city, d.country].filter(Boolean).join(', '))).slice(0, 10),
      signins: did1('login'), failed: did1('login_failed'), shares: shares.reduce((a, s) => a + s.n, 0), shareOpens: did1('share_open'),
      unlocks: did1('folder_unlock', 'file_unlock_code'), unlockFails: did1('folder_unlock_failed', 'file_unlock_failed'), reports: did1('report_create'), signups: did1('signup'),
      dbBytes: size[0] ? num(size[0].b) : null, rows
    }
  };
}
