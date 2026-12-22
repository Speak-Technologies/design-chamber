// layers (documentation/specs/phase-4-library-and-canvas-technical.md AD-H4; §Q row `layers`): the Layers panel's
// rows come from the source, never the frame; only elements an edit may touch; groups, slots and media marked; the
// 5,000 cap; each row's `highlight` selector is the path the frame's probe reports for that element.
// QA round 1 of PR 6a, finding 5: deep nesting is linear (each element's answer carried from its parent). Mutation
// watched: the ancestor walk put back (the 40,000-deep rows time out).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { elementTargetOf } from '../../src/guest/bridge/edit-probe.ts';
import { editableElements, isEditableElement, targetSelector } from '../../src/shared/element-target.ts';
import { layersOf, LAYERS_NO_BODY_MESSAGE, LAYERS_TOO_MANY_MESSAGE } from '../../src/shared/layers.ts';
import { LAYERS_NODES_MAX } from '../../src/shared/limits.ts';
import { scanHtml } from '../../src/shared/source-edit.ts';
import { fakeDocument, h } from '../guest/fake-dom.ts';

const PAGE = [
  '<!doctype html><html><head><title>T</title><style>p{}</style></head><body>',
  '<header id="top"><h1>Fresh   beans</h1></header>',
  '<div data-dc-group=""><a class="x">One</a><a class="y">Two</a></div>',
  '<img data-dc-slot="hero" src="a.png" alt="A"><video src="v.mp4"></video>',
  '<svg width="1"><rect/></svg>',
  '<template><p>never</p></template><script>x()</script>',
  '<table><tr><td>cell</td></tr></table>',
  '</body></html>',
].join('');

describe('layersOf', () => {
  test('editable elements in order with depth, groups, slots and media; never head, script, template or svg insides', () => {
    const { rows, message } = layersOf(scanHtml(PAGE));
    assert.equal(message, null);
    assert.deepEqual(rows.map((row) => `${'.'.repeat(row.depth)}${row.tag}`), ['header', '.h1', 'div', '.a', '.a', 'img', 'video', 'svg', 'table', '.tr', '..td']);
    const header = rows[0];
    assert.equal(header?.id, 'top');
    assert.equal(header?.children, 1);
    assert.equal(rows[1]?.text, 'Fresh beans');
    assert.equal(rows[2]?.group, true);
    assert.equal(rows.find((row) => row.tag === 'img')?.slot, 'hero');
    assert.deepEqual(rows.filter((row) => row.media !== null).map((row) => row.media), ['picture', 'video', 'svg']);
    assert.equal(rows[3]?.selector, 'body > div:nth-of-type(1) > a:nth-of-type(1)');
    // A table's rows get the tbody step the browser adds.
    assert.equal(rows.find((row) => row.tag === 'td')?.selector, 'body > table:nth-of-type(1) > tbody:nth-of-type(1) > tr:nth-of-type(1) > td:nth-of-type(1)');
  });

  test('each row\'s selector is the frame probe\'s path for that element', () => {
    const html = '<html><body><main class="stack"><p class="lead">Every <b>Friday</b></p><p>Two</p></main></body></html>';
    const { rows } = layersOf(scanHtml(html));
    const b = h('b', {}, 'Friday');
    const second = h('p', {}, 'Two');
    fakeDocument(h('body', {}, h('main', { class: 'stack' }, h('p', { class: 'lead' }, 'Every ', b), second)));
    for (const [row, element] of [[rows[2], b], [rows[3], second]] as const) {
      const probe = elementTargetOf(element);
      assert.ok(probe && row);
      assert.equal(row.selector, targetSelector(probe));
    }
  });

  test('a div with another attribute beside data-dc-group is not a group Ungroup may unwrap', () => {
    const { rows } = layersOf(scanHtml('<html><body><div data-dc-group="" class="x"><p>a</p></div></body></html>'));
    assert.equal(rows[0]?.group, false);
  });

  test('past 5,000 rows: none, and the sentence; no body: the other sentence', () => {
    const many = `<html><body>${'<i>x</i>'.repeat(LAYERS_NODES_MAX + 1)}</body></html>`;
    // Never deepEqual here: when this fails with thousands of rows on one side, node builds the diff of both
    // objects and the test process takes gigabytes (QA round 1 of PR 6a: 20 GB, the machine ran out).
    const over = layersOf(scanHtml(many));
    assert.equal(over.rows.length, 0);
    assert.equal(over.message, LAYERS_TOO_MANY_MESSAGE);
    assert.equal(layersOf(scanHtml(`<html><body>${'<i>x</i>'.repeat(LAYERS_NODES_MAX)}</body></html>`)).rows.length, LAYERS_NODES_MAX);
    assert.deepEqual(layersOf(scanHtml('<p>no body</p>')), { rows: [], message: LAYERS_NO_BODY_MESSAGE });
  });

  // Each shape below is about 40,000 nested elements: the walk over them must be linear, never quadratic.
  const deep = (open: string, close: string, depth: number, wrap: (inner: string) => string): string => wrap(open.repeat(depth) + close.repeat(depth));
  for (const [name, html, rowCount] of [
    ['40,000 nested <g> in an svg', deep('<g>', '</g>', 40_000, (inner) => `<html><body><svg>${inner}</svg></body></html>`), 1],
    ['40,000 nested <div> in a <template>', deep('<div>', '</div>', 40_000, (inner) => `<html><body><p>a</p><template>${inner}</template></body></html>`), 1],
    ['40,000 nested <mrow> in a <math> after 2 rows', deep('<mrow>', '</mrow>', 40_000, (inner) => `<html><body><i>a</i><b>b</b><math>${inner}</math></body></html>`), 3],
  ] as const) {
    test(`${name}: listed in well under a second`, () => {
      assert.ok(html.length < 512 * 1024, 'the test page stays small');
      const tree = scanHtml(html);
      assert.ok(tree.elements.length >= 40_000, 'it really is that deep');
      const started = performance.now();
      const { rows, message } = layersOf(tree);
      const took = performance.now() - started;
      assert.equal(message, null);
      assert.equal(rows.length, rowCount);
      assert.ok(took < 1_000, `took ${Math.round(took)} ms`);
    });
  }

  test('40,000 nested divs: the 5,000-row cap answers in well under a second', () => {
    const html = deep('<div>', '</div>', 40_000, (inner) => `<html><body>${inner}</body></html>`);
    assert.ok(html.length < 512 * 1024);
    const tree = scanHtml(html);
    const started = performance.now();
    assert.equal(layersOf(tree).message, LAYERS_TOO_MANY_MESSAGE);
    assert.ok(performance.now() - started < 1_000);
  });

  test('an element after </body> or before <body> gets no row, and nothing inside it does', () => {
    const tree = scanHtml('<html><head><title>t</title></head><body><p>a</p></body><div><span>after</span></div></html>');
    assert.deepEqual(layersOf(tree).rows.map((row) => row.tag), ['p']);
  });

  test('editableElements answers isEditableElement for every element, in one pass', () => {
    for (const html of [PAGE, '<html><head><p>x</p></head><body><svg><g><a/></g></svg><noscript><b></b></noscript><math><mi>x</mi></math><div><p>y</p></div></body></html>', '<p>no body</p><template><i></i></template>']) {
      const tree = scanHtml(html);
      const fast = editableElements(tree);
      assert.equal(fast.length, tree.elements.length);
      tree.elements.forEach((_, index) => assert.equal(fast[index], isEditableElement(tree, index), `${html.slice(0, 30)} #${index}`));
    }
  });
});
