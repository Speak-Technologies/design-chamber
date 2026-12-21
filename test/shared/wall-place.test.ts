// placeBoards (library and canvas AD-C2). Mutations named in LIB §Q: remove the overlap test in rule 3
// (the property test goes red); place units without offset (the unit test goes red).

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { artboardBox, layoutWall } from '../../src/guest/camera.ts';
import { LAYOUT_SCHEMA, type LayoutJson } from '../../src/shared/layout-json.ts';
import { NOTE_ABOVE_GAP, WALL_GAP, WORLD_HALF } from '../../src/shared/limits.ts';
import type { AgentNote, Screen, Viewport } from '../../src/shared/types.ts';
import { arrangedOrder, boardKeyOf, NOTE_DEFAULT_SIZE, placeBoards, tidyPatch, unitKeyOf, type PlaceBox, type PlaceInput } from '../../src/shared/wall-place.ts';
import { NO_CHOICES, planWall } from '../../src/shared/wall-rows.ts';
import { DIRECTION_HEAD_ROOM, DIRECTION_LINE_ROOM, headRoomFor, PAUSED_LINE_ROOM, spaceGroupRows, wallRows } from '../../src/ui/model/directions-model.ts';

const LAPTOP: Viewport = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 };
const PHONE: Viewport = { id: 'phone', label: 'Phone', width: 390, height: 844 };
const VIEWPORTS = [LAPTOP, PHONE];
const screen = (id: string, over: Partial<Screen> = {}): Screen => ({ id, title: id[0]?.toUpperCase() + id.slice(1), file: `screens/${id}.html`, ...over });
const flow = { key: 'checkout', name: 'Checkout' };
const row = { key: 'cards', name: 'Cards' };
const SCREENS: Screen[] = [
  screen('home'),
  screen('cart', { flow }),
  screen('pay', { flow }),
  screen('done', { flow }),
  screen('pricing'),
  screen('pricing-a', { direction: { of: 'pricing', letter: 'A', name: 'Bold' } }),
  screen('card-a', { row, viewports: ['phone'] }),
  screen('card-b', { row, viewports: ['phone'] }),
  screen('about', { viewports: ['laptop'] }),
];

/** Today's page geometry, exactly as `board-set.ts` `rebuild()` lays the wall out. */
const agentOf = (screens: readonly Screen[] = SCREENS) => {
  const plan = planWall(screens, VIEWPORTS, NO_CHOICES);
  const placed = layoutWall(wallRows(screens, plan), VIEWPORTS);
  const headRoom = headRoomFor({ base: DIRECTION_HEAD_ROOM, compact: false, wallWidth: placed.bounds?.width ?? 0, hasLongRows: plan.flows.rows.size > 0 || plan.rowGroups.rows.size > 0 });
  const spaced = spaceGroupRows(placed, plan, headRoom, DIRECTION_LINE_ROOM, PAUSED_LINE_ROOM);
  return { plan, spaced };
};

const inputOf = (layout: LayoutJson | null, notes: AgentNote[] = [], screens: readonly Screen[] = SCREENS): PlaceInput => {
  const { plan, spaced } = agentOf(screens);
  return {
    wall: 'main',
    cells: spaced.layout.artboards.map((cell) => ({ screen: cell.screen ?? '', viewport: cell.viewport.id, box: artboardBox(cell) })),
    heads: spaced.heads,
    plan,
    layout,
    notes,
  };
};

const layout = (over: Omit<LayoutJson, 'schema'>): LayoutJson => ({ schema: LAYOUT_SCHEMA, ...over });
const overlaps = (a: PlaceBox, b: PlaceBox): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test("no layout and no notes: every box is exactly today's spaceGroupRows box", () => {
  const { spaced } = agentOf();
  const placement = placeBoards(inputOf(null));
  assert.deepEqual(
    placement.boards.map((board) => board.box),
    spaced.layout.artboards.map(artboardBox),
  );
  assert.deepEqual(JSON.stringify([...placement.heads]), JSON.stringify([...spaced.heads]));
  assert.deepEqual(placement.bounds, spaced.layout.bounds);
  assert.equal(placement.arrangedAny, false);
  assert.ok(placement.boards.every((board) => board.origin === 'agent' && !board.locked && board.groupTag === null));
  assert.deepEqual(placement.notes, []);
  // An empty layout file is the same as none.
  assert.deepEqual(placeBoards(inputOf(layout({}))).boards, placement.boards);
});

test('rule 1: an arranged artboard sits at its stored box, keeping its size unless resized', () => {
  const placement = placeBoards(inputOf(layout({ boards: { [boardKeyOf('home', 'laptop')]: { wall: 'main', x: -5000, y: 7000 }, [boardKeyOf('about', 'laptop')]: { wall: 'main', x: 9000, y: 9000, w: 1000, h: 500 } } })));
  const home = placement.boards.find((board) => board.key === 'a:home@laptop');
  assert.deepEqual(home?.box, { x: -5000, y: 7000, width: LAPTOP.width, height: LAPTOP.height + 28 });
  assert.equal(home?.origin, 'arranged');
  assert.deepEqual(placement.boards.find((board) => board.key === 'a:about@laptop')?.box, { x: 9000, y: 9000, width: 1000, height: 500 });
  assert.equal(placement.arrangedAny, true);
});

test('rule 2: a grouped row moves with its header; each member keeps its offset inside the row', () => {
  const before = placeBoards(inputOf(null));
  const head = before.heads.get('cart');
  assert.ok(head !== undefined);
  const rowBoards = before.boards.filter((board) => board.unit === 'cart');
  const left = Math.min(head.x, ...rowBoards.map((board) => board.box.x));
  const top = Math.min(head.y, ...rowBoards.map((board) => board.box.y));
  const after = placeBoards(inputOf(layout({ boards: { [unitKeyOf('cart')]: { wall: 'main', x: left + 3000, y: top - 4000 } } })));
  for (const board of rowBoards) {
    const moved = after.boards.find((one) => one.key === board.key);
    assert.deepEqual(moved?.box, { ...board.box, x: board.box.x + 3000, y: board.box.y - 4000 }, board.key);
    assert.equal(moved?.origin, 'arranged');
  }
  assert.deepEqual(after.heads.get('cart'), { ...head, x: head.x + 3000, y: head.y - 4000 });
  assert.equal(after.units.get('cart'), 'arranged');
});

test('a member pulled out of its row carries its group tag; the rest of the row stays together', () => {
  const placement = placeBoards(inputOf(layout({ boards: { [boardKeyOf('pay', 'laptop')]: { wall: 'main', x: -9000, y: -9000 }, [boardKeyOf('pricing-a', 'laptop')]: { wall: 'main', x: -9000, y: -12000 }, [boardKeyOf('card-b', 'phone')]: { wall: 'main', x: -9000, y: -15000 } } })));
  const tag = (key: string) => placement.boards.find((board) => board.key === key)?.groupTag;
  assert.equal(tag('a:pay@laptop'), 'Checkout · step 2');
  assert.equal(tag('a:pricing-a@laptop'), 'Pricing · A');
  assert.equal(tag('a:card-b@phone'), 'Cards row');
  assert.equal(tag('a:cart@laptop'), null);
  assert.equal(placement.boards.find((board) => board.key === 'a:pay@laptop')?.unit, 'cart', 'still part of its group');
});

/** A small seeded generator, so a failing case can be replayed. */
const random = (seed: number) => {
  let state = seed >>> 0;
  return (): number => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
};

test('property: the new lane never overlaps an arranged box, and placement is deterministic', () => {
  const { spaced } = agentOf();
  const bounds = spaced.layout.bounds ?? { x: 0, y: 0, width: 1, height: 1 };
  const keys = [...spaced.layout.artboards.map((cell) => boardKeyOf(cell.screen ?? '', cell.viewport.id)), ...spaced.heads.keys()].map((key) => (key.startsWith('a:') ? key : unitKeyOf(key)));
  for (let seed = 1; seed <= 400; seed += 1) {
    const next = random(seed);
    const boards: Record<string, { wall: string; x: number; y: number }> = {};
    for (const key of keys) {
      if (next() < 0.35) boards[key] = { wall: 'main', x: Math.round(bounds.x + (next() - 0.2) * bounds.width), y: Math.round(bounds.y + (next() - 0.2) * bounds.height) };
    }
    const input = inputOf(layout({ boards }));
    const placement = placeBoards(input);
    const arranged = placement.boards.filter((board) => board.origin === 'arranged').map((board) => board.box);
    const arrangedHeads = [...placement.units].filter(([, origin]) => origin === 'arranged').flatMap(([rowId]) => (placement.heads.get(rowId) ? [placement.heads.get(rowId) as PlaceBox] : []));
    const fixed = [...arranged, ...arrangedHeads];
    const others = placement.boards.filter((board) => board.origin !== 'arranged');
    for (const board of others) {
      for (const box of fixed) assert.equal(overlaps(board.box, box), false, `seed ${seed}: ${board.key} (${board.origin}) overlaps an arranged box`);
    }
    const lane = placement.boards.filter((board) => board.origin === 'new-lane');
    for (const board of lane) {
      for (const other of others) if (other !== board && other.unit !== board.unit) assert.equal(overlaps(board.box, other.box), false, `seed ${seed}: lane ${board.key} overlaps ${other.key}`);
    }
    if (arranged.length === 0 && arrangedHeads.length === 0) assert.equal(lane.length, 0, `seed ${seed}: no lane without an arranged board`);
    assert.deepEqual(placeBoards(input), placement, `seed ${seed}: deterministic`);
  }
});

test('the new lane starts right of everything arranged or kept, top aligned with the arranged area', () => {
  const home = boardKeyOf('home', 'laptop');
  // Put home right on top of "about" (the last row), so about must move to the lane.
  const { spaced } = agentOf();
  const about = spaced.layout.artboards.find((cell) => cell.screen === 'about');
  assert.ok(about !== undefined);
  const placement = placeBoards(inputOf(layout({ boards: { [home]: { wall: 'main', x: about.label.x, y: about.label.y } } })));
  const lane = placement.boards.filter((board) => board.origin === 'new-lane');
  assert.deepEqual(lane.map((board) => board.key), ['a:about@laptop']);
  const others = placement.boards.filter((board) => board.origin !== 'new-lane');
  const right = Math.max(...others.map((board) => board.box.x + board.box.width), ...[...placement.heads.values()].map((box) => box.x + box.width));
  assert.equal(lane[0]?.box.x, right + WALL_GAP);
  assert.equal(lane[0]?.box.y, about.label.y);
});

test('rule 6: boxes stay inside the world', () => {
  const placement = placeBoards(inputOf(layout({ boards: { [boardKeyOf('home', 'laptop')]: { wall: 'main', x: WORLD_HALF, y: -WORLD_HALF } } })));
  const box = placement.boards.find((board) => board.key === 'a:home@laptop')?.box;
  assert.deepEqual(box, { x: WORLD_HALF - LAPTOP.width, y: -WORLD_HALF, width: LAPTOP.width, height: LAPTOP.height + 28 });
});

test('positions on another wall do not apply; locks only flag', () => {
  const placement = placeBoards(inputOf(layout({ boards: { [boardKeyOf('home', 'laptop')]: { wall: 'admin', x: 1, y: 1 } }, locks: { boards: [boardKeyOf('home', 'phone'), unitKeyOf('cart')] } })));
  assert.equal(placement.arrangedAny, false);
  assert.equal(placement.boards.find((board) => board.key === 'a:home@phone')?.locked, true);
  assert.ok(placement.boards.filter((board) => board.unit === 'cart').every((board) => board.locked));
  assert.equal(placement.boards.find((board) => board.key === 'a:home@laptop')?.locked, false);
});

test('rule 5: notes above a screen, at a point, stacked left, edited, deleted, and the user notes', () => {
  const notes: AgentNote[] = [
    { id: 'title', kind: 'note', text: 'Checkout', at: { above: 'pay' } },
    { id: 'pin', kind: 'sticky', text: 'Here', at: { x: 10, y: 20 }, color: 'pink' },
    { id: 'loose', kind: 'note', text: 'Left' },
    { id: 'gone', kind: 'note', text: 'Deleted by the user' },
    { id: 'moved', kind: 'note', text: 'Was here', at: { x: 0, y: 0 } },
  ];
  const userNotes: LayoutJson['notes'] = [
    { id: 'mine', kind: 'sticky', wall: 'main', x: 1, y: 2, w: 3, h: 4, text: 'Mine' },
    { id: 'other', kind: 'note', wall: 'admin', x: 1, y: 2, w: 3, h: 4, text: 'Elsewhere' },
    { id: 'link', kind: 'arrow', wall: 'main', from: 'n:mine', to: 'a:home@laptop', shape: 'straight' },
  ];
  const placement = placeBoards(inputOf(layout({ notes: userNotes, noteEdits: { gone: { deleted: true }, moved: { box: { x: 7, y: 8, w: 9, h: 10 }, text: 'Now here' } } }), notes));
  const byId = new Map(placement.notes.map((note) => [note.id, note]));
  const head = placement.heads.get('cart');
  assert.ok(head !== undefined);
  assert.deepEqual(byId.get('title')?.box, { x: head.x, y: head.y - NOTE_ABOVE_GAP - NOTE_DEFAULT_SIZE.note.height, ...NOTE_DEFAULT_SIZE.note });
  assert.deepEqual(byId.get('pin')?.box, { x: 10, y: 20, ...NOTE_DEFAULT_SIZE.sticky });
  const wallLeft = Math.min(...placement.boards.map((board) => board.box.x));
  assert.equal(byId.get('loose')?.box.x, wallLeft - WALL_GAP - NOTE_DEFAULT_SIZE.note.width);
  assert.equal(byId.has('gone'), false);
  const moved = byId.get('moved');
  assert.deepEqual(moved?.box, { x: 7, y: 8, width: 9, height: 10 });
  assert.equal(moved?.kind === 'note' ? moved.text : null, 'Now here');
  assert.equal(moved?.edited, true);
  assert.equal(byId.get('mine')?.source, 'user');
  assert.equal(byId.has('other'), false);
  assert.deepEqual(placement.arrows.map((arrow) => arrow.key), ['k:link']);
});

test('tidyPatch removes the stored positions on the wall, keeps locked ones and counts them', () => {
  const stored = layout({
    boards: { 'a:home@laptop': { wall: 'main', x: 1, y: 1 }, 'r:cart': { wall: 'main', x: 1, y: 1 }, 'a:gone@laptop': { wall: 'main', x: 1, y: 1 }, 'a:about@laptop': { wall: 'admin', x: 1, y: 1 } },
    locks: { boards: ['r:cart'] },
  });
  assert.deepEqual(tidyPatch(stored, 'main'), { patch: [{ remove: ['boards', 'a:home@laptop'] }, { remove: ['boards', 'a:gone@laptop'] }], locked: 1 });
  assert.deepEqual(tidyPatch(stored, 'main', ['r:cart', 'a:home@laptop']), { patch: [{ remove: ['boards', 'a:home@laptop'] }], locked: 1 });
  assert.deepEqual(tidyPatch(null, 'main'), { patch: [], locked: 0 });
});

test('arrangedOrder reads left to right, top to bottom', () => {
  assert.deepEqual(arrangedOrder(placeBoards(inputOf(null))), ['home', 'cart', 'pay', 'done', 'pricing', 'pricing-a', 'card-a', 'card-b', 'about']);
  const moved = placeBoards(inputOf(layout({ boards: { [boardKeyOf('about', 'laptop')]: { wall: 'main', x: -20000, y: -20000 }, [boardKeyOf('home', 'laptop')]: { wall: 'main', x: -10000, y: -20000 }, [boardKeyOf('home', 'phone')]: { wall: 'main', x: -10000, y: 50000 } } })));
  assert.deepEqual(arrangedOrder(moved).slice(0, 2), ['about', 'home']);
});

// QA PR 2 round 1: `constructor` is a valid note id and `noteEdits` is a plain object, so only an own entry is an edit.
test('rule 5: an agent note called constructor or toString is not edited by the prototype', () => {
  const notes: AgentNote[] = ['constructor', 'toString', 'valueOf', '__proto__'].map((id) => ({ id, kind: 'note', text: `Note ${id}` }));
  for (const stored of [null, layout({}), layout({ noteEdits: {} })]) {
    const placement = placeBoards(inputOf(stored, notes));
    assert.deepEqual(
      placement.notes.map((note) => ({ id: note.id, edited: note.edited, text: 'text' in note ? note.text : null })),
      notes.map((note) => ({ id: note.id, edited: false, text: note.text })),
    );
  }
  const edited = placeBoards(inputOf(layout({ noteEdits: { constructor: { text: 'Mine' } } }), notes));
  assert.deepEqual(edited.notes.map((note) => note.edited), [true, false, false, false]);
});
