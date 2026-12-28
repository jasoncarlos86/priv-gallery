/* The thinking behind Admin > Insights, without the database, so it can be tested. Times are "local seconds": seconds
 * since 1970 on the gallery's own clock (GALLERY_TZ), so days and hours come out with plain division. */

export type Session = { user: string; from: number; to: number; opened: number };
export const DAY = 86_400;
export const dayOf = (s: number) => Math.floor(s / DAY);
/** 0 = Monday */
export const weekdayOf = (s: number) => (dayOf(s) + 3) % 7;
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function median(list: number[]): number {
  if (!list.length) return 0;
  const s = [...list].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
export const hourName = (h: number) => (h % 24 === 0 ? 'midnight' : h % 24 === 12 ? 'noon' : `${h % 12} ${h % 24 < 12 ? 'am' : 'pm'}`);

/** In how many visits somebody was here, for each hour of the week. */
export function weekGrid(list: Session[]): number[][] {
  const grid = WEEKDAYS.map(() => new Array<number>(24).fill(0));
  for (const s of list) {
    const last = Math.min(Math.floor(s.to / 3600), Math.floor(s.from / 3600) + 23);
    for (let h = Math.floor(s.from / 3600); h <= last; h++) grid[weekdayOf(h * 3600)][h % 24]++;
  }
  return grid;
}

/** The three hours in a row (over midnight too) that hold most of the visits; null while there is too little to say. */
export function favouriteHours(hours: number[]): { from: number; share: number } | null {
  const all = hours.reduce((a, b) => a + b, 0);
  if (all < 4) return null;
  let from = 0, best = -1;
  for (let h = 0; h < 24; h++) {
    const n = hours[h] + hours[(h + 1) % 24] + hours[(h + 2) % 24];
    if (n > best) { best = n; from = h; }
  }
  return { from, share: best / all };
}

export type Link = { from: string; to: string; n: number };
export type FlowMap = { columns: { name: string; n: number }[][]; links: (Link & { col: number })[]; visits: number };
export const LEFT = 'Left', OTHER = 'Other places';

/** Where visits went, stop by stop. Every visit is counted once per column; those that ended become "Left". */
export function flowMap(paths: string[][], stops = 4, keep = 6): FlowMap {
  const rows = paths.filter(p => p.length).map(p => {
    const r = p.slice(0, stops);
    if (r.length < stops) r.push(LEFT);
    return r;
  });
  const shown = Array.from({ length: stops }, (_, c) => {
    const n = new Map<string, number>();
    for (const r of rows) if (r[c] !== undefined) n.set(r[c], (n.get(r[c]) ?? 0) + 1);
    const real = [...n].filter(([k]) => k !== LEFT).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const top = real.length <= keep ? real : real.slice(0, keep - 1);
    const rest = real.slice(top.length).reduce((a, [, v]) => a + v, 0);
    const col = top.map(([name, v]) => ({ name, n: v }));
    if (rest) col.push({ name: OTHER, n: rest });
    if (n.get(LEFT)) col.push({ name: LEFT, n: n.get(LEFT)! });
    return col;
  });
  const label = (c: number, name: string) => (shown[c].some(x => x.name === name) ? name : OTHER);
  const links = new Map<string, Link & { col: number }>();
  for (const r of rows) for (let c = 0; c + 1 < r.length; c++) {
    const from = label(c, r[c]), to = label(c + 1, r[c + 1]), key = `${c}\n${from}\n${to}`;
    const l = links.get(key);
    if (l) l.n++; else links.set(key, { col: c, from, to, n: 1 });
  }
  return { columns: shown.filter(c => c.length), links: [...links.values()].sort((a, b) => b.n - a.n), visits: rows.length };
}

/** The same place twice in a row is one stop. */
export const stopsOf = (list: string[]) => list.filter((x, i) => i === 0 || x !== list[i - 1]);

export type Finding = { tone: 'good' | 'watch' | 'info'; text: string; tab: 'people' | 'paths' | 'boards' | 'system' };
export type Facts = {
  days: number;
  visits: number; before: number | null;
  minutes: number; opened: number; looksOnly: number;
  people: { name: string; opened: number; visits: number; quietDays: number | null }[];
  hours: number[]; weekdays: number[];
  boards: { name: string; files: number; views: number }[];
  files: number; reached: number; newFiles: number; newShare: number | null;
  videos: { plays: number; finished: number };
  empty: { text: string; n: number }[];
  failed: number;
};
const pct = (n: number) => `${Math.round(n * 100)}%`;
const names = (l: string[], max = 4) => {
  const s = l.slice(0, max);
  const more = l.length - s.length;
  if (more) return `${s.join(', ')} and ${more} more`;
  return s.length > 1 ? `${s.slice(0, -1).join(', ')} and ${s.at(-1)}` : s[0] ?? '';
};

/** What the numbers say, in sentences. Each one needs enough behind it to be worth saying. */
export function findings(f: Facts): Finding[] {
  const out: Finding[] = [];
  const say = (tone: Finding['tone'], tab: Finding['tab'], text: string) => out.push({ tone, tab, text });

  if (f.before !== null && f.before >= 5) {
    const c = (f.visits - f.before) / f.before;
    if (Math.abs(c) >= 0.15) say(c > 0 ? 'good' : 'watch', 'people', `Visits are ${c > 0 ? 'up' : 'down'} ${pct(Math.abs(c))} on the ${f.days} days before: ${f.visits} now, ${f.before} then.`);
    else say('info', 'people', `Visits are steady: ${f.visits} now, ${f.before} in the ${f.days} days before.`);
  }
  const quiet = f.people.filter(p => p.quietDays !== null && p.quietDays >= 14).map(p => p.name);
  if (quiet.length) say('watch', 'people', `${names(quiet)} used to come but ${quiet.length === 1 ? 'has' : 'have'} not been here for two weeks or more.`);
  const never = f.people.filter(p => p.quietDays === null).map(p => p.name);
  if (never.length) say('watch', 'people', `${names(never)} ${never.length === 1 ? 'has' : 'have'} no visit on record in the last 90 days.`);

  const top = [...f.people].sort((a, b) => b.opened - a.opened)[0];
  if (top && f.opened >= 20 && f.people.length >= 3 && top.opened / f.opened >= 0.5)
    say('info', 'people', `${top.name} alone opened ${pct(top.opened / f.opened)} of everything. The totals mostly describe one person.`);

  const hours = favouriteHours(f.hours);
  if (hours && f.visits >= 8 && hours.share >= 0.25) {
    const all = f.weekdays.reduce((a, b) => a + b, 0), best = f.weekdays.indexOf(Math.max(...f.weekdays));
    const dayToo = all >= 14 && f.weekdays[best] / all >= 0.22 ? `, and ${WEEKDAYS[best]} is the busiest day` : '';
    say('good', 'people', `The busiest hours are ${hourName(hours.from)} to ${hourName((hours.from + 3) % 24)}${dayToo}. That is the best time to add something new.`);
  }
  if (f.visits >= 8 && f.looksOnly / f.visits >= 0.3) say('watch', 'paths', `${pct(f.looksOnly / f.visits)} of visits ended without a single picture being opened.`);

  const cold = f.boards.filter(b => b.files >= 3 && !b.views).map(b => b.name);
  if (f.opened >= 20 && cold.length) say('watch', 'boards', `Nobody opened anything from ${names(cold)}.`);
  if (f.files >= 20 && f.opened >= 20) say(f.reached / f.files >= 0.5 ? 'good' : 'info', 'boards', `${pct(f.reached / f.files)} of the library was opened by somebody; ${f.files - f.reached} files were not.`);
  if (f.newShare !== null && f.opened >= 20 && f.newFiles >= 5) say('info', 'boards', `${pct(f.newShare)} of opened files were added in the last 30 days.`);
  if (f.videos.plays >= 8) {
    const s = f.videos.finished / f.videos.plays;
    say(s >= 0.4 ? 'good' : 'info', 'boards', `${pct(s)} of video plays reached the end or close to it.`);
  }
  if (f.empty.length) say('watch', 'paths', `People searched for ${names(f.empty.map(e => `“${e.text}”`), 3)} and found nothing.`);
  if (f.failed >= 5) say('watch', 'system', `${f.failed} sign-ins failed. If those were not friends mistyping, look at Activity.`);
  const order = { watch: 0, good: 1, info: 2 };
  return out.sort((a, b) => order[a.tone] - order[b.tone]);
}
