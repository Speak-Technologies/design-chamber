// Op `use-token`'s request at the boundary (documentation/specs/borrowed-features.md, item 5b). The op itself is a stub
// until task D; test/service/p4-stub-routes.test.ts holds the route behind the token and shows that nothing is written.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseEditRequest } from '../../../src/service/edits/pipeline.ts';
import { ApiError } from '../../../src/service/http.ts';

const good = { op: 'use-token', screen: 'home', base: 'a'.repeat(64), colour: '#1f6feb', token: '--brand-500' };

test('use-token: a good request comes back as a fresh typed object, for a screen and for the page', () => {
  assert.deepEqual(parseEditRequest(good), good);
  assert.deepEqual(parseEditRequest({ ...good, screen: null, colour: 'rgb(31 111 235 / 0.5)' }), { ...good, screen: null, colour: 'rgb(31 111 235 / 0.5)' });
});

test('use-token: a path, a bad hash, a colour or token that is not one, and an unknown key are refused', () => {
  const { screen: _screen, ...noScreen } = good;
  const bodies: unknown[] = [
    noScreen,
    { ...good, screen: '../home' },
    { ...good, screen: 'screens/home.html' },
    { ...good, base: 'A'.repeat(64) },
    { ...good, base: null },
    { ...good, colour: 'red' },
    { ...good, colour: '#1f6feb; } body { display: none' },
    { ...good, colour: 'url(//x)' },
    { ...good, colour: ['#1f6feb'] },
    { ...good, token: 'brand-500' },
    { ...good, token: '--a), url(//x' },
    { ...good, token: '--a\n' },
    { ...good, token: `--${'a'.repeat(61)}` },
    { ...good, extra: 1 },
  ];
  for (const body of bodies) assert.throws(() => parseEditRequest(body), (error: unknown) => error instanceof ApiError && error.code === 'bad-request', JSON.stringify(body));
});
