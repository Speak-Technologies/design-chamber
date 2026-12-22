// The Code panel's view-model (Phase 4 WP-C5b UI): the pieces behind a part, what can be typed into and why not, the checks Save
// and the preview share, the Tab rule that never traps the keyboard, the one `css` request, and how a refusal reads.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { InspectReport } from '../../src/shared/bridge-protocol.ts';
import { CSS_EDIT_TEXT_MAX } from '../../src/shared/limits.ts';
import type { ElementTarget } from '../../src/shared/types.ts';
import {
  checkText,
  CODE_COPY,
  codeRefusalOf,
  filesToRead,
  lineAt,
  lineCount,
  piecesOf,
  previewOfText,
  saveRequestOf,
  saveStateOf,
  tabAction,
  textOfDeclarations,
} from '../../src/ui/model/code-model.ts';

const target: ElementTarget = { steps: [{ tag: 'h1', nth: 1, of: 1, children: 0 }], id: null, className: '', textHead: 'Hello' };
const HTML = '<html><head><style>h1 { color: red; margin: 0 }\n.card { padding: 4px }</style></head><body><h1>Hello</h1></body></html>';
const reportOf = (rules: InspectReport['rules']): InspectReport => ({
  target,
  computed: [],
  rules,
  ownStyle: 'color: blue',
  layout: { parentDisplay: 'block', position: 'static' },
  media: null,
});
const screen = (read = { ok: true as const, text: HTML, sha256: 'abc' }) => ({ rel: 'screens/home.html', title: 'Home', read });

describe('pieces behind a part', () => {
  test('own style first, then a rule from the screen that can be edited', () => {
    const pieces = piecesOf({
      report: reportOf([{ selectorText: 'h1', declarations: 'color: red; margin: 0', src: null, matches: 1 }]),
      screen: screen(),
      own: { decls: [{ prop: 'color', value: 'blue' }], blocked: null },
      files: new Map(),
      locked: false,
      readOnly: null,
    });
    assert.equal(pieces[0]?.id, 'own');
    assert.equal(pieces[0]?.text, 'color: blue;');
    assert.equal(pieces[0]?.editable, true);
    assert.equal(pieces[1]?.editable, true);
    assert.equal(pieces[1]?.text, 'color: red;\nmargin: 0;');
  });
  test('a rule shared by several parts says how many', () => {
    const pieces = piecesOf({ report: reportOf([{ selectorText: 'h1', declarations: 'color: red; margin: 0', src: null, matches: 3 }]), screen: screen(), own: null, files: new Map(), locked: false, readOnly: null });
    assert.equal(pieces[1]?.shared, 3);
    assert.equal(CODE_COPY.shared(3), 'Saving changes all 3 parts that share this rule.');
  });
  test('a lock or a read only view makes every piece read only with the sentence', () => {
    const base = { report: reportOf([{ selectorText: 'h1', declarations: 'color: red; margin: 0', src: null, matches: 1 }]), screen: screen(), own: { decls: [], blocked: null }, files: new Map() };
    for (const pieces of [piecesOf({ ...base, locked: true, readOnly: null }), piecesOf({ ...base, locked: false, readOnly: CODE_COPY.phone })]) {
      assert.ok(pieces.every((piece) => !piece.editable));
      assert.ok(pieces.every((piece) => piece.reason !== null));
    }
  });
  test('a stylesheet outside the design is read only with the service sentence, never fetched', () => {
    const report = reportOf([{ selectorText: 'h1', declarations: 'color: red', src: 'https://cdn.example.com/a.css', matches: 1 }]);
    assert.deepEqual(filesToRead(report), []);
    const pieces = piecesOf({ report, screen: screen(), own: null, files: new Map(), locked: false, readOnly: null });
    assert.equal(pieces[1]?.editable, false);
    assert.ok((pieces[1]?.reason ?? '').length > 10);
  });
  test('a design stylesheet is listed to read, and a file that failed to read says why', () => {
    const report = reportOf([{ selectorText: 'h1', declarations: 'color: red', src: 'css/site.css', matches: 1 }]);
    assert.deepEqual(filesToRead(report), ['css/site.css']);
    const files = new Map([['css/site.css', { ok: false as const, sentence: 'Gone.' }]]);
    const pieces = piecesOf({ report, screen: screen(), own: null, files, locked: false, readOnly: null });
    assert.equal(pieces[1]?.editable, false);
    assert.equal(pieces[1]?.reason, 'Gone.');
  });
  test('an editable rule in a stylesheet carries where it lives for the write', () => {
    const report = reportOf([{ selectorText: 'h1', declarations: 'color: red', src: 'css/site.css', matches: 1 }]);
    const files = new Map([['css/site.css', { ok: true as const, text: 'h1 { color: red }\n', sha256: 'zzz' }]]);
    const piece = piecesOf({ report, screen: screen(), own: null, files, locked: false, readOnly: null })[1];
    assert.equal(piece?.editable, true);
    assert.deepEqual(piece?.where, { file: 'css/site.css', base: 'zzz', selector: 'h1', index: 0 });
  });
});

describe('typing', () => {
  test('the same text is no change; a changed one is', () => {
    assert.deepEqual(checkText('color: red;', 'color: red;', ''), { ok: true, decls: [{ prop: 'color', value: 'red' }], same: true });
    const changed = checkText('color: blue;', 'color: red;', '');
    assert.equal(changed.ok && changed.same, false);
  });
  test('an import and a remote url are refused with the line named', () => {
    for (const text of ['color: red;\nbackground: url(https://evil.example/x.png);', '@import "x.css";']) {
      const result = checkText(text, '', '');
      assert.equal(result.ok, false);
      if (!result.ok) assert.match(result.sentence, /^Line \d+:/);
    }
  });
  test('over the cap is refused with the cap in words', () => {
    const result = checkText(`color: ${'a'.repeat(CSS_EDIT_TEXT_MAX)};`, '', '');
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.sentence, CODE_COPY.tooLong);
    assert.match(CODE_COPY.tooLong, /20,000/);
  });
  test('a preview carries only what Save would take', () => {
    assert.deepEqual(previewOfText('color: red;\nmargin: 0;', ''), [{ prop: 'color', value: 'red' }, { prop: 'margin', value: '0' }]);
    assert.deepEqual(previewOfText('@import "x.css";', ''), []);
    assert.deepEqual(previewOfText('background: url(https://evil.example/x.png);', ''), []);
  });
  test('lines are counted and found from a caret offset', () => {
    assert.equal(lineCount(''), 1);
    assert.equal(lineCount('a\nb\nc'), 3);
    assert.equal(lineAt('a\nbb\nc', 3), 2);
    assert.equal(textOfDeclarations([{ prop: 'a', value: '1' }, { prop: 'b', value: '2' }]), 'a: 1;\nb: 2;');
  });
});

describe('Tab never traps the keyboard', () => {
  test('Tab inserts spaces; Esc then Tab leaves; Shift+Tab always leaves', () => {
    let state = { leaveNext: false };
    let step = tabAction(state, 'Tab', false);
    assert.equal(step.insert, true);
    step = tabAction(step.state, 'Escape', false);
    assert.equal(step.insert, false);
    step = tabAction(step.state, 'Tab', false);
    assert.equal(step.insert, false, 'Esc then Tab goes on to the next control');
    state = step.state;
    assert.equal(tabAction(state, 'Tab', true).insert, false);
    assert.equal(tabAction({ leaveNext: true }, 'a', false).state.leaveNext, false, 'another key forgets the Esc');
    assert.equal(tabAction({ leaveNext: true }, 'Shift', false).state.leaveNext, true, 'a modifier alone keeps it');
  });
});

describe('Save', () => {
  test('is one css op that carries the whole text', () => {
    const request = saveRequestOf({ screen: 'home', base: 'abc', target, where: 'own', text: 'color: red;' });
    assert.deepEqual(Object.keys(request).sort(), ['base', 'op', 'screen', 'target', 'text', 'where']);
    assert.equal(request.op, 'css');
    assert.equal(request.where, 'own');
    const rule = saveRequestOf({ screen: null, base: 'b', target, where: { file: 'css/site.css', base: 'b', selector: 'h1', index: 0 }, text: 'x: 1;' });
    assert.deepEqual(rule.where, { file: 'css/site.css', base: 'b', selector: 'h1', index: 0 });
  });
  test('save is off when nothing changed, busy, unreadable or read only, and says why', () => {
    const good = checkText('color: blue;', 'color: red;', '');
    assert.deepEqual(saveStateOf({ check: good, busy: false, editable: true }), { disabled: false, reason: null });
    assert.equal(saveStateOf({ check: checkText('color: red;', 'color: red;', ''), busy: false, editable: true }).reason, CODE_COPY.noChange);
    assert.equal(saveStateOf({ check: good, busy: true, editable: true }).reason, CODE_COPY.saving);
    assert.equal(saveStateOf({ check: checkText('@import "x";', '', ''), busy: false, editable: true }).disabled, true);
    assert.equal(saveStateOf({ check: good, busy: false, editable: false }).disabled, true);
  });
  test('a stale answer offers a reload; a line is read from the sentence; an unknown error keeps the text', () => {
    assert.equal(codeRefusalOf({ code: 'stale', message: 'x' }).stale, true);
    const rule = codeRefusalOf({ code: 'stale', message: "This style rule isn't in the file any more, or it changed. Reload and try again." });
    assert.match(rule.text, /Reload and try again/);
    assert.equal(codeRefusalOf({ code: 'invalid', message: 'Line 3: nope.' }).line, 3);
    const over = codeRefusalOf({ code: 'invalid', message: 'This design is too large to keep a version (100 MB).' });
    assert.match(over.text, /too large to keep a version/);
    assert.equal(over.stale, false, 'nothing to reload: the service sentence only');
    const down = codeRefusalOf({ code: 'REQUEST_FAILED', message: 'fetch failed' });
    assert.equal(down.text, CODE_COPY.noServiceText);
    assert.match(down.text, /still here/);
  });
  test('copy has no em dash', () => {
    for (const value of Object.values(CODE_COPY)) if (typeof value === 'string') assert.ok(!value.includes('—'));
  });
});
