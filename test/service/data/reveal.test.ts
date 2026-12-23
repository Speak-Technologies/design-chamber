// Show in folder and Copy path on a data page: the window works the folder out from the designs folder and the page's slug
// (`GET /designs/:slug` answers 409 for a data page), and `POST /reveal` opens it.

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { configureReveal, registerExportRoutes } from '../../../src/service/routes/export.ts';
import { registerDesignsRoutes } from '../../../src/service/routes/designs.ts';
import { createDesignStore } from '../../../src/service/store.ts';
import { shippedTypes } from '../artifacts/fake-types.ts';
import { itemFolderPath } from '../../../src/ui/model/list-model.ts';
import { pageDesign } from '../render/harness.ts';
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

test('reveal opens every item of a designs folder that is reached through a link, and no link that leads out of it', async (t) => {
  const outside = await realpath(await mkdtemp(path.join(os.tmpdir(), 'dc-reveal-')));
  t.after(() => rm(outside, { recursive: true, force: true }));
  const opened: string[] = [];
  const rig = await serveData(t, {
    more: (router, ctx) => {
      // The real store: it answers a design's folder with every link resolved.
      Object.assign(ctx, { store: createDesignStore({ settings: ctx.settings, log: ctx.log, types: shippedTypes() }) });
      configureReveal(ctx, { launch: async (step) => opened.push(step.args.join(' ')) > 0 });
      registerDesignsRoutes(router, ctx);
      registerExportRoutes(router, ctx);
    },
  });
  await rig.tmp.writeDesign('home', pageDesign());
  await rig.tmp.writeDesign('later', { 'artifact.json': { schema: 'design-chamber/artifact@1', type: 'hologram', title: 'Later' } });
  const linked = path.join(outside, 'designs');
  await symlink(rig.tmp.root, linked, 'junction');
  await rig.ctx.settings.update({ root: linked });
  const { root } = (await rig.call('GET', '/designs')).json as { root: string };
  assert.equal(root, linked, 'the window is told the folder as it is written in Settings');
  const reveal = async (target: string) => {
    const answer = await rig.call('POST', '/reveal', { path: target });
    return [answer.status, (answer.json as { error?: string }).error ?? null];
  };

  for (const slug of [SLUG, 'home', 'later']) assert.deepEqual(await reveal(itemFolderPath(root, slug)), [200, null], slug);
  assert.equal(opened.length, 3);
  for (const command of opened) assert.ok(command.includes(rig.tmp.root) && !command.includes(linked), `the resolved folder is opened: ${command}`);

  const elsewhere = path.join(outside, 'private');
  await mkdir(elsewhere);
  await symlink(elsewhere, rig.tmp.at('out'), 'junction');
  await symlink(outside, rig.tmp.at('up'), 'junction');
  const refused = [itemFolderPath(root, 'out'), itemFolderPath(rig.tmp.root, 'out'), itemFolderPath(root, 'up'), path.join(root, 'up', 'private'), elsewhere, root, rig.tmp.root, path.join(root, 'home', 'index.html'), path.join(root, 'gone')];
  for (const target of refused) assert.deepEqual(await reveal(target), [400, 'bad-path'], target);
  assert.equal(opened.length, 3);
});
