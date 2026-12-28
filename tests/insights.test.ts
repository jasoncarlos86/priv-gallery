import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, favouriteHours, findings, flowMap, LEFT, OTHER, stopsOf, weekdayOf, weekGrid, type Facts } from '../lib/insight-rules';
import { placeOf, readStep, sourceOf } from '../lib/flow-rules';

const mon = 4 * DAY; // 5 January 1970 was a Monday
test('days of the week and hours, also over midnight', () => {
  assert.equal(weekdayOf(mon), 0);
  const g = weekGrid([{ user: 'a', from: mon + 23.5 * 3600, to: mon + 24.2 * 3600, opened: 1 }]);
  assert.equal(g[0][23], 1); assert.equal(g[1][0], 1); assert.equal(g.flat().reduce((a, b) => a + b), 2);
});
test('favourite hours can run over midnight, and say nothing about too little', () => {
  const h = new Array(24).fill(0); h[23] = 4; h[0] = 4; h[1] = 2; h[12] = 1;
  assert.deepEqual(favouriteHours(h), { from: 23, share: 10 / 11 });
  assert.equal(favouriteHours(new Array(24).fill(0)), null);
});
test('the flow map counts every visit once per column and never loses one', () => {
  const m = flowMap([['a', 'b'], ['a'], ['a', 'c', 'b', 'd'], ...'efghijk'.split('').map(x => ['a', x]), []], 3, 4);
  assert.equal(m.visits, 10);
  assert.equal(m.columns[0][0].n, 10);
  for (const c of m.columns.slice(0, 2)) assert.equal(c.reduce((a, x) => a + x.n, 0), 10);
  assert.ok(m.columns[1].some(x => x.name === OTHER) && m.columns[1].some(x => x.name === LEFT));
  for (const c of [0, 1]) for (const n of m.columns[c]) if (n.name !== LEFT) assert.equal(m.links.filter(l => l.col === c && l.from === n.name).reduce((a, l) => a + l.n, 0), n.n);
  assert.deepEqual(stopsOf(['a', 'a', 'b', 'a']), ['a', 'b', 'a']);
});
test('findings stay quiet without enough behind them', () => {
  const f: Facts = { days: 30, visits: 2, before: 1, minutes: 3, opened: 4, looksOnly: 1, people: [{ name: 'x', opened: 4, visits: 2, quietDays: 0 }], hours: new Array(24).fill(0), weekdays: new Array(7).fill(0), boards: [{ name: 'B', files: 9, views: 0 }], files: 50, reached: 2, newFiles: 9, newShare: 0.5, videos: { plays: 1, finished: 1 }, empty: [], failed: 1 };
  assert.deepEqual(findings(f), []);
  const more = findings({ ...f, visits: 30, before: 60, opened: 100, people: [...f.people, { name: 'y', opened: 0, visits: 0, quietDays: 20 }, { name: 'z', opened: 0, visits: 0, quietDays: null }] }).map(x => x.text).join('\n');
  assert.match(more, /down 50%/); assert.match(more, /y used to come/); assert.match(more, /z has no visit/); assert.match(more, /from B\./);
});
test('steps: only what the gallery sends is accepted', () => {
  const ok = { visit: 'abcdef1234', place: 'search', note: '  Red   CAR\n', found: 0, src: 'instagram.com' };
  assert.deepEqual(readStep(ok), { visit: 'abcdef1234', place: 'search', note: 'red car', found: 0, src: 'instagram.com' });
  assert.equal(readStep({ ...ok, place: 'constructor' }), null);
  assert.equal(readStep({ ...ok, visit: "x' OR 1" }), null);
  assert.equal(readStep({ ...ok, src: 'https://a.b/secret?x=1' })?.src, null);
  assert.equal(readStep({ ...ok, place: 'board:/Nature' })?.note, null);
  assert.equal(readStep({ ...ok, found: null })?.found, null);
});
test('places and sources carry no private names', () => {
  assert.equal(placeOf('fav:12'), 'collection'); assert.equal(placeOf(''), 'board:/'); assert.equal(placeOf('/Nature'), 'board:/Nature'); assert.equal(placeOf('q:hello'), 'search');
  assert.equal(sourceOf('https://www.instagram.com/p/private', 'g.app', false), 'instagram.com');
  assert.equal(sourceOf('https://g.app/login', 'g.app', false), 'direct'); assert.equal(sourceOf('', 'g.app', true), 'app');
});
