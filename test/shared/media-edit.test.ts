// media-edit (documentation/specs/phase-4-library-and-canvas-technical.md AD-H6, §J.2 T2): Replace changes `src` (or
// `poster`), drops `srcset`/`sizes`, adds `muted playsinline` to a video, Crop sets the own style; every other byte of
// the tag and the file stays; the re-scan must read back the plan. Mutation: skip the re-scan (the forged rows go red).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { cropDeclarations, isCrop, planMediaTag, verifyMediaTag, type MediaTagChange, type MediaTagPlan } from '../../src/shared/media-edit.ts';
import { scanHtml } from '../../src/shared/source-edit.ts';

const plan = (html: string, tag: string, change: Partial<MediaTagChange>): ReturnType<typeof planMediaTag> => {
  const tree = scanHtml(html);
  return planMediaTag(tree, tree.elements.findIndex((element) => element.tag === tag), { set: [], remove: [], bare: [], style: null, ...change }, 'screens');
};
const ok = (result: ReturnType<typeof planMediaTag>): MediaTagPlan => {
  assert.equal(typeof result, 'object', `expected a plan, got ${String(result)}`);
  return result as MediaTagPlan;
};

describe('planMediaTag', () => {
  test('Replace on an <img>: src changes, alt, width, height, class and data-dc-slot stay byte for byte', () => {
    const html = '<body>\n  <img class="hero" data-dc-slot="hero" src="../assets/old.png" alt="A &amp; B" width=640 height=\'480\' srcset="a.png 1x, b.png 2x" sizes="100vw">\n</body>';
    const result = ok(plan(html, 'img', { set: [{ name: 'src', value: '../assets/new.png' }], remove: ['srcset', 'sizes'] }));
    assert.equal(result.text, '<body>\n  <img class="hero" data-dc-slot="hero" src="../assets/new.png" alt="A &amp; B" width=640 height=\'480\'>\n</body>');
    assert.equal(result.splice.from, html.indexOf('<img'));
  });

  test('an <img> without src gets one at the end, a self-closing tag keeps its slash', () => {
    assert.equal(ok(plan('<body><img alt="x" /></body>', 'img', { set: [{ name: 'src', value: 'assets/a.png' }] })).text, '<body><img alt="x" src="assets/a.png" /></body>');
    assert.equal(ok(plan('<body><img alt=x/></body>', 'img', { set: [{ name: 'src', value: 'assets/a.png' }] })).text, '<body><img alt=x/ src="assets/a.png"></body>');
  });

  test('a video gets src, muted and playsinline once; its poster is a picture', () => {
    const html = '<body><video controls muted src="old.mp4"></video></body>';
    assert.equal(ok(plan(html, 'video', { set: [{ name: 'src', value: '../assets/clip.mp4' }], bare: ['muted', 'playsinline'] })).text, '<body><video controls muted src="../assets/clip.mp4" playsinline></video></body>');
    assert.equal(ok(plan(html, 'video', { set: [{ name: 'poster', value: '../assets/still.png' }] })).text, '<body><video controls muted src="old.mp4" poster="../assets/still.png"></video></body>');
  });

  test('Crop sets the own style beside the other attributes; a Replace with a crop does both in one splice', () => {
    const html = '<body><img src="a.png" style="border: 0" alt="x"></body>';
    const style = { set: cropDeclarations({ x: 25, y: 75.555, aspect: 16 / 9 }), remove: [] };
    const cropped = ok(plan(html, 'img', { style }));
    assert.equal(cropped.text, '<body><img src="a.png" style="border: 0; object-fit: cover; object-position: 25% 75.56%; aspect-ratio: 1.7778" alt="x"></body>');
    assert.deepEqual(cropped.styleBefore?.map((decl) => decl.value), ['', '', '']);
    const both = ok(plan(html, 'img', { style, set: [{ name: 'src', value: 'assets/b.png' }] }));
    assert.equal(both.text, '<body><img src="assets/b.png" style="border: 0; object-fit: cover; object-position: 25% 75.56%; aspect-ratio: 1.7778" alt="x"></body>');
  });

  test('values are escaped, so a quote or a tag never leaves the attribute', () => {
    const result = ok(plan('<body><img src="a.png"></body>', 'img', { set: [{ name: 'src', value: 'x" onerror="alert(1)"><script>' }] }));
    assert.equal(result.text, '<body><img src="x&quot; onerror=&quot;alert(1)&quot;&gt;&lt;script&gt;"></body>');
  });

  test('refusals: a touched attribute written twice, a bad name, style through set, no change', () => {
    assert.equal(plan('<body><img src="a" src="b"></body>', 'img', { set: [{ name: 'src', value: 'c' }] }), 'unreadable');
    assert.equal(plan('<body><img src="a"></body>', 'img', { set: [{ name: 'on error', value: 'c' }] }), 'not-exact');
    assert.equal(plan('<body><img src="a"></body>', 'img', { set: [{ name: 'style', value: 'c' }] }), 'not-exact');
    assert.equal(plan('<body><img src="a"></body>', 'img', { set: [{ name: 'src', value: 'a' }] }), 'no-change');
    assert.equal(plan('<body><img src="a" style="object-fit: cover; object-position: 1% 2%"></body>', 'img', { style: { set: cropDeclarations({ x: 1, y: 2, aspect: null }), remove: [] } }), 'no-change');
  });
});

describe('verifyMediaTag (the re-scan)', () => {
  const html = '<body><img src="a.png" alt="x"><p>after</p></body>';
  const change: MediaTagChange = { set: [{ name: 'src', value: 'b.png' }], remove: [], bare: [], style: null };
  const tree = scanHtml(html);
  const index = tree.elements.findIndex((element) => element.tag === 'img');
  const good = ok(planMediaTag(tree, index, change));
  const forge = (replacement: string): MediaTagPlan => ({ ...good, text: html.slice(0, good.splice.from) + replacement + html.slice(good.splice.to), splice: { ...good.splice, replacement } });

  test('the plan reads back', () => {
    assert.equal(verifyMediaTag(tree, index, change, good), true);
  });

  test('refuses a tag that adds an attribute, opens an element, drops alt, or reads back another value', () => {
    assert.equal(verifyMediaTag(tree, index, change, forge('<img src="b.png" alt="x" onerror="x()">')), false);
    assert.equal(verifyMediaTag(tree, index, change, forge('<img src="b.png" alt="x"><script>x()</script>')), false);
    assert.equal(verifyMediaTag(tree, index, change, forge('<img src="b.png">')), false);
    assert.equal(verifyMediaTag(tree, index, change, forge('<img src="c.png" alt="x">')), false);
    assert.equal(verifyMediaTag(tree, index, change, forge("<img src='b.png' alt=\"x\">")), false);
    assert.equal(verifyMediaTag(tree, index, change, { ...good, text: `${good.text} ` }), false);
  });
});

describe('isCrop', () => {
  test('the focus point inside 0 to 100, a shape from 1:20 to 20:1 or none, nothing else', () => {
    assert.equal(isCrop({ x: 0, y: 100, aspect: null }), true);
    assert.equal(isCrop({ x: 50, y: 50, aspect: 1.5 }), true);
    for (const bad of [null, [], { x: -1, y: 0, aspect: null }, { x: 0, y: 101, aspect: null }, { x: Number.NaN, y: 0, aspect: null }, { x: 0, y: 0, aspect: 0 }, { x: 0, y: 0, aspect: 21 }, { x: 0, y: 0 }, { x: '1', y: 0, aspect: null }, { x: 0, y: 0, aspect: null, z: 1 }]) {
      assert.equal(isCrop(bad), false, JSON.stringify(bad));
    }
  });
});
