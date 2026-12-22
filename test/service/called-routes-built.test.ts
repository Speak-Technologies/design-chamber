// Every route the panel, the page or the guest client can call is built: registered by the service and not one of the
// stubs that answer "Not built yet." (`notBuilt()` in src/service/routes/whiteboards.ts). The stubs stay in the
// contract (7 whiteboard routes for imports and embeds, 12 data routes for live sources, saved rows, hand edits and
// Duplicate; the 2 of the "kept yours" list, documentation/specs/phase-5-watch.md B3) until their slices build them; this test says none of them can be reached from the UI meanwhile.
//
// "Can call" is read from the source: every quoted route key ("METHOD /path") in src/ui and src/guest, the fakes left
// out, whether it sits in a `client.call(...)` or in one of the client's own helpers (render chunks, uploads).

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { ROUTE_KEYS, ROUTE_OWNERS, type RouteKey } from '../../src/shared/api.ts';

const REPO = fileURLToPath(new URL('../../', import.meta.url));
const tsFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? tsFiles(full) : entry.name.endsWith('.ts') ? [full] : [];
  });
const rel = (file: string): string => path.relative(REPO, file).split(path.sep).join('/');

const ROUTE_LITERAL = /'((?:GET|POST|PUT|PATCH|DELETE) \/[^'\s]*)'/g;

/** Each `router.on('KEY', ...)` in the service, as built or stub (its handler, up to the next registration, calls notBuilt()). */
const registered = (): { built: Set<string>; stubs: Set<string> } => {
  const built = new Set<string>();
  const stubs = new Set<string>();
  for (const file of tsFiles(path.join(REPO, 'src', 'service'))) {
    const text = readFileSync(file, 'utf8');
    // A registration with a computed key would hide from this test: there is none, and there must stay none.
    assert.doesNotMatch(text, /router\.on\(\s*[^'\s]/, `${rel(file)} registers a route with a computed key`);
    for (const block of text.split(/(?=router\.on\(\s*')/).slice(1)) {
      const key = /^router\.on\(\s*'([^']+)'/.exec(block)?.[1];
      assert.ok(key !== undefined);
      (/\bnotBuilt\(\)/.test(block) ? stubs : built).add(key);
    }
  }
  return { built, stubs };
};

/** Route keys quoted in the UI and guest sources (fakes excluded), with the files that quote them. */
const calledKeys = (): Map<string, string[]> => {
  const out = new Map<string, string[]>();
  const files = [...tsFiles(path.join(REPO, 'src', 'ui')), ...tsFiles(path.join(REPO, 'src', 'guest'))].filter((file) => {
    const name = rel(file);
    return !name.startsWith('src/guest/fakes/') && name !== 'src/guest/fake-services.ts';
  });
  for (const file of files) {
    for (const [, key] of readFileSync(file, 'utf8').matchAll(ROUTE_LITERAL)) {
      if (key !== undefined) out.set(key, [...(out.get(key) ?? []), rel(file)]);
    }
  }
  return out;
};

test('every route the UI or the guest client can call is in the contract, registered by the service and built', () => {
  const { built, stubs } = registered();
  const called = calledKeys();
  assert.ok(called.size >= 90, `only ${called.size} route keys found: the scan is broken`);
  const contract = new Set<string>(ROUTE_KEYS);
  for (const [key, files] of called) {
    assert.ok(contract.has(key), `${key} (in ${files.join(', ')}) is not a route in src/shared/api.ts`);
    assert.ok(!stubs.has(key), `${key} (in ${files.join(', ')}) is a stub that answers "Not built yet."`);
    assert.ok(built.has(key), `${key} (in ${files.join(', ')}) is not registered by the service`);
  }
});

test('the stubs are the 7 whiteboard routes still to build (imports, embed), 12 data ones and the 2 kept ones, each in the contract', () => {
  const { built, stubs } = registered();
  for (const key of stubs) assert.ok((ROUTE_KEYS as readonly string[]).includes(key), `${key} is a stub outside the contract`);
  const owner = (key: string): string => ROUTE_OWNERS[key as RouteKey];
  assert.deepEqual([...stubs].filter((key) => owner(key) === 'P4W').sort(), [
    'DELETE /whiteboard-imports/:uploadId',
    'GET /whiteboards/:slug/embed',
    'GET /whiteboards/:slug/embed/chunk',
    'POST /whiteboard-imports',
    'POST /whiteboard-imports/:uploadId/finish',
    'POST /whiteboards/:slug/embed/snapshot',
    'PUT /whiteboard-imports/:uploadId/:index',
  ]);
  // Data: approvals, held rows and refresh runs (live sources, Phase 5), hand edits, saved rows and Duplicate.
  assert.deepEqual([...stubs].filter((key) => owner(key) === 'P4D').sort(), [
    'DELETE /data/:slug/approvals/:dataset',
    'DELETE /data/:slug/refresh/:runId',
    'GET /data/:slug/approvals',
    'GET /data/:slug/refresh',
    'PATCH /data/:slug/saved/:dataset',
    'POST /data/:slug/approvals',
    'POST /data/:slug/duplicate',
    'POST /data/:slug/edits',
    'POST /data/:slug/held/:dataset',
    'POST /data/:slug/refresh',
    'POST /data/:slug/refresh/:runId/wait',
    'POST /data/:slug/saved/:dataset/undo',
  ]);
  // Watch the agent build: B3 builds both (documentation/specs/phase-5-watch.md).
  assert.deepEqual([...stubs].filter((key) => owner(key) === 'WATCH').sort(), ['GET /designs/:slug/kept', 'POST /designs/:slug/kept']);
  // WP-S-F built the last design-system stub (GET /systems/:id/files).
  assert.deepEqual([...stubs].filter((key) => !['P4W', 'P4D', 'WATCH'].includes(owner(key))), []);
  assert.equal(stubs.size, 21);
  // A route is registered once, as one or the other.
  for (const key of stubs) assert.ok(!built.has(key), key);
});
