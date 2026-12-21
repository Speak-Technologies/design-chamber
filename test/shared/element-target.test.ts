// element-target (documentation/specs/phase-4-library-and-canvas-technical.md AD-H1, §J.2 T6; §Q row
// `element-target`): the source decides. A target is found by its tag path from <body>, its id, its
// class attribute and its text head, each element on the path with an explicit end tag; a DOM a
// script built or changed is refused, never steered onto another element. The targets here come
// from the bridge's own `elementTargetOf` over a fake DOM, so both ends are tested together.
// Mutation named in §Q: ignore `className` in the match (the "class changed by a script" row goes red).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { elementTargetOf } from '../../src/guest/bridge/edit-probe.ts';
import { bodyOf, elementLabelOf, isEditableElement, locateElement, targetSelector } from '../../src/shared/element-target.ts';
import { scanHtml } from '../../src/shared/source-edit.ts';
import type { ElementTarget } from '../../src/shared/types.ts';
import { fakeDocument, h, type FakeElement } from '../guest/fake-dom.ts';

const page = (body: string): string => `<!doctype html>\n<html>\n<head><title>T</title><style>p{color:red}</style></head>\n<body>\n${body}\n</body>\n</html>\n`;

/** The source element `target` locates, as its raw start tag (or null). */
const found = (html: string, target: ElementTarget): string | null => {
  const tree = scanHtml(html);
  const located = locateElement(tree, target);
  return located === null ? null : html.slice(located.element.startTag[0], located.element.startTag[1]);
};

const targetOf = (element: FakeElement): ElementTarget => {
  const target = elementTargetOf(element);
  assert.ok(target, 'the bridge names the element');
  return target;
};

describe('locateElement: the frame and the source agree', () => {
  test('a path of tags and same-tag positions, then id, class and text head', () => {
    const html = page('<main>\n  <section class="hero"><h1 id="t">Fresh fish</h1><p>One</p><p class="lead">Two &amp; more</p></section>\n  <section><p>Three</p></section>\n</main>');
    const lead = h('p', { class: 'lead' }, 'Two & more');
    const title = h('h1', { id: 't' }, 'Fresh fish');
    const three = h('p', {}, 'Three');
    fakeDocument(h('body', {}, h('main', {}, h('section', { class: 'hero' }, title, h('p', {}, 'One'), lead), h('section', {}, three))));
    assert.deepEqual(targetOf(lead), {
      steps: [{ tag: 'main', nth: 0, of: 1, children: 1 }, { tag: 'section', nth: 0, of: 2, children: 2 }, { tag: 'p', nth: 1, of: 2, children: 3 }],
      id: null,
      className: 'lead',
      textHead: 'Two & more',
    });
    assert.equal(found(html, targetOf(lead)), '<p class="lead">');
    assert.equal(found(html, targetOf(title)), '<h1 id="t">');
    assert.equal(found(html, targetOf(three)), '<p>');
  });

  test('a void element may end the path without an end tag', () => {
    const html = page('<div><img src="a.png" alt="A"><br><input id="q"></div>');
    const img = h('img', { src: 'a.png', alt: 'A' });
    const input = h('input', { id: 'q' });
    fakeDocument(h('body', {}, h('div', {}, img, h('br'), input)));
    assert.equal(found(html, targetOf(img)), '<img src="a.png" alt="A">');
    assert.equal(found(html, targetOf(input)), '<input id="q">');
  });

  test('a tbody the browser inserted is skipped; an explicit one is walked', () => {
    const implicit = page('<table><tr><td>A</td><td class="b">B</td></tr></table>');
    const cell = h('td', { class: 'b' }, 'B');
    fakeDocument(h('body', {}, h('table', {}, h('tbody', {}, h('tr', {}, h('td', {}, 'A'), cell)))));
    const target = targetOf(cell);
    assert.deepEqual(target.steps.map((step) => step.tag), ['table', 'tbody', 'tr', 'td']);
    assert.equal(found(implicit, target), '<td class="b">');
    const explicit = page('<table><tbody><tr><td>A</td><td class="b">B</td></tr></tbody></table>');
    assert.equal(found(explicit, target), '<td class="b">');
    // A tbody that is the leaf itself has no source of its own.
    assert.equal(found(implicit, { steps: [{ tag: 'table', nth: 0, of: 1, children: 1 }, { tag: 'tbody', nth: 0, of: 1, children: 1 }], id: null, className: '', textHead: 'AB' }), null);
  });

  test('a text head cut at an entity the scan does not decode still matches what came before it', () => {
    const html = page('<a class="more">Learn more &rarr; today</a>');
    const link = h('a', { class: 'more' }, 'Learn more → today');
    fakeDocument(h('body', {}, link));
    assert.equal(found(html, targetOf(link)), '<a class="more">');
    assert.equal(found(html, { ...targetOf(link), textHead: 'Learn less' }), null);
  });

  test('text heads compare the first 80 characters, white space folded', () => {
    const long = 'word '.repeat(40);
    const html = page(`<p>\n   ${long}\n</p>`);
    const para = h('p', {}, long);
    fakeDocument(h('body', {}, para));
    const target = targetOf(para);
    assert.equal(target.textHead.length, 80);
    assert.equal(found(html, target), '<p>');
  });
});

describe('locateElement: a DOM a script made or changed is refused (T6)', () => {
  const html = page('<ul class="list"><li>One</li><li>Two</li></ul>');

  test('an element a script added before the target shifts the path: refused, not steered onto a twin', () => {
    // The script inserted a new first item; the frame's second <li> ("One") is the source's first.
    const one = h('li', {}, 'One');
    fakeDocument(h('body', {}, h('ul', { class: 'list' }, h('li', {}, 'New'), one, h('li', {}, 'Two'))));
    assert.equal(found(html, targetOf(one)), null);
  });

  test('an element only a script made is refused', () => {
    const made = h('li', {}, 'Three');
    fakeDocument(h('body', {}, h('ul', { class: 'list' }, h('li', {}, 'One'), h('li', {}, 'Two'), made)));
    assert.equal(found(html, targetOf(made)), null);
  });

  test('a class a script added is refused', () => {
    const two = h('li', { class: 'is-active' }, 'Two');
    fakeDocument(h('body', {}, h('ul', { class: 'list' }, h('li', {}, 'One'), two)));
    assert.equal(found(html, targetOf(two)), null);
  });

  test('text or an id a script changed is refused', () => {
    const two = h('li', {}, 'Twenty');
    fakeDocument(h('body', {}, h('ul', { class: 'list' }, h('li', {}, 'One'), two)));
    assert.equal(found(html, targetOf(two)), null);
    const withId = h('li', { id: 'x' }, 'Two');
    fakeDocument(h('body', {}, h('ul', { class: 'list' }, h('li', {}, 'One'), withId)));
    assert.equal(found(html, targetOf(withId)), null);
  });

  test('a list item without an end tag is never on a path (the browser closes it, the scan does not)', () => {
    const loose = page('<ul><li>One<li>Two</ul>');
    const two = h('li', {}, 'Two');
    fakeDocument(h('body', {}, h('ul', {}, h('li', {}, 'One'), two)));
    assert.equal(found(loose, targetOf(two)), null);
    const first = h('li', {}, 'One');
    fakeDocument(h('body', {}, h('ul', {}, first, h('li', {}, 'Two'))));
    assert.equal(found(loose, targetOf(first)), null, 'One has no end tag of its own');
  });

  test('no explicit <body> with its end tag: nothing is located', () => {
    const target: ElementTarget = { steps: [{ tag: 'p', nth: 0, of: 1, children: 1 }], id: null, className: '', textHead: 'Hi' };
    assert.equal(found('<p>Hi</p>', target), null);
    assert.equal(found('<html><body><p>Hi</p></html>', target), null);
    assert.equal(found('<html><body><p>Hi</p></body></html>', target), '<p>');
    assert.equal(bodyOf(scanHtml('<div><body></body></div>')), null);
  });

  test('a target with no steps, a bad tag or too deep a path is refused', () => {
    const html2 = page('<p>Hi</p>');
    assert.equal(found(html2, { steps: [], id: null, className: '', textHead: '' }), null);
    assert.equal(found(html2, { steps: [{ tag: 'P', nth: 0, of: 1, children: 1 }], id: null, className: '', textHead: 'Hi' }), null);
    assert.equal(found(html2, { steps: Array.from({ length: 65 }, () => ({ tag: 'p', nth: 0, of: 1, children: 1 })), id: null, className: '', textHead: 'Hi' }), null);
    assert.equal(found(html2, { steps: [{ tag: 'p', nth: 0, of: 1, children: 1 }], id: null, className: '', textHead: 'Hi' }), '<p>', 'the counts as the source has them');
  });
});

describe('locateElement: markup the browser re-parents is refused, never steered onto a twin (QA C5a #1)', () => {
  // Each frame DOM below is what Chrome builds from the source (checked against Chrome's own parse in
  // the QA corpus). Before step counts, every one of these located an identical twin.
  const refused = (html: string, element: FakeElement): void => {
    const target = targetOf(element);
    assert.equal(found(html, target), null, JSON.stringify(target));
  };

  test('a block inside <p>: the paragraph closes, the chip moves out, a twin follows', () => {
    const html = page('<p class="lead"><div class="chip" data-n="first">New</div></p><div class="chip" data-n="second">New</div>');
    const first = h('div', { class: 'chip', 'data-n': 'first' }, 'New');
    const second = h('div', { class: 'chip', 'data-n': 'second' }, 'New');
    fakeDocument(h('body', {}, h('p', { class: 'lead' }), first, h('p', {}), second));
    refused(html, first);
    refused(html, second);
  });

  test('a nested <a>: the browser closes the outer link', () => {
    const html = page('<a href="#"><a href="#">x</a></a><a href="#">x</a>');
    const inner = h('a', { href: '#' }, 'x');
    fakeDocument(h('body', {}, h('a', { href: '#' }), inner, h('a', { href: '#' }, 'x')));
    refused(html, inner);
  });

  test('</br> makes a <br> the source has no element for', () => {
    const html = page('<div></br><br class="c"><br class="c"></div>');
    const first = h('br', { class: 'c' });
    fakeDocument(h('body', {}, h('div', {}, h('br'), first, h('br', { class: 'c' }))));
    refused(html, first);
  });

  test('<!--> is an empty comment in a browser; the scan reads on to the next -->', () => {
    const html = page('<!--><div class="a"></div><!-- x --><div class="a"></div>');
    const first = h('div', { class: 'a' });
    fakeDocument(h('body', {}, first, h('div', { class: 'a' })));
    refused(html, first);
  });

  test('content written in <head> is moved into <body>', () => {
    const html = '<html><head><title>t</title><div class="c"></div></head><body><div class="c"></div><div class="c"></div></body></html>';
    const first = h('div', { class: 'c' });
    const doc = fakeDocument(h('body', {}, first, h('div', { class: 'c' }), h('div', { class: 'c' })));
    void doc;
    refused(html, first);
  });

  test('a table with a loose row and an explicit tbody: two tbody elements in the browser, each cell its own', () => {
    // Before the counts, the loose row's cell located the explicit tbody's identical cell.
    const html = page('<table><tr><td class="c">1</td></tr><tbody><tr><td class="c">1</td></tr></tbody></table>');
    const loose = h('td', { class: 'c' }, '1');
    const kept = h('td', { class: 'c' }, '1');
    fakeDocument(h('body', {}, h('table', {}, h('tbody', {}, h('tr', {}, loose)), h('tbody', {}, h('tr', {}, kept)))));
    const tree = scanHtml(html);
    const cells = tree.elements.map((element, at) => [element.tag, at] as const).filter(([tag]) => tag === 'td').map(([, at]) => at);
    assert.equal(locateElement(tree, targetOf(loose))?.index, cells[0]);
    assert.equal(locateElement(tree, targetOf(kept))?.index, cells[1]);
  });

  test('a caption beside rows written straight in the table: the browser wraps the rows, the caption is found', () => {
    const html = page('<table><caption class="t">Prices</caption><tr><td>1</td></tr><tr><td>2</td></tr></table>');
    const caption = h('caption', { class: 't' }, 'Prices');
    const two = h('td', {}, '2');
    fakeDocument(h('body', {}, h('table', {}, caption, h('tbody', {}, h('tr', {}, h('td', {}, '1')), h('tr', {}, two)))));
    assert.equal(found(html, targetOf(caption)), '<caption class="t">');
    assert.equal(found(html, targetOf(two)), '<td>');
    // A tbody the browser added is a step, never the element itself.
    const tbody = caption.parentElement?.children[1];
    assert.ok(tbody);
    assert.equal(found(html, targetOf(tbody)), null);
  });

  test('foster parenting: a div written inside a table lands before it', () => {
    const html = page('<table><div class="a">x</div><tr><td>1</td></tr></table><div class="a">x</div>');
    const fostered = h('div', { class: 'a' }, 'x');
    fakeDocument(h('body', {}, fostered, h('table', {}, h('tbody', {}, h('tr', {}, h('td', {}, '1')))), h('div', { class: 'a' }, 'x')));
    refused(html, fostered);
  });

  test('a script that appends to a parent on the path refuses edits below it (the counts differ)', () => {
    const html = page('<main><p class="a">x</p></main>');
    const para = h('p', { class: 'a' }, 'x');
    fakeDocument(h('body', {}, h('main', {}, para, h('div', { class: 'toast' }))));
    refused(html, para);
  });

  test('a forged count is refused, and the counts as the source has them locate', () => {
    const html = page('<ul><li>a</li><li>b</li></ul>');
    const b = h('li', {}, 'b');
    fakeDocument(h('body', {}, h('ul', {}, h('li', {}, 'a'), b)));
    const target = targetOf(b);
    assert.equal(found(html, target), '<li>');
    const leaf = target.steps[1];
    assert.ok(leaf);
    assert.equal(found(html, { ...target, steps: [target.steps[0] ?? leaf, { ...leaf, of: 3 }] }), null);
    assert.equal(found(html, { ...target, steps: [target.steps[0] ?? leaf, { ...leaf, children: 3 }] }), null);
  });

  test('an element on the path without its own end tag is refused even when every count agrees', () => {
    // The scan nests <b> in the unclosed <span>, as the browser does; only the end-tag rule refuses it.
    const html = page('<div><span class="w"><b class="c">x</b></div>');
    const b = h('b', { class: 'c' }, 'x');
    fakeDocument(h('body', {}, h('div', {}, h('span', { class: 'w' }, b))));
    refused(html, b);
    // QA's list case: two unclosed-and-closed items; refused (the scan nests the second in the first).
    const list = page('<ul><li class="c"><li class="c"></li></ul>');
    const first = h('li', { class: 'c' });
    fakeDocument(h('body', {}, h('ul', {}, first, h('li', { class: 'c' }))));
    refused(list, first);
  });
});

describe('locateElement: what the browser reads the same way is not refused (QA C5a #5)', () => {
  test('a class attribute with CRLF or CR: the browser reads LF', () => {
    const html = page('<p class="a\r\nb\rc">x</p>');
    const para = h('p', { class: 'a\nb\nc' }, 'x');
    fakeDocument(h('body', {}, para));
    assert.equal(found(html, targetOf(para)), '<p class="a\r\nb\rc">');
  });

  test('an id with CRLF or CR: the browser reads LF, so it is found the same way', () => {
    const html = page('<p id="a\r\nb\rc">x</p>');
    const para = h('p', { id: 'a\nb\nc' }, 'x');
    fakeDocument(h('body', {}, para));
    assert.equal(found(html, targetOf(para)), '<p id="a\r\nb\rc">');
  });

  test('raw text inside the element counts as the browser reads it: script and style verbatim, textarea decoded, template not at all', () => {
    const html = page('<div class="w"><script>if (a < b) x = "&amp;";</script><style>p > a { color: red }</style><textarea>1 &lt; 2</textarea><template>hidden</template>Done</div>');
    const div = h('div', { class: 'w' }, h('script', {}, 'if (a < b) x = "&amp;";'), h('style', {}, 'p > a { color: red }'), h('textarea', {}, '1 < 2'), h('template', {}), 'Done');
    fakeDocument(h('body', {}, div));
    assert.equal(found(html, targetOf(div)), '<div class="w">');
  });
});

describe('locateElement: a raw-text element selected itself (QA C5a round 2)', () => {
  test('a textarea, xmp, iframe or noembed whose content holds a raw <tag> reads it as text, as the browser does', () => {
    const html = page('<textarea class="t">a <b>bold</b> &amp; b</textarea><xmp class="x">x <i>y</i> &amp;</xmp><iframe class="f">see <p>this</p></iframe><noembed class="n">n <em>m</em></noembed>');
    const textarea = h('textarea', { class: 't' }, 'a <b>bold</b> & b');
    const xmp = h('xmp', { class: 'x' }, 'x <i>y</i> &amp;');
    const iframe = h('iframe', { class: 'f' }, 'see <p>this</p>');
    const noembed = h('noembed', { class: 'n' }, 'n <em>m</em>');
    fakeDocument(h('body', {}, textarea, xmp, iframe, noembed));
    assert.equal(found(html, targetOf(textarea)), '<textarea class="t">');
    assert.equal(found(html, targetOf(xmp)), '<xmp class="x">');
    assert.equal(found(html, targetOf(iframe)), '<iframe class="f">');
    assert.equal(found(html, targetOf(noembed)), '<noembed class="n">');
    assert.equal(found(html, { ...targetOf(textarea), textHead: 'a bold & b' }), null, 'the markup-skipping reading is not the browser\'s');
  });
});

describe('what may be edited, and how a target is shown', () => {
  test('script, style, head content, template content and svg content are never edited; the svg itself may be', () => {
    const html = page('<svg class="i"><path d="M0"></path></svg><template><p>T</p></template><noscript><p>N</p></noscript><div><p>ok</p></div>');
    const tree = scanHtml(html);
    const index = (tag: string, nth = 0): number => tree.elements.map((element, at) => [element.tag, at] as const).filter(([name]) => name === tag)[nth]?.[1] ?? -1;
    assert.equal(isEditableElement(tree, index('svg')), true);
    assert.equal(isEditableElement(tree, index('path')), false);
    assert.equal(isEditableElement(tree, index('title')), false);
    assert.equal(isEditableElement(tree, index('style')), false);
    assert.equal(isEditableElement(tree, index('p', 0)), false, 'inside template');
    // The scan reads noscript content as raw text, as a browser with scripts on does: no element there to edit.
    assert.equal(isEditableElement(tree, index('noscript')), false);
    assert.equal(isEditableElement(tree, index('p', 1)), true);
    assert.equal(isEditableElement(tree, index('body')), false);
  });

  test('targetSelector and elementLabelOf', () => {
    const target: ElementTarget = { steps: [{ tag: 'main', nth: 0, of: 1, children: 1 }, { tag: 'p', nth: 2, of: 3, children: 3 }], id: null, className: '', textHead: 'Ship faster' };
    assert.equal(targetSelector(target), 'body > main:nth-of-type(1) > p:nth-of-type(3)');
    assert.equal(targetSelector({ ...target, steps: [{ tag: 'p]{', nth: 0, of: 1, children: 1 }] }), null);
    assert.equal(elementLabelOf(target), 'p "Ship faster"');
    assert.equal(elementLabelOf({ ...target, textHead: '', id: 'hero' }), 'p#hero');
    assert.equal(elementLabelOf({ ...target, textHead: '' }), 'p');
  });
});

describe('elementTargetOf: what the bridge can name', () => {
  test('the overlay, body, html, an empty or long id and a long class are not named', () => {
    const body = h('body', {});
    const doc = fakeDocument(body);
    assert.equal(elementTargetOf(body), null);
    assert.equal(elementTargetOf(doc.documentElement), null);
    const overlay = h('div', { 'data-dc-overlay': '' });
    const emptyId = h('p', { id: '' }, 'x');
    const longId = h('p', { id: 'i'.repeat(201) }, 'x');
    const longClass = h('p', { class: 'c'.repeat(201) }, 'x');
    fakeDocument(h('body', {}, overlay, emptyId, longId, longClass));
    for (const element of [overlay, emptyId, longId, longClass]) assert.equal(elementTargetOf(element), null);
    const loose = h('p', {}, 'not in a document');
    assert.equal(elementTargetOf(loose), null);
  });

  test('an overlay sibling does not count toward a position', () => {
    const second = h('div', {}, 'b');
    fakeDocument(h('body', {}, h('div', { 'data-dc-overlay': '' }), h('div', {}, 'a'), second));
    assert.deepEqual(elementTargetOf(second)?.steps, [{ tag: 'div', nth: 1, of: 2, children: 2 }]);
  });
});
