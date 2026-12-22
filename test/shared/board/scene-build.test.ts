// The scene builder (documentation/specs/phase-4-whiteboard-technical.md AD-2, AD-13, AD-17): a placed board page as
// primitives in z-order, per-item nodes, culling by region, connector ends, text fit and clip, placeholders.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { SHAPE_FIT_MEMO_CHARS_MAX, SHAPE_TEXT_LAYOUTS_MAX, shapeFitMemoSize, buildItem, buildScene, frameOf, itemTextBox, rotatedBounds, spanDecorations, type ItemContext, type SceneItem, type ScenePrim } from '../../../src/shared/board/scene/build.ts';
import { SHAPE_KINDS, commandsBounds, headPath, pointAlong, shapePath, shapeTextBox } from '../../../src/shared/board/scene/shapes.ts';
import { defaultSize } from '../../../src/shared/board/placement.ts';
import { lookFor } from '../../../src/shared/board/scene/look.ts';
import type { BoardItem } from '../../../src/shared/board/schema.ts';
import { layoutStats, type TextLayout } from '../../../src/shared/board/fonts/layout.ts';
import { BOARD_ITEM_SIDE_MAX, BOARD_ITEM_SIDE_MIN, BOARD_TEXT_MAX } from '../../../src/shared/limits.ts';

import { TEST_LOOK, boardOf } from './scene-fixtures.ts';

const CTX: ItemContext = { look: TEST_LOOK, frameOf: () => undefined };
const item = (fields: Record<string, unknown>): BoardItem => fields as BoardItem;
const kinds = (node: SceneItem | null | undefined): string[] => (node?.prims ?? []).map((p) => p.kind);
const textOf = (prim: ScenePrim | undefined): string => {
  if (prim === undefined) return '';
  if (prim.kind === 'text') return prim.layout.lines.map((l) => l.spans.map((s) => s.text).join('')).join('\n');
  if (prim.kind === 'group-clip') return prim.prims.map(textOf).join('');
  if (prim.kind === 'placeholder') return textOf(prim.text);
  return '';
};

describe('buildScene', () => {
  test('items in file order (z-order), groups and unplaced items left out and listed', () => {
    const board = boardOf([
      item({ id: 'a', type: 'shape', x: 0, y: 0 }),
      item({ id: 'g', type: 'group' }),
      item({ id: 'b', type: 'sticky', x: 50, y: 50, text: 'hi' }),
      item({ id: 'c', type: 'sticky', text: 'no position' }),
    ]);
    const scene = buildScene(board, 'pg_1', null, TEST_LOOK);
    assert.deepEqual(scene.items.map((i) => i.id), ['a', 'b']);
    assert.deepEqual(scene.unplaced, ['c']);
    assert.deepEqual(scene.faces, ['sans-regular']);
    assert.ok(scene.bounds !== null && scene.bounds.x <= 0 && scene.bounds.y <= 0);
  });

  test('an unknown page or a malformed file gives an empty scene, never a throw', () => {
    assert.deepEqual(buildScene(boardOf([]), 'nope', null, TEST_LOOK).items, []);
    const broken = { schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'x', items: [null, 3, { id: 5 }, { type: 'sticky' }] }] } as unknown as Parameters<typeof buildScene>[0];
    assert.deepEqual(buildScene(broken, 'pg_1', null, TEST_LOOK).items, []);
    assert.deepEqual(buildScene({ pages: 'x' } as unknown as Parameters<typeof buildScene>[0], 'pg_1', null, TEST_LOOK).items, []);
  });

  test('a region keeps only the items that meet it; candidates narrow it further, keeping connectors to them', () => {
    const board = boardOf([
      item({ id: 'near', type: 'shape', x: 0, y: 0 }),
      item({ id: 'far', type: 'shape', x: 50_000, y: 0 }),
      item({ id: 'cn', type: 'connector', from: { item: 'near' }, to: { x: 300, y: 50 } }),
    ]);
    assert.deepEqual(buildScene(board, 'pg_1', { x: -10, y: -10, w: 400, h: 200 }, TEST_LOOK).items.map((i) => i.id), ['near', 'cn']);
    assert.deepEqual(buildScene(board, 'pg_1', null, TEST_LOOK, { candidates: new Set(['far']) }).items.map((i) => i.id), ['far']);
    assert.deepEqual(buildScene(board, 'pg_1', null, TEST_LOOK, { candidates: new Set(['near']) }).items.map((i) => i.id), ['near', 'cn']);
  });

  test('a connector attaches to the drawn box of a sticky that grew, at its edge facing the other end', () => {
    const board = boardOf([
      item({ id: 'st', type: 'sticky', x: 0, y: 0, w: 100, h: 100, text: 'word '.repeat(80) }),
      item({ id: 'cn', type: 'connector', from: { item: 'st', side: 'bottom' }, to: { x: 50, y: 2000 }, heads: { end: 'none' } }),
    ]);
    const scene = buildScene(board, 'pg_1', null, TEST_LOOK);
    const sticky = scene.items[0];
    assert.ok(sticky !== undefined && sticky.box.h > 100, 'the sticky grew');
    const line = scene.items[1]?.prims[0];
    assert.ok(line?.kind === 'path');
    assert.deepEqual(line.commands[0], ['M', 50, sticky.box.h], 'starts at the bottom edge of the grown sticky');
    assert.deepEqual(scene.items[1]?.ends, ['st']);
  });

  test('a connector end whose item is missing is drawn 80 units from the other end, dashed', () => {
    const board = boardOf([item({ id: 'cn', type: 'connector', from: { x: 10, y: 10 }, to: { item: 'gone' } })]);
    const node = buildScene(board, 'pg_1', null, TEST_LOOK).items[0];
    const line = node?.prims[0];
    assert.ok(line?.kind === 'path');
    assert.deepEqual(line.commands[0], ['M', 10, 10]);
    assert.ok(line.stroke?.dash !== undefined && line.stroke.dash.length > 0, 'dashed');
    assert.deepEqual(node?.ends, ['gone']);
  });

  test('a missing end stays outside the item at the other end, so no lone arrowhead is left on it', () => {
    const board = boardOf([item({ id: 'st', type: 'sticky', x: 0, y: 0, w: 200, h: 200 }), item({ id: 'cn', type: 'connector', from: { item: 'st' }, to: { item: 'gone' } })]);
    const line = buildScene(board, 'pg_1', null, TEST_LOOK).items[1]?.prims[0];
    assert.ok(line?.kind === 'path');
    assert.deepEqual(line.commands, [['M', 200, 100], ['L', 280, 100]]);
  });

  test('connector routes: a caller route wins; elbow and curved fallbacks; heads and a label with its back', () => {
    const base = { id: 'cn', type: 'connector', from: { x: 0, y: 0 }, to: { x: 200, y: 100 } };
    const elbow = buildItem(item({ ...base, route: 'elbow' }), CTX);
    const elbowLine = elbow?.prims[0];
    assert.ok(elbowLine?.kind === 'path');
    assert.equal(elbowLine.commands.length, 4, 'three segments');
    const curved = buildItem(item({ ...base, route: 'curved' }), CTX);
    assert.ok(curved?.prims[0]?.kind === 'path' && curved.prims[0].commands[1]?.[0] === 'C');
    const routed = buildItem(item({ ...base, heads: { start: 'circle', end: 'filled' }, label: 'yes' }), { ...CTX, route: () => ({ points: [{ x: 0, y: 0 }, { x: 0, y: 100 }, { x: 200, y: 100 }], curved: false }) });
    assert.deepEqual(kinds(routed), ['path', 'path', 'path', 'rect', 'text']);
    assert.equal(textOf(routed?.prims[4]), 'yes');
    assert.ok(routed !== null && routed.bounds.w >= 200 && routed.bounds.h >= 100);
  });
});

describe('items', () => {
  test('sticky auto: shrinks its text first, then grows; fixed: keeps its size, clips and says so', () => {
    const shrunk = buildItem(item({ id: 's', type: 'sticky', x: 0, y: 0, w: 200, h: 200, text: 'A fairly long sentence that needs a smaller size to fit in here, because at the full size it runs past the bottom.' }), CTX);
    assert.ok(shrunk !== null && shrunk.textSize !== null && shrunk.textSize < 20 && shrunk.box.h === 200);
    const grown = buildItem(item({ id: 's', type: 'sticky', x: 0, y: 0, w: 200, h: 200, text: 'word '.repeat(200) }), CTX);
    assert.ok(grown !== null && grown.box.h > 200 && grown.textSize === 8 && !grown.textOverflow);
    const fixed = buildItem(item({ id: 's', type: 'sticky', x: 0, y: 0, w: 200, h: 200, fit: 'fixed', text: 'word '.repeat(200) }), CTX);
    assert.ok(fixed !== null && fixed.box.h === 200 && fixed.textOverflow && fixed.textSize === 20);
    assert.deepEqual(kinds(fixed), ['rect', 'group-clip']);
    const clip = fixed.prims[1];
    assert.ok(clip?.kind === 'group-clip');
    assert.deepEqual({ x: clip.x, y: clip.y, w: clip.w, h: clip.h }, { x: 16, y: 16, w: 168, h: 168 });
  });

  test('text: auto width from the layout; fixed width wraps; font and colour from the item', () => {
    const auto = buildItem(item({ id: 't', type: 'text', x: 10, y: 20, text: 'Heading', size: 'xl', font: 'serif', color: 'blue' }), CTX);
    const prim = auto?.prims[0];
    assert.ok(prim?.kind === 'text' && prim.paint === '#2a64c4' && prim.layout.lines[0]?.spans[0]?.face === 'serif-regular');
    assert.equal(auto?.box.w, prim.layout.width);
    const fixed = buildItem(item({ id: 't', type: 'text', x: 0, y: 0, w: 60, width: 'fixed', text: 'one two three four' }), CTX);
    assert.ok(fixed?.prims[0]?.kind === 'text' && fixed.prims[0].layout.lines.length > 1);
    assert.equal(fixed.box.w, 60);
    const rtl = buildItem(item({ id: 't', type: 'text', x: 0, y: 0, w: 300, width: 'fixed', text: 'שלום' }), CTX);
    assert.ok(rtl?.prims[0]?.kind === 'text' && Math.abs((rtl.prims[0].layout.lines[0]?.left ?? 0) + (rtl.prims[0].layout.lines[0]?.width ?? 0) - 300) < 1e-9, 'right to left aligns right by default');
    const badFont = buildItem(item({ id: 't', type: 'text', x: 0, y: 0, text: 'x', font: 'comic' }), CTX);
    assert.ok(badFont?.prims[0]?.kind === 'text' && badFont.prims[0].layout.faces[0] === 'sans-regular');
  });

  test('shape: fill, outline and hollow; text inside the shape text box; overflow clipped', () => {
    const filled = buildItem(item({ id: 'h', type: 'shape', x: 0, y: 0, w: 200, h: 100, shape: 'ellipse', color: 'green', text: 'Go' }), CTX);
    const path = filled?.prims[0];
    assert.ok(path?.kind === 'path' && path.fill === '#bfe6ae' && path.stroke === undefined);
    const outline = buildItem(item({ id: 'h', type: 'shape', x: 0, y: 0, fill: 'outline', line: { weight: 2, style: 'dashed' } }), CTX);
    assert.ok(outline?.prims[0]?.kind === 'path' && outline.prims[0].fill === TEST_LOOK.background && outline.prims[0].stroke?.width === 2 && (outline.prims[0].stroke.dash?.length ?? 0) > 0);
    const hollow = buildItem(item({ id: 'h', type: 'shape', x: 0, y: 0, fill: 'hollow' }), CTX);
    assert.ok(hollow?.prims[0]?.kind === 'path' && hollow.prims[0].fill === undefined && hollow.prims[0].stroke !== undefined);
    // A rectangle's text box is the whole box less padding; a shape with corners cut away keeps text inside its outline.
    const rect = itemTextBox(item({ id: 'h', type: 'shape', text: 'x' }), { x: 0, y: 0, w: 200, h: 100 }, CTX);
    assert.deepEqual(rect?.clip, { x: 8, y: 8, w: 184, h: 84 });
    const top = itemTextBox(item({ id: 'h', type: 'shape', shape: 'diamond', valign: 'top', text: 'x' }), { x: 0, y: 0, w: 200, h: 100 }, CTX);
    assert.ok(top !== null && top.clip.x === 58 && top.clip.w === 84, 'top or bottom text in a diamond: a quarter in from each side, less padding');
    const over = buildItem(item({ id: 'h', type: 'shape', x: 0, y: 0, w: 60, h: 40, text: 'word '.repeat(30) }), CTX);
    assert.ok(over?.textOverflow === true && over.prims[1]?.kind === 'group-clip');
  });

  test('text in a diamond, ellipse or other convex shape: a word that fits across the middle is never broken', () => {
    // The default shape size (placement.ts) with the real look: "Diamond" broke as "Diamon / d" in a box a quarter in.
    const look = lookFor('light');
    const real: ItemContext = { look, frameOf: () => undefined };
    const box = { x: 0, y: 0, ...defaultSize(item({ id: 'h', type: 'shape' })) };
    const linesOf = (shape: string, text: string): string[] => (itemTextBox(item({ id: 'h', type: 'shape', shape, text }), box, real)?.layout.lines ?? []).map((l) => l.spans.map((s) => s.text).join(''));
    for (const shape of ['diamond', 'ellipse', 'hexagon', 'octagon', 'pentagon', 'trapezoid']) {
      for (const word of ['Diamond', 'Email valid?', 'Verification']) assert.deepEqual(linesOf(shape, word), [word], `${shape}: ${word}`);
    }
    assert.deepEqual(linesOf('triangle', 'Triangle'), ['Triangle']);
    assert.deepEqual(linesOf('triangle-down', 'Decision'), ['Decision']);
    // Several words wrap between words.
    const wrapped = linesOf('ellipse', 'Send the welcome email');
    assert.ok(wrapped.length > 1 && wrapped.map((l) => l.trim()).join(' ') === 'Send the welcome email', wrapped.join(' / '));
    // A word wider than the shape at any height is cut, and only then.
    assert.ok(linesOf('diamond', 'Authentication').length > 1);
    // Every line sits inside the outline: the clip's corners are inside the shape, for every convex kind and size.
    const inside = (shape: string, b: typeof box, p: { x: number; y: number }): boolean => {
      if (shape === 'ellipse') return ((p.x - b.x - b.w / 2) / (b.w / 2)) ** 2 + ((p.y - b.y - b.h / 2) / (b.h / 2)) ** 2 <= 1 + 1e-9;
      const corners = shapePath(shape, b).flatMap((c) => (c[0] === 'M' || c[0] === 'L' ? [{ x: c[1], y: c[2] }] : []));
      return corners.every((a, i) => {
        const z = corners[(i + 1) % corners.length] ?? a;
        return (z.x - a.x) * (p.y - a.y) - (z.y - a.y) * (p.x - a.x) >= -1e-6;
      });
    };
    const texts = ['A', 'Diamond', 'Email valid?', 'Send the welcome email to new people', 'x '.repeat(40)];
    for (const shape of ['diamond', 'ellipse', 'triangle', 'triangle-down', 'parallelogram', 'trapezoid', 'pentagon', 'hexagon', 'octagon']) {
      for (const size of [box, { x: 30, y: -20, w: 300, h: 120 }, { x: 0, y: 0, w: 120, h: 240 }]) {
        for (const text of texts) {
          const laid = itemTextBox(item({ id: 'h', type: 'shape', shape, text }), size, real);
          assert.ok(laid !== null);
          if (laid.overflow) continue;
          const { x, y, w, h } = laid.clip;
          for (const p of [{ x, y }, { x: x + w, y }, { x, y: y + h }, { x: x + w, y: y + h }]) assert.ok(inside(shape, size, p), `${shape} ${JSON.stringify(size)} ${JSON.stringify(text)}: ${JSON.stringify(p)}`);
          assert.ok(laid.y >= y - 1e-9 && laid.y + laid.layout.height <= y + h + 1e-9 && laid.layout.width <= w + 1e-9);
        }
      }
    }
  });

  test('section: tinted box, bold title kept readable at low zoom, cut when wider than the section', () => {
    const node = buildItem(item({ id: 'sec', type: 'section', x: 0, y: 0, w: 400, h: 300, title: 'Ideas' }), CTX);
    assert.deepEqual(kinds(node), ['rect', 'text']);
    const title = node?.prims[1];
    assert.ok(title?.kind === 'text' && title.title === true && title.layout.lines[0]?.spans[0]?.face === 'sans-bold');
    const long = buildItem(item({ id: 'sec', type: 'section', x: 0, y: 0, w: 100, h: 300, title: 'A very long section title\nwith a line break' }), CTX);
    assert.ok(long?.textOverflow === true && long.prims[1]?.kind === 'group-clip');
    assert.equal(textOf(long.prims[1]), 'A very long section title with a line break', 'one line');
    const rtl = buildItem(item({ id: 'sec', type: 'section', x: 0, y: 0, w: 400, h: 300, title: 'רעיונות' }), CTX);
    const rtlTitle = rtl?.prims[1];
    assert.ok(rtlTitle?.kind === 'text');
    assert.ok(Math.abs(rtlTitle.x + rtlTitle.layout.width - (400 - 16)) < 1e-9, 'a right-to-left title ends at the right edge of the strip');
  });

  test('pictures need an assets/ path; videos get a play mark; unknown and later types are placeholders', () => {
    assert.deepEqual(kinds(buildItem(item({ id: 'i', type: 'image', x: 0, y: 0, src: 'assets/a.png' }), CTX)), ['image']);
    for (const src of ['https://example.com/a.png', 'assets/../x.png', 'javascript:alert(1)', 5]) {
      const node = buildItem(item({ id: 'i', type: 'image', x: 0, y: 0, src }), CTX);
      assert.deepEqual(kinds(node), ['placeholder'], String(src));
    }
    assert.deepEqual(kinds(buildItem(item({ id: 'v', type: 'video', x: 0, y: 0, src: 'assets/v.mp4' }), CTX)), ['video-poster', 'path']);
    assert.equal(textOf(buildItem(item({ id: 'u', type: 'hologram', x: 0, y: 0 }), CTX)?.prims[0]), 'Unknown item: hologram');
    assert.equal(textOf(buildItem(item({ id: 'u', type: 'x'.repeat(100), x: 0, y: 0 }), CTX)?.prims[0]).replace(/\s/g, ''), `Unknownitem:${'x'.repeat(40)}`);
    assert.equal(textOf(buildItem(item({ id: 'm', type: 'mindmap', x: 0, y: 0, root: { id: 'r', text: 'x' } }), CTX)?.prims[0]), 'Mind map');
    assert.equal(buildItem(item({ id: 'g', type: 'group' }), CTX), null);
  });

  test('strokes, emoji and dots draw; a stroke ignores bad numbers', () => {
    const stroke = buildItem(item({ id: 'k', type: 'stroke', x: 10, y: 10, points: [0, 0, 0.5, 'x', 1, 1, 20, 20, 0.5, 40, 0, 0.5] }), CTX);
    assert.ok(stroke?.prims[0]?.kind === 'path');
    assert.deepEqual(stroke.prims[0].commands, [['M', 10, 10], ['L', 30, 30], ['L', 50, 10]]);
    assert.deepEqual(kinds(buildItem(item({ id: 'e', type: 'emoji', x: 0, y: 0, char: '🎉' }), CTX)), ['text']);
    assert.deepEqual(kinds(buildItem(item({ id: 'd', type: 'dot', x: 0, y: 0, initials: 'SH' }), CTX)), ['ellipse', 'text']);
  });

  test('rotation turns the bounds, not the primitives; numbers out of range are clamped or dropped', () => {
    const node = buildItem(item({ id: 'r', type: 'shape', x: 0, y: 0, w: 200, h: 100, rotation: 90 }), CTX);
    assert.equal(node?.rotation, 90);
    const turned = rotatedBounds({ x: 0, y: 0, w: 200, h: 100 }, 90);
    assert.ok(Math.abs(turned.w - 100) < 1e-9 && Math.abs(turned.h - 200) < 1e-9);
    assert.equal(buildItem(item({ id: 'r', type: 'shape', x: 0, y: 0, rotation: 9999 }), CTX)?.rotation, 0);
    assert.deepEqual(frameOf(item({ id: 'x', type: 'shape', x: 5e9, y: -Infinity })), null);
    assert.deepEqual(frameOf(item({ id: 'x', type: 'shape', x: 5e9, y: 0, w: -3, h: 1e12 })), { x: 1_000_000, y: 0, w: 160, h: 200_000 });
  });

  test('text decorations: underline for links and mentions, strike through the x-height', () => {
    const node = buildItem(item({ id: 't', type: 'text', x: 0, y: 0, text: { blocks: [{ type: 'p', runs: [{ t: 'a', link: 'https://x.y' }, { t: 'b', s: true }] }] } }), CTX);
    const prim = node?.prims[0];
    assert.ok(prim?.kind === 'text');
    const line = prim.layout.lines[0];
    assert.ok(line !== undefined);
    const [link, strike] = line.spans;
    assert.ok(link !== undefined && strike !== undefined);
    assert.equal(spanDecorations(link, line.baseline)[0]?.y, line.baseline + 1.6);
    const bar = spanDecorations(strike, line.baseline)[0];
    assert.ok(bar !== undefined && bar.y < line.baseline && bar.y > line.baseline - 16);
  });
});

describe('the work to fit text is bounded (10,000 characters, a side of 200,000)', () => {
  const look = lookFor('light');
  const long = 'word '.repeat(BOARD_TEXT_MAX / 5);
  const unbroken = 'x'.repeat(BOARD_TEXT_MAX);
  /** Layouts made and time taken by one `itemTextBox`, with a cache as the open board and the check have. */
  const cost = (fields: Record<string, unknown>, box: { x: number; y: number; w: number; h: number }): { calls: number; ms: number; cached: number; laid: ReturnType<typeof itemTextBox> } => {
    const textCache = new Map<string, TextLayout>();
    const before = layoutStats.calls;
    const started = performance.now();
    const laid = itemTextBox(item({ id: 'h', ...fields }), box, { look, frameOf: () => undefined, textCache });
    return { calls: layoutStats.calls - before, ms: performance.now() - started, cached: textCache.size, laid };
  };

  test('a tall, narrow ellipse or diamond with the longest text: a few layouts, none kept from a failed try', () => {
    for (const [shape, w, h] of [['ellipse', 60, 20_000], ['diamond', 200, BOARD_ITEM_SIDE_MAX], ['ellipse', 120, 20_000], ['triangle', 200, BOARD_ITEM_SIDE_MAX], ['triangle-down', 60, BOARD_ITEM_SIDE_MAX]] as const) {
      for (const text of [long, unbroken]) {
        const got = cost({ type: 'shape', shape, text }, { x: 0, y: 0, w, h });
        assert.ok(got.laid !== null, shape);
        assert.ok(got.calls <= 8, `${shape} ${w}x${h}: ${got.calls} layouts`);
        assert.ok(got.cached <= 1, `${shape} ${w}x${h}: ${got.cached} layouts kept`);
        assert.ok(got.ms < 1000, `${shape} ${w}x${h}: ${Math.round(got.ms)} ms`);
      }
    }
  });

  test('every convex shape at every extreme of size: the layouts tried stay under one fixed number', () => {
    const sides = [BOARD_ITEM_SIDE_MIN, 60, 400, 20_000, BOARD_ITEM_SIDE_MAX];
    const texts = ['A', 'Send the welcome email to new people', 'word '.repeat(60), long];
    let worst = 0;
    for (const shape of ['diamond', 'ellipse', 'triangle', 'triangle-down', 'parallelogram', 'trapezoid', 'pentagon', 'hexagon', 'octagon']) {
      for (const w of sides) {
        for (const h of sides) {
          for (const text of texts) {
            const got = cost({ type: 'shape', shape, text }, { x: 0, y: 0, w, h });
            worst = Math.max(worst, got.calls);
            assert.ok(got.calls <= SHAPE_TEXT_LAYOUTS_MAX && got.cached <= 1 && got.ms < 1000, `${shape} ${w}x${h} ${text.length} chars: ${got.calls} layouts, ${got.cached} kept, ${Math.round(got.ms)} ms`);
          }
        }
      }
    }
    assert.ok(worst > 1, 'the count is of real tries');
    assert.ok(worst <= 40, `in practice far under the bound: ${worst}`);
    assert.ok(SHAPE_TEXT_LAYOUTS_MAX <= 512, 'the bound is a fixed number, whatever the box');
  });

  test('text slides toward the wide part of a tall triangle however far that is, and still sits inside it', () => {
    // The middle of the triangle is too narrow for the word; the nearest band that holds it is far below.
    const box = { x: 0, y: 0, w: 160, h: 20_000 };
    const got = cost({ type: 'shape', shape: 'triangle', text: 'Verification' }, box);
    assert.ok(got.laid !== null && !got.laid.overflow && got.laid.layout.lines.length === 1, 'one line, not cut');
    assert.ok(got.calls <= SHAPE_TEXT_LAYOUTS_MAX, `${got.calls} layouts`);
    const { x, y, w, h } = got.laid.clip;
    // Inside the outline: the triangle's width at a height is 160 * (y / 20,000), centred on x = 80.
    const half = (at: number): number => (80 * at) / 20_000;
    assert.ok(x >= 80 - half(y) - 1e-6 && x + w <= 80 + half(y) + 1e-6 && y + h <= 20_000);
    assert.ok(y > 14_500 && got.calls > 3, 'it moved a long way from the middle, by search');
    // The nearest such band: half a line higher the word no longer fits.
    const line = got.laid.layout.lineHeight;
    assert.ok(half(y - line / 2) * 2 - look.padding.shape * 2 < got.laid.layout.width, 'no nearer band holds the word');
  });

  test('one cache tells shapes apart: the same text in a taller, wider or other kind of shape is fitted on its own', () => {
    const textCache = new Map<string, TextLayout>();
    const text = 'Send the welcome email to new people';
    const boxes = [
      { shape: 'ellipse', w: 160, h: 60 },
      { shape: 'ellipse', w: 160, h: 400 },
      { shape: 'ellipse', w: 300, h: 60 },
      { shape: 'diamond', w: 160, h: 400 },
      { shape: 'triangle', w: 160, h: 400 },
    ];
    for (const round of [0, 1]) {
      for (const { shape, w, h } of boxes) {
        const box = { x: 7, y: 9, w, h };
        const fields = item({ id: 'h', type: 'shape', shape, text });
        const alone = itemTextBox(fields, box, { look, frameOf: () => undefined });
        const shared = itemTextBox(fields, box, { look, frameOf: () => undefined, textCache });
        assert.deepEqual(shared, alone, `${shape} ${w}x${h}, round ${round}`);
      }
    }
    // The second round cost nothing, and a moved shape is the same fit somewhere else.
    const before = layoutStats.calls;
    const moved = itemTextBox(item({ id: 'h', type: 'shape', shape: 'ellipse', text }), { x: 500, y: 9, w: 160, h: 400 }, { look, frameOf: () => undefined, textCache });
    assert.equal(layoutStats.calls, before);
    assert.deepEqual(moved, itemTextBox(item({ id: 'h', type: 'shape', shape: 'ellipse', text }), { x: 500, y: 9, w: 160, h: 400 }, { look, frameOf: () => undefined }));
  });

  test('the fits a cache remembers are bounded by their text, not only their number: long texts push the old ones out', () => {
    const textCache = new Map<string, TextLayout>();
    // The longest text, in a shape wide enough to hold it, resized again and again (a drag).
    for (let n = 0; n < 60; n += 1) {
      itemTextBox(item({ id: 'h', type: 'shape', shape: 'ellipse', text: long }), { x: 0, y: 0, w: 60_000 + n, h: 4_000 }, { look, frameOf: () => undefined, textCache });
      const held = shapeFitMemoSize(textCache);
      assert.ok(held.chars <= SHAPE_FIT_MEMO_CHARS_MAX + BOARD_TEXT_MAX + 200, `${held.chars} characters held after ${n + 1} sizes`);
    }
    assert.ok(shapeFitMemoSize(textCache).entries < 60);
    // Short texts are still all remembered.
    const small = new Map<string, TextLayout>();
    for (let n = 0; n < 300; n += 1) itemTextBox(item({ id: 'h', type: 'shape', shape: 'ellipse', text: `Step ${n}` }), { x: 0, y: 0, w: 200, h: 100 }, { look, frameOf: () => undefined, textCache: small });
    assert.equal(shapeFitMemoSize(small).entries, 300);
    assert.deepEqual(shapeFitMemoSize(new Map()), { entries: 0, chars: 0 });
  });

  test('stickies, texts and rectangles: a fixed number of layouts, and time that follows the text, not the box', () => {
    for (const h of [BOARD_ITEM_SIDE_MIN, 200, BOARD_ITEM_SIDE_MAX]) {
      for (const w of [BOARD_ITEM_SIDE_MIN, 200, BOARD_ITEM_SIDE_MAX]) {
        for (const text of [long, unbroken]) {
          for (const fields of [{ type: 'sticky', text }, { type: 'sticky', fit: 'fixed', text }, { type: 'text', text }, { type: 'text', width: 'fixed', text }, { type: 'shape', text }, { type: 'shape', shape: 'star', text }, { type: 'shape', shape: 'ellipse', valign: 'top', text }]) {
            const got = cost(fields, { x: 0, y: 0, w, h });
            assert.ok(got.calls <= 24 && got.ms < 1000, `${JSON.stringify({ ...fields, text: text.length })} ${w}x${h}: ${got.calls} layouts, ${Math.round(got.ms)} ms`);
          }
        }
      }
    }
  });
});

describe('shapes', () => {
  test('every shape fits its box, and an unknown kind draws as a rectangle', () => {
    const box = { x: 10, y: 20, w: 200, h: 120 };
    for (const kind of SHAPE_KINDS) {
      const b = commandsBounds(shapePath(kind, box));
      assert.ok(b !== null, kind);
      assert.ok(b.x >= box.x - 1e-9 && b.y >= box.y - 1e-9 && b.x + b.w <= box.x + box.w + 1e-9 && b.y + b.h <= box.y + box.h + 1e-9, `${kind} stays in its box`);
      const text = shapeTextBox(kind, box);
      assert.ok(text.w > 0 && text.h > 0 && text.x >= box.x && text.y >= box.y, `${kind} has room for text`);
    }
    assert.deepEqual(shapePath('blob', box), shapePath('rect', box));
  });

  test('heads point along the line; none or a zero-length line has no head', () => {
    const arrow = headPath('filled', { x: 100, y: 0 }, { x: 0, y: 0 }, 10);
    assert.ok(arrow !== null && arrow.filled);
    const b = commandsBounds(arrow.commands);
    assert.ok(b !== null && b.x === 90 && b.x + b.w === 100, 'the head sits behind the tip');
    assert.equal(headPath('none', { x: 1, y: 1 }, { x: 0, y: 0 }, 10), null);
    assert.equal(headPath('arrow', { x: 1, y: 1 }, { x: 1, y: 1 }, 10), null);
    assert.equal(headPath('<script>', { x: 1, y: 1 }, { x: 0, y: 0 }, 10), null);
    assert.deepEqual(pointAlong([{ x: 0, y: 0 }, { x: 0, y: 10 }, { x: 10, y: 10 }], 0.75).point, { x: 5, y: 10 });
  });
});

test('deterministic: the same page builds the same scene', () => {
  const board = boardOf([
    item({ id: 'a', type: 'sticky', x: 0, y: 0, text: 'Plan 日本 שלום 👍🏽', color: 'blue' }),
    item({ id: 'b', type: 'shape', x: 300, y: 0, shape: 'hexagon', text: { blocks: [{ type: 'li', runs: [{ t: 'one' }] }] } }),
    item({ id: 'c', type: 'connector', from: { item: 'a' }, to: { item: 'b' }, label: 'next', route: 'elbow' }),
  ]);
  const first = JSON.stringify(buildScene(board, 'pg_1', null, TEST_LOOK));
  for (let i = 0; i < 10; i += 1) assert.equal(JSON.stringify(buildScene(board, 'pg_1', null, TEST_LOOK)), first);
  const cache = new Map();
  assert.equal(JSON.stringify(buildScene(board, 'pg_1', null, TEST_LOOK, { textCache: cache })), first, 'a cache changes nothing');
  assert.equal(JSON.stringify(buildScene(board, 'pg_1', null, TEST_LOOK, { textCache: cache })), first, 'nor does a warm one');
});
