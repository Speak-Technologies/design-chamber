// A Code draft belongs to ONE rule identity (QA round 3 of WP-C5b UI): the file, the selector, the rule's place among the rules of
// that selector, and the written text of every rule of that selector in the file. It stays on, or follows to, a piece only while
// that identity is proven unchanged; anything else is stale (Save refused), and the words are given back to copy, never re-attached.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { InspectReport } from '../../src/shared/bridge-protocol.ts';
import { HOST_CLIPBOARD_MAX } from '../../src/shared/limits.ts';
import type { ElementTarget } from '../../src/shared/types.ts';
import { LEFTOVER_COPY, leftoverOf, piecesOf, reconcileDrafts, type CodePiece, type FileRead } from '../../src/ui/model/code-model.ts';

const target: ElementTarget = { steps: [{ tag: 'p', nth: 1, of: 1, children: 0 }], id: null, className: 'lead', textHead: 'Hello' };
const reportOf = (rules: InspectReport['rules'], at: ElementTarget = target): InspectReport => ({ target: at, computed: [], rules, ownStyle: '', layout: { parentDisplay: 'block', position: 'static' }, media: null });
const HTML = '<html><head><link rel="stylesheet" href="../css/site.css"></head><body><p class="lead" style="color: blue">Hello</p></body></html>';
const rule = (selectorText: string, declarations: string, src: string | null = 'css/site.css') => ({ selectorText, declarations, src, matches: 1 });
const pieces = (css: Record<string, string>, rules: InspectReport['rules'], html = HTML, at: ElementTarget = target, own = 'blue'): CodePiece[] => {
  const files = new Map<string, FileRead>(Object.entries(css).map(([name, text]) => [name, { ok: true, text, sha256: `sha-${text.length}` }]));
  return piecesOf({ report: reportOf(rules, at), screen: { rel: 'screens/home.html', title: 'Home', read: { ok: true, text: html, sha256: `h-${html.length}` } }, own: { decls: [{ prop: 'color', value: own }], blocked: null }, files, locked: false, readOnly: null });
};
const byText = (list: readonly CodePiece[], text: string, file = 'css/site.css'): CodePiece => {
  const found = list.filter((piece) => piece.text === text && piece.where !== null && piece.where !== 'own' && piece.where.file === file);
  assert.equal(found.length, 1, `one piece with ${text} in ${file}`);
  return found[0] as CodePiece;
};
const drafts = (...on: CodePiece[]): Map<string, string> => new Map(on.map((piece) => [piece.id, piece.identity ?? '']));

const TWO = '.lead { font-size: 16px }\n@media (min-width: 1px) { .lead { color: red } }\n';
const TWO_RULES = [rule('.lead', 'font-size: 16px'), rule('.lead', 'color: red')];

describe('a draft follows its rule only while the rule is proven unchanged', () => {
  test('nothing changed in the file: the draft stays', () => {
    const list = pieces({ 'css/site.css': TWO }, TWO_RULES);
    const colour = byText(list, 'color: red;');
    assert.deepEqual(reconcileDrafts({ drafts: drafts(colour), after: pieces({ 'css/site.css': TWO }, TWO_RULES) }), { moves: [], stale: [] });
  });

  test('a rule of ANOTHER selector added above: the draft stays (Save names the rule by its selector and place)', () => {
    const colour = byText(pieces({ 'css/site.css': TWO }, TWO_RULES), 'color: red;');
    const after = pieces({ 'css/site.css': `h1 { margin: 0 }\n${TWO}` }, TWO_RULES);
    assert.deepEqual(reconcileDrafts({ drafts: drafts(colour), after }), { moves: [], stale: [] });
  });

  test('the frame lists the rules in another order: the draft follows to its rule, by identity, not by id', () => {
    const colour = byText(pieces({ 'css/site.css': TWO }, TWO_RULES), 'color: red;');
    const after = pieces({ 'css/site.css': TWO }, [...TWO_RULES].reverse());
    assert.notEqual(after.find((piece) => piece.id === colour.id)?.text, 'color: red;', 'the id itself moved');
    const plan = reconcileDrafts({ drafts: drafts(colour), after });
    assert.deepEqual(plan.stale, []);
    assert.equal(plan.moves.length, 1);
    assert.equal(after.find((piece) => piece.id === plan.moves[0]?.to)?.text, 'color: red;');
  });

  test('R5: the agent duplicates the draft\'s rule, text and all: stale, nothing is written into either copy by a guess', () => {
    const colour = byText(pieces({ 'css/site.css': TWO }, TWO_RULES), 'color: red;');
    const after = pieces({ 'css/site.css': `${TWO}@media (min-width: 2px) { .lead { color: red } }\n` }, [...TWO_RULES, rule('.lead', 'color: red')]);
    assert.deepEqual(reconcileDrafts({ drafts: drafts(colour), after }), { moves: [], stale: [colour.id] });
  });

  test('R6/R12: a rule of the selector added above, or the rule above removed: stale, even when the draft\'s own text is untouched', () => {
    const list = pieces({ 'css/site.css': TWO }, TWO_RULES);
    const colour = byText(list, 'color: red;');
    const size = byText(list, 'font-size: 16px;');
    const added = pieces({ 'css/site.css': `.lead { margin: 0 }\n${TWO}` }, [rule('.lead', 'margin: 0'), ...TWO_RULES]);
    assert.deepEqual(reconcileDrafts({ drafts: drafts(colour), after: added }), { moves: [], stale: [colour.id] });
    const removed = pieces({ 'css/site.css': '@media (min-width: 1px) { .lead { color: red } }\n' }, [rule('.lead', 'color: red')]);
    assert.deepEqual(reconcileDrafts({ drafts: drafts(colour), after: removed }), { moves: [], stale: [colour.id] }, 'R7: the rule above removed');
    // R12: the draft's own rule (the first of two) removed: the id now names the colour rule, and the draft must not go there.
    assert.deepEqual(reconcileDrafts({ drafts: drafts(size), after: removed }), { moves: [], stale: [size.id] });
  });

  test('three rules of one selector: a change to any one of them makes a draft on another stale', () => {
    const css = '.lead { margin: 0 }\n.lead { padding: 0 }\n.lead { color: red }\n';
    const three = [rule('.lead', 'margin: 0'), rule('.lead', 'padding: 0'), rule('.lead', 'color: red')];
    const list = pieces({ 'css/site.css': css }, three);
    assert.equal(new Set(list.map((piece) => piece.identity)).size, list.length, 'every piece has its own identity');
    const colour = byText(list, 'color: red;');
    assert.deepEqual(reconcileDrafts({ drafts: drafts(colour), after: pieces({ 'css/site.css': css }, three) }), { moves: [], stale: [] });
    const first = pieces({ 'css/site.css': css.replace('margin: 0', 'margin: 1px') }, [rule('.lead', 'margin: 1px'), ...three.slice(1)]);
    assert.deepEqual(reconcileDrafts({ drafts: drafts(colour), after: first }), { moves: [], stale: [colour.id] });
    const swapped = pieces({ 'css/site.css': '.lead { padding: 0 }\n.lead { margin: 0 }\n.lead { color: red }\n' }, [three[1], three[0], three[2]].filter((one) => one !== undefined));
    assert.deepEqual(reconcileDrafts({ drafts: drafts(colour), after: swapped }), { moves: [], stale: [colour.id] }, 'the order of the others changed');
  });

  test('the rule moved into another @media, text unchanged: stale', () => {
    const colour = byText(pieces({ 'css/site.css': TWO }, TWO_RULES), 'color: red;');
    const after = pieces({ 'css/site.css': TWO.replace('min-width: 1px', 'min-width: 600px') }, TWO_RULES);
    assert.deepEqual(reconcileDrafts({ drafts: drafts(colour), after }), { moves: [], stale: [colour.id] });
  });

  test('the selector changed (R8) or the rule is gone (R11): stale', () => {
    const colour = byText(pieces({ 'css/site.css': TWO }, TWO_RULES), 'color: red;');
    const renamed = pieces({ 'css/site.css': TWO.replace('{ .lead {', '{ p.lead {') }, [TWO_RULES[0], rule('p.lead', 'color: red')].filter((one) => one !== undefined));
    assert.deepEqual(reconcileDrafts({ drafts: drafts(colour), after: renamed }), { moves: [], stale: [colour.id] });
    const gone = pieces({ 'css/site.css': '.lead { font-size: 16px }\n' }, [rule('.lead', 'font-size: 16px')]);
    assert.deepEqual(reconcileDrafts({ drafts: drafts(colour), after: gone }), { moves: [], stale: [colour.id] });
  });

  test('a draft in each of two files: a change to one file makes only that draft stale', () => {
    const css = { 'css/site.css': '.lead { font-size: 16px }\n', 'css/more.css': '.lead { color: red }\n' };
    const rules = [rule('.lead', 'font-size: 16px'), rule('.lead', 'color: red', 'css/more.css')];
    const list = pieces(css, rules);
    const size = byText(list, 'font-size: 16px;');
    const colour = byText(list, 'color: red;', 'css/more.css');
    assert.notEqual(size.identity, colour.identity);
    const after = pieces({ ...css, 'css/more.css': '.lead { color: blue }\n' }, [rules[0], rule('.lead', 'color: blue', 'css/more.css')].filter((one) => one !== undefined));
    assert.deepEqual(reconcileDrafts({ drafts: drafts(size, colour), after }), { moves: [], stale: [colour.id] });
    // The same selector and text in another file is another rule: never a match across files.
    const elsewhere = pieces({ 'css/site.css': '.lead { color: red }\n' }, [rule('.lead', 'color: red')]);
    assert.deepEqual(reconcileDrafts({ drafts: drafts(colour), after: elsewhere }), { moves: [], stale: [colour.id] });
  });

  test('a rule in the screen\'s own <style>: the identity is read from the screen file', () => {
    const html = HTML.replace('</head>', '<style>.lead { padding: 0 }\n.lead { margin: 0 }</style></head>');
    const screenRules = [rule('.lead', 'padding: 0', null), rule('.lead', 'margin: 0', null)];
    const list = pieces({}, screenRules, html);
    const margin = list.find((piece) => piece.text === 'margin: 0;');
    assert.ok(margin !== undefined && margin.editable && margin.identity !== null && margin.identity.includes('screens/home.html'));
    assert.deepEqual(reconcileDrafts({ drafts: drafts(margin), after: pieces({}, screenRules, html.replace('<p class', '<h1>New</h1><p class')) }), { moves: [], stale: [] }, 'markup changed, the rules did not');
    assert.deepEqual(reconcileDrafts({ drafts: drafts(margin), after: pieces({}, screenRules, html.replace('padding: 0', 'padding: 2px')) }), { moves: [], stale: [margin.id] });
  });

  test('the own style follows its part only while the part and its style are the same', () => {
    const own = pieces({}, [])[0];
    assert.ok(own !== undefined && own.id === 'own' && own.identity !== null);
    assert.deepEqual(reconcileDrafts({ drafts: drafts(own), after: pieces({}, []) }), { moves: [], stale: [] });
    assert.deepEqual(reconcileDrafts({ drafts: drafts(own), after: pieces({}, [], HTML, target, 'red') }), { moves: [], stale: ['own'] }, 'the style was rewritten');
    const other: ElementTarget = { ...target, textHead: 'Another' };
    assert.deepEqual(reconcileDrafts({ drafts: drafts(own), after: pieces({}, [], HTML, other) }), { moves: [], stale: ['own'] }, 'another part is at the point now');
  });
});

describe('the words of a draft let go ("Your text")', () => {
  test('one draft: its text as typed, with the sentence; nothing typed: nothing shown', () => {
    const left = leftoverOf({ drafts: [{ label: '.lead (css/site.css)', text: 'color: blue;' }], before: null, why: 'changed' });
    assert.deepEqual(left, { text: 'color: blue;', copy: true, sentence: LEFTOVER_COPY.changed });
    assert.equal(leftoverOf({ drafts: [{ label: 'x', text: '  ' }], before: null, why: 'changed' }), null);
    assert.equal(leftoverOf({ drafts: [], before: left, why: 'otherPart' }), left, 'nothing new keeps what was there');
  });

  test('more than one: each under a comment naming its piece, added after what was there', () => {
    const first = leftoverOf({ drafts: [{ label: '.lead (css/site.css)', text: 'color: blue;' }], before: null, why: 'changed' });
    const both = leftoverOf({ drafts: [{ label: 'This part’s own style (Home)', text: 'margin: 0;' }], before: first, why: 'otherPart' });
    assert.equal(both?.text, 'color: blue;\n\n/* This part’s own style (Home) */\nmargin: 0;');
    assert.equal(both?.sentence, LEFTOVER_COPY.otherPart);
    const tricky = leftoverOf({ drafts: [{ label: 'a */ b', text: 'x: 1;' }, { label: 'c', text: 'y: 2;' }], before: null, why: 'changed' });
    assert.ok(tricky !== null && !tricky.text.includes('a */'), 'a label cannot end its comment early');
  });

  test('a 100,000 character draft: all of it is kept, Copy is off past the clipboard limit and the sentence says to copy by hand', () => {
    const long = 'a: b;\n'.repeat(Math.ceil(100_000 / 6)).slice(0, 100_000);
    const left = leftoverOf({ drafts: [{ label: '.lead', text: long }], before: null, why: 'changed' });
    assert.equal(left?.text.length, 100_000);
    assert.equal(left?.copy, false);
    assert.equal(left?.sentence, `${LEFTOVER_COPY.changed} ${LEFTOVER_COPY.tooLong}`);
    assert.match(LEFTOVER_COPY.tooLong, new RegExp(HOST_CLIPBOARD_MAX.toLocaleString('en-US')));
    const edge = leftoverOf({ drafts: [{ label: '.lead', text: 'x'.repeat(HOST_CLIPBOARD_MAX) }], before: null, why: 'changed' });
    assert.equal(edge?.copy, true, 'exactly the limit can be copied');
  });
});
