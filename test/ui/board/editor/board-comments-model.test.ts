// Comments on a whiteboard's items (WB AD-20, src/ui/whiteboard/editor/board-comments-model.ts): the anchor a new
// comment gets, which comments lost their item, the open count and its labels, the screen-reader notes and the
// drawer's groups. Each test names what it protects; a changed rule turns one red.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { TypedComment } from '../../../../src/shared/artifact-types.ts';
import type { BoardAnchor, BoardFile, BoardItem } from '../../../../src/shared/board/schema.ts';
import { ANCHOR_TEXT_MAX, BOARD_ANCHOR_IDS_MAX, BOARD_COORD_MAX, BOARD_ITEM_SIDE_MAX } from '../../../../src/shared/limits.ts';
import type { JsonObject } from '../../../../src/shared/types.ts';
import {
  AREA_OFF_BOARD_SENTENCE,
  AREA_TOO_BIG_SENTENCE,
  anchorChip,
  anchorForArea,
  anchorForItem,
  areaChip,
  commentChip,
  anchorKind,
  commentNotes,
  commentsButtonLabel,
  commentsIconLabel,
  commentToolHint,
  emptyBody,
  groupBoardComments,
  isDetached,
  itemIdsOf,
  openCount,
} from '../../../../src/ui/whiteboard/editor/board-comments-model.ts';

/** The anchor of an area that is taken; fails the test when it was refused. */
const areaOk = (made: ReturnType<typeof anchorForArea>): BoardAnchor => {
  assert.ok(made.ok, 'the area is taken');
  return made.anchor;
};

const sticky = (id: string, text: string): BoardItem => ({ id, type: 'sticky', x: 0, y: 0, w: 200, h: 200, text }) as BoardItem;

const board: BoardFile = {
  schema: 'design-chamber/board@1',
  pages: [
    { id: 'p_ideas', title: 'Ideas', items: [sticky('st_a', 'Pricing tiers'), { id: 'sh_b', type: 'shape', shape: 'rect', x: 300, y: 0, w: 100, h: 50, text: '' } as BoardItem] },
    { id: 'p_risks', title: 'Risks', items: [sticky('st_c', 'Billing has no owner')] },
  ],
} as BoardFile;

const anchor = (page: string, id: string, text = ''): BoardAnchor => ({ kind: 'item', page, id, rect: { x: 0, y: 0, w: 200, h: 200 }, point: { x: 1, y: 0 }, text });

let serial = 0;
const comment = (a: BoardAnchor, status: TypedComment['status'] = 'open', body = 'Change this'): TypedComment => {
  serial += 1;
  return { id: `c_${serial}`, anchor: a as unknown as JsonObject, body, status, created: new Date(Date.UTC(2026, 11, 1, 0, serial)).toISOString(), sentAt: null, sentVersion: null };
};

test('a comment made with a click hangs where the click was, as a share of the item, with the item and page named', () => {
  const made = anchorForItem('p_ideas', sticky('st_a', 'Pricing tiers'), { x: 100, y: 100, w: 200, h: 100 }, { x: 260, y: 120 });
  assert.deepEqual(made, { kind: 'item', page: 'p_ideas', id: 'st_a', rect: { x: 100, y: 100, w: 200, h: 100 }, point: { x: 0.8, y: 0.2 }, text: 'Pricing tiers' });
});

test('a comment made with the keyboard hangs on the top right corner', () => {
  assert.deepEqual(anchorForItem('p_ideas', sticky('st_a', 'x'), { x: 0, y: 0, w: 10, h: 10 }).point, { x: 1, y: 0 });
});

test('a press outside the frame (a connector, a rounding) is held inside it, and a frame of no size does not divide by zero', () => {
  const made = anchorForItem('p', sticky('a', ''), { x: 0, y: 0, w: 0, h: 0 }, { x: 50, y: -50 });
  assert.deepEqual(made.point, { x: 1, y: 0 });
  assert.equal(made.rect.w, 1);
  assert.equal(made.rect.h, 1);
});

test('the anchor keeps at most ANCHOR_TEXT_MAX characters of the item, without control characters', () => {
  const made = anchorForItem('p', sticky('a', `Long‮ ${'word '.repeat(80)}`), { x: 0, y: 0, w: 10, h: 10 });
  assert.ok(made.text.length <= ANCHOR_TEXT_MAX);
  assert.ok(!made.text.includes('‮'));
  assert.ok(made.text.startsWith('Long word'));
});

test('a comment is detached when its item or its page is gone, and not before the board has loaded', () => {
  const ids = itemIdsOf(board);
  assert.equal(isDetached(anchor('p_ideas', 'st_a'), board, ids), false);
  assert.equal(isDetached(anchor('p_ideas', 'st_gone'), board, ids), true);
  assert.equal(isDetached(anchor('p_gone', 'st_a'), board, ids), true);
  // An item moved to another page is still there: the pin is not dashed.
  assert.equal(isDetached(anchor('p_ideas', 'st_c'), board, ids), false);
  assert.equal(isDetached(anchor('p_ideas', 'st_gone'), null, new Set()), false);
  assert.equal(isDetached(null, board, ids), false);
});

test('the open count and the Comments button say how many are open, the icon in words', () => {
  const list = [comment(anchor('p_ideas', 'st_a')), comment(anchor('p_ideas', 'st_a'), 'sent'), comment(anchor('p_ideas', 'sh_b'))];
  assert.equal(openCount(list), 2);
  assert.equal(commentsButtonLabel(2), 'Comments · 2');
  assert.equal(commentsButtonLabel(0), 'Comments');
  assert.equal(commentsIconLabel(2), 'Comments, 2 open');
  assert.equal(commentsIconLabel(0), 'Comments');
});

test('the screen reader hears how many comments an item has, and how many are open, on this page only', () => {
  const list = [
    comment(anchor('p_ideas', 'st_a')),
    comment(anchor('p_ideas', 'st_a'), 'resolved'),
    comment(anchor('p_ideas', 'sh_b')),
    comment(anchor('p_ideas', 'sh_b')),
    comment(anchor('p_ideas', 'st_x'), 'sent'),
    comment(anchor('p_risks', 'st_c')),
    { ...comment(anchor('p_ideas', 'st_a')), anchor: { kind: 'element', selector: 'h1' } as JsonObject },
  ];
  const notes = commentNotes(list, 'p_ideas');
  assert.equal(notes.get('st_a'), '2 comments, 1 open');
  assert.equal(notes.get('sh_b'), '2 open comments');
  assert.equal(notes.get('st_x'), '1 comment');
  assert.equal(notes.has('st_c'), false);
  assert.equal(commentNotes([comment(anchor('p_ideas', 'st_a'))], 'p_ideas').get('st_a'), '1 open comment');
  assert.equal(commentNotes(list, null).size, 0);
});

test('the drawer groups one status by board page, in page order, numbered as the pins, with each item named', () => {
  const a = comment(anchor('p_risks', 'st_c', 'Billing has no owner'));
  const b = comment(anchor('p_ideas', 'st_a', 'Pricing tiers'));
  const c = comment(anchor('p_ideas', 'st_gone', 'An old idea'));
  const d = comment(anchor('p_ideas', 'sh_b', ''), 'resolved');
  const e = comment(anchor('p_gone', 'st_z', 'Lost'));
  const kinds = new Map([['st_a', { kind: 'Sticky note', text: 'Pricing tiers' }], ['st_c', { kind: 'Sticky note', text: 'Billing has no owner' }], ['sh_b', { kind: 'Shape', text: '' }]]);
  const groups = groupBoardComments([a, b, c, d, e], 'open', board, (id) => kinds.get(id));
  assert.deepEqual(groups.map((group) => group.title), ['Ideas', 'Risks', 'A page that was removed']);
  assert.deepEqual(groups[0]?.rows.map((row) => [row.number, row.chip, row.detached]), [
    [2, 'Sticky note “Pricing tiers”', false],
    [3, 'Item “An old idea”', true],
  ]);
  assert.deepEqual(groups[1]?.rows.map((row) => row.number), [1]);
  assert.equal(groups[2]?.rows[0]?.detached, true);
  assert.deepEqual(groupBoardComments([a, b, c, d, e], 'resolved', board, (id) => kinds.get(id))[0]?.rows.map((row) => row.chip), ['Shape']);
});

test('a row names the item by its words now, not the words it had when the comment was made', () => {
  const made = comment(anchor('p_ideas', 'st_a', 'Pricing'));
  const now = (id: string) => (id === 'st_a' ? { kind: 'Sticky note', text: 'Pricing tiers, final' } : undefined);
  assert.equal(groupBoardComments([made], 'open', board, now)[0]?.rows[0]?.chip, 'Sticky note “Pricing tiers, final”');
  // Gone: the words it was made on.
  assert.equal(commentChip(anchor('p_ideas', 'st_gone', 'An old idea'), undefined), 'Item “An old idea”');
});

test('an area takes the items whose middle is inside it, top to bottom, with their words, and hangs on its top right', () => {
  const items = [
    { id: 'b', frame: { x: 100, y: 100, w: 100, h: 100 }, text: 'Second' },
    { id: 'a', frame: { x: 0, y: 0, w: 100, h: 100 }, text: 'First' },
    // Its middle (350, 50) is outside: half in is not in.
    { id: 'c', frame: { x: 250, y: 0, w: 200, h: 100 }, text: 'Half in' },
    { id: 'd', frame: { x: 20, y: 20, w: 10, h: 10 }, text: '' },
  ];
  // The corners in any order.
  const made = areaOk(anchorForArea('p_ideas', { x: 300, y: 250 }, { x: -10, y: -10 }, items));
  assert.deepEqual(made, { kind: 'area', page: 'p_ideas', ids: ['a', 'd', 'b'], rect: { x: -10, y: -10, w: 310, h: 260 }, point: { x: 1, y: 0 }, text: 'First; Second' });
  assert.equal(areaChip(made.ids?.length ?? 0), 'Area with 3 items');
  assert.equal(commentChip(made, undefined), 'Area with 3 items');
});

test('an area keeps the service caps: at most BOARD_ANCHOR_IDS_MAX ids, a side of at least 1 and at most the item cap', () => {
  const many = Array.from({ length: BOARD_ANCHOR_IDS_MAX + 5 }, (_, i) => ({ id: `i${i}`, frame: { x: i, y: i, w: 1, h: 1 }, text: 'x'.repeat(40) }));
  const made = areaOk(anchorForArea('p', { x: 0, y: 0 }, { x: 500, y: 500 }, many));
  assert.equal(made.ids?.length, BOARD_ANCHOR_IDS_MAX);
  assert.ok(made.text.length <= ANCHOR_TEXT_MAX);
  const dot = areaOk(anchorForArea('p', { x: 5, y: 5 }, { x: 5, y: 5 }, []));
  assert.deepEqual([dot.rect.w, dot.rect.h, dot.ids, areaChip(0)], [1, 1, [], 'Empty area']);
  assert.equal(areaOk(anchorForArea('p', { x: 0, y: 0 }, { x: BOARD_ITEM_SIDE_MAX, y: 1 }, [])).rect.w, BOARD_ITEM_SIDE_MAX);
  assert.equal(areaChip(1), 'Area with 1 item');
});

test('an item below or beside the area is not in it, whichever edge it is past', () => {
  const at = (id: string, x: number, y: number) => ({ id, frame: { x, y, w: 10, h: 10 }, text: id });
  // The area is 0..100 both ways; each item's middle is 5 past one edge.
  const items = [at('in', 40, 40), at('below', 40, 100), at('above', 40, -10), at('right', 100, 40), at('left', -10, 40)];
  assert.deepEqual(areaOk(anchorForArea('p', { x: 0, y: 0 }, { x: 100, y: 100 }, items)).ids, ['in']);
});

test('an area off the board or too big is refused with a sentence, never moved to fit', () => {
  const far = anchorForArea('p', { x: 5_000_000, y: 10 }, { x: 5_000_100, y: 110 }, []);
  assert.deepEqual(far, { ok: false, message: AREA_OFF_BOARD_SENTENCE });
  assert.equal(anchorForArea('p', { x: BOARD_COORD_MAX - 10, y: 0 }, { x: BOARD_COORD_MAX + 10, y: 10 }, []).ok, false, 'one corner past the edge');
  assert.equal(anchorForArea('p', { x: -BOARD_COORD_MAX - 1, y: 0 }, { x: 0, y: 10 }, []).ok, false);
  assert.equal(areaOk(anchorForArea('p', { x: BOARD_COORD_MAX - 10, y: -BOARD_COORD_MAX }, { x: BOARD_COORD_MAX, y: 10 - BOARD_COORD_MAX }, [])).rect.x, BOARD_COORD_MAX - 10, 'right at the edge is fine');
  assert.deepEqual(anchorForArea('p', { x: 0, y: 0 }, { x: BOARD_ITEM_SIDE_MAX + 1, y: 10 }, []), { ok: false, message: AREA_TOO_BIG_SENTENCE });
  assert.match(AREA_OFF_BOARD_SENTENCE, /^That area is off the edge of the board\./);
});

test('an area comment is detached only when its page is gone', () => {
  const area: BoardAnchor = { kind: 'area', page: 'p_ideas', ids: ['st_gone'], rect: { x: 0, y: 0, w: 10, h: 10 }, point: { x: 1, y: 0 }, text: '' };
  assert.equal(isDetached(area, board, itemIdsOf(board)), false);
  assert.equal(isDetached({ ...area, page: 'p_gone' }, board, itemIdsOf(board)), true);
});

test('a card names the item by its kind and words, cut short and stripped', () => {
  assert.equal(anchorKind(sticky('a', '')), 'Sticky note');
  assert.equal(anchorKind(undefined), 'Item');
  assert.equal(anchorChip('Shape', ''), 'Shape');
  assert.equal(anchorChip('Sticky note', 'A\u0007 very long sticky note that goes on for longer than a chip can show'), 'Sticky note “A very long sticky note that goes on fo…”');
});

test('the tool and the empty list say how to add a comment, on an item or an area, step by step', () => {
  assert.equal(commentToolHint(false), 'Click an item, or two corners of an area. Esc stops.');
  assert.match(commentToolHint(true), /^Tap an item/);
  assert.doesNotMatch(commentToolHint(true), /Enter|Esc/);
  assert.match(commentToolHint(false, 'area'), /^Click one corner/);
  assert.match(commentToolHint(false, 'corner'), /opposite corner\. Esc cancels/);
  assert.equal(commentToolHint(true, 'corner'), 'Now tap the opposite corner.');
  assert.equal(emptyBody(true, false), 'Press C or pick Comment in the toolbar, then click an item, or two corners of an area, to pin a comment there.');
  assert.equal(emptyBody(true, true), 'Pick Comment in the toolbar or under More tools, then tap an item, or tap two corners for an area.');
  assert.doesNotMatch(emptyBody(true, true), /Press C|click/i);
  assert.match(emptyBody(false, false), /only be looked at/);
  assert.equal(emptyBody(false, true), emptyBody(false, false));
});
