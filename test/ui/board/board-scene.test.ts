import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import { BOARD_FACES } from '../../../src/shared/board/fonts/faces.ts';
import { lookFor, BOARD_COLOURS, BOARD_PALETTES } from '../../../src/shared/board/scene/look.ts';
import type { BoardItem, BoardPage } from '../../../src/shared/board/schema.ts';
import { palettesFor } from '../../../src/ui/whiteboard/chrome/palettes.ts';
import { createBoardScene, groupScene, placedItem } from '../../../src/ui/whiteboard/render/board-scene.ts';
import type { ItemScene, SceneContext } from '../../../src/ui/whiteboard/render/scene-port.ts';
import { demoPage, hostilePage, HOSTILE_TEXT } from './fixtures.ts';

const contextFor = (scene: Map<string, ItemScene>, theme: 'light' | 'dark' = 'light'): SceneContext => ({
  look: lookFor(theme),
  frameOf: (id) => scene.get(id)?.frame,
  has: () => true,
});

const buildPage = (page: BoardPage, theme: 'light' | 'dark' = 'light'): Map<string, ItemScene> => {
  const port = createBoardScene();
  const placed = port.place(page);
  const out = new Map<string, ItemScene>();
  const ctx = contextFor(out, theme);
  for (const item of page.items) {
    if (item.type === 'connector' || item.type === 'group') continue;
    const built = port.build(item, placed.get(item.id), ctx);
    if (built) out.set(item.id, built);
  }
  for (const item of page.items) {
    if (item.type !== 'connector') continue;
    const built = port.build(item, placed.get(item.id), ctx);
    if (built) out.set(item.id, built);
  }
  return out;
};

describe('the board scene behind the canvas (WB AD-2)', () => {
  test('the demo page builds every item it can draw, with the geometry the view needs', () => {
    const built = buildPage(demoPage());
    const sticky = built.get('st_1');
    assert.ok(sticky);
    assert.deepEqual(sticky.hit, { kind: 'box' });
    assert.equal(sticky.parent, 'sec_ideas');
    assert.ok(sticky.prims.some((p) => p.kind === 'text'));
    assert.equal(built.get('sh_ell')?.hit.kind, 'ellipse');
    assert.equal(built.get('sh_dia')?.hit.kind, 'diamond');
    assert.equal(built.get('st_4')?.locked, true);
    assert.equal(built.get('st_5')?.frame.rotation, -8);
    const section = built.get('sec_ideas');
    assert.equal(section?.hit.kind, 'section');
    const connector = built.get('cn_2');
    assert.equal(connector?.hit.kind, 'line');
    assert.deepEqual([...(connector?.ends ?? [])].sort(), ['sh_ell', 'sh_rect']);
  });

  test('an item the file gives no position or size is placed, and the box it is drawn in is the placed one', () => {
    const page: BoardPage = { id: 'p', title: 'p', items: [{ id: 'a', type: 'sticky', text: 'No position' } as BoardItem] };
    const port = createBoardScene();
    const placed = port.place(page);
    const box = placed.get('a');
    assert.ok(box);
    assert.ok(box.w > 0 && box.h > 0);
    const built = port.build(page.items[0] as BoardItem, box, contextFor(new Map()));
    assert.ok(built);
    assert.equal(built.frame.x, box.x);
    assert.equal(built.frame.y, box.y);
  });

  test('placement keeps what the item has (a stored position and size are not replaced)', () => {
    const item = { id: 'a', type: 'sticky', x: 10, y: 20, w: 300, h: 0 } as BoardItem;
    const next = placedItem(item, { x: 0, y: 0, w: 200, h: 200 });
    assert.equal(next.x, 10);
    assert.equal(next.y, 20);
    assert.equal(next.w, 300);
    assert.equal(next.h, 200);
    assert.equal(placedItem(item, undefined), item);
  });

  test('a line to a mind map ends at the edge of the drawn map, not at the box its file holds', () => {
    const map = { id: 'm', type: 'mindmap', x: 0, y: 0, layout: 'right', root: { id: 'r', text: 'Main', children: [{ id: 'c1', text: 'Child one' }, { id: 'c2', text: 'Child two' }] } };
    const items = [map, { id: 'n', type: 'sticky', x: 1_500, y: 0, w: 200, h: 200, text: 'n' }, { id: 'line', type: 'connector', route: 'straight', from: { item: 'n', side: 'left' }, to: { item: 'm', side: 'right' }, heads: { end: 'none' } }] as unknown as BoardItem[];
    const built = buildPage({ id: 'p', title: 'p', items });
    const frame = built.get('m')?.frame;
    const line = built.get('line');
    assert.ok(frame !== undefined && line !== undefined && line.hit.kind === 'line');
    const leftmost = Math.min(...line.hit.points.map((point) => point.x));
    assert.ok(Math.abs(leftmost - (frame.x + frame.w)) < 12, `the line ends at ${leftmost}, the map ends at ${frame.x + frame.w}`);
  });

  test('a group draws nothing and is hit by nothing; its frame is the box around its members', () => {
    const built = buildPage(demoPage());
    const members = [built.get('st_1'), built.get('st_2')].filter((s): s is ItemScene => s !== undefined);
    const group = groupScene({ id: 'g', type: 'group' } as BoardItem, members);
    assert.ok(group);
    assert.deepEqual(group.prims, []);
    assert.equal(group.hit.kind, 'none');
    assert.equal(group.aabb.x, Math.min(...members.map((m) => m.aabb.x)));
    assert.equal(groupScene({ id: 'g', type: 'group' } as BoardItem, []), null);
  });

  test('hostile text stays a text primitive: the string is carried as data and nothing else is made', () => {
    const built = buildPage(hostilePage());
    const sticky = built.get('__proto__');
    assert.ok(sticky);
    const texts = sticky.prims.filter((p) => p.kind === 'text');
    assert.ok(texts.length > 0);
    const spoken = texts.flatMap((p) => (p.kind === 'text' ? p.layout.lines.flatMap((l) => l.spans.map((s) => s.text)) : [])).join('');
    assert.ok(spoken.includes('<img'));
    assert.ok(HOSTILE_TEXT.length > 0);
    // Every primitive is one of the known drawing kinds.
    for (const s of built.values()) for (const p of s.prims) assert.ok(['rect', 'ellipse', 'path', 'text', 'image', 'video-poster', 'placeholder', 'group-clip'].includes(p.kind));
  });

  test('the scheme changes the colours drawn and nothing else', () => {
    const light = buildPage(demoPage(), 'light').get('st_1');
    const dark = buildPage(demoPage(), 'dark').get('st_1');
    assert.ok(light && dark);
    assert.notDeepEqual(light.prims, dark.prims);
    assert.deepEqual(light.frame, dark.frame);
    assert.deepEqual(light.aabb, dark.aabb);
  });

  test('layouts are cached by what they depend on: a second build of the same text lays out nothing again', () => {
    const port = createBoardScene();
    const page = demoPage();
    const placed = port.place(page);
    const ctx = contextFor(new Map());
    const sticky = page.items.find((i) => i.id === 'st_1') as BoardItem;
    port.build(sticky, placed.get('st_1'), ctx);
    const held = port.cacheSize();
    assert.ok(held > 0);
    port.build({ ...sticky, x: 900 }, placed.get('st_1'), ctx);
    assert.equal(port.cacheSize(), held);
  });
});

describe('the colour picker lists exactly the guide colours (requirement spec "Colour palette")', () => {
  for (const scheme of ['light', 'dark'] as const) {
    test(`${scheme}: the same names in the same order, drawn in the look's own colours`, () => {
      const palettes = palettesFor(scheme);
      assert.deepEqual(palettes.block.map((s) => s.name), [...BOARD_COLOURS.block]);
      assert.deepEqual(palettes.ink.map((s) => s.name), [...BOARD_COLOURS.ink]);
      for (const swatch of palettes.block) assert.equal(swatch.css, BOARD_PALETTES[scheme].block[swatch.name as keyof typeof BOARD_PALETTES.light.block].fill);
      for (const swatch of palettes.ink) assert.equal(swatch.css, BOARD_PALETTES[scheme].ink[swatch.name as keyof typeof BOARD_PALETTES.light.ink]);
      for (const swatch of [...palettes.block, ...palettes.ink]) assert.match(swatch.label, /^[A-Z][a-z]+$/);
    });
  }

  test('a theme switch changes the swatch colours the picker shows', () => {
    assert.notDeepEqual(palettesFor('light').block.map((s) => s.css), palettesFor('dark').block.map((s) => s.css));
  });
});

describe('the bundled faces reach the canvas', () => {
  test('styles/whiteboard-fonts.css has one @font-face per face in faces.ts, with the same family, weight, style and file', () => {
    const css = readFileSync(new URL('../../../src/ui/styles/whiteboard-fonts.css', import.meta.url), 'utf8');
    const rules = css.split('@font-face').slice(1);
    assert.equal(rules.length, BOARD_FACES.length);
    for (const face of BOARD_FACES) {
      const rule = rules.find((r) => r.includes(`url("fonts/${face.file}")`));
      assert.ok(rule, `a rule for ${face.file}`);
      assert.ok(rule.includes(`font-family: "${face.family}"`));
      assert.ok(rule.includes(`font-weight: ${face.weight}`));
      assert.ok(rule.includes(`font-style: ${face.italic ? 'italic' : 'normal'}`));
    }
  });
});
