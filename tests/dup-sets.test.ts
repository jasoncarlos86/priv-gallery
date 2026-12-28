import assert from 'node:assert/strict';
import test from 'node:test';
import { answer, buildSets, canReplace, largest, sure, without, type Pair, type Side } from '../lib/dup-sets';

const f = (id: string, w: number, x: Partial<Side> = {}): Side => ({ id, name: id, media: 'image', size: w * 100, width: w, height: w * 1.5, thumb: '', view: '', created: null, waiting: true, board: 'the inbox', folder: '/_inbox', group: null, main: false, locked: null, ...x });
const on = (id: string, w: number, x: Partial<Side> = {}) => f(id, w, { waiting: false, board: 'Family', folder: '/Family', ...x });
const p = (a: Side, b: Side, sim = 100, kind: Pair['kind'] = 'look'): Pair => ({ kind, sim, file: a, other: b });

test('a chain of look-alikes is one question', () => {
  const g = on('g', 500), a = f('a', 900), b = f('b', 400), z = f('z', 10), y = on('y', 10);
  const sets = buildSets([p(a, g, 98), p(b, a, 95), p(z, y, 100, 'exact')]);
  assert.deepEqual(sets.map(s => s.cards.length), [3, 2]);
  assert.equal(sets[0].sim, 95); assert.equal(sets[0].exact, false); assert.equal(sets[1].exact, true);
  assert.equal(largest(sets[0]).id, 'a');
});
test('save keeps the chosen, delete removes the chosen', () => {
  const [s] = buildSets([p(f('a', 9), on('g', 5)), p(f('b', 4), on('g', 5))]), one = new Set(['a']);
  assert.deepEqual(answer(s, one, 'save').remove.map(x => x.id).sort(), ['b', 'g']);
  assert.deepEqual(answer(s, one, 'delete').remove.map(x => x.id), ['a']);
  assert.equal(canReplace(answer(s, one, 'save')), true);
  assert.equal(canReplace(answer(s, one, 'delete')), false);
});
test('linked files are one picture and go or stay together', () => {
  const v = { group: 'a' }, [s] = buildSets([p(f('a', 9, { ...v, main: true }), on('g', 5)), p(f('b', 4, v), on('g', 5))]);
  assert.equal(s.cards.length, 2);
  const c = s.cards.find(x => x.files.length === 2)!; assert.equal(c.top.id, 'a');
  assert.deepEqual(answer(s, new Set([c.id]), 'delete').remove.map(x => x.id).sort(), ['a', 'b']);
  assert.equal(buildSets([p(f('a', 9, v), f('b', 9, v))]).length, 0);
});
test('equal sizes: the one on the board is kept', () => assert.equal(largest(buildSets([p(f('a', 9), on('g', 9, { size: 1 }))])[0]).id, 'g'));
test('only practically identical ones are answered without looking', () => {
  assert.equal(sure(buildSets([p(f('a', 900), on('g', 300), 98)])[0]), true);
  assert.equal(sure(buildSets([p(f('a', 900), on('g', 300), 97)])[0]), false);
  assert.equal(sure(buildSets([p(f('a', 900), on('g', 300, { height: 300 }), 100)])[0]), false);
  assert.equal(sure(buildSets([p(f('a', 900), on('g', 300, { group: 'v' }), 100)])[0]), false);
});
test('what is left after an answer', () => {
  const a = f('a', 1), b = f('b', 1), g = on('g', 1), all = [p(a, g), p(b, g)];
  assert.equal(without(all, new Set(['a', 'g']), new Set()).length, 1);
  assert.equal(without(all, new Set(['a', 'b']), new Set(['g'])).length, 0);
});
