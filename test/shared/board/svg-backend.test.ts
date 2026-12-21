// The SVG backend (documentation/specs/phase-4-whiteboard-technical.md AD-2, §12, §19.1 svg-backend row): golden SVG
// for every shape and for laid-out text, the hostile fixture (agent text, ids, colours, links, titles with bidi
// controls) never escaping into markup, the fixed element and attribute lists, and only data: URLs for fonts and
// pictures.
//
// Goldens live in test/shared/board/golden/. After a deliberate change to the scene or the backend, rewrite them with
// DC_UPDATE_GOLDEN=1 node --test test/shared/board/svg-backend.test.ts, then read the diff before committing.
//
// Text fallbacks shown by the goldens (AD-2, Risk R-5): CJK and emoji are laid out at 1 em and Arabic at 0.6 em a
// character because no bundled face covers them; in a browser they draw with a system font, so their real width can
// differ slightly from the layout. RTL paragraphs anchor each span at its right end with direction="rtl".

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';

import { DEFAULT_FILES_DIR } from '../../../scripts/gen-board-metrics.mjs';
import { BOARD_FACES } from '../../../src/shared/board/fonts/faces.ts';
import { buildItem, buildScene, type SceneLook } from '../../../src/shared/board/scene/build.ts';
import { SHAPE_KINDS } from '../../../src/shared/board/scene/shapes.ts';
import { SVG_ATTRIBUTES, SVG_ELEMENTS, FALLBACK_PAINT, sceneToSvg, svgElement, svgNumber, svgPaint, xmlAttr, xmlText } from '../../../src/shared/board/scene/svg-backend.ts';
import type { BoardItem } from '../../../src/shared/board/schema.ts';
import { TEST_LOOK, boardOf } from './scene-fixtures.ts';

const GOLDEN_DIR = path.join(import.meta.dirname, 'golden');
const UPDATE = process.env.DC_UPDATE_GOLDEN === '1';
const NO_ASSETS = new Map<string, string>();
const item = (fields: Record<string, unknown>): BoardItem => fields as BoardItem;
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

const svgOf = (items: BoardItem[], options: Parameters<typeof sceneToSvg>[3] = {}, look: SceneLook = TEST_LOOK, assets: ReadonlyMap<string, string> = NO_ASSETS, fonts: ReadonlyMap<string, string> = new Map()): string =>
  sceneToSvg(buildScene(boardOf(items), 'pg_1', null, look), assets, fonts, options);

// ---- a strict reader for what the writer may produce ----

const ELEMENTS: ReadonlySet<string> = new Set(SVG_ELEMENTS);
const ATTRIBUTES: ReadonlySet<string> = new Set(SVG_ATTRIBUTES);
const TAG = /<(\/?)([A-Za-z][\w:-]*)((?:\s+[A-Za-z_:][\w:.-]*="[^"<>]*")*)\s*(\/?)>/y;
const ATTR = /\s+([A-Za-z_:][\w:.-]*)="([^"<>]*)"/g;

/** Walks the SVG as XML: every tag well formed and nested, every element and attribute on the lists, no raw `<` or `>` in text. */
const audit = (svg: string): { elements: string[]; attributes: Map<string, string[]>; texts: string[] } => {
  const stack: string[] = [];
  const elements: string[] = [];
  const attributes = new Map<string, string[]>();
  const texts: string[] = [];
  let i = 0;
  while (i < svg.length) {
    if (svg[i] === '<') {
      TAG.lastIndex = i;
      const m = TAG.exec(svg);
      assert.ok(m !== null, `malformed markup at ${i}: ${svg.slice(i, i + 80)}`);
      const [, closing, name = '', attrs = '', selfClosing] = m;
      assert.ok(ELEMENTS.has(name), `element <${name}> is not on the list`);
      if (closing === '/') assert.equal(stack.pop(), name, `</${name}> closes the wrong element`);
      else {
        elements.push(name);
        for (const a of attrs.matchAll(ATTR)) {
          const [, key = '', value = ''] = a;
          assert.ok(ATTRIBUTES.has(key), `attribute ${key} on <${name}> is not on the list`);
          attributes.set(key, [...(attributes.get(key) ?? []), value]);
        }
        if (selfClosing !== '/') stack.push(name);
      }
      i = TAG.lastIndex;
    } else {
      const next = svg.indexOf('<', i);
      const text = svg.slice(i, next === -1 ? svg.length : next);
      assert.ok(!text.includes('>'), `a raw > in text: ${text.slice(0, 80)}`);
      texts.push(text);
      i = next === -1 ? svg.length : next;
    }
  }
  assert.deepEqual(stack, [], 'every element is closed');
  return { elements, attributes, texts };
};

const CONTROLS = /[\u0000-\u001f\u007f-\u009f؜‎‏‪-‮⁦-⁩]/;

describe('golden SVG', () => {
  test('every shape (fill, with its name inside)', () => {
    SHAPE_KINDS.forEach((kind) => {
      golden(`shape-${kind}`, svgOf([item({ id: `sh_${kind}`, type: 'shape', shape: kind, x: 0, y: 0, w: 200, h: 120, color: 'blue', text: kind })]));
    });
  });

  test('strokes by brush: pen, pressure brush, marker (flat ends), crayon and a highlighter under the rest', () => {
    const wave = (n: number, p: (i: number) => number): number[] => Array.from({ length: n }, (_, i) => [i * 8, Math.sin(i / 2) * 14 + 20, p(i)]).flat();
    const at = (id: string, y: number, extra: Record<string, unknown>): BoardItem => item({ id, type: 'stroke', x: 0, y, w: 160, h: 40, width: 8, color: 'blue', points: wave(21, () => 0.5), ...extra });
    golden(
      'strokes-brushes',
      svgOf([
        at('pen', 0, { brush: 'pen' }),
        at('brush', 50, { brush: 'brush', points: wave(21, (i) => 0.1 + i * 0.04) }),
        at('marker', 100, { brush: 'marker' }),
        at('crayon', 150, { brush: 'crayon', color: 'terracotta' }),
        at('light', 200, { brush: 'pen', color: 'ink' }),
        at('hl', 200, { brush: 'highlighter', color: 'yellow', width: 24 }),
      ]),
    );
  });

  test('shape fills and lines: outline, hollow, dashed and dotted', () => {
    golden(
      'shape-lines',
      svgOf([
        item({ id: 'a', type: 'shape', shape: 'rounded', x: 0, y: 0, fill: 'outline', line: { color: 'terracotta', weight: 2 } }),
        item({ id: 'b', type: 'shape', shape: 'ellipse', x: 200, y: 0, fill: 'hollow', line: { style: 'dashed', weight: 4 } }),
        item({ id: 'c', type: 'shape', shape: 'diamond', x: 400, y: 0, line: { style: 'dotted' }, rotation: 30 }),
      ]),
    );
  });

  test('text layout: a wrapped sticky, a fixed sticky that clips, a sticky that grew', () => {
    golden('text-sticky-wrap', svgOf([item({ id: 'st_1', type: 'sticky', x: 0, y: 0, text: 'Ship the pricing page before the March review', color: 'yellow' })]));
    golden('text-sticky-fixed', svgOf([item({ id: 'st_2', type: 'sticky', x: 0, y: 0, w: 120, h: 120, fit: 'fixed', text: 'This sticky is fixed, so its long text is cut at the bottom edge.' })]));
    golden('text-sticky-grow', svgOf([item({ id: 'st_3', type: 'sticky', x: 0, y: 0, w: 120, h: 120, text: 'grow '.repeat(40) })]));
  });

  test('text layout: rich runs, lists and a checklist, in the serif and hand faces', () => {
    golden(
      'text-rich',
      svgOf([
        item({
          id: 'tx_1',
          type: 'text',
          x: 0,
          y: 0,
          w: 320,
          width: 'fixed',
          font: 'serif',
          text: {
            blocks: [
              { type: 'p', runs: [{ t: 'Plain, ' }, { t: 'bold', b: true }, { t: ', ' }, { t: 'italic', i: true }, { t: ', ' }, { t: 'code', code: true }, { t: ', ' }, { t: 'struck', s: true }, { t: ' and a ' }, { t: 'link', link: 'https://example.com' }, { t: '.' }] },
              { type: 'li', runs: [{ t: 'A bullet' }] },
              { type: 'oli', indent: 1, runs: [{ t: 'A numbered child' }] },
              { type: 'check', checked: true, runs: [{ t: 'Done' }] },
              { type: 'check', runs: [{ t: 'To do' }] },
            ],
          },
        }),
        item({ id: 'tx_2', type: 'text', x: 0, y: 200, font: 'hand', size: 'xl', align: 'center', text: 'Sketchy\nheading' }),
      ]),
    );
  });

  test('text layout: right to left, CJK, emoji and Arabic fallbacks', () => {
    golden(
      'text-fallbacks',
      svgOf([
        item({ id: 'rtl', type: 'text', x: 0, y: 0, w: 300, width: 'fixed', text: { blocks: [{ type: 'p', runs: [{ t: 'שלום ' }, { t: 'עולם', b: true }, { t: ' 2025' }] }] } }),
        item({ id: 'rtl_sec', type: 'section', x: 400, y: 0, w: 300, h: 200, title: 'רעיונות טובים' }),
        item({ id: 'cjk', type: 'sticky', x: 0, y: 60, w: 160, h: 160, text: '日本語のテキスト、改行。テスト' }),
        item({ id: 'emoji', type: 'text', x: 0, y: 260, text: 'Team 👨‍👩‍👧 🇬🇧 👍🏽 done' }),
        item({ id: 'ar', type: 'text', x: 0, y: 300, text: 'مرحبا بالعالم' }),
      ]),
    );
  });

  test('sections, connectors with heads and labels, placeholders, a rotated sticky', () => {
    golden(
      'scene-mixed',
      svgOf(
        [
          item({ id: 'sec', type: 'section', x: 0, y: 0, w: 700, h: 400, title: 'Went well' }),
          item({ id: 'a', type: 'sticky', x: 40, y: 80, w: 160, h: 160, text: 'Start', in: 'sec' }),
          item({ id: 'b', type: 'shape', shape: 'rounded', x: 420, y: 120, w: 200, h: 100, text: 'Finish', in: 'sec' }),
          item({ id: 'c1', type: 'connector', from: { item: 'a' }, to: { item: 'b' }, label: 'then', heads: { start: 'circle', end: 'filled' } }),
          item({ id: 'c2', type: 'connector', from: { item: 'a', side: 'bottom' }, to: { item: 'b', side: 'bottom' }, route: 'elbow', heads: { end: 'arrow' }, line: { style: 'dashed' } }),
          item({ id: 'c3', type: 'connector', from: { x: 40, y: 380 }, to: { item: 'missing' }, route: 'curved', heads: { start: 'diamond', end: 'bar' } }),
          item({ id: 'u', type: 'hologram', x: 760, y: 0, w: 200, h: 120 }),
          item({ id: 'tb', type: 'table', x: 760, y: 160, w: 200, h: 120, rows: [] }),
          item({ id: 'r', type: 'sticky', x: 760, y: 320, w: 120, h: 120, text: 'Tilted', rotation: -8 }),
        ],
        { background: '#fbfaf7' },
      ),
    );
  });

  test('pictures from the assets map only: cropped, flipped, missing; a video poster with its play mark', () => {
    const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const assets = new Map([
      ['assets/a.png', PNG],
      ['assets/v.mp4', PNG],
    ]);
    golden(
      'pictures',
      svgOf(
        [
          item({ id: 'p1', type: 'image', x: 0, y: 0, w: 200, h: 150, src: 'assets/a.png', crop: { x: 0.25, y: 0, w: 0.5, h: 1 }, flipX: true }),
          item({ id: 'p2', type: 'image', x: 220, y: 0, w: 200, h: 150, src: 'assets/missing.png' }),
          item({ id: 'v1', type: 'video', x: 440, y: 0, w: 240, h: 135, src: 'assets/v.mp4' }),
        ],
        {},
        TEST_LOOK,
        assets,
      ),
    );
  });

  test('region and scale set the viewBox and the pixel size', () => {
    const svg = svgOf([item({ id: 'a', type: 'shape', x: 0, y: 0 })], { region: { x: -40, y: -20, w: 400, h: 300 }, scale: 0.5 });
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="200" height="150" viewBox="-40 -20 400 300">/);
  });
});

describe('the hostile fixture', () => {
  const HOSTILE = '"><script>alert(1)</script>';
  const evilLook: SceneLook = { ...TEST_LOOK, background: HOSTILE, link: 'red;background:url(x)', paint: () => HOSTILE, inkOn: () => 'url(javascript:alert(1))' };
  const items: BoardItem[] = [
    item({ id: HOSTILE, type: 'sticky', x: 0, y: 0, text: '</text><script>alert(1)</script>', color: 'red;background:url(x)' }),
    item({ id: 'lnk', type: 'text', x: 0, y: 300, text: { blocks: [{ type: 'p', runs: [{ t: 'click', link: 'javascript:alert(1)' }, { t: ' & <b>me</b> \u0000\u0007\u001b' }] }] } }),
    item({ id: 'sec', type: 'section', x: 400, y: 0, w: 300, h: 200, title: 'Invoice ‮fdp.exe‬ ⁦x⁩ ‏', color: '" onload="alert(1)' }),
    item({ id: 'unk', type: '<svg onload=alert(1)>', x: 0, y: 400 }),
    item({ id: 'img', type: 'image', x: 0, y: 600, src: 'javascript:alert(1)' }),
    item({ id: 'img2', type: 'image', x: 300, y: 600, src: 'assets/evil.svg' }),
    item({ id: 'img3', type: 'image', x: 600, y: 600, src: 'assets/quote.png' }),
    item({ id: 'em', type: 'emoji', x: 0, y: 800, char: '<img src=x onerror=alert(1)>' }),
    item({ id: 'cn', type: 'connector', from: { item: HOSTILE }, to: { x: 900, y: 900 }, label: ']]><script>alert(1)</script>', line: { color: '"><script>' } }),
    item({ id: 'dot', type: 'dot', x: 900, y: 0, initials: '<s>' }),
    item({ id: 'sh', type: 'shape', shape: '"><script>', x: 900, y: 200, text: '\ud800 lone surrogate \udfff', line: { style: '"><x' } }),
  ];
  const assets = new Map([
    ['assets/evil.svg', 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+'],
    ['assets/quote.png', 'data:image/png;base64,AAAA" onload="alert(1)'],
  ]);
  const fonts = new Map([
    ['sans-regular', 'data:font/woff2;base64,AAAA) format("woff2")} text{fill:url(http://evil.example/x)} @font-face{src:url(data:font/woff2;base64,AAAA'],
    ['sans-bold', 'https://evil.example/font.woff2'],
    ['__proto__', 'data:font/woff2;base64,AAAA'],
  ]);

  for (const [name, look] of [
    ['with the test look', TEST_LOOK],
    ['with a look that answers hostile colours', evilLook],
  ] as const) {
    test(`${name}: only listed elements and attributes, nothing executable, no control characters`, () => {
      const svg = svgOf(items, { background: HOSTILE }, look, assets, fonts);
      const { elements, attributes, texts } = audit(svg);
      assert.ok(elements.includes('text') && elements.includes('path'), 'the board was drawn');
      assert.doesNotMatch(svg, /<script/i);
      assert.doesNotMatch(svg, /\son[a-z]+\s*=/i, 'no event handler attribute');
      assert.doesNotMatch(svg, /javascript:/i);
      assert.doesNotMatch(svg, /url\(/i, 'no url( at all: the hostile fonts are refused and no clip-path is used');
      assert.doesNotMatch(svg, CONTROLS);
      assert.doesNotMatch(svg, /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/, 'no lone surrogate');
      for (const href of attributes.get('href') ?? []) assert.match(href, /^data:image\/(png|jpeg|webp|gif|avif);base64,[A-Za-z0-9+/]*={0,2}$/);
      for (const key of ['fill', 'stroke']) for (const value of attributes.get(key) ?? []) assert.match(value, /^(#[0-9a-f]{6}|none)$/, `${key}="${value}"`);
      assert.ok((attributes.get('data-id') ?? []).includes('&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;'), 'the hostile id is written escaped');
      const allText = texts.join('');
      assert.ok(allText.includes('&lt;/text&gt;&lt;script&gt;'), 'the sticky text is there, escaped');
      assert.ok(allText.includes('Unknown item: &lt;svg onload=alert(1)&gt;') || allText.includes('&lt;svg'), 'the unknown type label is escaped');
      assert.ok(allText.includes('fdp.exe'), 'the title survives without its override');
    });
  }

  test('a hostile look falls back to the fallback colour, never into markup', () => {
    assert.ok(svgOf(items, {}, evilLook).includes(`fill="${FALLBACK_PAINT}"`));
  });
});

describe('the writer', () => {
  test('the element and attribute lists are exactly these', () => {
    assert.deepEqual([...SVG_ELEMENTS], ['svg', 'style', 'g', 'rect', 'ellipse', 'path', 'text', 'image']);
    assert.deepEqual([...SVG_ATTRIBUTES], [
      'xmlns', 'width', 'height', 'viewBox', 'preserveAspectRatio', 'overflow', 'x', 'y', 'rx', 'ry', 'cx', 'cy', 'd', 'fill', 'fill-opacity', 'stroke',
      'stroke-opacity', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'transform', 'font-family', 'font-size', 'font-weight',
      'font-style', 'direction', 'text-anchor', 'href', 'data-id',
    ]);
  });

  test('an element or attribute off the list throws instead of being written', () => {
    const write = svgElement as unknown as (name: string, attrs: (readonly [string, string])[]) => string;
    assert.throws(() => write('script', []), /element script is not allowed/);
    assert.throws(() => write('foreignObject', []), /not allowed/);
    assert.throws(() => write('rect', [['onload', 'alert(1)']]), /attribute onload is not allowed/);
    assert.throws(() => write('rect', [['style', 'fill:red']]), /attribute style is not allowed/);
    assert.equal(write('rect', [['x', '"><a']]), '<rect x="&quot;&gt;&lt;a"/>');
  });

  test('escaping, numbers and paints', () => {
    assert.equal(xmlText(`a&b<c>d"e'f`), 'a&amp;b&lt;c&gt;d&quot;e&#39;f');
    assert.equal(xmlAttr('\u0000x\u001f‮y⁩￾\ud800'), 'xy');
    assert.equal(xmlText('😀 é'), '😀 é', 'surrogate pairs and accents stay');
    assert.equal(svgNumber(1e30), '1000000000');
    assert.equal(svgNumber(Number.NaN), '0');
    assert.equal(svgNumber(-0.001), '0');
    assert.equal(svgNumber(1.23456), '1.23');
    assert.equal(svgNumber(1e-7), '0');
    assert.deepEqual(svgPaint('#AABBCC'), { color: '#aabbcc', opacity: null });
    assert.deepEqual(svgPaint('#11223380'), { color: '#112233', opacity: 0.502 });
    for (const bad of ['red', '#abc', 'rgb(0,0,0)', '#12345g', ' #123456', 'url(#x)']) assert.deepEqual(svgPaint(bad), { color: FALLBACK_PAINT, opacity: null }, bad);
  });

  test('fonts: real faces embed as @font-face with data: URLs, only the faces the scene uses', async () => {
    const fonts = new Map<string, string>();
    for (const face of BOARD_FACES) fonts.set(face.id, `data:font/woff2;base64,${(await readFile(path.join(DEFAULT_FILES_DIR, ...face.file.split('/')))).toString('base64')}`);
    const svg = svgOf([item({ id: 't', type: 'text', x: 0, y: 0, font: 'serif', text: { blocks: [{ type: 'p', runs: [{ t: 'a' }, { t: 'b', b: true }] }] } })], {}, TEST_LOOK, NO_ASSETS, fonts);
    const faces = [...svg.matchAll(/@font-face\{font-family:&quot;([^&]+)&quot;;src:url\(data:font\/woff2;base64,[A-Za-z0-9+/=]+\) format\(&quot;woff2&quot;\);font-weight:(\d+)/g)].map((m) => `${m[1]} ${m[2]}`);
    assert.deepEqual(faces, ['DC Board Serif 700', 'DC Board Serif 400']);
    audit(svg);
    for (const m of svg.matchAll(/url\(/g)) assert.equal(svg.slice(m.index, m.index + 27), 'url(data:font/woff2;base64,');
  });

  test('deterministic output', () => {
    const items = [item({ id: 'a', type: 'sticky', x: 0, y: 0, text: 'Same in, same out' }), item({ id: 'c', type: 'connector', from: { item: 'a' }, to: { x: 400, y: 0 } })];
    const first = svgOf(items);
    for (let i = 0; i < 10; i += 1) assert.equal(svgOf(items), first);
    assert.equal(buildItem(items[0] as BoardItem, { look: TEST_LOOK, frameOf: () => undefined })?.id, 'a');
  });
});

test('an SVG picture and a served address are drawn only when the caller asks, and only the exact address', () => {
  const scene = buildScene(boardOf([item({ id: 'a', type: 'image', x: 0, y: 0, w: 10, h: 10, src: 'assets/a.svg' })]), 'pg_1', null, TEST_LOOK);
  const at = (href: string, options: Parameters<typeof sceneToSvg>[3] = {}): string => sceneToSvg(scene, new Map([['assets/a.svg', href]]), new Map(), options);
  const picture = 'data:image/svg+xml;base64,PHN2Zy8+';
  assert.doesNotMatch(at(picture), /<image/);
  assert.match(at(picture, { svgPictures: true }), /<image/);
  assert.doesNotMatch(at('data:image/svg+xml,<svg onload="alert(1)"/>', { svgPictures: true }), /<image/);
  const served = new Set(['https://design.invalid/board/1']);
  assert.match(at('https://design.invalid/board/1', { served }), /<image/);
  for (const other of ['https://design.invalid/board/2', 'https://evil.example/x.png', 'https://design.invalid/board/1"onload="alert(1)']) assert.doesNotMatch(at(other, { served }), /<image/, other);
  assert.doesNotMatch(at('https://design.invalid/board/1'), /<image/);
});
