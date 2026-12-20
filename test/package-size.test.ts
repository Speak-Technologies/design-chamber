// Phase 4 build plan C11: the panel bundle has a size alarm. Phase 4 adds a lot of UI to one IIFE, and the host
// loads it into every rail panel and full-screen page, so a jump in size is caught here rather than by a user.
// Raise PANEL_BUNDLE_MAX_BYTES only with the measured size in the PR text. Needs `npm run build` first.

import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { PANEL_BUNDLE_MAX_BYTES } from '../src/shared/limits.ts';

const PANEL = path.resolve(import.meta.dirname, '..', 'dist', 'panel', 'main.js');

test('dist/panel/main.js stays within PANEL_BUNDLE_MAX_BYTES', () => {
  assert.ok(existsSync(PANEL), 'dist/panel/main.js is missing. Run `npm run build` first.');
  const size = statSync(PANEL).size;
  assert.ok(size > 100_000, `dist/panel/main.js is only ${size} bytes, so it is not the panel bundle`);
  assert.ok(size <= PANEL_BUNDLE_MAX_BYTES, `dist/panel/main.js is ${size} bytes, over the ${PANEL_BUNDLE_MAX_BYTES} byte alarm (build plan C11)`);
});
