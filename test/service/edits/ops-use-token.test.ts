// Op `use-token` through the real pipeline (documentation/specs/borrowed-features.md, item 5b). A risk surface: it writes the
// user's screen. One version, one ledger line, one Undo byte for byte; the three conditions for offering a token are checked
// again before a write; the stale file, a race, a link, a screen not in the list and locked parts; and the live check offers
// exactly what the op accepts.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { describe, test, type TestContext } from 'node:test';

import { buildHandEditsBlock } from '../../../src/shared/agent/hand-edits.ts';
import type { HandEdit, VersionEntry } from '../../../src/shared/types.ts';
import { runStaticChecks } from '../../../src/service/check/static.ts';
import { TOKEN_ALL_LOCKED_MESSAGE, TOKEN_NO_PLACE_MESSAGE, TOKEN_NOT_SAFE_MESSAGE, TOKEN_UNREADABLE_MESSAGE } from '../../../src/service/edits/ops-use-token.ts';
import { TEXT_BAD_EDIT_MESSAGE } from '../../../src/service/edits/ops-text.ts';
import { createEditService, stepAllowed, STALE_MESSAGES, type EditService } from '../../../src/service/edits/pipeline.ts';
import { ApiError } from '../../../src/service/http.ts';
import { LINK_SENTENCE } from '../../../src/service/paths.ts';
import { createVersionsService } from '../../../src/service/versions.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';

const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');
const START = Date.parse('2026-12-21T12:00:00.000Z');
const HEX = '#1f6feb';
const TOKEN = '--brand-500';
const TOKENS = ':root { --brand-500: #1F6FEB; }\n@media (prefers-color-scheme: dark) { :root { --brand-500: #58a6ff; --night: #0b0b0b; } }\n';
const LINK = '<link rel="stylesheet" href="../tokens.css">';

const screen = (c: string, { links = LINK, css = '', body = '' } = {}): string =>
  `\uFEFF<!doctype html>\r\n<html lang="en">\r\n<head>${links}<style>\r\n.a { color: ${c}; border: 1px solid ${c} }\r\n/* ${HEX} */ ${css}\r\n</style></head>\r\n<body><h1 style="color: ${c}">Hé</h1><p id="p" style='fill:${c}'>x</p>${body}</body></html>\r\n`;
const HOME = screen(HEX);
const DESIGN = {
  version: 1,
  kind: 'canvas',
  title: 'Shop',
  created: '2026-12-01T10:00:00.000Z',
  updated: '2026-12-01T10:00:00.000Z',
  screens: [{ id: 'home', title: 'Home', file: 'screens/home.html' }],
};

type Rig = { tmp: TmpRoot; edits: EditService };
const setup = async (t: TestContext, files: Record<string, string> = {}): Promise<Rig> => {
  const tmp = await useTmpRoot(t);
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const versions = createVersionsService({ store: ctx.store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 600_000, now: () => START });
  const edits = createEditService({ store: ctx.store, versions, hub: ctx.hub, selfWrites: ctx.selfWrites, settings: ctx.settings, log: ctx.log, now: () => new Date(START), pause: async () => undefined });
  await tmp.writeDesign('shop', { 'design.json': JSON.stringify(DESIGN), 'tokens.css': TOKENS, 'screens/home.html': HOME, 'screens/loose.html': HOME, ...files });
  return { tmp, edits };
};
const HOME_REL = 'screens/home.html';
const use = async (rig: Rig, over: { screen?: string | null; base?: string; colour?: string; token?: string } = {}) =>
  rig.edits.apply('shop', { op: 'use-token', screen: 'home', base: sha256(await readFile(rig.tmp.at(`shop/${HOME_REL}`))), colour: HEX, token: TOKEN, ...over });
const versionsOf = async (tmp: TmpRoot): Promise<VersionEntry[]> => {
  const text = await readFile(tmp.at('shop/.versions/index.json'), 'utf8').catch(() => null);
  return text === null ? [] : (JSON.parse(text) as { versions: VersionEntry[] }).versions;
};
const ledgerOf = async (tmp: TmpRoot): Promise<HandEdit[]> => {
  const text = await readFile(tmp.at('shop/.chamber/edits.json'), 'utf8').catch(() => null);
  return text === null ? [] : (JSON.parse(text) as { ledger: HandEdit[] }).ledger;
};
const rejectsWith = (code: string, message: string) => (error: unknown): boolean => {
  assert.ok(error instanceof ApiError, String(error));
  assert.deepEqual([error.code, error.message], [code, message]);
  return true;
};
const untouched = async (rig: Rig, home: string): Promise<void> => {
  assert.equal(await rig.tmp.read(`shop/${HOME_REL}`), home, 'the screen as it was');
  assert.equal((await versionsOf(rig.tmp)).length, 0, 'no version');
  assert.equal((await ledgerOf(rig.tmp)).length, 0, 'no ledger line');
};
/** What the live check offers for the screen: colour and token of each finding that has a fix. */
const offers = async (rig: Rig): Promise<string[]> =>
  (await runStaticChecks(rig.tmp.at('shop'), 30_000)).findings.filter((one) => one.params?.fix !== undefined).map((one) => `${one.code} ${one.file} ${one.params?.colour} ${one.params?.fix}`);

describe('op use-token', () => {
  test('one click changes every place, in one version and one ledger line, and Undo puts every byte back', async (t) => {
    const rig = await setup(t);
    assert.deepEqual(await offers(rig), [`token-hardcoded ${HOME_REL} ${HEX} ${TOKEN}`], 'offered on the listed screen only');
    const answer = await use(rig);
    assert.equal(answer.edit.label, 'Used --brand-500 in 4 places in Home.');
    assert.deepEqual(answer.edit.files, [HOME_REL]);
    assert.equal(await rig.tmp.read(`shop/${HOME_REL}`), screen(`var(${TOKEN})`));
    assert.equal(await rig.tmp.read('shop/screens/loose.html'), HOME);
    assert.equal(await rig.tmp.read('shop/tokens.css'), TOKENS);
    assert.equal((await versionsOf(rig.tmp)).length, 1);
    const ledger = await ledgerOf(rig.tmp);
    assert.equal(ledger.length, 1);
    assert.match(buildHandEditsBlock(ledger, 0)?.text ?? '', /- Changed the colour of "4 places" on Home from "#1f6feb" to "var\(--brand-500\)"/);
    assert.deepEqual(await offers(rig), [], 'nothing left to offer');
    await rig.edits.undo('shop', answer.edit.id);
    assert.deepEqual(await readFile(rig.tmp.at(`shop/${HOME_REL}`)), Buffer.from(HOME, 'utf8'));
  });

  test('rules that show only in dark keep every byte, and the offer names the dark value', async (t) => {
    const dark = `@media (prefers-color-scheme: dark) {\r\n  .a { color: ${HEX}; }\r\n}\r\n[data-theme="dark"] .a { color: ${HEX} }`;
    const rig = await setup(t, { [HOME_REL]: screen(HEX, { css: dark }) });
    const found = (await runStaticChecks(rig.tmp.at('shop'), 30_000)).findings.find((one) => one.params?.fix !== undefined);
    assert.deepEqual([found?.params?.fix, found?.params?.fixDark], [TOKEN, '#58a6ff']);
    assert.equal((await use(rig)).edit.label, 'Used --brand-500 in 4 places in Home.');
    assert.equal(await rig.tmp.read(`shop/${HOME_REL}`), screen(`var(${TOKEN})`, { css: dark }));
    assert.deepEqual(await offers(rig), [], 'the dark places are not offered');
    await assert.rejects(use(rig), rejectsWith('invalid', TOKEN_NO_PLACE_MESSAGE));
  });

  test('pressed twice, or the agent wrote meanwhile: the second is stale and nothing is saved', async (t) => {
    const rig = await setup(t);
    const base = sha256(HOME);
    const both = await Promise.allSettled([use(rig, { base }), use(rig, { base })]);
    assert.deepEqual(both.map((one) => one.status).sort(), ['fulfilled', 'rejected']);
    const lost = both.find((one) => one.status === 'rejected');
    assert.ok(lost?.status === 'rejected');
    rejectsWith('stale', STALE_MESSAGES['use-token'])(lost.reason);
    assert.equal((await versionsOf(rig.tmp)).length, 1);
    assert.equal(await rig.tmp.read(`shop/${HOME_REL}`), screen(`var(${TOKEN})`));
  });

  test('locked places are left and counted; all locked is refused', async (t) => {
    const lock = (selector: string): object => ({ screen: 'home', anchor: { selector, text: 'x', html: '<h1>', rect: { x: 0, y: 0, w: 1, h: 1 }, point: { x: 0.5, y: 0.5 } } });
    const layout = (...locks: object[]): string => JSON.stringify({ schema: 'design-chamber/layout@1', locks: { elements: locks } });
    const rig = await setup(t, { 'layout.json': layout(lock('body > h1:nth-of-type(1)')) });
    const answer = await use(rig);
    assert.equal(answer.edit.label, 'Used --brand-500 in 3 places in Home. 1 place in locked parts was left as it was.');
    assert.match(await rig.tmp.read(`shop/${HOME_REL}`), /<h1 style="color: #1f6feb">/);
    await assert.rejects(use(rig), rejectsWith('invalid', TOKEN_ALL_LOCKED_MESSAGE));
  });

  // Each is neither offered nor accepted.
  const system = { 'system/tokens.css': TOKENS, 'tokens.css': ':root { --brand-500: #ff0000; }' };
  const UNSAFE: Record<string, { files: Record<string, string>; colour?: string; token?: string }> = {
    'a value the token only has in dark': { files: { [HOME_REL]: screen('#0b0b0b') }, colour: '#0b0b0b', token: '--night' },
    'a token the screen does not load': { files: { [HOME_REL]: screen(HEX, { links: '' }) } },
    'a token only a framed page loads': { files: { [HOME_REL]: screen(HEX, { links: '', body: '<iframe src="loose.html"></iframe>' }) } },
    'a stylesheet that applies only in print': { files: { [HOME_REL]: screen(HEX, { links: '<link rel="stylesheet" href="../tokens.css" media="print">' }) } },
    'a stylesheet imported for print only': { files: { [HOME_REL]: screen(HEX, { links: '<link rel="stylesheet" href="../app.css">' }), 'app.css': '@import url("tokens.css") print;' } },
    "an override that comes before the system's file": { files: { 'system/tokens.css': ':root { --brand-500: #ff0000; }', 'system/system.css': '@import "tokens.css";', [HOME_REL]: screen(HEX, { links: `${LINK}<link rel="stylesheet" href="../system/system.css">` }) } },
    'a value under :root[data-theme=dark], on a dark page': { files: { 'tokens.css': `${TOKENS}:root[data-theme='dark'] { --brand-500: #58a6ff; }`, [HOME_REL]: screen(HEX).replace('<html lang="en">', '<html lang="en" data-theme="dark">') } },
    'a value under .dark, in a dark section': { files: { 'tokens.css': `${TOKENS}.dark { --brand-500: #58a6ff; }`, [HOME_REL]: screen(HEX, { body: '<section class="dark"><b>x</b></section>' }) } },
    'a tokens.css that is only preloaded': { files: { [HOME_REL]: screen(HEX, { links: '<link rel="preload" as="style" href="../tokens.css">' }) } },
    'a tokens.css that is preloaded, its import commented out': { files: { [HOME_REL]: screen(HEX, { links: '<link rel="preload" as="style" href="../tokens.css"><style>/* @import "../tokens.css"; */</style>' }) } },
    'a style block for print that imports it': { files: { [HOME_REL]: screen(HEX, { links: '<style media="print">@import "../tokens.css";</style>' }) } },
    'a print import of a sheet that imports it': { files: { [HOME_REL]: screen(HEX, { links: '<style>@import "../app.css";</style>' }), 'app.css': '@import "more.css" print;', 'more.css': '@import "tokens.css";' } },
    "the system's file imported again after the override": { files: { 'system/tokens.css': ':root { --brand-500: #ff0000; }', 'app.css': '@import "system/tokens.css";', [HOME_REL]: screen(HEX, { links: `<link rel="stylesheet" href="../system/tokens.css">${LINK}<link rel="stylesheet" href="../app.css">` }) } },
    'an import inside a block': { files: { [HOME_REL]: screen(HEX, { links: '<link rel="stylesheet" href="../app.css">' }), 'app.css': '@media print {\n@import "tokens.css";\n}' } },
    'an imported sheet that leaves a block open': { files: { [HOME_REL]: screen(HEX, { links: '<link rel="stylesheet" href="../app.css">' }), 'app.css': '@import "open.css";\n@import "tokens.css";', 'open.css': '@media print { .x { margin: 0; }' } },
    'an imported sheet that leaves a comment open': { files: { [HOME_REL]: screen(HEX, { links: '<link rel="stylesheet" href="../app.css">' }), 'app.css': '@import "open.css";\n@import "tokens.css";', 'open.css': '.x { margin: 0; } /* open' } },
    'a token the screen redefines': { files: { [HOME_REL]: screen(HEX, { css: '.card { --brand-500: red; }' }) } },
    'a token another stylesheet redefines': { files: { [HOME_REL]: screen(HEX, { links: `${LINK}<link rel="stylesheet" href="../app.css">` }), 'app.css': '.card { --brand-500: red; }' } },
    'a token a script sets': { files: { [HOME_REL]: screen(HEX, { body: '<script src="../app.js"></script>' }), 'app.js': 'el.style.setProperty("--brand-500", "red")' } },
    "a system token the design's own file overrides": { files: { ...system, [HOME_REL]: screen(HEX, { links: `<link rel="stylesheet" href="../system/tokens.css">${LINK}` }) } },
    'another token than the one offered': { files: {}, token: '--other' },
  };
  for (const [name, { files, colour = HEX, token = TOKEN }] of Object.entries(UNSAFE)) {
    test(`refused, and not offered: ${name}`, async (t) => {
      const rig = await setup(t, files);
      const offered = await offers(rig);
      assert.ok(!offered.some((one) => one.startsWith(`token-hardcoded ${HOME_REL}`) && one.endsWith(` ${token}`)), offered.join(', '));
      await assert.rejects(use(rig, { colour, token }), rejectsWith('invalid', TOKEN_NOT_SAFE_MESSAGE));
      await untouched(rig, files[HOME_REL] ?? HOME);
    });
  }

  test("a system's token is accepted when the screen loads only the system's file, or an import of it", async (t) => {
    const links = '<link rel="stylesheet" href="../system/tokens.css">';
    const rig = await setup(t, { ...system, [HOME_REL]: screen(HEX, { links }) });
    assert.equal((await use(rig)).edit.label, 'Used --brand-500 in 4 places in Home.');
    const other = await setup(t, { 'app.css': '@import url("tokens.css");', [HOME_REL]: screen(HEX, { links: '<link rel="stylesheet" href="../app.css">' }) });
    assert.equal((await use(other)).edit.label, 'Used --brand-500 in 4 places in Home.');
    for (const block of ['<style>@import "../app.css";</style>', '<style media="screen">@import url(../tokens.css);</style>', `<link rel="preload" as="style" href="../tokens.css">${LINK}`]) {
      const one = await setup(t, { 'app.css': '@import url("tokens.css");', [HOME_REL]: screen(HEX, { links: block }) });
      assert.equal((await use(one)).edit.label, 'Used --brand-500 in 4 places in Home.', block);
    }
  });

  test('braces in a comment or a string open no block, and a closed block before an import is no block around it', async (t) => {
    const app = '/* { */ .x::after { content: "{"; } @charset "{";\n@import "more.css";\n@import "tokens.css";';
    const rig = await setup(t, { [HOME_REL]: screen(HEX, { links: '<link rel="stylesheet" href="../app.css">' }), 'app.css': app, 'more.css': '.y::before { content: "}{{"; } /* { */' });
    assert.equal((await use(rig)).edit.label, 'Used --brand-500 in 4 places in Home.');
  });

  test("the design's own override is accepted when its file comes after the system's", async (t) => {
    const rig = await setup(t, { 'system/tokens.css': ':root { --brand-500: #ff0000; }', 'system/system.css': '@import "tokens.css";', [HOME_REL]: screen(HEX, { links: `<link rel="stylesheet" href="../system/system.css">${LINK}` }) });
    assert.deepEqual(await offers(rig), [`token-hardcoded ${HOME_REL} ${HEX} ${TOKEN}`]);
    assert.equal((await use(rig)).edit.label, 'Used --brand-500 in 4 places in Home.');
  });

  test('nothing eligible, and styles that cannot be read, are refused with a sentence', async (t) => {
    const rig = await setup(t);
    await assert.rejects(use(rig, { colour: '#123456' }), rejectsWith('invalid', TOKEN_NO_PLACE_MESSAGE));
    await untouched(rig, HOME);
    const broken = screen(HEX, { css: '}' });
    const other = await setup(t, { [HOME_REL]: broken });
    await assert.rejects(use(other), rejectsWith('invalid', TOKEN_UNREADABLE_MESSAGE));
    await untouched(other, broken);
  });

  test('only a listed screen, never through a link; the pipeline allows no other file', async (t) => {
    const rig = await setup(t);
    for (const id of ['loose', 'tokens', null]) await assert.rejects(use(rig, { screen: id }), rejectsWith('bad-request', TEXT_BAD_EDIT_MESSAGE));
    await untouched(rig, HOME);
    const outside = rig.tmp.at('outside');
    await mkdir(outside);
    await writeFile(`${outside}/home.html`, HOME);
    await rm(rig.tmp.at(`shop/${HOME_REL}`));
    try {
      await symlink(`${outside}/home.html`, rig.tmp.at(`shop/${HOME_REL}`));
    } catch {
      return t.skip('no permission to make a link here');
    }
    await assert.rejects(use(rig, { base: sha256(HOME) }), rejectsWith('invalid', LINK_SENTENCE));
    assert.equal(await readFile(`${outside}/home.html`, 'utf8'), HOME);
  });

  test('a page writes its own index.html', async (t) => {
    const links = '<link rel="stylesheet" href="tokens.css">';
    const rig = await setup(t);
    await rig.tmp.writeDesign('solo', { 'design.json': JSON.stringify({ version: 1, kind: 'page', title: 'Solo' }), 'tokens.css': TOKENS, 'index.html': screen(HEX, { links }) });
    const answer = await rig.edits.apply('solo', { op: 'use-token', screen: null, base: sha256(screen(HEX, { links })), colour: HEX, token: TOKEN });
    assert.equal(answer.edit.label, 'Used --brand-500 in 4 places in Solo.');
    assert.equal(await rig.tmp.read('solo/index.html'), screen(`var(${TOKEN})`, { links }));
  });
});

test('stepAllowed: use-token writes the listed screen and nothing else', () => {
  const record = { design: { ...DESIGN, viewports: [] } } as unknown as Parameters<typeof stepAllowed>[1];
  const step = (rel: string) => ({ kind: 'write', rel, expectSha: '', bytes: new Uint8Array(), undo: { kind: 'splices' } }) as unknown as Parameters<typeof stepAllowed>[3];
  assert.equal(stepAllowed('use-token', record, 'shop', step(HOME_REL)), true);
  for (const rel of ['screens/loose.html', 'tokens.css', 'system/tokens.css', 'design.json', 'layout.json', 'app.css', '../x.html']) assert.equal(stepAllowed('use-token', record, 'shop', step(rel)), false, rel);
});
