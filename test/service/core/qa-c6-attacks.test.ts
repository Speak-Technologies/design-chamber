// QA round 1 of WP-C6 backend (ops goto and replace-text): attacks through the real pipeline on a scratch root.
// Containment, whole-or-nothing with a failure in the middle of five files, double submit, Undo after the agent
// wrote, Replace one place twice, goto with hostile values, and the bounds on big or hostile sources.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { describe, test, type TestContext } from 'node:test';

import { elementTargetOf } from '../../../src/guest/bridge/edit-probe.ts';
import { FIND_MATCHES_MAX, findInSource, planReplace } from '../../../src/shared/find-text.ts';
import type { ElementTarget, VersionEntry } from '../../../src/shared/types.ts';
import type { OpModules } from '../../../src/service/edits/op-module.ts';
import { LOCKED_PART_MESSAGE } from '../../../src/service/edits/ops-goto.ts';
import { REPLACE_STALE_MESSAGE, REPLACE_TOO_MANY_MESSAGE, replaceTextOp } from '../../../src/service/edits/ops-replace.ts';
import { TEXT_BAD_EDIT_MESSAGE } from '../../../src/service/edits/ops-text.ts';
import { createEditService, DEFAULT_OPS, type EditService } from '../../../src/service/edits/pipeline.ts';
import { ApiError } from '../../../src/service/http.ts';
import { createVersionsService } from '../../../src/service/versions.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { fakeDocument, h, type FakeElement } from '../../guest/fake-dom.ts';

const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');
const START = Date.parse('2026-12-21T12:00:00.000Z');
type Rig = { tmp: TmpRoot; edits: EditService };

const setup = async (t: TestContext, ops?: OpModules, now: () => number = () => START): Promise<Rig> => {
  const tmp = await useTmpRoot(t);
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const versions = createVersionsService({ store: ctx.store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 600_000, now });
  const edits = createEditService({ store: ctx.store, versions, hub: ctx.hub, selfWrites: ctx.selfWrites, settings: ctx.settings, log: ctx.log, now: () => new Date(now()), pause: async () => undefined, ...(ops ? { ops } : {}) });
  return { tmp, edits };
};

const page = (body: string): string => `<!doctype html>\n<html>\n<head><title>Sign in</title></head>\n<body>\n${body}\n</body>\n</html>\n`;
const IDS = ['a', 'b', 'c', 'd', 'e'];
const SOURCES = Object.fromEntries(IDS.map((id) => [`screens/${id}.html`, page(`<h1>Sign in on ${id}</h1><p title="Sign in">Sign in</p>`)]));
const DESIGN = {
  version: 1,
  kind: 'canvas',
  title: 'Shop',
  created: '2026-12-01T10:00:00.000Z',
  updated: '2026-12-01T10:00:00.000Z',
  screens: IDS.map((id) => ({ id, title: id.toUpperCase(), file: `screens/${id}.html` })),
};
const make = async (rig: Rig, extra: Record<string, string> = {}): Promise<void> => {
  await rig.tmp.writeDesign('shop', { 'design.json': JSON.stringify(DESIGN), ...SOURCES, ...extra });
};
const filesOf = async (rig: Rig, rels: readonly string[]) => Promise.all(rels.map(async (file) => ({ file, base: sha256(await readFile(rig.tmp.at(`shop/${file}`))) })));
const all = IDS.map((id) => `screens/${id}.html`);
const body = async (rig: Rig, extra: Record<string, unknown> = {}) => ({ op: 'replace-text', files: await filesOf(rig, all), find: 'sign in', replace: 'Log in', matchCase: false, wholeWord: false, expectCount: 10, notes: [], ...extra });
const versionsOf = async (tmp: TmpRoot): Promise<VersionEntry[]> => {
  const text = await readFile(tmp.at('shop/.versions/index.json'), 'utf8').catch(() => null);
  return text === null ? [] : (JSON.parse(text) as { versions: VersionEntry[] }).versions;
};
const allAsBefore = async (rig: Rig): Promise<void> => {
  for (const [rel, text] of Object.entries(SOURCES)) assert.ok((await readFile(rig.tmp.at(`shop/${rel}`))).equals(Buffer.from(text)), `${rel} byte for byte`);
};
const strays = async (rig: Rig): Promise<string[]> => {
  const names = [...(await readdir(rig.tmp.at('shop/screens'))), ...(await readdir(rig.tmp.at('shop')))];
  return names.filter((name) => /tmp|\.partial|~$|\.swp/i.test(name));
};
const is400 = (error: unknown): boolean => error instanceof ApiError && error.code === 'bad-request' && error.message === TEXT_BAD_EDIT_MESSAGE;

describe('QA C6: replace-text whole or nothing', () => {
  test('a write that fails on the 3rd of 5 files rolls the first two back byte for byte, no temp file left, no ledger', async (t) => {
    const ops: OpModules = {
      ...DEFAULT_OPS,
      'replace-text': {
        async plan(input) {
          const plan = await replaceTextOp.plan(input);
          // c.html becomes a folder between the plan and the writes: its write fails (not a compare-and-swap miss on bytes).
          await rm(`${input.dir}/screens/c.html`);
          await mkdir(`${input.dir}/screens/c.html`);
          return plan;
        },
      },
    };
    const rig = await setup(t, ops);
    await make(rig);
    const request = await body(rig);
    await assert.rejects(rig.edits.apply('shop', request), (error: unknown) => error instanceof ApiError);
    for (const id of ['a', 'b', 'd', 'e']) assert.ok((await readFile(rig.tmp.at(`shop/screens/${id}.html`))).equals(Buffer.from(SOURCES[`screens/${id}.html`] ?? '')), `${id} as it was`);
    assert.deepEqual(await strays(rig), []);
    const edits = await readFile(rig.tmp.at('shop/.chamber/edits.json'), 'utf8').catch(() => '{"ledger":[]}');
    assert.equal((JSON.parse(edits) as { ledger: unknown[] }).ledger.length, 0);
  });

  test('the same request sent twice: the second is stale, the text replaced once', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const request = await body(rig, { find: 'Sign in', replace: 'Sign in now', matchCase: true });
    await rig.edits.apply('shop', request);
    await assert.rejects(rig.edits.apply('shop', request), (error: unknown) => error instanceof ApiError && error.message === REPLACE_STALE_MESSAGE);
    assert.equal(await rig.tmp.read('shop/screens/a.html'), page('<h1>Sign in now on a</h1><p title="Sign in">Sign in now</p>'));
  });

  test('both at once (a double click): one applies, the other is stale', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const request = await body(rig, { find: 'Sign in', replace: 'Sign in now', matchCase: true });
    const results = await Promise.allSettled([rig.edits.apply('shop', request), rig.edits.apply('shop', request)]);
    assert.equal(results.filter((one) => one.status === 'fulfilled').length, 1);
    assert.equal(await rig.tmp.read('shop/screens/a.html'), page('<h1>Sign in now on a</h1><p title="Sign in">Sign in now</p>'));
  });

  test('Undo after the agent rewrote one file: refused, nothing lost, the agent text stands', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const answer = await rig.edits.apply('shop', await body(rig));
    await writeFile(rig.tmp.at('shop/screens/d.html'), 'agent rewrote d');
    const before = await Promise.all(all.map((rel) => rig.tmp.read(`shop/${rel}`)));
    await assert.rejects(rig.edits.undo('shop', answer.edit.id), (error: unknown) => error instanceof ApiError);
    const after = await Promise.all(all.map((rel) => rig.tmp.read(`shop/${rel}`)));
    assert.deepEqual(after, before, 'Undo is whole or nothing too');
  });

  test('Replace and Undo racing leave either the replaced files or the originals, never a mix', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const answer = await rig.edits.apply('shop', await body(rig));
    const again = await body(rig, { find: 'log in', replace: 'Enter', expectCount: 10 });
    await Promise.allSettled([rig.edits.undo('shop', answer.edit.id), rig.edits.apply('shop', again)]);
    const texts = await Promise.all(all.map((rel) => rig.tmp.read(`shop/${rel}`)));
    const kinds = new Set(texts.map((text) => (text.includes('Enter') ? 'enter' : text.includes('Log in') ? 'log' : 'sign')));
    assert.equal(kinds.size, 1, [...kinds].join());
  });
});

describe('QA C6: replace-text containment and request shape', () => {
  test('file names that are not a listed screen are 400 and nothing is read or written', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const base = sha256(SOURCES['screens/a.html'] ?? '');
    const names = ['screens/a.html\u0000', 'screens\\a.html', '/screens/a.html', `${rig.tmp.root}/shop/screens/a.html`, 'C:\\shop\\screens\\a.html', 'screens/A.html', 'screens/a.HTML', 'screens/a.htm', 'screens/a/b.html', 'screens/./a.html', './screens/a.html', '.versions/a.html', 'system/screens/a.html', 'assets/a.html', 'references/a.html', '.chamber/edits.json', 'design.json', 'tokens.css', 'screens/%2e%2e/a.html', 'screens/..%2fa.html', 'screens/a.html/', 'screens/z.html'];
    for (const file of names) await assert.rejects(rig.edits.apply('shop', { ...(await body(rig)), files: [{ file, base }], expectCount: 2 }), is400, JSON.stringify(file));
    await allAsBefore(rig);
    assert.equal((await versionsOf(rig.tmp)).length, 0);
  });

  test('122 files refused; layout.json alone or on a page refused', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const base = sha256('x');
    const many = Array.from({ length: 122 }, (_, at) => ({ file: `screens/s${at}.html`, base }));
    await assert.rejects(rig.edits.apply('shop', { ...(await body(rig)), files: many }), is400);
    await assert.rejects(rig.edits.apply('shop', { ...(await body(rig)), files: [{ file: 'layout.json', base }] }), is400);
    await allAsBefore(rig);
  });

  test('the screens folder a link out of the design: refused, the outside file untouched', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const request = await body(rig);
    await mkdir(rig.tmp.at('outside'), { recursive: true });
    await writeFile(rig.tmp.at('outside/a.html'), page('<p>Sign in</p>'));
    await rm(rig.tmp.at('shop/screens'), { recursive: true });
    await symlink(rig.tmp.at('outside'), rig.tmp.at('shop/screens'), 'dir');
    await assert.rejects(rig.edits.apply('shop', { ...request, files: [{ file: 'screens/a.html', base: sha256(page('<p>Sign in</p>')) }], expectCount: 1 }), (error: unknown) => error instanceof ApiError && error.code !== 'internal');
    assert.equal(await rig.tmp.read('outside/a.html'), page('<p>Sign in</p>'));
  });

  test('`at` shapes the contract refuses', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const one = async (at: unknown, extra: Record<string, unknown> = {}) => rig.edits.apply('shop', { ...(await body(rig)), files: await filesOf(rig, ['screens/a.html']), expectCount: 1, at, ...extra });
    for (const at of [{ file: 'screens/a.html', index: 'NaN' }, { file: 'screens/a.html', index: 2 ** 53 }, { file: 'screens/a.html', index: -0.5 }, { file: 'screens/a.html', index: true }, { index: 0, file: 'screens/b.html' }, {}, 'screens/a.html']) {
      await assert.rejects(one(at), is400, JSON.stringify(at));
    }
    await assert.rejects(one({ file: 'screens/a.html', index: 0 }, { notes: ['n1'] }), is400);
    await assert.rejects(one({ file: 'screens/a.html', index: 0 }, { expectCount: 2 }), is400);
    await allAsBefore(rig);
  });

  test('Replace one place, then again with the old base: stale; with the new base the next place goes', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const files = await filesOf(rig, ['screens/a.html']);
    const ask = async (index: number, f = files) => rig.edits.apply('shop', { ...(await body(rig)), files: f, expectCount: 1, at: { file: 'screens/a.html', index } });
    await ask(1); // the last place (the p)
    assert.equal(await rig.tmp.read('shop/screens/a.html'), page('<h1>Sign in on a</h1><p title="Sign in">Log in</p>'));
    await assert.rejects(ask(0), (error: unknown) => error instanceof ApiError && error.code === 'stale');
    await ask(0, await filesOf(rig, ['screens/a.html'])); // the first place
    assert.equal(await rig.tmp.read('shop/screens/a.html'), page('<h1>Log in on a</h1><p title="Sign in">Log in</p>'));
  });
});

describe('QA C6: goto hostile values', () => {
  const dom = (): { h1: FakeElement; p: FakeElement } => {
    const h1 = h('h1', {}, 'Sign in on a');
    const p = h('p', { title: 'Sign in' }, 'Sign in');
    fakeDocument(h('body', {}, h1, p));
    return { h1, p };
  };
  const targetOf = (element: FakeElement): ElementTarget => {
    const target = elementTargetOf(element);
    assert.ok(target);
    return target;
  };
  test('a URL, javascript:, a path or an upper-case id is never written; a link to itself is a screen of the canvas', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const { p } = dom();
    const base = sha256(SOURCES['screens/a.html'] ?? '');
    for (const to of ['javascript:alert(1)', 'https://example.com', '../b', 'b.html', 'B', ' b', 'b"><script>', '', 42, ['b']]) {
      await assert.rejects(rig.edits.apply('shop', { op: 'goto', screen: 'a', base, target: targetOf(p), to }), is400, JSON.stringify(to));
    }
    await allAsBefore(rig);
    const answer = await rig.edits.apply('shop', { op: 'goto', screen: 'a', base, target: targetOf(p), to: 'a' });
    assert.equal(await rig.tmp.read('shop/screens/a.html'), page('<h1>Sign in on a</h1><p title="Sign in" data-dc-goto="a">Sign in</p>'));
    await rig.edits.undo('shop', answer.edit.id);
    await allAsBefore(rig);
  });

  test('a locked part is refused before anything is written', async (t) => {
    const rig = await setup(t);
    const lock = { screen: 'a', anchor: { selector: 'body > p:nth-of-type(1)', text: '', html: '<p>', rect: { x: 0, y: 0, w: 1, h: 1 }, point: { x: 0.5, y: 0.5 } } };
    await make(rig, { 'layout.json': JSON.stringify({ schema: 'design-chamber/layout@1', locks: { elements: [lock] } }) });
    const { p } = dom();
    await assert.rejects(rig.edits.apply('shop', { op: 'goto', screen: 'a', base: sha256(SOURCES['screens/a.html'] ?? ''), target: targetOf(p), to: 'b' }), (error: unknown) => error instanceof ApiError && error.message === LOCKED_PART_MESSAGE);
    await allAsBefore(rig);
  });
});

describe('QA C6: one Undo (contract: "One version, one Undo")', () => {
  // 10 screens of about 30 KB with "Sign in" in the header and the footer: each file is one undo run that keeps
  // the whole span between the two places, so the record passes the 256 KB edits.json cap. Today the edit stands
  // with undoable: false and serializeEditsFile drops every older Undo to make room (the earlier edit's too).
  test('a Replace all over ten ordinary screens keeps its Undo and the Undo of the edit before it', { todo: 'QA C6 round 1 finding 1: fails today (undoable false, the earlier Undo dropped); drop this todo with the fix' }, async (t) => {
    const rig = await setup(t);
    const section = (n: number): string => `<section><h2>Feature ${n}</h2><p>${'Fresh coffee from small farms, roasted each week and sent to your door. '.repeat(6)}</p></section>\n`;
    const screen = `<!doctype html><html><head><title>Shop</title></head><body>\n<header><nav><a href="#">Sign in</a></nav></header>\n<main>\n${Array.from({ length: 60 }, (_, n) => section(n)).join('')}</main>\n<footer><p>Already a member? Sign in</p></footer>\n</body></html>\n`;
    const ids = Array.from({ length: 10 }, (_, n) => `s${n}`);
    const files: Record<string, string> = { 'design.json': JSON.stringify({ ...DESIGN, screens: [...ids, 'a'].map((id) => ({ id, title: id, file: `screens/${id}.html` })) }), 'screens/a.html': SOURCES['screens/a.html'] ?? '' };
    for (const id of ids) files[`screens/${id}.html`] = screen;
    await rig.tmp.writeDesign('shop', files);
    const ask = { op: 'replace-text', find: 'sign in', replace: 'Log in', matchCase: false, wholeWord: false, notes: [] };
    const earlier = await rig.edits.apply('shop', { ...ask, files: await filesOf(rig, ['screens/a.html']), expectCount: 2 });
    assert.equal(earlier.edit.undoable, true);
    const answer = await rig.edits.apply('shop', { ...ask, files: await filesOf(rig, ids.map((id) => `screens/${id}.html`)), expectCount: 20 });
    assert.equal(answer.edit.undoable, true, 'the Replace all has its Undo');
    await rig.edits.undo('shop', answer.edit.id);
    assert.equal(await rig.tmp.read('shop/screens/s3.html'), screen);
    await rig.edits.undo('shop', earlier.edit.id);
    assert.equal(await rig.tmp.read('shop/screens/a.html'), SOURCES['screens/a.html']);
  });
});

describe('QA C6: bounds', () => {
  test('Replace one place in a screen with more than 10,000 places: what it answers', async (t) => {
    const rig = await setup(t);
    await make(rig, { 'screens/a.html': page(`<p>${'a '.repeat(10_001)}</p>`) });
    const answer = await rig.edits.apply('shop', { ...(await body(rig)), files: await filesOf(rig, ['screens/a.html']), find: 'a', expectCount: 1, at: { file: 'screens/a.html', index: 3 } }).then(
      () => 'applied',
      (error: unknown) => (error instanceof ApiError ? `${error.code}: ${error.message}` : String(error)),
    );
    // Recorded, not judged here: the contract's `at` table does not list this answer (see the QA report).
    assert.equal(answer, `too-large: ${REPLACE_TOO_MANY_MESSAGE}`);
  });

  test('50,000 places in one screen: capped in bounded time, Replace refused with the sentence', async (t) => {
    const source = page(`<p>${'a '.repeat(50_000)}</p>`);
    let started = performance.now();
    const found = findInSource(source, 'a', { matchCase: false, wholeWord: false });
    assert.equal(found.capped, true);
    assert.equal(found.matches.length, FIND_MATCHES_MAX);
    assert.ok(performance.now() - started < 3_000, `find took ${Math.round(performance.now() - started)} ms`);
    started = performance.now();
    assert.equal(planReplace(source, 'a', 'b', { matchCase: false, wholeWord: false }), 'too-many');
    assert.ok(performance.now() - started < 3_000);
    const rig = await setup(t);
    await make(rig, { 'screens/a.html': source });
    await assert.rejects(rig.edits.apply('shop', { ...(await body(rig)), files: await filesOf(rig, ['screens/a.html']), find: 'a', expectCount: 10_000 }), (error: unknown) => error instanceof ApiError && error.message === REPLACE_TOO_MANY_MESSAGE);
  });

  test('10,000 nested elements and 9,999 places at the 2 MB cap finish in bounded time', () => {
    const deep = page(`${'<div>'.repeat(10_000)}Sign in${'</div>'.repeat(10_000)}`);
    let started = performance.now();
    const found = findInSource(deep, 'sign in', { matchCase: false, wholeWord: false });
    assert.equal(found.matches.length, 1);
    const plan = planReplace(deep, 'sign in', 'Log in', { matchCase: false, wholeWord: false });
    assert.ok(typeof plan !== 'string' && plan.count === 1);
    assert.ok(performance.now() - started < 5_000, `deep took ${Math.round(performance.now() - started)} ms`);
    const spread = page(Array.from({ length: 9_999 }, () => `<p>Sign in ${'x'.repeat(180)}</p>`).join(''));
    started = performance.now();
    const wide = planReplace(spread, 'sign in', 'Log in', { matchCase: false, wholeWord: false });
    assert.ok(typeof wide !== 'string' && wide.count === 9_999);
    assert.ok(performance.now() - started < 10_000, `spread took ${Math.round(performance.now() - started)} ms`);
  });
});
