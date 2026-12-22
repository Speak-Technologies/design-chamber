// The whiteboard's data part (phase-4-data-technical AD-D18): a link in board.json and nothing more. Its ref is a
// strict pattern, one bad ref never breaks the board, and the picture a drawer asks for is always one the service draws.
//
// Mutations that must turn these red: let `partTargetOf` accept any string; drop the clamp in `partAskSize`; draw a
// picture for a ref that names no part.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BOARD_PART_GONE, partAskOf, partAskSize, partBoxes, partNameFor } from '../../../src/shared/board/data-part.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import { isBoardMediaRel } from '../../../src/shared/board/media-rel.ts';
import { buildScene, type ScenePrim } from '../../../src/shared/board/scene/build.ts';
import { darkLook, lightLook } from '../../../src/shared/board/scene/look.ts';
import { sceneToSvg } from '../../../src/shared/board/scene/svg-backend.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { partRefOfText, partTargetOf } from '../../../src/shared/data/part-ref.ts';

const boardText = (...items: unknown[]): string => JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'One', items }] });
const part = (ref: unknown, more: Record<string, unknown> = {}) => ({ id: 'dp_1', type: 'data-part', x: 0, y: 0, w: 480, h: 320, ref, ...more });
const BAD = ['', 'sales', '#revenue', 'sales#', '../etc#revenue', 'sales/../x#revenue', 'Sales#revenue', 'sales#Revenue', 'sales#a#b', 'sales#a b', 'sales#a@9x9:light', ' sales#revenue', 'sales#revenue\n', 'a'.repeat(64) + '#x', 'http://x#y', '_systems#a', 'sales#' + 'a'.repeat(49)];

test('data part: a ref is a data page and a part; anything else is refused, whole', () => {
  assert.deepEqual(partTargetOf('sales#revenue'), { slug: 'sales', part: 'revenue' });
  for (const ref of [...BAD, null, 7, {}, ['sales#revenue']]) assert.equal(partTargetOf(ref), null, JSON.stringify(ref));
});

test('data part: pasted text is one only when the whole text is a part link', () => {
  assert.equal(partRefOfText('dc-part:sales#revenue'), 'sales#revenue');
  assert.equal(partRefOfText('  dc-part:sales#revenue\n'), 'sales#revenue');
  for (const text of ['sales#revenue', 'see dc-part:sales#revenue', 'dc-part:sales#revenue and more', 'dc-part:', 'dc-part:../x#y', 'DC-PART:sales#revenue', `${' '.repeat(500)}dc-part:sales#revenue`]) assert.equal(partRefOfText(text), null, text.slice(0, 40));
});

test('data part: a bad ref warns and is kept, a missing one is refused as any missing field, and the file keeps its key order', () => {
  const good = parseBoard(boardText(part('sales#revenue')));
  assert.ok(good.ok);
  assert.deepEqual(good.problems, []);
  assert.match(serializeBoard(good.board), /\{"id":"dp_1","type":"data-part","x":0,"y":0,"w":480,"h":320,"ref":"sales#revenue"\}/);
  const bad = parseBoard(boardText(part('../../etc/passwd#x'), { id: 'st_1', type: 'sticky', x: 900, y: 0, text: 'Still here' }));
  assert.ok(bad.ok);
  assert.equal(bad.problems.length, 1);
  assert.equal(bad.board.pages[0]?.items.length, 2);
  assert.equal(parseBoard(boardText(part(7))).ok, false);
  assert.equal(parseBoard(boardText(part('a'.repeat(5_000)))).ok, false);
});

test('data part: the size asked for is always one the service draws, in the shape of the box', () => {
  for (const [w, h] of [[480, 320], [1, 1], [0, 0], [5, 50_000], [50_000, 5], [100_000, 100_000], [2_000, 2_000], [Number.MIN_VALUE, 10]] as const) {
    const { width, height } = partAskSize({ w, h });
    for (const side of [width, height]) assert.ok(Number.isInteger(side) && side >= 40 && side <= 2_000, `${w}x${h}: ${side}`);
  }
  assert.deepEqual(partAskSize({ w: 474, h: 288 }), { width: 474, height: 288 });
  const name = partNameFor('sales#revenue', { x: 5, y: 9, w: 480, h: 320 }, 'dark');
  assert.deepEqual(partAskOf(name ?? ''), { ref: 'sales#revenue', slug: 'sales', part: 'revenue', width: 474, height: 288, scheme: 'dark' });
  for (const forged of ['dc-part:sales#revenue', 'dc-part:../x#y@100x100:light', 'dc-part:sales#revenue@100x100:pink', 'assets/a.png', 'dc-part:sales#revenue@1e3x100:light']) assert.equal(partAskOf(forged), null, forged);
  // No file of a board can go by a picture's name.
  assert.equal(isBoardMediaRel(name ?? '', { allowEmbeds: true }), false);
});

test('data part: the line under the picture stays inside the card, and a small card is all picture', () => {
  const { picture, foot } = partBoxes({ x: 10, y: 20, w: 480, h: 320 });
  assert.ok(foot !== null && picture.y + picture.h <= foot.y && foot.y + foot.h <= 340 && picture.x >= 10);
  assert.equal(partBoxes({ x: 0, y: 0, w: 100, h: 100 }).foot, null);
});

const drawn = (item: unknown, look = lightLook, options: Parameters<typeof buildScene>[4] = {}): ScenePrim[] => {
  const parsed = parseBoard(boardText(item));
  assert.ok(parsed.ok);
  return [...(buildScene(parsed.board, 'pg_1', null, look, options).items[0]?.prims ?? [])];
};

test('data part: drawn as a picture with its age, as one sentence, or as a labelled box when nothing can draw it', () => {
  const names: string[] = [];
  const prims = drawn(part('sales#revenue'), darkLook, { part: (name) => (names.push(name), { kind: 'picture', asOf: 'As of 19 Dec 2026, 09:40' }) });
  assert.deepEqual(names, ['dc-part:sales#revenue@474x288:dark']);
  assert.deepEqual(prims.map((prim) => prim.kind), ['rect', 'image', 'group-clip']);
  assert.deepEqual(drawn(part('sales#revenue'), lightLook, { part: () => ({ kind: 'picture', asOf: null }) }).map((prim) => prim.kind), ['rect', 'image']);
  const [message] = drawn(part('sales#revenue'), lightLook, { part: () => ({ kind: 'message', text: BOARD_PART_GONE }) });
  assert.ok(message?.kind === 'placeholder' && message.label === BOARD_PART_GONE);
  const [bare] = drawn(part('sales#revenue'));
  assert.ok(bare?.kind === 'placeholder' && bare.label === 'Data part: revenue');
  // A ref that names nothing is gone, and nobody is asked for it.
  const asked: string[] = [];
  const [gone] = drawn(part('<b>x</b>#y'), lightLook, { part: (name) => (asked.push(name), { kind: 'picture', asOf: null }) });
  assert.ok(gone?.kind === 'placeholder' && gone.label === BOARD_PART_GONE);
  assert.deepEqual(asked, []);
});

test('data part: a picture nobody handed over is a grey box, and an SVG is written only when it is named one by one', () => {
  const parsed = parseBoard(boardText(part('sales#revenue')));
  assert.ok(parsed.ok);
  const scene = buildScene(parsed.board, 'pg_1', null, lightLook, { part: () => ({ kind: 'picture', asOf: null }) });
  const url = 'data:image/svg+xml;base64,PHN2Zy8+';
  const assets = new Map([['dc-part:sales#revenue@474x288:light', url]]);
  assert.doesNotMatch(sceneToSvg(scene, assets, new Map(), {}), /<image/);
  assert.match(sceneToSvg(scene, assets, new Map(), { served: new Set([url]) }), /<image [^>]*href="data:image\/svg\+xml/);
});
