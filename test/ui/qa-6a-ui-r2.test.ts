// QA round 2 of WP-C5b UI (PR 6a): the rule ids of the Code panel under the agent's rewrites.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { InspectReport } from '../../src/shared/bridge-protocol.ts';
import type { ElementTarget } from '../../src/shared/types.ts';
import { piecesOf, type FileRead } from '../../src/ui/model/code-model.ts';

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

  // Still open after the round 1 fix: the id counts the rule's place among the part's rules of the SAME selector, so a rule
  // the agent adds for that selector above (a base rule under an @media one is ordinary responsive CSS) moves the id to another rule.
  test('a rule of the same selector added above leaves the id on its rule', { todo: 'KI: the draft typed for one .lead rule is saved into the other' }, () => {
    const base = rule('.lead', 'font-size: 16px');
    const media = rule('.lead', 'color: red');
    const before = pieces({ 'css/site.css': '.lead { font-size: 16px }\n@media (min-width: 1px) { .lead { color: red } }\n' }, [base, media]);
    const id = before.find((piece) => piece.text === 'color: red;')?.id;
    assert.ok(id !== undefined);
    const after = pieces(
      { 'css/site.css': '.lead { margin: 0 }\n.lead { font-size: 16px }\n@media (min-width: 1px) { .lead { color: red } }\n' },
      [rule('.lead', 'margin: 0'), base, media],
    );
    assert.equal(textAt(after, id), 'color: red;', `the id the draft was typed under now names ${JSON.stringify(textAt(after, id))}`);
  });
});
