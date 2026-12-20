// Issue #54 (the wall on the Android app): a frame that never starts says how far it got instead of spinning forever,
// and a board shown small drops its placeholder words instead of breaking them one letter per line.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { PRESENT_READY_TIMEOUT_MS } from '../../src/ui/model/present-model.ts';
import { WALL_READY_TIMEOUT_MS, acceptsReady, frameStallMessage, shouldStall } from '../../src/ui/model/wall-model.ts';

test('a stalled frame says which step never came: the frame opening, or the screen starting', () => {
  const unopened = frameStallMessage(false);
  const opened = frameStallMessage(true);
  assert.notEqual(unopened, opened);
  assert.match(unopened, /never opened/);
  assert.match(opened, /never finished starting/);
  for (const text of [unopened, opened]) assert.ok(!text.includes('—'), 'no em dash');
});

test('the wall waits longer than the Present stage before it gives up on a frame (a phone is slow, a design may be big)', () => {
  assert.ok(WALL_READY_TIMEOUT_MS > PRESENT_READY_TIMEOUT_MS);
  // Past the host's own 20 s request timeout is pointless; under 10 s a big design on a phone would look broken.
  assert.ok(WALL_READY_TIMEOUT_MS >= 10_000 && WALL_READY_TIMEOUT_MS <= 30_000);
});

test('the placeholder is sized to the board on screen and drops its words when the board is small', () => {
  const css = readFileSync(fileURLToPath(new URL('../../src/ui/styles.css', import.meta.url)), 'utf8');
  const inner = /\.dc-placeholder-inner \{([^}]*)\}/.exec(css)?.[1] ?? '';
  assert.match(inner, /container-type: size;/, 'the placeholder is a size container');
  assert.match(inner, /height: calc\(100% \* var\(--dc-scale, 1\)\);/, 'as tall as the board on screen');
  const queries = [...css.matchAll(/@container \(max-width: (\d+)px\) or \(max-height: (\d+)px\) \{([\s\S]*?)\n\}/g)];
  const sub = queries.find((match) => match[3]?.includes('.dc-placeholder-sub'));
  const title = queries.find((match) => match[3]?.includes('.dc-placeholder-title'));
  assert.ok(sub && title, 'a query for the sentence and one for the title');
  // A Laptop board at 5% is 64 x 40 px and a Phone board 20 x 42: neither keeps a word.
  assert.ok(Number(title[1]) >= 64 && Number(title[2]) >= 42);
  assert.ok(Number(sub[1]) > Number(title[1]));
});

test('a frame that is still loading takes its ready message', () => {
  assert.equal(acceptsReady('loading', false, true), true);
  assert.equal(acceptsReady('loading', false, false), true);
});

test('after the stall a late ready is taken only where the slot recovers (the wall yes, Present no)', () => {
  assert.equal(acceptsReady('error', true, true), true);
  assert.equal(acceptsReady('error', true, false), false);
});

test('an error that was not the stall, and a screen already shown or not started, ignore a ready message', () => {
  assert.equal(acceptsReady('error', false, true), false);
  assert.equal(acceptsReady('error', false, false), false);
  assert.equal(acceptsReady('ready', false, true), false);
  assert.equal(acceptsReady('ready', true, true), false);
  assert.equal(acceptsReady('idle', false, true), false);
});

test('the 20 s timer gives up only on the load it was started for, and only while that load is still going', () => {
  assert.equal(shouldStall(3, 3, 'loading'), true);
  assert.equal(shouldStall(2, 3, 'loading'), false, 'a newer load has started');
  assert.equal(shouldStall(3, 3, 'ready'), false, 'it already showed');
  assert.equal(shouldStall(3, 3, 'error'), false);
  assert.equal(shouldStall(3, 3, 'idle'), false);
});
