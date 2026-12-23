// The order and size of the playback (documentation/specs/phase-5-watch.md, parts 2 and 3): what each save of a board, a
// canvas and a data page becomes. Mutations that must turn this file red are named on the tests they belong to.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { diffBoards } from '../../../src/shared/board/diff.ts';
import { placedPage } from '../../../src/shared/board/present.ts';
import type { BoardFile } from '../../../src/shared/board/schema.ts';
import { boardSteps } from '../../../src/shared/watch/board-steps.ts';
import { canvasSteps, type CanvasView } from '../../../src/shared/watch/canvas-steps.ts';
import { dataSteps } from '../../../src/shared/watch/data-steps.ts';
import { mergeSteps, shareSteps, stepMs, watchName } from '../../../src/shared/watch/pace.ts';
import { SAVE_MS_MAX, SAVE_STEPS_MAX, STEP_MIN_MS, STEP_MS, type WatchStep } from '../../../src/shared/watch/types.ts';
import { board, page, rng } from '../board/helpers.ts';

type Item = Record<string, unknown>;
const steps = (before: BoardFile, after: BoardFile, pageId = 'p1'): WatchStep[] => boardSteps(before, after, diffBoards(before, after), pageId);
const note = (id: string, x: number, y: number, extra: Item = {}): Item => ({ id, type: 'sticky', x, y, w: 200, h: 200, text: id, ...extra });
const section = (id: string, x: number, y: number, extra: Item = {}): Item => ({ id, type: 'section', x, y, w: 800, h: 600, title: id, ...extra });
const arrow = (id: string, from: string, to: string, extra: Item = {}): Item => ({ id, type: 'connector', from: { item: from }, to: { item: to }, ...extra });
const empty = board([page('p1', [])]);
const words = (list: readonly WatchStep[]): string[] => list.map((step) => `${step.kind} ${step.words.key} ${step.words.count} [${step.hold.join(' ')}] @${step.at.join(' ')}`);

/** Where each held id appears; fails when one is in two steps. */
const places = (list: readonly WatchStep[]): Map<string, number> => {
  const at = new Map<string, number>();
  list.forEach((step, index) => {
    for (const id of step.hold) {
      assert.equal(at.has(id), false, `${id} is in one step only`);
      at.set(id, index);
    }
  });
  return at;
};

describe('pace', () => {
  test('a step lasts a quarter of a second to 1.2 s, and a save never plays longer than 12 s', () => {
    assert.deepEqual([stepMs(1), stepMs(10), stepMs(20), stepMs(48), stepMs(1_000)], [STEP_MS, STEP_MS, 600, 250, STEP_MIN_MS]);
    for (let n = 1; n <= SAVE_STEPS_MAX; n += 1) assert.ok(n * stepMs(n) <= SAVE_MS_MAX);
  });

  const one = (n: number, key: WatchStep['words']['key'] = 'note', kind: WatchStep['kind'] = 'add'): WatchStep => ({ id: `s1-${n}`, kind, hold: kind === 'add' ? [`i${n}`] : [], at: [`i${n}`], words: { key, name: null, count: 1 } });

  test('steps that share become one: every id kept, a mix says item, a change that joins an addition is not counted as added', () => {
    assert.deepEqual(mergeSteps([one(1), one(2)]), { id: 's1-1', kind: 'add', hold: ['i1', 'i2'], at: ['i1', 'i2'], words: { key: 'note', name: null, count: 2 } });
    assert.deepEqual(mergeSteps([one(1), one(2, 'shape')]).words, { key: 'item', name: null, count: 2 });
    const mixed = mergeSteps([one(1, 'shape', 'change'), one(2)]);
    assert.deepEqual([mixed.kind, mixed.hold, mixed.at, mixed.words], ['add', ['i2'], ['i1', 'i2'], { key: 'note', name: null, count: 1 }]);
    assert.equal(mergeSteps([one(1)]).words.count, 1);
  });

  test('sharing keeps the order and the cap, and joins only neighbours of one group while there is room', () => {
    const list = Array.from({ length: 100 }, (_, n) => one(n));
    const group = (step: WatchStep): string => (Number(step.id.slice(3)) < 90 ? 'a' : 'b');
    const shared = shareSteps(list, 48, [group]);
    assert.ok(shared.length <= 48);
    assert.deepEqual(shared.flatMap((step) => step.hold), list.flatMap((step) => step.hold));
    for (const step of shared) assert.equal(new Set(step.hold.map((id) => (Number(id.slice(1)) < 90 ? 'a' : 'b'))).size, 1);
    assert.deepEqual(shareSteps(list.slice(0, 48), 48, [group]), list.slice(0, 48), 'nothing to share: untouched');
    assert.equal(shareSteps(list, 48, [(step) => step.id]).length, 48, 'every step its own group: neighbours share anyway');
  });

  test('a name is the agent’s text: cleaned, on one line, 80 characters at most, and none when nothing is left', () => {
    assert.equal(watchName('  Check\u202eout\n page '), 'Checkout page');
    assert.equal(watchName('x'.repeat(200))?.length, 80);
    assert.equal(watchName(' \u0000 '), null);
    assert.equal(watchName(12), null);
    assert.equal(watchName(`${'x'.repeat(79)}🙂`), 'x'.repeat(79), 'an emoji is never cut in half');
  });
});

describe('board', () => {
  test('sections first, then what is in them from the top left, then loose items, arrows last whatever the file says', () => {
    const after = board([
      page('p1', [
        arrow('ar', 'n1', 'loose'),
        note('loose', 3_000, 0),
        note('n3', 20, 300, { in: 's1' }),
        note('n2', 300, 20, { in: 's1' }),
        note('n1', 20, 30, { in: 's1' }),
        note('m1', 1_020, 30, { in: 's2' }),
        section('s2', 1_000, 0),
        section('inner', 500, 400, { in: 's1', w: 200, h: 100 }),
        section('s1', 0, 0),
      ]),
    ]);
    const list = steps(empty, after);
    assert.deepEqual(list.map((step) => step.hold[0]), ['s1', 'inner', 's2', 'n1', 'n2', 'n3', 'm1', 'loose', 'ar']);
    assert.deepEqual(list.map((step) => step.words.key), ['section', 'section', 'section', 'note', 'note', 'note', 'note', 'note', 'arrow']);
    assert.equal(new Set(list.map((step) => step.id)).size, list.length);
  });

  test('one new item is one step; none is none; another page plays nothing', () => {
    const after = board([page('p1', [note('a', 0, 0)]), page('p2', [note('b', 0, 0)])]);
    assert.deepEqual(words(steps(empty, after)), ['add note 1 [a] @a']);
    assert.deepEqual(steps(after, after), []);
    assert.deepEqual(steps(board([page('p1', [note('a', 0, 0)]), page('p2', [])]), after), []);
    assert.deepEqual(steps(empty, after, 'gone'), []);
  });

  for (const size of [1, 40, 3_000]) {
    test(`${size} new items: every one in exactly one step, no arrow before its ends, nothing before what holds it, at most ${SAVE_STEPS_MAX} steps`, () => {
      const random = rng(size);
      const items: Item[] = [];
      const ids: string[] = [];
      for (let n = 0; n < size; n += 1) {
        const id = `i${n}`;
        const roll = random();
        const place = [Math.floor(random() * 20_000), Math.floor(random() * 20_000)] as const;
        if (roll < 0.05) items.push(section(id, ...place));
        else if (roll < 0.08) items.push({ id, type: 'group' });
        else if (roll < 0.3 && ids.length > 1) items.push(arrow(id, ids[Math.floor(random() * ids.length)] as string, ids[Math.floor(random() * ids.length)] as string));
        else {
          const holders = items.filter((item) => item.type === 'section' || item.type === 'group');
          items.push(note(id, ...place, random() < 0.6 && holders.length > 0 ? { in: holders[Math.floor(random() * holders.length)]?.id } : {}));
        }
        ids.push(id);
      }
      // The file's order says nothing about the step order.
      const after = board([page('p1', [...items].sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : 1)))]);
      const list = steps(empty, after);
      const at = places(list);
      assert.deepEqual([...at.keys()].sort(), [...ids].sort());
      assert.ok(list.length <= SAVE_STEPS_MAX && list.length > 0);
      for (const item of items) {
        const mine = at.get(item.id as string) ?? -1;
        if (typeof item.in === 'string') assert.ok((at.get(item.in) ?? 99) <= mine, `${item.id as string} after ${item.in}`);
        // Mutation: put arrows with the loose items: strictly later is what keeps an arrow from pointing at nothing.
        if (item.type === 'connector') for (const end of [item.from, item.to] as { item: string }[]) if (items.find((one) => one.id === end.item)?.type !== 'connector') assert.ok((at.get(end.item) ?? 99) < mine, `${item.id as string} after ${end.item}`);
      }
    });
  }

  const sortKey = (item: Item): string => String((Number(String(item.id).slice(1)) * 7_919) % 10_007).padStart(6, '0');

  test('a new group comes with its first item, also around a section, and a group made of items already there has its own step', () => {
    const after = board([page('p1', [{ id: 'g', type: 'group' }, note('b', 300, 0, { in: 'g' }), note('a', 0, 0, { in: 'g' })])]);
    assert.deepEqual(words(steps(empty, after)), ['add note 1 [g a] @a', 'add note 1 [b] @b']);
    const around = board([page('p1', [{ id: 'g', type: 'group' }, section('s', 0, 0, { in: 'g' }), note('a', 10, 80, { in: 's' })])]);
    assert.deepEqual(steps(empty, around).map((step) => step.hold), [['g', 's'], ['a']]);
    const old = board([page('p1', [note('a', 0, 0)])]);
    const grouped = board([page('p1', [{ id: 'g', type: 'group' }, note('a', 0, 0, { in: 'g' }), note('z', 900, 0), arrow('ar', 'g', 'z')])]);
    const list = steps(old, grouped);
    assert.deepEqual(list.map((step) => step.hold).filter((hold) => hold.length > 0), [['z'], ['g'], ['ar']]);
    assert.deepEqual(list.find((step) => step.hold[0] === 'g')?.at, ['a'], 'a group has no box: the pointer goes to what is in it');
  });

  test('an arrow on an arrow waits for it, and a loop of them still ends', () => {
    const after = board([page('p1', [arrow('a1', 'a2', 'n'), arrow('a2', 'n', 'n'), note('n', 0, 0)])]);
    assert.deepEqual(steps(empty, after).map((step) => step.hold[0]), ['n', 'a2', 'a1']);
    const loop = board([page('p1', [arrow('a1', 'a2', 'a2'), arrow('a2', 'a1', 'a1')])]);
    assert.equal(places(steps(empty, loop)).size, 2);
  });

  test('changed items are visited and never held; the author mark alone and a new order alone are nothing', () => {
    const before = board([page('p1', [note('a', 0, 0), note('b', 300, 0)])]);
    assert.deepEqual(words(steps(before, board([page('p1', [note('a', 0, 0, { text: 'new' }), note('b', 300, 0)])]))), ['change note 1 [] @a']);
    assert.deepEqual(steps(before, board([page('p1', [note('a', 0, 0, { by: 'agent' }), note('b', 300, 0)])])), []);
    assert.deepEqual(steps(before, board([page('p1', [note('b', 300, 0), note('a', 0, 0)])])), []);
  });

  test('an item brought from another page is visited, not held: it was somewhere already', () => {
    const before = board([page('p1', []), page('p2', [note('a', 0, 0)])]);
    assert.deepEqual(words(steps(before, board([page('p1', [note('a', 0, 0)]), page('p2', [])]))), ['change note 1 [] @a']);
  });

  test('what is gone is one step that says how many, first', () => {
    const before = board([page('p1', [note('a', 0, 0), note('b', 300, 0), note('c', 600, 0), { id: 'x', type: 'text', x: 0, y: 900, text: 'x' }, note('d', 900, 0)])]);
    const after = board([page('p1', [note('c', 600, 0), note('d', 900, 0), note('n', 0, 0)])]);
    assert.deepEqual(words(steps(before, after)), ['remove item 3 [] @', 'add note 1 [n] @n']);
    assert.deepEqual(words(steps(before, board([page('p1', before.pages[0]?.items.slice(2) as unknown as Item[])]))), ['remove note 2 [] @']);
  });

  test('a page whose ids all changed is one step with nothing held', () => {
    const many = (prefix: string, count: number): Item[] => Array.from({ length: count }, (_, n) => note(`${prefix}${n}`, n * 300, 0));
    const before = board([page('p1', many('a', 10))]);
    assert.deepEqual(words(steps(before, board([page('p1', many('b', 10))]))), ['note page 1 [] @']);
    // Eight of ten gone is not over 80%, and a page that only lost items was not redrawn.
    const eight = board([page('p1', [...many('a', 10).slice(8), ...many('b', 8)])]);
    assert.equal(steps(before, eight)[0]?.kind, 'remove');
    assert.deepEqual(words(steps(before, board([page('p1', many('a', 1))]))), ['remove note 9 [] @']);
  });

  test('a new mind map is one step; topics added to one play a step per parent, topics changed one step, and none are counted twice', () => {
    const map = (root: Item): Item => ({ id: 'm', type: 'mindmap', x: 0, y: 0, root });
    const small = map({ id: 't0', text: 'Root', children: [{ id: 't1', text: 'One' }] });
    assert.deepEqual(words(steps(empty, board([page('p1', [small])]))), ['add mind-map 1 [m] @m']);
    const grown = map({ id: 't0', text: 'Root!', children: [{ id: 't1', text: 'One', children: [{ id: 't4', text: 'Four' }] }, { id: 't2', text: 'Two', children: [{ id: 't5', text: 'Five' }] }, { id: 't3', text: 'Three' }] });
    const list = steps(board([page('p1', [small])]), board([page('p1', [grown])]));
    assert.deepEqual(words(list), ['add topic 1 [t4] @t4', 'add topic 2 [t2 t3] @t2 t3', 'add topic 1 [t5] @t5', 'change topic 1 [] @t0'].sort((a, b) => order(list, a) - order(list, b)));
    const at = places(list);
    assert.ok((at.get('t2') ?? 9) < (at.get('t5') ?? 0), 'a topic comes after the one it hangs from');
    assert.deepEqual(words(steps(board([page('p1', [grown])]), board([page('p1', [{ ...small, root: { ...(small.root as Item), text: 'Root!' } }])]))), ['remove topic 4 [] @']);
  });
  const order = (list: readonly WatchStep[], word: string): number => words(list).indexOf(word);

  test('what is hidden in the file has no step and is not held', () => {
    assert.deepEqual(words(steps(empty, board([page('p1', [note('a', 0, 0, { hidden: true }), note('b', 300, 0)])]))), ['add note 1 [b] @b']);
  });

  test('items the agent left without a place play in the order they are drawn', () => {
    const after = board([page('p1', [section('s', 0, 0), { id: 'b', type: 'sticky', text: 'b', in: 's' }, { id: 'a', type: 'sticky', text: 'a', in: 's' }])]);
    assert.deepEqual(steps(empty, after).map((step) => step.hold[0]), ['s', 'b', 'a']);
  });
});

describe('a save that only drops places', () => {
  // The user's edit saved where Design Chamber had put things; the agent's older copy has no places.
  const loose = (id: string): Item => ({ id, type: 'sticky', text: id });
  const bare = Array.from({ length: 20 }, (_, n) => loose(`o${n}`));
  const placed = board([page('p1', placedPage(page('p1', bare) as unknown as BoardFile['pages'][number]).items as unknown as Item[])]);
  const fresh = Array.from({ length: 4 }, (_, n) => loose(`n${n}`));
  /** As Design Chamber really saves a place: `x` and `y` only, the size stays the drawing's default. */
  const placedOnly = board([page('p1', (placed.pages[0]?.items as unknown as Item[]).map(({ w: _, h: __, ...item }) => item))]);

  test('an item that stays where it is drawn has no step, so four new notes are four steps', () => {
    for (const before of [placed, placedOnly]) {
      const list = steps(before, board([page('p1', [...bare, ...fresh])]));
      assert.deepEqual(list.map((step) => `${step.kind} ${step.hold.join(' ')}`), ['add n0', 'add n1', 'add n2', 'add n3']);
    }
  });

  test('an item that is drawn somewhere else is still a step, and so is one whose words changed', () => {
    const moved = board([page('p1', [note('a', 0, 0)])]);
    assert.deepEqual(words(steps(moved, board([page('p1', [note('a', 900, 0)])]))), ['change note 1 [] @a']);
    const said = board([page('p1', [{ ...bare[0], text: 'new words' }, ...bare.slice(1)])]);
    assert.deepEqual(words(steps(placed, said)), ['change note 1 [] @o0']);
  });
});

describe('canvas', () => {
  const VIEWPORTS = [{ id: 'laptop', label: 'Laptop', width: 1280, height: 800 }, { id: 'phone', label: 'Phone', width: 390, height: 844 }];
  /** `written`: the screens whose file is there. */
  const canvas = (screens: { id: string; title?: string; viewports?: string[] }[], written: string[], extra: Item = {}): CanvasView =>
    ({ design: { kind: 'canvas', viewports: VIEWPORTS, screens: screens.map((one) => ({ title: one.id, file: `screens/${one.id}.html`, ...one })), ...extra }, files: { screens: Object.fromEntries(screens.map((one) => [one.id, { exists: written.includes(one.id), size: 1, mtime: null }])) } }) as unknown as CanvasView;

  test('only the sizes on show play: a flow at one size gets no second step where nothing appears', () => {
    const screens = [{ id: 'home' }, { id: 'pay' }];
    const laptop = canvasSteps(canvas(screens, []), canvas(screens, ['home', 'pay']), ['screens/home.html', 'screens/pay.html'], (key) => key.endsWith('@laptop'));
    assert.deepEqual(laptop.map((step) => `${step.words.key} ${step.hold.join(' ')}`), ['screen a:home@laptop', 'screen a:pay@laptop']);
    // Shown at Phone, the new screen is still "a screen", on the board that is there.
    const phone = canvasSteps(canvas(screens, []), canvas(screens, ['home']), ['screens/home.html'], (key) => key.endsWith('@phone'));
    assert.deepEqual(phone.map((step) => `${step.kind} ${step.words.key} ${step.hold.join(' ')}`), ['add screen a:home@phone']);
    assert.deepEqual(words(canvasSteps(canvas(screens, ['home']), canvas(screens, ['home']), ['screens/home.html'], (key) => key.endsWith('@phone'))), ['change screen 1 [] @a:home@phone']);
    assert.deepEqual(canvasSteps(canvas(screens, []), canvas(screens, ['home']), [], () => false), []);
  });

  test('the first size of every new screen in list order, then the other sizes, held by board key', () => {
    const list = canvasSteps(canvas([], []), canvas([{ id: 'home', title: 'Home' }, { id: 'pay', title: 'Checkout' }], ['pay', 'home']), ['screens/pay.html', 'screens/home.html']);
    assert.deepEqual(list.map((step) => [step.hold, step.words.key, step.words.name]), [
      [['a:home@laptop'], 'screen', 'Home'],
      [['a:pay@laptop'], 'screen', 'Checkout'],
      [['a:home@phone'], 'screen-size', 'Home, Phone'],
      [['a:pay@phone'], 'screen-size', 'Checkout, Phone'],
    ]);
  });

  test('a listed screen plays when its file is saved, not when it is listed; saved again it is visited', () => {
    const screens = [{ id: 'home' }, { id: 'pay', viewports: ['phone'] }];
    assert.deepEqual(canvasSteps(canvas([], []), canvas(screens, []), ['design.json']), []);
    // Mutation: compare the lists and not the files: the screen never plays.
    assert.deepEqual(canvasSteps(canvas(screens, []), canvas(screens, ['pay']), ['screens/pay.html']).map((step) => step.hold), [['a:pay@phone']]);
    assert.deepEqual(words(canvasSteps(canvas(screens, ['pay', 'home']), canvas(screens, ['pay', 'home']), ['screens/home.html', 'tokens.css'])), ['change screen 1 [] @a:home@laptop']);
  });

  test('a size added to a screen already there is held on its own', () => {
    const list = canvasSteps(canvas([{ id: 'home', viewports: ['laptop'] }], ['home']), canvas([{ id: 'home' }], ['home']), ['design.json']);
    assert.deepEqual(list.map((step) => [step.hold, step.words.key]), [[['a:home@phone'], 'screen-size']]);
  });

  test('drawings and notes are one step with nothing held; screens gone, a style file and a page design play nothing', () => {
    const same = canvas([{ id: 'home' }], ['home']);
    assert.deepEqual(words(canvasSteps(same, same, ['drawings.json'])), ['note drawings 1 [] @']);
    assert.deepEqual(words(canvasSteps(same, canvas([{ id: 'home' }], ['home'], { notes: [{ id: 'n1', kind: 'note', text: 'Hi' }] }), ['design.json', 'drawings.json'])), ['note drawings 1 [] @']);
    assert.deepEqual(canvasSteps(same, canvas([], []), ['design.json']), []);
    assert.deepEqual(canvasSteps(same, same, ['tokens.css']), []);
    const single = { design: { ...same.design, kind: 'page' as const }, files: same.files };
    assert.deepEqual(canvasSteps(single, single, ['screens/home.html', 'drawings.json']), []);
  });

  test('forty screens at two sizes fit the cap, each board in one step, first sizes before the others', () => {
    const screens = Array.from({ length: 40 }, (_, n) => ({ id: `s${n}` }));
    const list = canvasSteps(canvas([], []), canvas(screens, screens.map((one) => one.id)), []);
    const at = places(list);
    assert.ok(list.length <= SAVE_STEPS_MAX);
    assert.equal(at.size, 80);
    for (const { id } of screens) assert.ok((at.get(`a:${id}@laptop`) ?? 99) < (at.get(`a:${id}@phone`) ?? 0));
  });
});

describe('data page', () => {
  const number = (id: string, title: string): Item => ({ id, kind: 'number', title, value: { expr: '1' } });
  const PAGE = {
    schema: 'design-chamber/data@1',
    datasets: [],
    parts: [
      { id: 'tbl', kind: 'table', title: 'Orders', dataset: 'd', columns: [] },
      { id: 'cht', kind: 'bar', title: 'Revenue by region', dataset: 'd', x: { column: 'r' }, y: [], summary: 's' },
      number('rev', 'Revenue'),
      { id: 'txt', kind: 'text', text: 'Hello' },
      { id: 'flt', kind: 'filter', filter: 'f' },
    ],
    layout: { rows: [{ parts: [{ part: 'rev', span: 1 }] }, { parts: [{ part: 'cht', span: 2 }, { part: 'tbl', span: 2 }] }] },
  };

  test('one step per part in layout order, what the layout left out last, filters never', () => {
    assert.deepEqual(dataSteps({ ...PAGE, parts: [] }, PAGE).map((step) => [step.hold, step.words.key, step.words.name]), [
      [['rev'], 'number', 'Revenue'],
      [['cht'], 'chart', 'Revenue by region'],
      [['tbl'], 'table', 'Orders'],
      [['txt'], 'text', null],
    ]);
  });

  test('a text part is called what it is: a heading or text, never a part', () => {
    const page = { schema: 'design-chamber/data@1', datasets: [], parts: [{ id: 'h', kind: 'text', style: 'heading', text: 'Sales' }, { id: 't', kind: 'text', style: 'note', text: 'From the CRM' }] };
    assert.deepEqual(dataSteps(null, page).map((step) => step.words.key), ['heading', 'text']);
  });

  test('a changed part is visited; the same part with its keys in another order is nothing; one that is gone plays nothing', () => {
    const changed = { ...PAGE, parts: [...PAGE.parts.slice(0, 2), number('rev', 'Income'), PAGE.parts[3]] };
    assert.deepEqual(words(dataSteps(PAGE, changed)), ['change number 1 [] @rev']);
    const flipped = { ...PAGE, parts: PAGE.parts.map((part) => Object.fromEntries(Object.entries(part as Item).reverse())) };
    assert.deepEqual(dataSteps(PAGE, flipped), []);
    assert.deepEqual(dataSteps(PAGE, { ...PAGE, parts: PAGE.parts.slice(1) }), []);
  });

  test('a definition that is not one plays nothing, and eighty parts fit the cap', () => {
    assert.deepEqual(dataSteps(null, 'no'), []);
    assert.deepEqual(dataSteps(PAGE, null), []);
    const many = { ...PAGE, layout: undefined, parts: Array.from({ length: 80 }, (_, n) => number(`n${n}`, `N${n}`)) };
    const list = dataSteps(null, many);
    assert.ok(list.length <= SAVE_STEPS_MAX);
    assert.equal(places(list).size, 80);
  });
});
