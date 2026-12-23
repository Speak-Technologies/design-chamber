// PUT /view with the host theme (documentation/specs/phase-4-data-technical.md AD-D24 item 3): the window's chrome
// tokens for the scheme it shows are kept per scheme in view.json's `themes`, so `dc check` draws a data page in the
// user's theme with no window open. A closed shape: known token names, text values of up to 64 characters, 2 KiB in
// all, else 400 and nothing written; values are kept only as colours and px numbers; later reports keep the themes,
// a restart keeps them, and the route stays behind the bearer token.
// Mutations that must turn it red: drop the 2 KiB cap; accept an unknown token name; forget the other scheme on a
// report; write a value that is not a colour.

import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, test, type TestContext } from 'node:test';

import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerViewRoutes } from '../../../src/service/routes/view.ts';
import { VIEW_FILE, VIEW_LOCALE_MAX, VIEW_THEME_BYTES_MAX, VIEW_THEME_TOKEN_NAMES, VIEW_WRITE_MIN_GAP_MS, type ViewFile } from '../../../src/shared/view.ts';
import { createCore } from '../core/harness.ts';

const TOKEN = 'view-theme-token';
const LIGHT = { background: '#ffffff', foreground: '#111111', border: '#dddddd', fontSize: '0.875rem', radius: '0.5rem' };
const DARK = { background: '#101010', foreground: '#eeeeee', border: '#333333', fontSize: '0.875rem', radius: '0.5rem' };

type Served = { request: (body: unknown, token?: string) => Promise<Response>; viewFile: string; clock: { now: number } };

const serve = async (t: TestContext, before?: unknown): Promise<Served> => {
  const core = await createCore(t);
  t.after(() => core.stop());
  await mkdir(path.join(core.root, 'demo'), { recursive: true });
  await writeFile(path.join(core.root, 'demo', 'design.json'), JSON.stringify({ version: 1, kind: 'page', title: 'Demo' }));
  const viewFile = path.join(core.tmp.at('app-data'), VIEW_FILE);
  if (before !== undefined) {
    await mkdir(path.dirname(viewFile), { recursive: true });
    await writeFile(viewFile, JSON.stringify(before));
  }
  const clock = { now: Date.UTC(2026, 11, 20, 12, 0, 0) };
  const router = createRouter({ token: TOKEN, log: core.ctx.log });
  registerViewRoutes(router, core.ctx, { file: viewFile, now: () => clock.now });
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const request = (body: unknown, token = TOKEN): Promise<Response> =>
    fetch(`http://127.0.0.1:${port}/view`, { method: 'PUT', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { request, viewFile, clock };
};

const read = async (file: string): Promise<(Omit<ViewFile, 'themes'> & { themes?: Record<string, unknown> }) | null> => {
  const text = await readFile(file, 'utf8').catch(() => null);
  return text === null ? null : (JSON.parse(text) as Omit<ViewFile, 'themes'> & { themes?: Record<string, unknown> });
};

describe('PUT /view: the theme', () => {
  test('kept per scheme as colours and px; the other scheme stays; a report without one keeps both', async (t) => {
    const { request, viewFile, clock } = await serve(t);
    assert.equal((await request({ surface: 'page', slug: 'demo', theme: { scheme: 'light', tokens: LIGHT } })).status, 200);
    let view = await read(viewFile);
    assert.deepEqual(view?.themes, { light: { background: '#ffffff', foreground: '#111111', border: '#dddddd', fontSize: 14, radius: 7 }, last: 'light' });
    clock.now += VIEW_WRITE_MIN_GAP_MS + 1;
    assert.equal((await request({ surface: 'rail', slug: null, theme: { scheme: 'dark', tokens: DARK } })).status, 200);
    view = await read(viewFile);
    assert.deepEqual(Object.keys(view?.themes ?? {}).sort(), ['dark', 'last', 'light']);
    assert.equal(view?.themes?.last, 'dark');
    clock.now += VIEW_WRITE_MIN_GAP_MS + 1;
    assert.equal((await request({ surface: 'page', slug: 'demo' })).status, 200);
    view = await read(viewFile);
    assert.equal(view?.slug, 'demo');
    assert.deepEqual(Object.keys(view?.themes ?? {}).sort(), ['dark', 'last', 'light']);
  });

  test('themes saved before a restart are kept by the next report', async (t) => {
    const saved = { v: 1, at: new Date(0).toISOString(), surface: 'page', slug: null, title: null, screen: null, viewport: null, mode: null, selection: null, themes: { dark: { background: '#101010', foreground: '#eeeeee' }, last: 'dark' } };
    const { request, viewFile } = await serve(t, saved);
    assert.equal((await request({ surface: 'page', slug: 'demo' })).status, 200);
    assert.deepEqual((await read(viewFile))?.themes, { dark: { background: '#101010', foreground: '#eeeeee' }, last: 'dark' });
  });

  test('a value that is not a colour or a length is dropped; a set with no ground colours is no theme', async (t) => {
    const { request, viewFile, clock } = await serve(t);
    const answer = await request({ surface: 'page', slug: 'demo', theme: { scheme: 'light', tokens: { ...LIGHT, border: 'red;}body{background:url(https://x)}', radius: 'calc(1px)' } } });
    assert.equal(answer.status, 200);
    const light = (await read(viewFile))?.themes?.light as Record<string, unknown>;
    assert.equal(light.border, undefined);
    assert.equal(light.radius, undefined);
    assert.ok(!JSON.stringify(await read(viewFile)).includes('url('));
    clock.now += VIEW_WRITE_MIN_GAP_MS + 1;
    assert.equal((await request({ surface: 'page', slug: 'demo', theme: { scheme: 'dark', tokens: { border: '#333333' } } })).status, 200);
    assert.equal((await read(viewFile))?.themes?.dark, undefined);
  });

  test('refused with 400 and nothing written: an unknown name, a long value, an extra key, a bad scheme, over 2 KiB', async (t) => {
    const { request, viewFile } = await serve(t);
    const all = Object.fromEntries(VIEW_THEME_TOKEN_NAMES.map((name) => [name, `#${'a'.repeat(63)}`]));
    assert.ok(Buffer.byteLength(JSON.stringify(all)) > VIEW_THEME_BYTES_MAX, 'the full set at 64 characters a value is over the cap');
    const bad: unknown[] = [
      { scheme: 'light', tokens: { ...LIGHT, fontFamily: 'Inter' } },
      { scheme: 'light', tokens: { ...LIGHT, background: `#${'f'.repeat(64)}` } },
      { scheme: 'light', tokens: { ...LIGHT, foreground: 12 } },
      { scheme: 'light', tokens: LIGHT, extra: true },
      { scheme: 'sepia', tokens: LIGHT },
      { scheme: 'light' },
      'light',
      { scheme: 'light', tokens: all },
    ];
    for (const theme of bad) {
      const answer = await request({ surface: 'page', slug: 'demo', theme });
      assert.equal(answer.status, 400, JSON.stringify(theme).slice(0, 80));
      assert.match(((await answer.json()) as { message: string }).message, /The theme is sent as/);
    }
    assert.equal(await read(viewFile), null);
  });

  test('a wrong token is 401 and nothing is written', async (t) => {
    const { request, viewFile } = await serve(t);
    assert.equal((await request({ surface: 'page', slug: 'demo', theme: { scheme: 'light', tokens: LIGHT } }, 'wrong')).status, 401);
    assert.equal(await read(viewFile), null);
  });
});

/** Well-formed tags just past the cap (QA WP-D1g round 2): 36 characters, and 35 that Intl writes as 40. */
const VALID_36 = 'sr-Latn-RS-u-nu-latn-ca-gregory-x-ab';
const GROWS = 'ar-SA-u-ca-islamicc-nu-arab-x-abcde';

// QA WP-D1g round 1: the window's locale rides along the same way, so `dc check` writes numbers as the window does.
describe('PUT /view: the locale', () => {
  test('kept as Intl writes it; a report without one keeps it; the themes stay beside it', async (t) => {
    const { request, viewFile, clock } = await serve(t);
    assert.equal((await request({ surface: 'page', slug: 'demo', locale: 'de-de', theme: { scheme: 'light', tokens: LIGHT } })).status, 200);
    assert.equal((await read(viewFile))?.locale, 'de-DE');
    clock.now += VIEW_WRITE_MIN_GAP_MS + 1;
    assert.equal((await request({ surface: 'rail', slug: null })).status, 200);
    const view = await read(viewFile);
    assert.equal(view?.locale, 'de-DE');
    assert.equal(view?.themes?.last, 'light');
    clock.now += VIEW_WRITE_MIN_GAP_MS + 1;
    assert.equal((await request({ surface: 'page', slug: 'demo', locale: 'ar-u-nu-arab' })).status, 200);
    assert.equal((await read(viewFile))?.locale, 'ar-u-nu-arab');
  });

  test('a view.json from before has none and gets none; one saved before a restart is kept', async (t) => {
    const before = { v: 1, at: new Date(0).toISOString(), surface: 'page', slug: null, title: null, screen: null, viewport: null, mode: null, selection: null };
    const plain = await serve(t, before);
    assert.equal((await plain.request({ surface: 'page', slug: 'demo' })).status, 200);
    assert.equal((await read(plain.viewFile))?.locale, undefined);
    const saved = await serve(t, { ...before, locale: 'pt-BR' });
    assert.equal((await saved.request({ surface: 'page', slug: 'demo' })).status, 200);
    assert.equal((await read(saved.viewFile))?.locale, 'pt-BR');
    const odd = await serve(t, { ...before, locale: '__proto__' });
    assert.equal((await odd.request({ surface: 'page', slug: 'demo' })).status, 200);
    assert.equal((await read(odd.viewFile))?.locale, undefined, 'a bad saved value is dropped, never written back');
  });

  test('refused with 400 and nothing written: not one well-formed tag, too long, not a string', async (t) => {
    const { request, viewFile } = await serve(t);
    // A 1 MB value is over the route's body cap and stops there (413); everything else is the locale rule's 400.
    assert.equal((await request({ surface: 'page', slug: 'demo', locale: 'x'.repeat(1_000_000) })).status, 413);
    for (const locale of ['__proto__', 'constructor', 'en-US-u-nu-', 'de_DE', 'de DE', '', 'x'.repeat(40_000), `en-${'a'.repeat(VIEW_LOCALE_MAX)}`, VALID_36, GROWS, 12, {}, ['de-DE']]) {
      const answer = await request({ surface: 'page', slug: 'demo', locale });
      assert.equal(answer.status, 400, JSON.stringify(locale).slice(0, 40));
      assert.match(((await answer.json()) as { message: string }).message, /The locale is sent as one BCP 47 tag/);
    }
    assert.equal(await read(viewFile), null);
  });

  test('a wrong token is 401 and nothing is written', async (t) => {
    const { request, viewFile } = await serve(t);
    assert.equal((await request({ surface: 'page', slug: 'demo', locale: 'de-DE' }, 'wrong')).status, 401);
    assert.equal(await read(viewFile), null);
  });
});
