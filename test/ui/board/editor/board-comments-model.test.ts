// Comments on a whiteboard's items (WB AD-20, src/ui/whiteboard/editor/board-comments-model.ts): the anchor a new
// comment gets, which comments lost their item, the open count and its labels, the screen-reader notes and the
// drawer's groups. Each test names what it protects; a changed rule turns one red.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { TypedComment } from '../../../../src/shared/artifact-types.ts';
import type { BoardAnchor, BoardFile, BoardItem } from '../../../../src/shared/board/schema.ts';
import { ANCHOR_TEXT_MAX } from '../../../../src/shared/limits.ts';
import type { JsonObject } from '../../../../src/shared/types.ts';
import {
  anchorChip,
  anchorForItem,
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
  const kinds = new Map([['st_a', 'Sticky note'], ['st_c', 'Sticky note'], ['sh_b', 'Shape']]);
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

test('a card names the item by its kind and words, cut short and stripped', () => {
  assert.equal(anchorKind(sticky('a', '')), 'Sticky note');
  assert.equal(anchorKind(undefined), 'Item');
  assert.equal(anchorChip('Shape', ''), 'Shape');
  assert.equal(anchorChip('Sticky note', 'A\u0007 very long sticky note that goes on for longer than a chip can show'), 'Sticky note “A very long sticky note that goes on fo…”');
});

test('the tool and the empty list say how to add a comment; the rail says where to go instead', () => {
  assert.match(commentToolHint(false), /Click an item/);
  assert.match(commentToolHint(false), /Enter/);
  assert.match(commentToolHint(true), /^Tap an item/);
  assert.match(emptyBody(true), /Press C/);
  assert.match(emptyBody(false), /full screen/);
});
