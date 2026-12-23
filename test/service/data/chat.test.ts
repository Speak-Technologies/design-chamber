// A data page in the chat (documentation/specs/phase-4-data-technical.md §12.5): `POST /chip` for a data page makes
// the folder (artifact.json, an empty data.json) and answers the `/data` text on an https chip; a build that does not
// ship the type refuses with the newer-version sentence and makes nothing.
// Mutations that must turn it red: build the chip link from the folder path; make the folder before the type is
// checked; leave the brief out of the chip.

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test, type TestContext } from 'node:test';

import type { ChipResponse } from '../../../src/shared/api.ts';
import { parseDataJson } from '../../../src/shared/data/data-json.ts';
import { createArtifactRegistry } from '../../../src/service/artifacts/registry.ts';
import { configureArtifactRegistry } from '../../../src/service/artifacts/store.ts';
import { createDataAdapter } from '../../../src/service/data/adapter.ts';
import { createChatContext, serveRoutes } from '../../agent/helpers.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { beforeDataRegistry, fakeAdapter, shippedTypes } from '../artifacts/fake-types.ts';

const setup = async (t: TestContext, options: { shipped?: boolean } = {}) => {
  const tmp = await useTmpRoot(t, 'dc-data-chat-');
  const ctx = createChatContext(tmp);
  t.after(() => ctx.dispose());
  // This build's types with the real data adapter; `shipped: false` is a build from before data pages shipped.
  if (options.shipped !== false) {
    const types = shippedTypes();
    configureArtifactRegistry(ctx, createArtifactRegistry(types, [createDataAdapter({ types }), fakeAdapter(types, 'whiteboard')]));
  } else configureArtifactRegistry(ctx, beforeDataRegistry());
  const { call } = await serveRoutes(t, ctx);
  return { tmp, call };
};

test('POST /chip for a data page makes the folder and answers the /data text on an https chip', async (t) => {
  const { tmp, call } = await setup(t);
  const reply = await call('/chip', { body: { kind: 'data', brief: 'Weekly revenue from my orders file. Split it by region.' } });
  assert.equal(reply.status, 200, JSON.stringify(reply.json));
  const { slug, chip } = reply.json as unknown as ChipResponse;
  assert.match(slug, /^weekly-revenue-from-my-orders-file/);

  assert.equal(JSON.parse(await readFile(tmp.at(`${slug}/artifact.json`), 'utf8')).type, 'data');
  const parsed = parseDataJson(await readFile(tmp.at(`${slug}/data.json`), 'utf8'));
  assert.ok(parsed.definition !== null && parsed.warnings.length === 0, 'the new page reads as a data page with nothing in it yet');

  assert.equal(chip.id, `design:${slug}`);
  assert.equal(chip.title, 'Weekly revenue from my orders file');
  assert.match(chip.url, /^https:\/\/design-chamber\.invalid\/design\//);
  assert.ok(!chip.url.includes(tmp.root) && !/file:/i.test(chip.url), 'never a file: link or a path');
  assert.equal(chip.data.slug, slug);
  assert.ok(chip.text.startsWith("Brief (the user's words):\nWeekly revenue from my orders file. Split it by region.\nDesign Chamber data page \"Weekly revenue from my orders file\" in "), chip.text.slice(0, 200));
  assert.ok(chip.text.includes(`in ${tmp.at(slug)}.`) && chip.text.includes('Read reference/data.md in the design-chamber skill') && chip.text.includes(`run dc check ${slug} and look at the pictures, then tell me which queries need my approval in Design Chamber.`));
  assert.ok(chip.text.includes('a public address') && chip.text.includes('write the rows to incoming/'), 'web addresses and queries through the agent ship');

  // No brief: the page is still made, under a plain name.
  const empty = (await call('/chip', { body: { kind: 'data' } })).json as unknown as ChipResponse;
  assert.equal(empty.chip.title, 'New data page');
  assert.ok(empty.chip.text.startsWith('Design Chamber data page "New data page" in '));
});

test('POST /chip for a data page in a build that does not ship it is 409 with the newer-version sentence and makes nothing', async (t) => {
  const { tmp, call } = await setup(t, { shipped: false });
  const reply = await call('/chip', { body: { kind: 'data', brief: 'Weekly revenue' } });
  assert.equal(reply.status, 409);
  assert.equal(reply.json.error, 'conflict');
  assert.equal(typeof reply.json.message, 'string');
  assert.deepEqual(await readdir(tmp.root), []);
});

test('POST /chip refuses a wrong token before it makes anything', async (t) => {
  const { tmp, call } = await setup(t);
  for (const token of [null, 'wrong']) {
    const reply = await call('/chip', { body: { kind: 'data', brief: 'x' }, token });
    assert.equal(reply.status, 401);
  }
  assert.deepEqual(await readdir(tmp.root), []);
});
