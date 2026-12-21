// style-edit (documentation/specs/phase-4-library-and-canvas-technical.md AD-H2, §J.2 T2; §Q row
// `style-edit`): only the element's `style` attribute changes, quotes and `&` are escaped, the
// result is re-scanned and must read back as the plan, and the page's preview and report helpers.
// Mutation named in §Q: skip the re-scan (the "re-scan refuses" rows go red).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { InspectReport } from '../../src/shared/bridge-protocol.ts';
import { INSPECT_COMPUTED_MAX } from '../../src/shared/limits.ts';
import { scanHtml } from '../../src/shared/source-edit.ts';
import { cleanInspectReport, escapeAttribute, INSPECT_PROPS, isSystemStylesheet, planStyleAttr, previewDeclsOf, verifyStyleSplice, type StyleChange, type StylePlan } from '../../src/shared/style-edit.ts';

/** Plan a change on the first element with this tag. */
const plan = (html: string, tag: string, change: Partial<StyleChange>, baseDir = ''): ReturnType<typeof planStyleAttr> => {
  const tree = scanHtml(html);
  const index = tree.elements.findIndex((element) => element.tag === tag);
  return planStyleAttr(tree, index, { set: change.set ?? [], remove: change.remove ?? [] }, baseDir);
};

const written = (result: ReturnType<typeof planStyleAttr>): string => {
  assert.equal(typeof result, 'object', String(result));
  return (result as StylePlan).text;
};

describe('planStyleAttr: only the style attribute changes', () => {
  test('an element without a style gets one after its last attribute; every other byte stays', () => {
    const html = '﻿<!doctype html>\r\n<body>\r\n  <p class=\'a\'  data-x=1>Hi</p>\r\n</body>\r\n';
    const result = plan(html, 'p', { set: [{ prop: 'color', value: 'red' }] });
    assert.equal(written(result), '﻿<!doctype html>\r\n<body>\r\n  <p class=\'a\'  data-x=1 style="color: red">Hi</p>\r\n</body>\r\n');
  });

  test('a self-closing void element keeps its slash; an unquoted value ending in a slash keeps it', () => {
    assert.equal(written(plan('<img src="a.png" />', 'img', { set: [{ prop: 'opacity', value: '0.5' }] })), '<img src="a.png" style="opacity: 0.5" />');
    assert.equal(written(plan('<img src=a.png/>', 'img', { set: [{ prop: 'opacity', value: '0.5' }] })), '<img src=a.png/ style="opacity: 0.5">');
    assert.equal(written(plan('<hr>', 'hr', { set: [{ prop: 'opacity', value: '0.5' }] })), '<hr style="opacity: 0.5">');
  });

  test('an existing style: untouched declarations kept as written, a set property replaces every copy and goes last', () => {
    const html = '<p id="x" style="margin:0;color:blue;COLOR: green;--Gap:4px">Hi</p>';
    assert.equal(written(plan(html, 'p', { set: [{ prop: 'color', value: 'red' }] })), '<p id="x" style="margin: 0; --Gap: 4px; color: red">Hi</p>');
    assert.equal(written(plan(html, 'p', { remove: ['color'] })), '<p id="x" style="margin: 0; --Gap: 4px">Hi</p>');
    assert.equal(written(plan(html, 'p', { set: [{ prop: '--Gap', value: '8px' }] })), '<p id="x" style="margin: 0; color: blue; COLOR: green; --Gap: 8px">Hi</p>');
  });

  test('removing the last declaration removes the attribute and the space before it', () => {
    assert.equal(written(plan('<p  style="color:red" class="a">Hi</p>', 'p', { remove: ['color'] })), '<p class="a">Hi</p>');
    assert.equal(written(plan('<p style=color:red>Hi</p>', 'p', { remove: ['color'] })), '<p>Hi</p>');
  });

  test('the "before" values name what each property had', () => {
    const result = plan('<p style="color: blue">Hi</p>', 'p', { set: [{ prop: 'color', value: 'red' }, { prop: 'margin', value: '0' }] });
    assert.deepEqual((result as StylePlan).before, [{ prop: 'color', value: 'blue' }, { prop: 'margin', value: '' }]);
  });

  test('quotes, & and angle brackets are escaped and read back (T2)', () => {
    const html = `<p style='background: url("a;b.png") & x'>Hi</p>`;
    const result = written(plan(html, 'p', { set: [{ prop: 'font-family', value: '"Inter", sans-serif' }] }));
    assert.equal(result, '<p style="background: url(&quot;a;b.png&quot;) &amp; x; font-family: &quot;Inter&quot;, sans-serif">Hi</p>');
    assert.equal(escapeAttribute('a<b>"c"&'), 'a&lt;b&gt;&quot;c&quot;&amp;');
  });

  test('entities in an existing style decode before they are read', () => {
    assert.equal(written(plan('<p style="font-family: &quot;A&quot;">x</p>', 'p', { set: [{ prop: 'color', value: 'red' }] })), '<p style="font-family: &quot;A&quot;; color: red">x</p>');
  });

  test('refusals: unreadable, duplicate style attributes, no change, unsafe values', () => {
    assert.equal(plan('<p style="color: red /* x */">x</p>', 'p', { set: [{ prop: 'color', value: 'blue' }] }), 'unreadable');
    assert.equal(plan('<p style="color: &bogus;">x</p>', 'p', { set: [{ prop: 'color', value: 'blue' }] }), 'unreadable');
    assert.equal(plan('<p style="color: red" style="margin: 0">x</p>', 'p', { set: [{ prop: 'color', value: 'blue' }] }), 'unreadable');
    assert.equal(plan('<p style="color: red">x</p>', 'p', { set: [{ prop: 'color', value: 'red' }] }), 'no-change');
    assert.equal(plan('<p>x</p>', 'p', { remove: ['color'] }), 'no-change');
    assert.equal(plan('<p>x</p>', 'p', { set: [{ prop: 'color', value: 'red;}' }] }), 'not-exact');
    assert.equal(plan('<p>x</p>', 'p', { set: [{ prop: 'behavior', value: 'x' }] }), 'not-exact');
    assert.equal(plan('<p>x</p>', 'p', { set: [{ prop: 'background', value: 'url(../a.png)' }] }, ''), 'not-exact');
    assert.equal(typeof plan('<p>x</p>', 'p', { set: [{ prop: 'background', value: 'url(../a.png)' }] }, 'screens'), 'object');
    assert.equal(plan('<p>x</p>', 'p', { set: [{ prop: '--x', value: 'a'.repeat(1990) }, ...Array.from({ length: 12 }, (_, at) => ({ prop: `--y${at}`, value: 'b'.repeat(1990) }))] }), 'too-long');
  });
});

describe('verifyStyleSplice: the re-scan must read back as the plan', () => {
  const html = '<div><p class="a">Hi</p><p>There</p></div>';
  const good = (): StylePlan => {
    const result = plan(html, 'p', { set: [{ prop: 'color', value: 'red' }] });
    assert.equal(typeof result, 'object');
    return result as StylePlan;
  };
  const tree = scanHtml(html);
  const index = tree.elements.findIndex((element) => element.tag === 'p');

  test('the planned splice passes', () => {
    assert.equal(verifyStyleSplice(tree, index, good()), true);
  });

  test('a replacement that opens a new element is refused', () => {
    const forged = good();
    const replacement = 'style="color: red"><b';
    const { from, to } = forged.splice;
    const text = html.slice(0, from) + replacement + html.slice(to);
    assert.equal(verifyStyleSplice(tree, index, { ...forged, text, splice: { from, to, replacement } }), false);
  });

  test('a replacement that changes another attribute is refused', () => {
    const forged = good();
    const replacement = 'style="color: red" class="b"';
    const { from, to } = forged.splice;
    const text = html.slice(0, from) + replacement + html.slice(to);
    assert.equal(verifyStyleSplice(tree, index, { ...forged, text, splice: { from, to, replacement } }), false);
  });

  test('a style that reads back as something else is refused', () => {
    const forged = good();
    const replacement = 'style="color: blue"';
    const { from, to } = forged.splice;
    const text = html.slice(0, from) + replacement + html.slice(to);
    assert.equal(verifyStyleSplice(tree, index, { ...forged, text, splice: { from, to, replacement } }), false);
  });

  test('a byte changed outside the splice is refused', () => {
    const forged = good();
    assert.equal(verifyStyleSplice(tree, index, { ...forged, text: forged.text.replace('There', 'Where') }), false);
  });

  test('a splice outside the start tag is refused', () => {
    const forged = good();
    assert.equal(verifyStyleSplice(tree, index, { ...forged, splice: { from: 0, to: 0, replacement: '' } }), false);
  });
});

describe('the page side: preview and report', () => {
  test('previewDeclsOf passes safe values and names the first refused one', () => {
    assert.deepEqual(previewDeclsOf([{ prop: 'color', value: 'red' }]), { ok: true, decls: [{ prop: 'color', value: 'red' }] });
    assert.deepEqual(previewDeclsOf([{ prop: 'color', value: 'red' }, { prop: 'background', value: 'url(https://x.example/t.png)' }]), { ok: false, prop: 'background', problem: "can't load files from the internet" });
    assert.deepEqual(previewDeclsOf([{ prop: '-moz-binding', value: 'none' }]), { ok: false, prop: '-moz-binding', problem: "isn't a property Design Chamber can write" });
    assert.equal(previewDeclsOf(Array.from({ length: 51 }, () => ({ prop: 'color', value: 'red' }))).ok, false);
  });

  test('INSPECT_PROPS fits the report cap and has no duplicates', () => {
    assert.ok(INSPECT_PROPS.length <= INSPECT_COMPUTED_MAX);
    assert.equal(new Set(INSPECT_PROPS).size, INSPECT_PROPS.length);
  });

  test('cleanInspectReport: unknown properties dropped, controls stripped from shown text, odd sources nulled, the target kept as named', () => {
    const report: InspectReport = {
      target: { steps: [{ tag: 'div', nth: 0, of: 1, children: 4 }, { tag: 'p', nth: 1, of: 2, children: 3 }], id: 'a‮b', className: 'x', textHead: 'Hi​' },
      computed: [['color', 'red‮'], ['color', 'blue'], ['--secret', 'x'], ['cursor', 'pointer']],
      rules: [
        { selectorText: 'p‮', declarations: 'color: red', src: 'css/site.css', matches: 3 },
        { selectorText: 'p', declarations: 'color: red', src: '../../etc/x.css', matches: 1 },
        { selectorText: 'p', declarations: 'color: red', src: '/abs.css', matches: 1 },
        { selectorText: 'p', declarations: 'color: red', src: 'a.js', matches: 1 },
      ],
      ownStyle: 'color: red\u0007',
      layout: { parentDisplay: 'flex', position: 'static' },
      media: null,
    };
    const clean = cleanInspectReport(report);
    assert.deepEqual(clean.computed, [['color', 'red']]);
    assert.deepEqual(clean.rules.map((rule) => [rule.selectorText, rule.src]), [['p', 'css/site.css'], ['p', null], ['p', null], ['p', null]]);
    assert.deepEqual(clean.target, report.target, 'the service matches the target as the frame named it');
  });

  test('isSystemStylesheet: system/ in any spelling, and anything that climbs out', () => {
    for (const file of ['system/tokens.css', 'System/base.css', 'SYSTEM\\base.css', './system/a.css', 'css/../system/a.css', '/system/a.css', '../x.css']) assert.equal(isSystemStylesheet(file), true, file);
    for (const file of ['css/site.css', 'systems/a.css', 'my-system/a.css', 'tokens.css']) assert.equal(isSystemStylesheet(file), false, file);
  });
});
