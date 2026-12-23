// Show in folder and Copy path on a data page: the window works the folder out from the designs folder and the page's slug
// (`GET /designs/:slug` answers 409 for a data page), and `POST /reveal` opens it.

import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';

import { configureReveal, registerExportRoutes } from '../../../src/service/routes/export.ts';
import { registerDesignsRoutes } from '../../../src/service/routes/designs.ts';
import { itemFolderPath } from '../../../src/ui/model/list-model.ts';
import { serveData, SLUG } from './data-fixtures.ts';

test('reveal opens a data page\'s folder at the path the window sends, and nothing outside the designs folder', async (t) => {
  let opened = 0;
  const rig = await serveData(t, {
    more: (router, ctx) => {
      configureReveal(ctx, { launch: async () => (opened += 1) > 0 });
      registerDesignsRoutes(router, ctx);
      registerExportRoutes(router, ctx);
    },
  });
  assert.equal((await rig.call('GET', `/designs/${SLUG}`)).status, 409, 'the design route has no folder for it');
  const folder = itemFolderPath(((await rig.call('GET', '/designs')).json as { root: string }).root, SLUG);
  const answer = await rig.call('POST', '/reveal', { path: folder });
  assert.deepEqual([answer.status, opened], [200, 1], answer.text);
  for (const bad of [path.dirname(rig.tmp.root), itemFolderPath(rig.tmp.root, '../..'), `${folder}-gone`]) assert.ok((await rig.call('POST', '/reveal', { path: bad })).status >= 400, bad);
  assert.equal((await rig.call('POST', '/reveal', { path: folder }, null)).status, 401);
  assert.equal(opened, 1);
});
