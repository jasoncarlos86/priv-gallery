import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parsePermissionInput } from '../lib/permission-input';
import { rateWindow } from '../lib/rate-limit';
import { backupDigestInput, validateBackupShape, type BackupPayload } from '../lib/backup-format';
import type { Item } from '../app/gallery/types';

test('permission payloads require explicit all access and reject malformed paths', () => {
  assert.deepEqual(parsePermissionInput(null), { ok: true, folders: null });
  assert.deepEqual(parsePermissionInput([]), { ok: true, folders: [] });
  assert.deepEqual(parsePermissionInput(['/Photos/', '/Photos','/Videos']), { ok: true, folders: ['/Photos','/Videos'] });
  for (const bad of [undefined, {}, 'all', [123], ['/a/../b'], ['relative'], ['/a\\b'], ['/a\n']]) {
    assert.equal(parsePermissionInput(bad).ok, false);
  }
});

test('request limit windows are stable and Retry-After is positive', () => {
  assert.deepEqual(rateWindow(60_001, 60), { start: 60_000, retryAfter: 60 });
  assert.deepEqual(rateWindow(119_999, 60), { start: 60_000, retryAfter: 1 });
  assert.deepEqual(rateWindow(120_000, 60), { start: 120_000, retryAfter: 60 });
});

test('backup manifest requires its full selected scope, row counts and checksum shape', () => {
  const payload: BackupPayload = { app: 'priv-gallery', format: 2, scope: 'tags', createdAt: new Date().toISOString(), counts: {tags:1}, absent: [], tables:{tags:[{id:1,name:'test'}]} };
  const sha256 = createHash('sha256').update(backupDigestInput(payload)).digest('hex');
  const exportFile = JSON.parse(JSON.stringify({...payload,sha256}));
  assert.equal(validateBackupShape(exportFile), true);
  assert.equal(backupDigestInput(exportFile), backupDigestInput(payload));
  assert.equal(validateBackupShape({...exportFile,counts:{tags:2}}),false);
  assert.equal(validateBackupShape({...exportFile,scope:'core'}),false);
  assert.equal(validateBackupShape({...exportFile,sha256:'bad'}),false);
  assert.notEqual(createHash('sha256').update(backupDigestInput({...payload,tables:{tags:[{id:1,name:'changed'}]}})).digest('hex'),sha256);
});

test('tile server markup has a full-size native activation button without depending on the CSS tail', () => {
  const require = createRequire(__filename);
  const old = require.extensions['.css'];
  require.extensions['.css'] = () => {};
  const globals = globalThis as typeof globalThis & { React?: typeof React };
  const previousReact = globals.React;
  globals.React = React;
  try {
    const Tile = require('../app/gallery/Tile').default as React.ComponentType<{
      it: Item; selecting: boolean; selected: boolean; fav: boolean; isNew: boolean; onActivate: () => void; onFav: () => void;
    }>;
    const it: Item = { id:'testfile',name:'Sample image',media:'image',size:123,created:null,width:800,height:600,thumb:'/test.jpg',view:'/test.jpg',original:'/test.jpg' };
    const html = renderToStaticMarkup(React.createElement(Tile,{it,selecting:false,selected:false,fav:false,isNew:false,onActivate:()=>{},onFav:()=>{}}));
    assert.match(html, /class="tile-activate"/);
    assert.match(html, /position:absolute;inset:0;z-index:1;width:100%;height:100%/);
    assert.match(html, /aria-label="Sample image"/);
    assert.match(html, /aria-label="Add to Favourites"/);
    assert.match(html, /<\/button>.*<button/s);
  } finally {
    if (old) require.extensions['.css']=old; else delete require.extensions['.css'];
    globals.React = previousReact;
  }
});

test('admin and registration creation use the same atomic username reservation', () => {
  for (const path of ['app/api/admin/users/route.ts','app/api/auth/register/route.ts']) {
    const code = readFileSync(path,'utf8');
    assert.match(code,/WITH reserved AS \(/);
    assert.match(code,/INSERT INTO gallery_usernames\(username\)/);
    assert.match(code,/FROM reserved/);
  }
});

test('concurrent folder lookups share one provider request, and invalidation forces another', async () => {
  const { allFolders, invalidateFolderCache } = await import('../lib/walk');
  invalidateFolderCache();
  let calls = 0;
  const fake = { listFiles: async () => { calls++; await Promise.resolve(); return []; } } as unknown as Parameters<typeof allFolders>[0];
  const [a,b] = await Promise.all([allFolders(fake,'/fixture'), allFolders(fake,'/fixture')]);
  assert.deepEqual(a,b);
  assert.equal(calls,1);
  invalidateFolderCache();
  await allFolders(fake,'/fixture');
  assert.equal(calls,2);
});

test('signup approval keeps an explicit empty folder list instead of granting all access', () => {
  const code = readFileSync('app/api/admin/signups/route.ts','utf8');
  assert.match(code,/allowed_folders = \$\{folders === null \? null : JSON.stringify\(folders\)\}/);
  assert.match(code,/WHERE id = \$\{id\} AND status = 'pending' RETURNING id/);
});