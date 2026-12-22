// QA round 1 of WP-C5b UI (PR 6a): the rules the builder's tests left able to change without going red (each was mutated and
// stayed green), and one rule that is broken today, kept as a `todo` so the gate stays green until the fix lands.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { InspectReport } from '../../src/shared/bridge-protocol.ts';
import { CSS_EDIT_TEXT_MAX, DESIGN_PICTURE_BYTES_MAX, PREVIEW_STYLE_DECLS_MAX } from '../../src/shared/limits.ts';
import { layersOf } from '../../src/shared/layers.ts';
import { scanHtml } from '../../src/shared/source-edit.ts';
import { stylesheetRefusal } from '../../src/shared/css-edit.ts';
import type { ElementTarget } from '../../src/shared/types.ts';
import { boxResets, checkText, CODE_COPY, piecesOf, previewOfText } from '../../src/ui/model/code-model.ts';
import { visibleRows } from '../../src/ui/model/layers-model.ts';
import { mediaRefusalOf, MEDIA_COPY, preCheckFile } from '../../src/ui/model/media-model.ts';

const target: ElementTarget = { steps: [{ tag: 'h1', nth: 1, of: 1, children: 0 }], id: null, className: '', textHead: 'Hello' };
const reportOf = (rules: InspectReport['rules']): InspectReport => ({ target, computed: [], rules, ownStyle: '', layout: { parentDisplay: 'block', position: 'static' }, media: null });
const curly = (text: string): string => text.replace(/'/g, '’');

describe('the Code panel (QA)', () => {
  test('exactly 20,000 characters can be saved; 20,001 says the cap', () => {
    // Many short lines (one value has its own cap): 20 characters and a newline each, padded with spaces at the end to the exact length.
    const at = (length: number): string => {
      const lines = Array.from({ length: 100 }, () => 'margin-top: 12345px;').join('\n');
      return `${lines}\n${' '.repeat(length - lines.length - 1)}`;
    };
    assert.equal(checkText(at(CSS_EDIT_TEXT_MAX), '', '').ok, true);
    const over = checkText(at(CSS_EDIT_TEXT_MAX + 1), '', '');
    assert.equal(over.ok, false);
    if (!over.ok) assert.equal(over.sentence, CODE_COPY.tooLong);
  });

  test('a rule from the design system or tokens.css is read only with the sentence that says where to change it', () => {
    for (const src of ['system/site.css', 'tokens.css']) {
      const pieces = piecesOf({ report: reportOf([{ selectorText: 'h1', declarations: 'color: red', src, matches: 1 }]), screen: { rel: 'screens/home.html', title: 'Home', read: { ok: true, text: '<html><body><h1>Hello</h1></body></html>', sha256: 'abc' } }, own: null, files: new Map(), locked: false, readOnly: null });
      assert.equal(pieces[1]?.editable, false);
      assert.equal(pieces[1]?.where, null);
      assert.equal(pieces[1]?.reason, curly(stylesheetRefusal(src) ?? ''), `${src}: the reason is the refusal, not "Reading the CSS"`);
      assert.notEqual(pieces[1]?.reason, CODE_COPY.loading);
    }
  });

  test('a preview never carries more declarations than the frame takes', () => {
    const lines = (count: number): string => Array.from({ length: count }, (_, at) => `margin-top: ${at}px;`).join('\n');
    assert.equal(previewOfText(lines(PREVIEW_STYLE_DECLS_MAX), '').length, PREVIEW_STYLE_DECLS_MAX);
    assert.equal(previewOfText(lines(PREVIEW_STYLE_DECLS_MAX + 1), '').length, 0);
  });

  // QA round 1, finding 3 (fixed: a rule's id is its file, selector and place among rules of that selector, not its place in the list): a typed draft is kept by the piece's id while the file is read again, and a rule's id is its
  // place in the frame's list. When the agent adds a rule that also styles the part, the draft typed for one rule is shown, and
  // saved, as another rule's text. The id of a rule must not move when another rule arrives.
  test('a rule keeps its id when the agent adds another rule for the same part', () => {
    const html = (extra: string): string => `<html><head><style>${extra}h1 { color: red }</style></head><body><h1>Hello</h1></body></html>`;
    const input = (extra: string, rules: InspectReport['rules']) => ({ report: reportOf(rules), screen: { rel: 'screens/home.html', title: 'Home', read: { ok: true as const, text: html(extra), sha256: 'abc' } }, own: null, files: new Map(), locked: false, readOnly: null });
    const h1 = { selectorText: 'h1', declarations: 'color: red', src: null, matches: 1 };
    const before = piecesOf(input('', [h1]));
    const id = before.find((piece) => piece.selector === 'h1')?.id;
    const after = piecesOf(input('body h1 { margin: 0 }\n', [{ selectorText: 'body h1', declarations: 'margin: 0', src: null, matches: 1 }, h1]));
    assert.equal(after.find((piece) => piece.id === id)?.selector, 'h1', 'the id the draft was typed under still names h1');
  });
});

describe('what the page CSS can put on screen in the Code panel (QA round 1, finding 8)', () => {
  const BIDI = '\u202e';
  test('a selector, a stylesheet name and an at-rule keep no direction or control character', () => {
    const html = `<html><head><style>@media (min-width: 1px) { h1${BIDI}x { color: red } }</style></head><body><h1>Hello</h1></body></html>`;
    const pieces = piecesOf({
      report: reportOf([{ selectorText: `h1${BIDI}x`, declarations: 'color: red', src: null, matches: 1 }]),
      screen: { rel: 'screens/home.html', title: `Ho${BIDI}me`, read: { ok: true, text: html, sha256: 'abc' } },
      own: null, files: new Map(), locked: false, readOnly: null,
    });
    for (const piece of pieces) {
      for (const shown of [piece.title, piece.place, ...piece.context]) assert.equal(shown.includes(BIDI), false, `${piece.id}: ${JSON.stringify(shown)}`);
    }
  });
});

describe('more of what a design can put in the Code panel (QA round 1, finding 8)', () => {
  const BIDI = '\u202e';
  test('an at-rule condition and a read only stylesheet name are cleaned too', () => {
    const html = `<html><head><style>@media (min-width: 1px${BIDI}) { h1 { color: red } }</style></head><body><h1>Hello</h1></body></html>`;
    const inMedia = piecesOf({
      report: reportOf([{ selectorText: 'h1', declarations: 'color: red', src: null, matches: 1 }]),
      screen: { rel: 'screens/home.html', title: 'Home', read: { ok: true, text: html, sha256: 'abc' } },
      own: null, files: new Map(), locked: false, readOnly: null,
    });
    assert.ok((inMedia[1]?.context.length ?? 0) > 0, 'the at-rule is the context');
    for (const shown of inMedia[1]?.context ?? []) assert.equal(shown.includes(BIDI), false);
    const system = piecesOf({
      report: reportOf([{ selectorText: 'h1', declarations: 'color: red', src: `system/a${BIDI}.css`, matches: 1 }]),
      screen: { rel: 'screens/home.html', title: 'Home', read: { ok: true, text: '<html></html>', sha256: 'abc' } },
      own: null, files: new Map(), locked: false, readOnly: null,
    });
    assert.equal(system[1]?.place.includes(BIDI), false);
  });
});

describe('when the Code box takes the file text again (QA round 1, findings 2 and 12)', () => {
  test('the file changed and nothing is typed: the box is set from the file (an Undo, the agent), not left on the old text', () => {
    assert.equal(boxResets({ keep: true, hasDraft: false, before: 'font-size: 22px;', after: 'font-size: 16px;' }), true);
  });
  test('words being typed are never replaced by a reload, and an unchanged file leaves the box alone', () => {
    assert.equal(boxResets({ keep: true, hasDraft: true, before: 'a: 1;', after: 'a: 2;' }), false);
    assert.equal(boxResets({ keep: true, hasDraft: false, before: 'a: 1;', after: 'a: 1;' }), false);
  });
  test('a fresh read (another part, Reload) always sets the box', () => {
    assert.equal(boxResets({ keep: false, hasDraft: true, before: 'a: 1;', after: 'a: 1;' }), true);
  });
  test('a piece that was not there before has nothing to compare', () => {
    assert.equal(boxResets({ keep: true, hasDraft: false, before: null, after: 'a: 1;' }), false);
  });
});

describe('Layers (QA)', () => {
  test('a slot name is cleaned before the filter reads it', () => {
    const rows = layersOf(scanHtml('<html><body><img data-dc-slot="he‮ro" src="a.png" alt=""></body></html>')).rows;
    assert.equal(visibleRows(rows, new Set(), 'hero').filter((entry) => entry.matches).length, 1);
  });
});

describe('Replace (QA)', () => {
  test('a picture of exactly 10 MB goes up; one byte more is refused before any upload', () => {
    assert.equal(preCheckFile({ name: 'a.png', size: DESIGN_PICTURE_BYTES_MAX, type: 'image/png' }), null);
    assert.ok(preCheckFile({ name: 'a.png', size: DESIGN_PICTURE_BYTES_MAX + 1, type: 'image/png' }) !== null);
  });
  test('only a refusal for the part (422) lets the same upload go again', () => {
    assert.equal(mediaRefusalOf({ code: 'invalid', message: MEDIA_COPY.notMedia }).resend, true);
    assert.equal(mediaRefusalOf({ code: 'not-found', message: MEDIA_COPY.notMedia }).resend, false);
    assert.equal(mediaRefusalOf({ code: 'too-large', message: 'This part is made or moved by a script, so it can\'t be edited here. Ask the agent.' }).resend, false);
  });
});
