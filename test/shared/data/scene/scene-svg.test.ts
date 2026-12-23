// The string backend (documentation/specs/phase-4-data-technical.md AD-D2, §17 scene-svg row): hostile titles,
// labels and cells (`<script>`, `"><img onerror>`, `]]>`, bidi controls, a 1 MB string) come out escaped; the output
// never holds `<script`, an `on*=` attribute, `href`, `foreignObject`, `style` or `url(`; a primitive with a number
// that is not finite is dropped; only listed elements and attributes are written; and golden SVGs keep the drawing
// stable.
//
// Goldens live in test/shared/data/scene/golden/. After a deliberate change to the scene or the backend, rewrite them
// with DC_UPDATE_GOLDEN=1 node --test test/shared/data/scene/scene-svg.test.ts and read the diff before committing.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';

import { layoutPart } from '../../../../src/shared/data/scene/layout.ts';
import { chartPalette } from '../../../../src/shared/data/scene/palette.ts';
import { DATA_SVG_ATTRIBUTES, DATA_SVG_ELEMENTS, dataSvgElement, sceneToSvg } from '../../../../src/shared/data/scene/scene-svg.ts';
import type { Scene } from '../../../../src/shared/data/scene/types.ts';
import { barInput, donutInput, HOST_THEMES, lineInput, numberInput, tableInput } from './fixtures.ts';

const GOLDEN_DIR = path.join(import.meta.dirname, 'golden');
const UPDATE = process.env.DC_UPDATE_GOLDEN === '1';
const LIGHT = chartPalette({ host: HOST_THEMES.light, scheme: 'light' });
const DARK = chartPalette({ host: HOST_THEMES.dark, scheme: 'dark' });
const at = (width: number, height: number) => ({ width, height, locale: 'en-US', timeZone: 'UTC' });
const pretty = (svg: string): string => `${svg.replace(/></g, '>\n<')}\n`;

const golden = (name: string, svg: string): void => {
  const file = path.join(GOLDEN_DIR, `${name}.svg`);
  if (UPDATE) {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    writeFileSync(file, pretty(svg));
    return;
  }
  assert.ok(existsSync(file), `golden ${name}.svg is missing: run with DC_UPDATE_GOLDEN=1 once and commit it`);
  assert.equal(pretty(svg), readFileSync(file, 'utf8'), `${name}.svg changed`);
};

const BIDI = String.fromCodePoint(0x202e, 0x2066);
const HOSTILE = [
  '<script>alert(1)</script>',
  '"><img src=x onerror=alert(1)>',
  ']]><![CDATA[',
  `abc${BIDI}def`,
  "' onload='x",
  'url(javascript:alert(1))',
  '<foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject>',
  '<a href="javascript:x">x</a>',
  '<style>*{}</style>',
];
const MEGA = 'x'.repeat(1_000_000);

const hostileScenes = (): Scene[] => {
  const scenes: Scene[] = [];
  for (const h of [...HOSTILE, MEGA]) {
    scenes.push(layoutPart(barInput({ title: h, summary: h, x: { label: h, format: { type: 'text' }, values: [h, 'b', h] }, series: [{ name: h, values: [1, 2, 3] }, { name: 'b', values: [3, 2, 1] }], y: { label: h, format: { type: 'money', currency: h, unit: h } } }), { ...at(480, 260), withTitle: true }));
    scenes.push(layoutPart(tableInput({ title: h, columns: [{ name: h, label: h, format: { type: 'text' } }], rows: [{ id: h, cells: [h] }] }), at(400, 200)));
    scenes.push(layoutPart(donutInput({ title: h, slices: [{ label: h, value: 3 }, { label: 'b', value: 2 }] }), at(480, 240)));
    scenes.push(layoutPart(numberInput({ title: h, compare: { value: 3, label: h, goodWhen: 'up' }, target: { value: 4, label: h } }), at(300, 180)));
  }
  return scenes;
};

describe('hostile text', () => {
  test('is escaped: no markup, no handler, no link, no style, no url()', () => {
    for (const scene of hostileScenes()) {
      for (const palette of [LIGHT, DARK]) {
        const svg = sceneToSvg(scene, palette, { background: true });
        assert.doesNotMatch(svg, /<script/i);
        assert.doesNotMatch(svg, /<img|<a\s|<style|<foreignObject|<!\[CDATA\[|\]\]>/i);
        // Every tag is a listed name with listed, double-quoted attributes whose values hold no quote or angle
        // bracket; paints are hex. Text can mention "onerror=" or "url(", escaped, but never as markup.
        for (const [tag] of svg.matchAll(/<[^>]*>/g)) {
          if (tag.startsWith('</')) continue;
          assert.match(tag, /^<[a-z]+(\s[a-z0-9-]+="[^"<>]*")*\/?>$/i, `tag ${tag.slice(0, 80)}`);
          for (const m of tag.matchAll(/\s([a-z0-9-]+)="([^"]*)"/gi)) {
            assert.doesNotMatch(m[1] ?? '', /^on|href|style/i);
            if (m[1] === 'fill' || m[1] === 'stroke') assert.match(m[2] ?? '', /^(#[0-9a-f]{6}|none)$/);
          }
        }
        assert.ok(!svg.includes(String.fromCodePoint(0x202e)) && !svg.includes(String.fromCodePoint(0x2066)), 'a bidi control reached the output');
        assert.ok(svg.length < 200_000, 'a 1 MB string is cut before drawing');
        // Every element is one we write.
        for (const m of svg.matchAll(/<([a-zA-Z][\w-]*)/g)) assert.ok((DATA_SVG_ELEMENTS as readonly string[]).includes(m[1] ?? ''), `element ${m[1]}`);
        for (const m of svg.matchAll(/\s([a-zA-Z][\w:-]*)="/g)) assert.ok((DATA_SVG_ATTRIBUTES as readonly string[]).includes(m[1] ?? ''), `attribute ${m[1]}`);
      }
    }
  });

  test('text stays intact once unescaped', () => {
    const scene = layoutPart(barInput({ title: '<b>"Q&A"</b>' }), { ...at(480, 260), withTitle: true });
    const svg = sceneToSvg(scene, LIGHT);
    assert.ok(svg.includes('&lt;b&gt;&quot;Q&amp;A&quot;&lt;/b&gt;'));
  });
});

describe('the closed writer', () => {
  test('throws on an element or attribute not on the lists (a programming error)', () => {
    assert.throws(() => dataSvgElement('script' as never, []));
    assert.throws(() => dataSvgElement('rect', [['onclick' as never, 'x']]));
    assert.throws(() => dataSvgElement('rect', [['href' as never, 'x']]));
  });

  test('a primitive with a number that is not finite is dropped whole', () => {
    const scene: Scene = {
      ...layoutPart(barInput(), at(300, 200)),
      items: [
        { t: 'rect', x: NaN, y: 0, w: 10, h: 10, fill: { slot: 'series-1' } },
        { t: 'line', x1: 0, y1: Infinity, x2: 1, y2: 1, stroke: { slot: 'grid' }, width: 1 },
        { t: 'circle', cx: 1, cy: 1, r: NaN, fill: { slot: 'series-2' } },
        { t: 'path', d: [['M', 0, 0], ['L', NaN, 3]], stroke: { slot: 'series-3' } },
        { t: 'text', x: 1, y: -Infinity, text: 'gone', full: 'gone', cut: false, size: 11, weight: 400, anchor: 'start', fill: { slot: 'text' }, w: 10 },
        { t: 'rect', x: 1, y: 2, w: 3, h: 4, fill: { slot: 'series-1' } },
      ],
    };
    const svg = sceneToSvg(scene, LIGHT);
    assert.equal(svg.match(/<rect/g)?.length, 1);
    assert.doesNotMatch(svg, /<line|<circle|<path|gone|NaN|Infinity/);
  });

  test('colours are the palette values for the slots; an unknown slot is grey', () => {
    const scene: Scene = { ...layoutPart(barInput(), at(300, 200)), items: [{ t: 'rect', x: 0, y: 0, w: 1, h: 1, fill: { slot: 'series-2' } }, { t: 'rect', x: 0, y: 0, w: 1, h: 1, fill: { slot: 'red;x' as never } }] };
    const svg = sceneToSvg(scene, LIGHT);
    assert.ok(svg.includes(`fill="${LIGHT.series[1]}"`));
    assert.ok(svg.includes('fill="#808080"'));
  });

  test('a theme switch changes colours only: the markup is otherwise the same', () => {
    const scene = layoutPart(lineInput(), at(500, 260));
    const strip = (svg: string): string => svg.replace(/#[0-9a-f]{6}/g, '#');
    assert.equal(strip(sceneToSvg(scene, LIGHT)), strip(sceneToSvg(scene, DARK)));
  });

  test('the title and description are the accessible name', () => {
    const svg = sceneToSvg(layoutPart(barInput(), at(400, 240)), LIGHT);
    assert.ok(svg.includes('role="img"'));
    assert.ok(svg.includes('aria-label="Revenue by month. Revenue rose in spring."'));
    assert.ok(svg.includes('<title>Revenue by month. Revenue rose in spring.</title><desc>Bar chart, 6 points, 1 series.</desc>'));
  });
});

describe('golden drawings', () => {
  const cases: [string, () => Scene][] = [
    ['bar', () => layoutPart(barInput(), { ...at(480, 260), withTitle: true })],
    ['bar-horizontal-stacked', () => layoutPart(barInput({ horizontal: true, stacked: true, series: [{ name: 'EU', values: [1, 2, 3, 4, 5, 6] }, { name: 'US', values: [2, 1, 2, 1, 2, 1] }] }), at(400, 300))],
    ['line-dates', () => layoutPart(lineInput(), at(640, 280))],
    ['area-stacked', () => layoutPart(lineInput({ chart: 'area', stacked: true }), at(400, 240))],
    ['combo', () => layoutPart(barInput({ chart: 'combo', series: [{ name: 'Revenue', values: [1, 2, 3, 4, 5, 6], as: 'bar' }, { name: 'Margin', values: [0.1, 0.2, 0.15, 0.3, 0.25, 0.2], as: 'line', axis: 'right' }], y2: { label: 'Margin', format: { type: 'percent' } } }), at(560, 280))],
    ['number', () => layoutPart(numberInput(), at(300, 180))],
    ['donut', () => layoutPart(donutInput(), at(480, 240))],
    ['table', () => layoutPart(tableInput(), at(400, 200))],
  ];
  for (const [name, make] of cases) {
    test(name, () => {
      golden(`${name}-light`, sceneToSvg(make(), LIGHT, { background: true }));
      golden(`${name}-dark`, sceneToSvg(make(), DARK, { background: true }));
    });
  }
});
