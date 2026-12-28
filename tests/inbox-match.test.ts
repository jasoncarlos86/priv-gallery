import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rank, tooPlain, type Candidate } from '../lib/inbox-match';

const c = (id: string, diff: number, size = 100, width = 800, height = 1200): Candidate => ({ id, path: '/a/' + id, diff, size, width, height });
const f = { hash: 'a5a5f00f12345678', size: 100, width: 800, height: 1200 };
test('closest first, then the same number of bytes', () => assert.deepEqual(rank(f, [c('far', 3), c('other', 0, 90), c('same', 0), c('no', 4)]).map(x => x.id), ['same', 'other', 'far']));
test('another shape is not the same picture; a smaller size of it is', () => assert.deepEqual(rank(f, [c('wide', 0, 90, 1200, 800), c('small', 1, 20, 400, 600)]).map(x => x.id), ['small']));
test('plain pictures only match with the same bytes', () => {
  assert.ok(tooPlain('0000000000000000') && tooPlain('ffffffffffffffff') && !tooPlain(f.hash));
  assert.deepEqual(rank({ ...f, hash: '0000000000000000' }, [c('a', 0, 99), c('b', 0), c('d', 1)]).map(x => x.id), ['b']);
});
