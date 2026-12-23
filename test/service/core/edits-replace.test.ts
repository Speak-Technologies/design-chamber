// Op `replace-text` (Replace all) through the real pipeline (documentation/specs/phase-4-library-and-canvas-technical.md
// AD-H7, threat T5; WP-C6). Risk tests: text nodes only, the expectCount and base checks (nothing written, no
// version), locked parts left, notes and stickies through layout.json, one version and one ledger line, rollback
// whole when a later file moved under it, two Replace alls racing, Undo byte for byte (runs far apart too),
// containment (a link, a file that isn't a listed screen, `..`), a file past the cap, the caps on places and
// spread, a page, a broken design.json and a newer item type. Mutations proved: skip the expectCount check, drop
// the base check, let stepAllowed take any file, ignore locks.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { describe, test, type TestContext } from 'node:test';

import { FIND_MATCHES_MAX } from '../../../src/shared/find-text.ts';
import type { HandEdit, VersionEntry } from '../../../src/shared/types.ts';
import { buildHandEditsBlock } from '../../../src/shared/agent/hand-edits.ts';
import { ROLLED_BACK_MESSAGE, UNDO_GONE_MESSAGE } from '../../../src/service/edits/execute.ts';
import type { OpModules } from '../../../src/service/edits/op-module.ts';
import {
  REPLACE_FILE_TOO_LARGE_MESSAGE,
  REPLACE_LOCKED_MESSAGE,
  REPLACE_PLACE_GONE_MESSAGE,
  REPLACE_NOTE_EMPTY_MESSAGE,
  REPLACE_UNDO_BYTES_MAX,
  REPLACE_UNDO_TOO_LARGE_MESSAGE,
  REPLACE_STALE_MESSAGE,
  REPLACE_TOO_LONG_MESSAGE,
  REPLACE_TOO_MANY_MESSAGE,
  replaceTextOp,
} from '../../../src/service/edits/ops-replace.ts';
import { BAD_CHARACTERS_MESSAGE, FILE_TOO_LARGE_MESSAGE, TEXT_BAD_EDIT_MESSAGE } from '../../../src/service/edits/ops-text.ts';
import { createEditService, DEFAULT_OPS, STALE_MESSAGES, type EditService } from '../../../src/service/edits/pipeline.ts';
import { ApiError } from '../../../src/service/http.ts';
import { LINK_SENTENCE } from '../../../src/service/paths.ts';
import { createVersionsService } from '../../../src/service/versions.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';

const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');
const START = Date.parse('2026-12-21T12:00:00.000Z');

type Rig = { tmp: TmpRoot; edits: EditService };

const setup = async (t: TestContext, ops?: OpModules): Promise<Rig> => {
  const tmp = await useTmpRoot(t);
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const versions = createVersionsService({ store: ctx.store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 600_000, now: () => START });
  const edits = createEditService({ store: ctx.store, versions, hub: ctx.hub, selfWrites: ctx.selfWrites, settings: ctx.settings, log: ctx.log, now: () => new Date(START), pause: async () => undefined, ...(ops ? { ops } : {}) });
  return { tmp, edits };
};

const page = (body: string): string => `<!doctype html>\r\n<html>\r\n<head><title>Sign in</title><style>.x::after { content: "Sign in" }</style></head>\r\n<body>\r\n${body}\r\n</body>\r\n</html>\r\n`;

const HOME = page('<header><a href="#" title="Sign in">Sign in</a></header>\r\n<main><h1>Sign in to order</h1><p>Already a member? Sign\r\n  in.</p><!-- Sign in --><script>var s = "Sign in";</script><textarea>Sign in</textarea></main>');
const ABOUT = page('<div class="card"><p>Sign in</p></div><p>SIGN IN</p>');
const PLAIN = page('<p>Nothing here</p>');

const DESIGN = {
  version: 1,
  kind: 'canvas',
  title: 'Shop',
  created: '2026-12-01T10:00:00.000Z',
  updated: '2026-12-01T10:00:00.000Z',
  screens: [
    { id: 'home', title: 'Home', file: 'screens/home.html' },
    { id: 'about', title: 'About', file: 'screens/about.html', wall: 'second' },
    { id: 'plain', title: 'Plain', file: 'screens/plain.html' },
  ],
  walls: [{ id: 'main', name: 'Main' }, { id: 'second', name: 'Second' }],
  notes: [
    { id: 'n1', kind: 'note', text: 'Sign in comes first' },
    { id: 's1', kind: 'sticky', text: 'Remember: sign in' },
    { id: 'sec', kind: 'section', text: 'Sign in' },
  ],
};

const LAYOUT = `${JSON.stringify(
  {
    schema: 'design-chamber/layout@1',
    notes: [{ id: 'u1', kind: 'sticky', wall: 'main', x: 0, y: 0, w: 200, h: 120, text: 'Sign in button too small', color: 'yellow' }],
    noteEdits: { s1: { text: 'Remember to sign in' } },
  },
  null,
  2,
)}\n`;

const make = async (rig: Rig, files: Record<string, string> = {}): Promise<void> => {
  await rig.tmp.writeDesign('shop', { 'design.json': JSON.stringify(DESIGN, null, 2), 'screens/home.html': HOME, 'screens/about.html': ABOUT, 'screens/plain.html': PLAIN, 'layout.json': LAYOUT, ...files });
};

const shaOf = async (rig: Rig, rel: string): Promise<string> => sha256(await readFile(rig.tmp.at(`shop/${rel}`)));
const filesOf = async (rig: Rig, rels: readonly string[]): Promise<{ file: string; base: string }[]> => Promise.all(rels.map(async (file) => ({ file, base: await shaOf(rig, file) })));

type Ask = { files?: { file: string; base: string }[]; find?: string; replace?: string; matchCase?: boolean; wholeWord?: boolean; expectCount?: number; notes?: string[] };
const replaceAll = async (rig: Rig, ask: Ask & { expectCount: number }, slug = 'shop') =>
  rig.edits.apply(slug, {
    op: 'replace-text',
    files: ask.files ?? (await filesOf(rig, ['screens/home.html', 'screens/about.html', 'screens/plain.html'])),
    find: ask.find ?? 'sign in',
    replace: ask.replace ?? 'Log in',
    matchCase: ask.matchCase ?? false,
    wholeWord: ask.wholeWord ?? false,
    expectCount: ask.expectCount,
    notes: ask.notes ?? [],
  });

const versionsOf = async (tmp: TmpRoot, slug = 'shop'): Promise<VersionEntry[]> => {
  const text = await readFile(tmp.at(`${slug}/.versions/index.json`), 'utf8').catch(() => null);
  return text === null ? [] : (JSON.parse(text) as { versions: VersionEntry[] }).versions;
};
const ledgerOf = async (tmp: TmpRoot, slug = 'shop'): Promise<HandEdit[]> => {
  const text = await readFile(tmp.at(`${slug}/.chamber/edits.json`), 'utf8').catch(() => null);
  return text === null ? [] : (JSON.parse(text) as { ledger: HandEdit[] }).ledger;
};
const rejectsWith = (code: string, message: string) => (error: unknown): boolean => {
  assert.ok(error instanceof ApiError, String(error));
  assert.equal(error.code, code);
  assert.equal(error.message, message);
  return true;
};
const untouched = async (rig: Rig): Promise<void> => {
  assert.equal(await rig.tmp.read('shop/screens/home.html'), HOME, 'home as it was');
  assert.equal(await rig.tmp.read('shop/screens/about.html'), ABOUT, 'about as it was');
  assert.equal(await rig.tmp.read('shop/layout.json'), LAYOUT, 'layout.json as it was');
  assert.equal((await versionsOf(rig.tmp)).length, 0, 'no version');
  assert.equal((await ledgerOf(rig.tmp)).length, 0, 'no ledger line');
};

describe('op replace-text: Replace all', () => {
  test('replaces visible text only, on every screen and note sent, in one version, one ledger line, one Undo that puts every byte back', async (t) => {
    const rig = await setup(t);
    await make(rig);
    // home: the link text, the heading, the wrapped sentence (3); about: two (2); notes: u1, n1, s1 (3). Never the
    // title, the style, the attribute, the comment, the script or the textarea.
    const answer = await replaceAll(rig, { expectCount: 8, notes: ['u1', 'n1', 's1'] });
    assert.equal(answer.edit.label, 'Replaced "sign in" with "Log in" in 8 places');
    assert.deepEqual(answer.edit.files, ['layout.json', 'screens/about.html', 'screens/home.html']);
    assert.equal(answer.edit.undoable, true);
    assert.equal(
      await rig.tmp.read('shop/screens/home.html'),
      page('<header><a href="#" title="Sign in">Log in</a></header>\r\n<main><h1>Log in to order</h1><p>Already a member? Log in.</p><!-- Sign in --><script>var s = "Sign in";</script><textarea>Sign in</textarea></main>'),
    );
    assert.equal(await rig.tmp.read('shop/screens/about.html'), page('<div class="card"><p>Log in</p></div><p>Log in</p>'));
    assert.equal(await rig.tmp.read('shop/screens/plain.html'), PLAIN);
    const layout = JSON.parse(await rig.tmp.read('shop/layout.json')) as { notes: { text: string }[]; noteEdits: Record<string, { text: string }> };
    assert.equal(layout.notes[0]?.text, 'Log in button too small');
    assert.equal(layout.noteEdits.n1?.text, 'Log in comes first');
    assert.equal(layout.noteEdits.s1?.text, 'Remember to Log in');
    assert.equal(JSON.parse(await rig.tmp.read('shop/design.json')).notes[0].text, 'Sign in comes first', "the agent's own note text is not rewritten");
    assert.equal((await versionsOf(rig.tmp)).length, 1, 'one version');
    const ledger = await ledgerOf(rig.tmp);
    assert.equal(ledger.length, 1);
    const line = ledger[0];
    assert.ok(line?.kind === 'replace-text');
    assert.deepEqual({ find: line.find, replace: line.replace, count: line.count, screens: line.screens }, { find: 'sign in', replace: 'Log in', count: 8, screens: 2 });
    assert.match(buildHandEditsBlock(ledger, 0)?.text ?? '', /Replaced "sign in" with "Log in" in 8 places on 2 screens/);

    await rig.edits.undo('shop', answer.edit.id);
    assert.ok((await readFile(rig.tmp.at('shop/screens/home.html'))).equals(Buffer.from(HOME)), 'home byte for byte');
    assert.ok((await readFile(rig.tmp.at('shop/screens/about.html'))).equals(Buffer.from(ABOUT)), 'about byte for byte');
    assert.equal(await rig.tmp.read('shop/layout.json'), LAYOUT, 'layout.json byte for byte');
  });

  test('expectCount must equal the places found now: otherwise stale, nothing written, no version', async (t) => {
    const rig = await setup(t);
    await make(rig);
    for (const expectCount of [4, 6, 100_000]) {
      await assert.rejects(replaceAll(rig, { expectCount }), rejectsWith('stale', REPLACE_STALE_MESSAGE));
    }
    await untouched(rig);
    assert.equal(STALE_MESSAGES['replace-text'], REPLACE_STALE_MESSAGE);
  });

  test('a file that changed since the search (its base) is stale and nothing is written', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const files = await filesOf(rig, ['screens/home.html', 'screens/about.html']);
    await writeFile(rig.tmp.at('shop/screens/about.html'), ABOUT.replace('SIGN IN', 'SIGN IN twice'));
    await assert.rejects(replaceAll(rig, { files, expectCount: 5 }), rejectsWith('stale', REPLACE_STALE_MESSAGE));
    assert.equal(await rig.tmp.read('shop/screens/home.html'), HOME);
    assert.equal((await versionsOf(rig.tmp)).length, 0);
    // A layout.json base, when sent, is checked too.
    await assert.rejects(replaceAll(rig, { files: [{ file: 'layout.json', base: 'a'.repeat(64) }], notes: ['u1'], expectCount: 1 }), rejectsWith('stale', REPLACE_STALE_MESSAGE));
    // A note that is gone is stale.
    await assert.rejects(replaceAll(rig, { files: [], notes: ['gone'], expectCount: 1 }), rejectsWith('stale', REPLACE_STALE_MESSAGE));
    // The agent's section title is not a note text.
    await assert.rejects(replaceAll(rig, { files: [], notes: ['sec'], expectCount: 1 }), rejectsWith('stale', REPLACE_STALE_MESSAGE));
  });

  test('a match in a locked part is left as it is and the notice says so', async (t) => {
    const rig = await setup(t);
    const locked = JSON.stringify({ schema: 'design-chamber/layout@1', locks: { elements: [{ screen: 'about', anchor: { selector: 'body > div:nth-of-type(1)', text: 'Sign in', html: '<div>', rect: { x: 0, y: 0, w: 1, h: 1 }, point: { x: 0.5, y: 0.5 } } }] } });
    await make(rig, { 'layout.json': locked });
    const answer = await replaceAll(rig, { files: await filesOf(rig, ['screens/about.html']), expectCount: 1 });
    assert.equal(answer.edit.detail, '1 place in locked parts was left as it was.');
    assert.equal(await rig.tmp.read('shop/screens/about.html'), page('<div class="card"><p>Sign in</p></div><p>Log in</p>'));
  });

  test('a later file that moved under the writes rolls the earlier ones back: whole or nothing', async (t) => {
    const ops: OpModules = {
      ...DEFAULT_OPS,
      'replace-text': {
        async plan(input) {
          const plan = await replaceTextOp.plan(input);
          // The agent rewrites about.html after the plan was made, before the writes.
          await writeFile(`${input.dir}/screens/about.html`, 'the agent rewrote this');
          return plan;
        },
      },
    };
    const rig = await setup(t, ops);
    await make(rig);
    await assert.rejects(replaceAll(rig, { expectCount: 5 }), (error: unknown) => error instanceof ApiError && (error.code === 'stale' || error.message === ROLLED_BACK_MESSAGE));
    assert.equal(await rig.tmp.read('shop/screens/home.html'), HOME, 'home rolled back');
    assert.equal(await rig.tmp.read('shop/screens/about.html'), 'the agent rewrote this', "the agent's write stands");
    assert.equal((await ledgerOf(rig.tmp)).length, 0, 'no ledger line');
  });

  test('two Replace alls racing: one wins, the other is stale', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const files = await filesOf(rig, ['screens/home.html', 'screens/about.html']);
    const results = await Promise.allSettled([replaceAll(rig, { files, expectCount: 5 }), replaceAll(rig, { files, replace: 'Enter', expectCount: 5 })]);
    assert.equal(results.filter((one) => one.status === 'fulfilled').length, 1);
    const lost = results.find((one) => one.status === 'rejected');
    assert.ok(lost?.status === 'rejected' && lost.reason instanceof ApiError && lost.reason.message === REPLACE_STALE_MESSAGE);
    assert.equal((await ledgerOf(rig.tmp)).length, 1);
  });

  test('matches far apart are one write and one reverse step that keeps only the replaced text; Undo puts every byte back', async (t) => {
    const rig = await setup(t);
    const filler = `<p>${'filler text '.repeat(5_000)}</p>`;
    const long = page(`<p>Sign in</p>${filler}<p>Sign in</p>${filler}<p>Sign in</p>`);
    await make(rig, { 'screens/plain.html': long });
    const answer = await replaceAll(rig, { files: await filesOf(rig, ['screens/plain.html']), expectCount: 3 });
    const want = page(`<p>Log in</p>${filler}<p>Log in</p>${filler}<p>Log in</p>`);
    assert.ok((await rig.tmp.read('shop/screens/plain.html')) === want, 'the three places replaced, nothing else');
    const edits = JSON.parse(await rig.tmp.read('shop/.chamber/edits.json')) as { undo: { steps: { kind: string; runs?: { removed: string }[] }[] }[] };
    const steps = edits.undo[0]?.steps ?? [];
    assert.equal(steps.length, 1, 'one reverse step for the file');
    assert.equal(steps[0]?.kind, 'splices');
    assert.deepEqual(steps[0]?.runs?.map((run) => run.removed), ['Sign in', 'Sign in', 'Sign in'], 'only the replaced text is kept');
    assert.ok(Buffer.byteLength(await rig.tmp.read('shop/.chamber/edits.json')) < 4_000, 'the record stays small');
    await rig.edits.undo('shop', answer.edit.id);
    assert.ok((await readFile(rig.tmp.at('shop/screens/plain.html'))).equals(Buffer.from(long)));
  });

  test('a stored undo record changed by hand never writes: the result must hash to the bytes from before', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const answer = await replaceAll(rig, { files: await filesOf(rig, ['screens/about.html']), expectCount: 2 });
    const after = await rig.tmp.read('shop/screens/about.html');
    const path = rig.tmp.at('shop/.chamber/edits.json');
    const edits = JSON.parse(await readFile(path, 'utf8')) as { undo: { steps: { runs: { removed: string }[] }[] }[] };
    const run = edits.undo[0]?.steps[0]?.runs[0];
    assert.ok(run);
    run.removed = '<script>alert(1)</script>';
    await writeFile(path, `${JSON.stringify(edits, null, 2)}\n`);
    await assert.rejects(rig.edits.undo('shop', answer.edit.id), (error: unknown) => error instanceof ApiError && error.message === UNDO_GONE_MESSAGE);
    assert.equal(await rig.tmp.read('shop/screens/about.html'), after);
  });

  test("Undo after the agent changed a file is refused whole: nothing put back anywhere", async (t) => {
    const rig = await setup(t);
    await make(rig);
    const answer = await replaceAll(rig, { expectCount: 5 });
    const home = await rig.tmp.read('shop/screens/home.html');
    await writeFile(rig.tmp.at('shop/screens/about.html'), 'the agent rewrote this');
    await assert.rejects(rig.edits.undo('shop', answer.edit.id), (error: unknown) => error instanceof ApiError && error.code === 'stale');
    assert.equal(await rig.tmp.read('shop/screens/home.html'), home, 'home keeps the replacement');
    assert.equal(await rig.tmp.read('shop/screens/about.html'), 'the agent rewrote this');
  });

  test('a realistic Replace all (30 screens of 30 KB, 210 places) keeps its Undo and every earlier Undo', async (t) => {
    const rig = await setup(t);
    const body = (n: number): string =>
      `<header><a href="#">Sign in</a></header>${Array.from({ length: 50 }, (_, k) => `<section><p>${'Fresh coffee from small farms, roasted each week. '.repeat(10)}${k % 10 === n % 10 ? ' Sign in to save it.' : ''}</p></section>`).join('')}<footer><p>Sign in</p></footer>`;
    const screens = Array.from({ length: 30 }, (_, at) => ({ id: `s${at}`, title: `Screen ${at}`, file: `screens/s${at}.html` }));
    const files: Record<string, string> = { 'design.json': JSON.stringify({ ...DESIGN, screens, notes: [] }) };
    for (const [at, screen] of screens.entries()) files[screen.file] = page(body(at));
    await rig.tmp.writeDesign('shop', files);
    assert.ok((files['screens/s0.html'] ?? '').length > 25_000);
    // Two earlier edits, each with its own Undo.
    const first = await replaceAll(rig, { files: await filesOf(rig, ['screens/s0.html']), find: 'roasted each week.', replace: 'roasted weekly.', matchCase: true, expectCount: 10 * 50 });
    const second = await replaceAll(rig, { files: await filesOf(rig, ['screens/s1.html']), find: 'Sign in to save it.', replace: 'Sign in to keep it.', expectCount: 5 });
    const answer = await replaceAll(rig, { files: await filesOf(rig, screens.map((one) => one.file)), find: 'Sign in', replace: 'Log in', wholeWord: true, expectCount: 30 * 7 });
    assert.equal(answer.edit.undoable, true);
    const edits = JSON.parse(await rig.tmp.read('shop/.chamber/edits.json')) as { undo: { id: string }[] };
    assert.deepEqual(edits.undo.map((one) => one.id), [first.edit.id, second.edit.id, answer.edit.id], 'the earlier Undos are kept');
    await rig.edits.undo('shop', answer.edit.id);
    await rig.edits.undo('shop', second.edit.id);
    await rig.edits.undo('shop', first.edit.id);
    for (const screen of screens) assert.ok((await rig.tmp.read(`shop/${screen.file}`)) === files[screen.file], screen.file);
  });

  test(`an undo record past ${REPLACE_UNDO_BYTES_MAX / 1024} KB is refused before anything is written, with a way forward`, async (t) => {
    const rig = await setup(t);
    const word = 'a'.repeat(5_000);
    // 30 places of 5,000 characters: about 150 KB of replaced text to keep for Undo.
    await make(rig, { 'screens/plain.html': page(Array.from({ length: 30 }, () => `<p>${word}</p>`).join('')) });
    const before = await rig.tmp.read('shop/screens/plain.html');
    await assert.rejects(replaceAll(rig, { files: await filesOf(rig, ['screens/plain.html']), find: word, replace: 'b', expectCount: 30 }), rejectsWith('too-large', REPLACE_UNDO_TOO_LARGE_MESSAGE));
    assert.ok((await rig.tmp.read('shop/screens/plain.html')) === before);
    assert.equal((await versionsOf(rig.tmp)).length, 0);
    assert.match(REPLACE_UNDO_TOO_LARGE_MESSAGE, /one place at a time/);
    // Many short places count too: 2,000 one-letter places keep little text but a large record.
    await make(rig, { 'screens/plain.html': page(`<p>${'x '.repeat(2_000)}</p>`) });
    await assert.rejects(replaceAll(rig, { files: await filesOf(rig, ['screens/plain.html']), find: 'x', replace: 'y', expectCount: 2_000 }), rejectsWith('too-large', REPLACE_UNDO_TOO_LARGE_MESSAGE));
    // 20 of them (about 100 KB) fit.
    await make(rig, { 'screens/plain.html': page(Array.from({ length: 20 }, () => `<p>${word}</p>`).join('')) });
    const fits = await replaceAll(rig, { files: await filesOf(rig, ['screens/plain.html']), find: word, replace: 'b', expectCount: 20 });
    assert.equal(fits.edit.undoable, true);
  });

  test(`more than ${FIND_MATCHES_MAX.toLocaleString('en-US')} places are refused, nothing written`, async (t) => {
    const rig = await setup(t);
    const many = page(`<p>${'a '.repeat(FIND_MATCHES_MAX + 1)}</p>`);
    await make(rig, { 'screens/plain.html': many });
    await assert.rejects(replaceAll(rig, { files: await filesOf(rig, ['screens/plain.html']), find: 'a', expectCount: FIND_MATCHES_MAX + 1 }), rejectsWith('too-large', REPLACE_TOO_MANY_MESSAGE));
    assert.ok((await rig.tmp.read('shop/screens/plain.html')) === many);
    assert.equal((await versionsOf(rig.tmp)).length, 0);
  });

  test('a replacement that would make the file too large, or a note too long or empty, is refused', async (t) => {
    const rig = await setup(t);
    await make(rig, { 'screens/plain.html': page(`<p>${'a '.repeat(500)}</p>`) });
    await assert.rejects(replaceAll(rig, { files: await filesOf(rig, ['screens/plain.html']), find: 'a', replace: 'b'.repeat(5_000), expectCount: 500 }), rejectsWith('too-large', REPLACE_FILE_TOO_LARGE_MESSAGE));
    await assert.rejects(replaceAll(rig, { files: [], notes: ['u1'], find: 'Sign in button too small', replace: ' ', expectCount: 1 }), rejectsWith('invalid', REPLACE_NOTE_EMPTY_MESSAGE));
  });

  test('requests it cannot read: no files or notes, a traversal, an unlisted screen, notes on a page, expectCount 0, hostile text', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const base = await shaOf(rig, 'screens/home.html');
    const bodies: Record<string, unknown>[] = [
      { files: [], notes: [] },
      { files: [{ file: '../other/screens/home.html', base }] },
      { files: [{ file: 'screens/../design.json', base }] },
      { files: [{ file: 'screens/ghost.html', base }] },
      { files: [{ file: 'tokens.css', base }] },
      { files: [{ file: 'screens/home.html', base }, { file: 'screens/home.html', base }] },
      { files: Array.from({ length: 500 }, (_, at) => ({ file: `screens/s${at}.html`, base })) },
      { expectCount: 0 },
      { expectCount: -1 },
      { expectCount: 1.5 },
      { find: '' },
      { find: '   ' },
      { matchCase: 'yes' },
      { notes: ['../x'] },
      { extra: true },
    ];
    for (const body of bodies) {
      const request = { op: 'replace-text', files: [{ file: 'screens/home.html', base }], find: 'Sign in', replace: 'x', matchCase: false, wholeWord: false, expectCount: 3, notes: [], ...body };
      await assert.rejects(rig.edits.apply('shop', request), rejectsWith('bad-request', TEXT_BAD_EDIT_MESSAGE), JSON.stringify(body).slice(0, 80));
    }
    const hostile = { op: 'replace-text', files: [{ file: 'screens/home.html', base }], find: 'Sign in', matchCase: false, wholeWord: false, expectCount: 3, notes: [] };
    await assert.rejects(rig.edits.apply('shop', { ...hostile, replace: 'x'.repeat(1_000_000) }), rejectsWith('too-large', REPLACE_TOO_LONG_MESSAGE));
    for (const replace of ['a\u0000b', 'a\nb', 'a\u202eb']) await assert.rejects(rig.edits.apply('shop', { ...hostile, replace }), rejectsWith('bad-request', BAD_CHARACTERS_MESSAGE));
    await untouched(rig);
  });

  test('a linked screen is refused, never read through', async (t) => {
    const rig = await setup(t);
    await make(rig);
    await writeFile(rig.tmp.at('outside.html'), page('<p>Sign in</p>'));
    await writeFile(rig.tmp.at('shop/screens/plain.html.bak'), '');
    const plain = rig.tmp.at('shop/screens/plain.html');
    await writeFile(plain, '');
    const { rm } = await import('node:fs/promises');
    await rm(plain);
    await symlink(rig.tmp.at('outside.html'), plain);
    await assert.rejects(replaceAll(rig, { files: [{ file: 'screens/plain.html', base: sha256(page('<p>Sign in</p>')) }], expectCount: 1 }), rejectsWith('invalid', LINK_SENTENCE));
    assert.equal(await rig.tmp.read('outside.html'), page('<p>Sign in</p>'));
  });

  test('a screen past the size cap is refused before it is read whole, in bounded time', async (t) => {
    const rig = await setup(t);
    await make(rig, { 'screens/plain.html': `<p>${'Sign in '.repeat(2_600_000)}</p>` });
    const started = performance.now();
    await assert.rejects(replaceAll(rig, { files: [{ file: 'screens/plain.html', base: 'a'.repeat(64) }], expectCount: 1 }), rejectsWith('too-large', FILE_TOO_LARGE_MESSAGE));
    assert.ok(performance.now() - started < 5_000);
  });

  test('every screen of a full canvas at once: one version, bounded', async (t) => {
    const rig = await setup(t);
    const screens = Array.from({ length: 120 }, (_, at) => ({ id: `s${at}`, title: `Screen ${at}`, file: `screens/s${at}.html` }));
    const files: Record<string, string> = { 'design.json': JSON.stringify({ ...DESIGN, screens, notes: [] }) };
    for (const screen of screens) files[screen.file] = page(`<p>Sign in on ${screen.title}</p>`);
    await rig.tmp.writeDesign('shop', files);
    const started = performance.now();
    const answer = await replaceAll(rig, { files: await filesOf(rig, screens.map((one) => one.file)), expectCount: 120 });
    assert.equal(answer.edit.files.length, 120);
    assert.equal((await versionsOf(rig.tmp)).length, 1);
    assert.ok(performance.now() - started < 20_000, `took ${Math.round(performance.now() - started)} ms`);
    await rig.edits.undo('shop', answer.edit.id);
    assert.equal(await rig.tmp.read('shop/screens/s7.html'), page('<p>Sign in on Screen 7</p>'));
  });

  test('a page: its entry only, no notes', async (t) => {
    const rig = await setup(t);
    await rig.tmp.writeDesign('flyer', { 'design.json': JSON.stringify({ version: 1, kind: 'page', title: 'Flyer', created: '2026-12-01T10:00:00.000Z', updated: '2026-12-01T10:00:00.000Z' }), 'index.html': page('<p>Sign in</p>') });
    const base = sha256(page('<p>Sign in</p>'));
    const ask = { op: 'replace-text', files: [{ file: 'index.html', base }], find: 'Sign in', replace: 'Log in', matchCase: true, wholeWord: false, expectCount: 1, notes: [] };
    await assert.rejects(rig.edits.apply('flyer', { ...ask, notes: ['u1'] }), rejectsWith('bad-request', TEXT_BAD_EDIT_MESSAGE));
    await assert.rejects(rig.edits.apply('flyer', { ...ask, files: [{ file: 'screens/home.html', base }] }), rejectsWith('bad-request', TEXT_BAD_EDIT_MESSAGE));
    await rig.edits.apply('flyer', ask);
    assert.equal(await rig.tmp.read('flyer/index.html'), page('<p>Log in</p>'));
  });

  test('a broken design.json or a newer item type: refused, nothing written', async (t) => {
    const rig = await setup(t);
    await rig.tmp.writeDesign('broken', { 'design.json': '{ not json', 'screens/home.html': page('<p>Sign in</p>') });
    await rig.tmp.writeDesign('newer', { 'artifact.json': JSON.stringify({ type: 'future-thing', version: 9 }), 'screens/home.html': page('<p>Sign in</p>') });
    const base = sha256(page('<p>Sign in</p>'));
    for (const slug of ['broken', 'newer']) {
      const ask = { op: 'replace-text', files: [{ file: 'screens/home.html', base }], find: 'Sign in', replace: 'x', matchCase: false, wholeWord: false, expectCount: 1, notes: [] };
      await assert.rejects(rig.edits.apply(slug, ask), (error: unknown) => error instanceof ApiError && error.code !== 'internal');
      assert.equal(await rig.tmp.read(`${slug}/screens/home.html`), page('<p>Sign in</p>'));
      assert.deepEqual((await readdir(rig.tmp.at(slug))).filter((name) => name.startsWith('.')), []);
    }
  });

  test('notes when layout.json is missing: the agent note text goes into a new layout.json', async (t) => {
    const rig = await setup(t);
    await rig.tmp.writeDesign('shop', { 'design.json': JSON.stringify(DESIGN), 'screens/home.html': HOME, 'screens/about.html': ABOUT, 'screens/plain.html': PLAIN });
    await mkdir(rig.tmp.at('shop/screens'), { recursive: true });
    await replaceAll(rig, { files: [], notes: ['n1', 's1'], expectCount: 2 });
    const layout = JSON.parse(await rig.tmp.read('shop/layout.json')) as { noteEdits: Record<string, { text: string }> };
    assert.deepEqual(layout.noteEdits, { n1: { text: 'Log in comes first' }, s1: { text: 'Remember: Log in' } });
  });
});

describe('op replace-text with `at`: Replace one place', () => {
  const one = async (rig: Rig, at: unknown, extra: Record<string, unknown> = {}) =>
    rig.edits.apply('shop', { op: 'replace-text', files: await filesOf(rig, ['screens/home.html']), find: 'sign in', replace: 'Log in', matchCase: false, wholeWord: false, expectCount: 1, notes: [], at, ...extra });

  test('replaces only the place at that position, one version, one ledger line, Undo byte for byte', async (t) => {
    const rig = await setup(t);
    await make(rig);
    // home's places in order: the link (0), the heading (1), the wrapped sentence (2).
    const answer = await one(rig, { file: 'screens/home.html', index: 1 });
    assert.equal(answer.edit.label, 'Replaced "sign in" with "Log in" in 1 place');
    assert.deepEqual(answer.edit.files, ['screens/home.html']);
    assert.equal(await rig.tmp.read('shop/screens/home.html'), HOME.replace('<h1>Sign in to order', '<h1>Log in to order'));
    assert.equal((await versionsOf(rig.tmp)).length, 1);
    const [line] = await ledgerOf(rig.tmp);
    assert.ok(line?.kind === 'replace-text');
    assert.deepEqual({ count: line.count, screens: line.screens }, { count: 1, screens: 1 });
    await rig.edits.undo('shop', answer.edit.id);
    assert.ok((await readFile(rig.tmp.at('shop/screens/home.html'))).equals(Buffer.from(HOME)));
  });

  test('a place in a locked part is refused with the lock sentence, nothing written', async (t) => {
    const rig = await setup(t);
    const locked = JSON.stringify({ schema: 'design-chamber/layout@1', locks: { elements: [{ screen: 'about', anchor: { selector: 'body > div:nth-of-type(1)', text: 'Sign in', html: '<div>', rect: { x: 0, y: 0, w: 1, h: 1 }, point: { x: 0.5, y: 0.5 } } }] } });
    await make(rig, { 'layout.json': locked });
    const ask = { files: await filesOf(rig, ['screens/about.html']) };
    await assert.rejects(one(rig, { file: 'screens/about.html', index: 0 }, ask), rejectsWith('invalid', REPLACE_LOCKED_MESSAGE));
    assert.equal(await rig.tmp.read('shop/screens/about.html'), ABOUT);
    assert.equal((await versionsOf(rig.tmp)).length, 0);
    // The unlocked place beside it goes through.
    await one(rig, { file: 'screens/about.html', index: 1 }, ask);
    assert.equal(await rig.tmp.read('shop/screens/about.html'), page('<div class="card"><p>Sign in</p></div><p>Log in</p>'));
  });

  test('the file moved since the search: stale; the place is gone in the same file: refused; nothing written', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const files = await filesOf(rig, ['screens/home.html']);
    await writeFile(rig.tmp.at('shop/screens/home.html'), HOME.replace('<h1>Sign in to order', '<h1>Order'));
    await assert.rejects(one(rig, { file: 'screens/home.html', index: 2 }, { files }), rejectsWith('stale', REPLACE_STALE_MESSAGE));
    await writeFile(rig.tmp.at('shop/screens/home.html'), HOME);
    await assert.rejects(one(rig, { file: 'screens/home.html', index: 3 }), rejectsWith('invalid', REPLACE_PLACE_GONE_MESSAGE));
    await assert.rejects(one(rig, { file: 'screens/home.html', index: 0 }, { find: 'not here' }), rejectsWith('invalid', REPLACE_PLACE_GONE_MESSAGE));
    await untouched(rig);
  });

  test('a bad position or a request that names more than one place is refused as unreadable, nothing written', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const home = 'screens/home.html';
    const bad: [unknown, Record<string, unknown>][] = [
      [{ file: home, index: -1 }, {}],
      [{ file: home, index: Number.NaN }, {}],
      [{ file: home, index: 1.5 }, {}],
      [{ file: home, index: 1e21 }, {}],
      [{ file: home, index: Number.POSITIVE_INFINITY }, {}],
      [{ file: home, index: FIND_MATCHES_MAX }, {}],
      [{ file: home, index: '1' }, {}],
      [{ file: home }, {}],
      [{ file: home, index: 0, extra: 1 }, {}],
      [{ file: 'screens/about.html', index: 0 }, {}],
      [{ file: '../x/screens/home.html', index: 0 }, {}],
      [{ file: 'layout.json', index: 0 }, {}],
      [null, {}],
      [[home, 0], {}],
      [{ file: home, index: 0 }, { expectCount: 2 }],
      [{ file: home, index: 0 }, { notes: ['u1'] }],
      [{ file: home, index: 0 }, { files: await filesOf(rig, [home, 'screens/about.html']) }],
    ];
    for (const [at, extra] of bad) {
      await assert.rejects(one(rig, at, extra), rejectsWith('bad-request', TEXT_BAD_EDIT_MESSAGE), JSON.stringify({ at, extra }).slice(0, 90));
    }
    await untouched(rig);
  });
});
