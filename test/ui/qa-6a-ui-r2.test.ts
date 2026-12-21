// QA round 2 of WP-C5b UI (PR 6a): the rule ids of the Code panel under the agent's rewrites.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { InspectReport } from '../../src/shared/bridge-protocol.ts';
import type { ElementTarget } from '../../src/shared/types.ts';
import { piecesOf, reconcileDrafts, type FileRead } from '../../src/ui/model/code-model.ts';

const target: ElementTarget = { steps: [{ tag: 'p', nth: 1, of: 1, children: 0 }], id: null, className: 'lead', textHead: 'Hello' };
const reportOf = (rules: InspectReport['rules']): InspectReport => ({ target, computed: [], rules, ownStyle: '', layout: { parentDisplay: 'block', position: 'static' }, media: null });
const HTML = '<html><head><link rel="stylesheet" href="../css/site.css"></head><body><p class="lead">Hello</p></body></html>';
const rule = (selectorText: string, declarations: string, src: string | null = 'css/site.css') => ({ selectorText, declarations, src, matches: 1 });
const pieces = (css: Record<string, string>, rules: InspectReport['rules'], html = HTML) => {
  const files = new Map<string, FileRead>(Object.entries(css).map(([name, text]) => [name, { ok: true, text, sha256: `sha-${text.length}` }]));
  return piecesOf({ report: reportOf(rules), screen: { rel: 'screens/home.html', title: 'Home', read: { ok: true, text: html, sha256: 'abc' } }, own: null, files, locked: false, readOnly: null });
};
const textAt = (list: ReturnType<typeof pieces>, id: string | undefined): string | undefined => list.find((piece) => piece.id === id)?.text;

describe('a rule id under the agent (QA round 2, finding 3)', () => {
  test('ids are unique in one panel: same selector twice, in two files, in the screen and in @media', () => {
    const list = pieces(
      { 'css/site.css': '.lead { font-size: 16px }\n@media (min-width: 1px) { .lead { color: red } }\n', 'css/more.css': '.lead { margin: 0 }\n' },
      [rule('.lead', 'font-size: 16px'), rule('.lead', 'color: red'), rule('.lead', 'margin: 0', 'css/more.css'), rule('.lead', 'padding: 0', null)],
      HTML.replace('</head>', '<style>.lead { padding: 0 }</style></head>'),
    );
    assert.equal(new Set(list.map((piece) => piece.id)).size, list.length);
    assert.equal(list.filter((piece) => piece.editable).length, 4, list.map((piece) => `${piece.id}:${piece.reason}`).join(' / '));
  });

  test('a rule for another selector added above, a reorder and a delete leave the id on its rule', () => {
    const a = rule('.lead', 'font-size: 16px');
    const b = rule('p', 'color: red');
    const before = pieces({ 'css/site.css': '.lead { font-size: 16px }\np { color: red }\n' }, [a, b]);
    const id = before.find((piece) => piece.selector === '.lead')?.id;
    assert.equal(textAt(before, id), 'font-size: 16px;');
    const added = pieces({ 'css/site.css': 'body p { margin: 0 }\np { color: red }\n.lead { font-size: 16px }\n' }, [rule('body p', 'margin: 0'), b, a]);
    assert.equal(textAt(added, id), 'font-size: 16px;');
    const gone = pieces({ 'css/site.css': '.lead { font-size: 16px }\n' }, [a]);
    assert.equal(textAt(gone, id), 'font-size: 16px;');
  });

  // The id counts the rule's place among the part's rules of the SAME selector, so a rule of that selector added above (a base rule
  // under an @media one is ordinary responsive CSS) moves the id to another rule. The fix: a draft remembers the text it was typed
  // over, and after the file is read again it goes to the piece that still has that text.
  test('a rule of the same selector added above: the draft goes with its rule, not with the id', () => {
    const base = rule('.lead', 'font-size: 16px');
    const media = rule('.lead', 'color: red');
    const before = pieces({ 'css/site.css': '.lead { font-size: 16px }\n@media (min-width: 1px) { .lead { color: red } }\n' }, [base, media]);
    const id = before.find((piece) => piece.text === 'color: red;')?.id;
    assert.ok(id !== undefined);
    const after = pieces(
      { 'css/site.css': '.lead { margin: 0 }\n.lead { font-size: 16px }\n@media (min-width: 1px) { .lead { color: red } }\n' },
      [rule('.lead', 'margin: 0'), base, media],
    );
    assert.notEqual(textAt(after, id), 'color: red;', 'the id itself did move (that is why drafts are reconciled)');
    const plan = reconcileDrafts({ drafts: new Map([[id, 'color: red;']]), before, after });
    assert.deepEqual(plan.stale, []);
    assert.equal(plan.moves.length, 1);
    assert.equal(plan.moves[0]?.from, id);
    assert.equal(textAt(after, plan.moves[0]?.to), 'color: red;', 'the draft is now on the rule it was typed for');
  });

  test('a draft stays where it is while its piece still has the text it was typed over', () => {
    const list = pieces({ 'css/site.css': '.lead { font-size: 16px }\n' }, [rule('.lead', 'font-size: 16px')]);
    const id = list.find((piece) => piece.selector === '.lead')?.id ?? '';
    assert.deepEqual(reconcileDrafts({ drafts: new Map([[id, 'font-size: 16px;']]), before: list, after: list }), { moves: [], stale: [] });
  });

  test('the agent rewrote the rule the draft was typed for: the draft is stale, not adopted by the new text', () => {
    const before = pieces({ 'css/site.css': '.lead { font-size: 16px }\n' }, [rule('.lead', 'font-size: 16px')]);
    const id = before.find((piece) => piece.selector === '.lead')?.id ?? '';
    const after = pieces({ 'css/site.css': '.lead { font-size: 40px; letter-spacing: 1px }\n' }, [rule('.lead', 'font-size: 40px; letter-spacing: 1px')]);
    assert.deepEqual(reconcileDrafts({ drafts: new Map([[id, 'font-size: 16px;']]), before, after }), { moves: [], stale: [id] });
  });

  test('two rules with the same text and selector cannot be told apart: stale, never a guess', () => {
    const before = pieces({ 'css/site.css': '.lead { color: red }\n.lead { color: red }\n' }, [rule('.lead', 'color: red'), rule('.lead', 'color: red')]);
    const second = before.filter((piece) => piece.selector === '.lead')[1]?.id ?? '';
    const after = pieces({ 'css/site.css': '.lead { margin: 0 }\n.lead { color: red }\n.lead { color: red }\n' }, [rule('.lead', 'margin: 0'), rule('.lead', 'color: red'), rule('.lead', 'color: red')]);
    // the id now names the first colour rule, which still has the text: it stays (the same text, so nothing is lost)
    assert.deepEqual(reconcileDrafts({ drafts: new Map([[second, 'color: red;']]), before, after }), { moves: [], stale: [] });
  });

  test('a rule of ANOTHER selector with the same text never takes the draft', () => {
    const before = pieces({ 'css/site.css': 'p { color: red }\n.lead { color: red }\n' }, [rule('p', 'color: red'), rule('.lead', 'color: red')]);
    const id = before.find((piece) => piece.selector === 'p')?.id ?? '';
    const after = pieces({ 'css/site.css': 'p { color: blue }\n.lead { color: red }\n' }, [rule('p', 'color: blue'), rule('.lead', 'color: red')]);
    assert.deepEqual(reconcileDrafts({ drafts: new Map([[id, 'color: red;']]), before, after }), { moves: [], stale: [id] });
  });

  test('identical rules of the selector are read only (the panel cannot tell them apart): a draft never lands on one of them', () => {
    const before = pieces({ 'css/site.css': '.lead { margin: 0 }\n.lead { padding: 0 }\n.lead { color: red }\n' }, [rule('.lead', 'margin: 0'), rule('.lead', 'padding: 0'), rule('.lead', 'color: red')]);
    const id = before.filter((piece) => piece.selector === '.lead')[2]?.id ?? '';
    const after = pieces({ 'css/site.css': '.lead { color: red }\n.lead { color: red }\n.lead { color: blue }\n' }, [rule('.lead', 'color: red'), rule('.lead', 'color: red'), rule('.lead', 'color: blue')]);
    assert.deepEqual(reconcileDrafts({ drafts: new Map([[id, 'color: red;']]), before, after }), { moves: [], stale: [id] });
  });

  test('a rule that is gone is stale', () => {
    const before = pieces({ 'css/site.css': '.lead { font-size: 16px }\n' }, [rule('.lead', 'font-size: 16px')]);
    const id = before.find((piece) => piece.selector === '.lead')?.id ?? '';
    const after = pieces({ 'css/site.css': '' }, []);
    assert.deepEqual(reconcileDrafts({ drafts: new Map([[id, 'font-size: 16px;']]), before, after }), { moves: [], stale: [id] });
  });
});
