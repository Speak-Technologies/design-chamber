// Shared rule edits (op `style` with a rule `where`) and the Code panel's Save (op `css`) through the real
// pipeline (documentation/specs/phase-4-library-and-canvas-technical.md AD-H2, AD-H4, §J.2 T1, T3, T4, T7, T9;
// WP-C5b). Risk tests: only the design's own stylesheets or the artboard's own `<style>` blocks are written,
// never `system/`, tokens.css, a link or a path outside; a value that could close the rule, leave the
// `<style>`, load from the web or run script never reaches the file; the stylesheet's hash is the CAS; one
// version, one Undo that puts back the exact bytes, one ledger line.
// Mutations: let ruleFileOf skip the stylesheet check (the T7 rows go red); skip the base check (stale rows).

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test, type TestContext } from 'node:test';

import { elementTargetOf } from '../../../src/guest/bridge/edit-probe.ts';
import { IMPORTS_MESSAGE, RULE_NESTED_MESSAGE, RULE_NOT_FOUND_MESSAGE, STYLESHEET_NOT_ALLOWED_MESSAGE, STYLESHEET_UNREADABLE_MESSAGE, TOKENS_FILE_MESSAGE } from '../../../src/shared/css-edit.ts';
import type { ElementTarget, HandEdit, VersionEntry } from '../../../src/shared/types.ts';
import { ROLLED_BACK_MESSAGE } from '../../../src/service/edits/execute.ts';
import type { OpModules } from '../../../src/service/edits/op-module.ts';
import { STYLE_STALE_MESSAGE, SYSTEM_FILE_MESSAGE } from '../../../src/service/edits/ops-style.ts';
import { createEditService, DEFAULT_OPS, parseEditRequest, type EditService } from '../../../src/service/edits/pipeline.ts';
import { ApiError } from '../../../src/service/http.ts';
import { LINK_SENTENCE } from '../../../src/service/paths.ts';
import { createVersionsService } from '../../../src/service/versions.ts';
import { createFakeContext, type FakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { fakeDocument, h } from '../../guest/fake-dom.ts';
import { canvasDesign } from '../render/harness.ts';

const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');
const START = Date.parse('2026-12-21T12:00:00.000Z');

type Rig = { tmp: TmpRoot; ctx: FakeContext; edits: EditService };

const setup = async (t: TestContext, ops?: OpModules): Promise<Rig> => {
  const tmp = await useTmpRoot(t);
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const versions = createVersionsService({ store: ctx.store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 600_000, now: () => START });
  const edits = createEditService({ store: ctx.store, versions, hub: ctx.hub, selfWrites: ctx.selfWrites, settings: ctx.settings, log: ctx.log, now: () => new Date(START), pause: async () => undefined, ...(ops ? { ops } : {}) });
  return { tmp, ctx, edits };
};

const HOME = [
  '<!doctype html>',
  '<html>',
  '<head><title>Home</title><link rel="stylesheet" href="../css/site.css">',
  '<style>',
  '  .lead { color: red; }',
  '</style></head>',
  '<body>',
  '  <main class="stack">',
  '    <p class="lead" style="margin: 0">Every Friday</p>',
  '  </main>',
  '</body>',
  '</html>',
  '',
].join('\n');

const SITE = '/* site */\n.lead {\n  font-size: 16px;\n}\n\n@media (max-width: 600px) {\n  .lead {\n    font-size: 14px;\n  }\n}\n';
const SYSTEM = 'p { color: navy }\n';

const lead = (): ElementTarget => {
  const p = h('p', { class: 'lead', style: 'margin: 0' }, 'Every Friday');
  fakeDocument(h('body', {}, h('main', { class: 'stack' }, p)));
  const target = elementTargetOf(p);
  assert.ok(target);
  return target;
};

const make = async (rig: Rig, extra: Record<string, string> = {}): Promise<void> => {
  await rig.tmp.writeDesign('wall', canvasDesign({ 'screens/home.html': HOME, 'css/site.css': SITE, 'system/base.css': SYSTEM, 'tokens.css': ':root { --a: 1px; }\n', ...extra }));
};

const shaOf = async (rig: Rig, rel: string): Promise<string> => sha256(await readFile(rig.tmp.at(`wall/${rel}`)));

const versionsOf = async (tmp: TmpRoot): Promise<VersionEntry[]> => {
  const text = await readFile(tmp.at('wall/.versions/index.json'), 'utf8').catch(() => null);
  return text === null ? [] : (JSON.parse(text) as { versions: VersionEntry[] }).versions;
};
const ledgerOf = async (tmp: TmpRoot): Promise<HandEdit[]> => {
  const text = await readFile(tmp.at('wall/.chamber/edits.json'), 'utf8').catch(() => null);
  return text === null ? [] : (JSON.parse(text) as { ledger: HandEdit[] }).ledger;
};

const rejectsWith = (code: string, message: string) => (error: unknown): boolean => {
  assert.ok(error instanceof ApiError, String(error));
  assert.equal(error.code, code);
  assert.equal(error.message, message);
  return true;
};

const untouched = async (rig: Rig): Promise<void> => {
  assert.equal(await rig.tmp.read('wall/screens/home.html'), HOME, 'the screen is as it was');
  assert.equal(await rig.tmp.read('wall/css/site.css'), SITE, 'the stylesheet is as it was');
  assert.equal(await rig.tmp.read('wall/system/base.css'), SYSTEM, 'system/ is as it was');
  assert.deepEqual(await versionsOf(rig.tmp), [], 'no version');
  assert.equal(rig.ctx.events.filter((event) => event.origin === 'user').length, 0, 'no user event');
};

const ruleStyle = async (rig: Rig, file: string, selector: string, index: number, set: { prop: string; value: string }[], remove: string[] = [], base?: string) =>
  rig.edits.apply('wall', {
    op: 'style',
    screen: 'home',
    base: await shaOf(rig, 'screens/home.html'),
    target: lead(),
    where: { file, base: base ?? (await shaOf(rig, file).catch(() => 'a'.repeat(64))), selector, index },
    set,
    remove,
  });

describe('op style on a shared rule', () => {
  test('a design stylesheet: one version, one ledger line naming the rule, a files event, and undo puts back the exact bytes', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const answer = await ruleStyle(rig, 'css/site.css', '.lead', 1, [{ prop: 'font-size', value: '15px' }]);
    const after = await rig.tmp.read('wall/css/site.css');
    assert.equal(after, SITE.replace('font-size: 14px;', 'font-size: 15px;'));
    assert.deepEqual(answer.edit.files, ['css/site.css']);
    assert.equal(answer.stamps.file, sha256(after));
    assert.equal(answer.edit.undoable, true);
    assert.equal((await versionsOf(rig.tmp)).length, 1);
    const [line] = await ledgerOf(rig.tmp);
    assert.ok(line && line.kind === 'style');
    assert.equal(line.element, 'the rule .lead in css/site.css');
    assert.equal(line.property, 'font-size');
    assert.equal(line.before, '14px');
    assert.equal(line.after, '15px');
    assert.ok(rig.ctx.events.some((event) => event.kind === 'files' && event.origin === 'user' && event.files?.includes('css/site.css')));
    await rig.edits.undo('wall', answer.edit.id);
    assert.equal(await rig.tmp.read('wall/css/site.css'), SITE);
    assert.equal(await rig.tmp.read('wall/screens/home.html'), HOME, 'the screen was never written');
  });

  test('the artboard\'s own <style>: where.file is the screen file and its base is the request\'s', async (t) => {
    const rig = await setup(t);
    await make(rig);
    await ruleStyle(rig, 'screens/home.html', '.lead', 0, [{ prop: 'color', value: 'var(--brand)' }]);
    assert.equal(await rig.tmp.read('wall/screens/home.html'), HOME.replace('.lead { color: red; }', '.lead { color: var(--brand); }'));
    await assert.rejects(ruleStyle(rig, 'screens/home.html', '.lead', 0, [{ prop: 'color', value: 'blue' }], [], 'b'.repeat(64)), rejectsWith('stale', STYLE_STALE_MESSAGE));
  });

  test('stale: the stylesheet changed since the page read it; nothing is written', async (t) => {
    const rig = await setup(t);
    await make(rig);
    await assert.rejects(ruleStyle(rig, 'css/site.css', '.lead', 0, [{ prop: 'color', value: 'red' }], [], sha256('older')), rejectsWith('stale', STYLE_STALE_MESSAGE));
    await assert.rejects(ruleStyle(rig, 'css/site.css', '.gone', 0, [{ prop: 'color', value: 'red' }]), rejectsWith('stale', RULE_NOT_FOUND_MESSAGE));
    await untouched(rig);
  });

  // T7: the frame never chooses a file the service would write.
  test('system/, tokens.css, links, folders and paths outside are never written', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const sys = sha256(SYSTEM);
    for (const file of ['system/base.css', 'System/base.css', 'css/../system/base.css', './system/base.css']) {
      await assert.rejects(ruleStyle(rig, file, 'p', 0, [{ prop: 'color', value: 'red' }], [], sys), rejectsWith('invalid', SYSTEM_FILE_MESSAGE), file);
    }
    await assert.rejects(ruleStyle(rig, 'tokens.css', ':root', 0, [{ prop: 'color', value: 'red' }]), rejectsWith('invalid', TOKENS_FILE_MESSAGE));
    for (const file of ['../other/site.css', 'css/../../x.css', '/etc/x.css', 'css\\site.css', 'references/x.css', '.chamber/x.css', 'con.css', 'css/nul.css']) {
      await assert.rejects(ruleStyle(rig, file, 'p', 0, [{ prop: 'color', value: 'red' }], [], sys), rejectsWith('invalid', STYLESHEET_NOT_ALLOWED_MESSAGE), file);
    }
    // A link to a stylesheet outside the design is refused as a link, never followed.
    const outside = rig.tmp.at('outside.css');
    await writeFile(outside, '.lead { color: red }');
    await symlink(outside, rig.tmp.at('wall/css/linked.css'));
    await assert.rejects(ruleStyle(rig, 'css/linked.css', '.lead', 0, [{ prop: 'color', value: 'blue' }], [], sha256('.lead { color: red }')), rejectsWith('invalid', LINK_SENTENCE));
    assert.equal(await readFile(outside, 'utf8'), '.lead { color: red }');
    await rm(rig.tmp.at('wall/css/linked.css'));
    await untouched(rig);
  });

  test('hostile values are refused with their sentence before anything is written', async (t) => {
    const rig = await setup(t);
    await make(rig);
    for (const value of ['red } body { display: none', 'red; color: blue', 'red</style><script>x()</script>', 'url(https://example.com/a.png)', 'expression(alert(1))', '\\7d', '@import x', 'red /* x */']) {
      await assert.rejects(ruleStyle(rig, 'css/site.css', '.lead', 0, [{ prop: 'color', value }]), (error: unknown) => error instanceof ApiError && error.code === 'invalid' && error.message.startsWith('The value for color'), value);
    }
    // url() resolves from the stylesheet's own folder: ../assets from css/ is inside, ../../ is not.
    await assert.rejects(ruleStyle(rig, 'css/site.css', '.lead', 0, [{ prop: 'background-image', value: 'url(../../x.png)' }]), (error: unknown) => error instanceof ApiError && error.code === 'invalid');
    await untouched(rig);
  });

  test('an unreadable stylesheet, one that imports a design file, and a nested rule are refused; nothing is written', async (t) => {
    const rig = await setup(t);
    await make(rig, { 'css/broken.css': '.lead { color: red', 'css/nested.css': '.lead { color: red; &:hover { color: blue } }', 'css/main.css': '@import "site.css";\n.lead { color: red }' });
    await assert.rejects(ruleStyle(rig, 'css/main.css', '.lead', 0, [{ prop: 'color', value: 'blue' }]), rejectsWith('invalid', IMPORTS_MESSAGE));
    await assert.rejects(ruleStyle(rig, 'css/broken.css', '.lead', 0, [{ prop: 'color', value: 'blue' }]), rejectsWith('invalid', STYLESHEET_UNREADABLE_MESSAGE));
    await assert.rejects(ruleStyle(rig, 'css/nested.css', '.lead', 0, [{ prop: 'color', value: 'blue' }]), rejectsWith('invalid', RULE_NESTED_MESSAGE));
    await untouched(rig);
  });

  test('a plan that writes system/ through a rule edit is refused before the version (T7)', async (t) => {
    const ops: OpModules = {
      ...DEFAULT_OPS,
      style: {
        async plan(input) {
          const plan = await DEFAULT_OPS.style.plan(input);
          const [step] = plan.steps;
          assert.ok(step && step.kind === 'write');
          return { ...plan, steps: [{ ...step, rel: 'system/base.css' }] };
        },
      },
    };
    const rig = await setup(t, ops);
    await make(rig);
    await assert.rejects(ruleStyle(rig, 'css/site.css', '.lead', 0, [{ prop: 'color', value: 'red' }]), rejectsWith('internal', ROLLED_BACK_MESSAGE));
    await untouched(rig);
  });
});

describe('op css (the Code panel)', () => {
  const css = async (rig: Rig, where: unknown, text: string, base?: string) =>
    rig.edits.apply('wall', { op: 'css', screen: 'home', base: base ?? (await shaOf(rig, 'screens/home.html')), target: lead(), where, text });

  test('own style: the typed list replaces the attribute; one undo', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const answer = await css(rig, 'own', 'margin: 4px;\npadding: 2px');
    assert.equal(await rig.tmp.read('wall/screens/home.html'), HOME.replace('style="margin: 0"', 'style="margin: 4px; padding: 2px"'));
    const [line] = await ledgerOf(rig.tmp);
    assert.ok(line && line.kind === 'style');
    assert.equal(line.property, 'margin, padding');
    await rig.edits.undo('wall', answer.edit.id);
    assert.equal(await rig.tmp.read('wall/screens/home.html'), HOME);
  });

  test('a rule: the typed list replaces its declarations at their indent', async (t) => {
    const rig = await setup(t);
    await make(rig);
    await css(rig, { file: 'css/site.css', base: await shaOf(rig, 'css/site.css'), selector: '.lead', index: 0 }, 'font-size: 18px;\nline-height: 1.4;');
    assert.equal(await rig.tmp.read('wall/css/site.css'), SITE.replace('.lead {\n  font-size: 16px;\n}', '.lead {\n  font-size: 18px;\n  line-height: 1.4;\n}'));
  });

  test('typed text is refused with its line number, nothing written', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const where = { file: 'css/site.css', base: await shaOf(rig, 'css/site.css'), selector: '.lead', index: 0 };
    await assert.rejects(css(rig, where, 'color: red;\nmargin: 0;\ncolor: red }'), rejectsWith('invalid', 'Line 3: a value can\'t contain "}".'));
    await assert.rejects(css(rig, where, 'color: red;\n@import url(x.css);'), (error: unknown) => error instanceof ApiError && error.message.startsWith('Line 2:'));
    await assert.rejects(css(rig, 'own', 'background: url(//example.com/x.png)'), (error: unknown) => error instanceof ApiError && error.message.startsWith('Line 1:'));
    await assert.rejects(css(rig, where, 'x'.repeat(20_001)), (error: unknown) => error instanceof ApiError && error.code === 'too-large');
    // T7 for op css too: it has no check of its own before the rule file is read.
    await assert.rejects(css(rig, { file: 'system/base.css', base: sha256(SYSTEM), selector: 'p', index: 0 }, 'color: red'), rejectsWith('invalid', SYSTEM_FILE_MESSAGE));
    await assert.rejects(css(rig, { file: 'tokens.css', base: await shaOf(rig, 'tokens.css'), selector: ':root', index: 0 }, 'color: red'), rejectsWith('invalid', TOKENS_FILE_MESSAGE));
    await untouched(rig);
  });

  test('request shapes: strict keys and bounded fields', () => {
    const target = { steps: [{ tag: 'p', nth: 0, of: 1, children: 1 }], id: null, className: '', textHead: '' };
    const good = { op: 'css', screen: 'home', base: 'a'.repeat(64), target, where: 'own', text: 'color: red' };
    assert.deepEqual(parseEditRequest(good), good);
    for (const body of [{ ...good, extra: 1 }, { ...good, text: 3 }, { ...good, base: 'x' }, { ...good, screen: '../x' }, { ...good, where: { file: '', base: 'a'.repeat(64), selector: 'p', index: 0 } }, { ...good, where: { file: 'a.css', base: 'a'.repeat(64), selector: 'p', index: -1 } }]) {
      assert.throws(() => parseEditRequest(body), (error: unknown) => error instanceof ApiError && error.code === 'bad-request', JSON.stringify(body));
    }
  });
});

describe('a rule edit leaves no stray file', () => {
  test('only the stylesheet, the edits record and versions change', async (t) => {
    const rig = await setup(t);
    await make(rig);
    await mkdir(rig.tmp.at('wall/assets'), { recursive: true });
    await ruleStyle(rig, 'css/site.css', '.lead', 0, [{ prop: 'color', value: 'red' }]);
    const { readdir } = await import('node:fs/promises');
    assert.deepEqual((await readdir(rig.tmp.at('wall/css'))).sort(), ['site.css']);
    assert.ok(path.basename(rig.tmp.at('wall/css/site.css')) === 'site.css');
  });
});
