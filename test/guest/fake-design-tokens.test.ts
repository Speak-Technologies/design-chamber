// The harness answers `GET /designs/:slug/system` with the design's own tokens the way the service does
// (Phase 4 WP-C5a): both read through `designTokensOf`, so the Properties panel's pickers see the same list.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { designTokensOf } from '../../src/shared/system-copy.ts';
import { createFakeDesignSystem } from '../ui/visual/fake-design-system.ts';

const rig = () => {
  const emitted: string[][] = [];
  const fake = createFakeDesignSystem({
    emit: (_slug, _kind, files) => emitted.push(files ?? []),
    rows: () => [],
    setRows: () => undefined,
    exists: () => true,
    checkpoint: () => ({ id: 'v1', n: 1, created: new Date(0).toISOString(), reason: 'system-change', sessionId: null, treeHash: 't', bytes: 1, fileCount: 1 }),
  });
  const view = (slug: string) => fake.handlers['GET /designs/:slug/system']({ params: { slug }, query: {} });
  return { fake, view, emitted };
};

test('the harness view carries the design tokens, read by the service rule, for linked and unlinked designs', () => {
  const { fake, view, emitted } = rig();
  const unlinked = view('invoice-template');
  assert.equal(unlinked.status.state, 'none');
  assert.ok((unlinked.tokens ?? []).some((token) => token.name === '--color-accent'));
  assert.deepEqual(view('coffee-subscription').tokens, unlinked.tokens);

  const hostile = ':root { --ok: 4px; --bad: url(http://evil.example/a.png); --__proto__: red; }\n@media print { :root { --print: 1px; } }';
  fake.hooks.tokensCss('invoice-template', hostile);
  assert.deepEqual(view('invoice-template').tokens, designTokensOf(hostile));
  assert.deepEqual(view('invoice-template').tokens, [{ name: '--ok', value: '4px' }, { name: '--__proto__', value: 'red' }]);
  assert.deepEqual(emitted.at(-1), ['tokens.css']);

  fake.hooks.tokensCss('invoice-template', null);
  assert.deepEqual(view('invoice-template').tokens, []);
});
