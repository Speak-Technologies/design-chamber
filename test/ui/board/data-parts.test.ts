// The open board's data parts (src/ui/whiteboard/media/data-parts.ts): what is asked for and when, what stays on the
// board meanwhile, and the bound on how much one page asks for.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import { ServiceError } from '../../../src/guest/service-client.ts';
import { BOARD_PART_GONE, BOARD_PART_NOT_DRAWN, BOARD_PART_TOO_MANY, BOARD_PARTS_DRAWN_MAX, partFootText, partNameFor } from '../../../src/shared/board/data-part.ts';
import type { BoardItem } from '../../../src/shared/board/schema.ts';
import type { ChangeEvent } from '../../../src/shared/types.ts';
import { createDataParts } from '../../../src/ui/whiteboard/media/data-parts.ts';

type Ask = { slug: string; part: string; width: string; height: string; scheme: string };
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';

const rig = (t: TestContext, answer: (ask: Ask) => unknown = () => ({ svg: SVG, asOf: '2026-12-19T09:40:00.000Z', title: 'T', state: 'ok' })) => {
  const asks: Ask[] = [];
  const opened: unknown[] = [];
  const refreshed: string[] = [];
  let items: BoardItem[] = [];
  const view = {
    page: () => ({ id: 'pg_1', title: 'One', items }),
    itemFrame: (id: string) => {
      const item = items.find((one) => one.id === id);
      return item === undefined ? undefined : { x: 0, y: 0, w: Number(item.w), h: Number(item.h), rotation: 0 };
    },
    scheme: () => 'light' as const,
    refresh: (ids: readonly string[]) => void refreshed.push(...ids),
  };
  const parts = createDataParts({
    client: {
      // Safe: only the picture route is ever called here.
      call: (async (_route: string, input: { params: { slug: string; part: string }; query: Omit<Ask, 'slug' | 'part'> }) => {
        const ask = { ...input.params, ...input.query };
        asks.push(ask);
        const out = await answer(ask);
        if (out instanceof Error) throw out;
        return out;
      }) as never,
    },
    view: () => view as never,
    open: (ref) => void opened.push(ref),
    time: () => ({ locale: 'en-GB', timeZone: 'UTC' }),
    load: async (src) => ({ src }) as HTMLImageElement,
  });
  t.after(() => parts.dispose());
  const put = (...refs: [string, number, number][]): string[] => {
    items = refs.map(([ref, w, h], n) => ({ id: `dp_${n}`, type: 'data-part', x: 0, y: 0, w, h, ref }) as BoardItem);
    return refs.map(([ref, w, h]) => partNameFor(ref, { x: 0, y: 0, w, h }, 'light') ?? '');
  };
  return { parts, asks, opened, refreshed, put, items: () => items };
};
const wait = (ms = 20): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const event = (slug: string, kind: ChangeEvent['kind']): ChangeEvent => ({ seq: 1, at: '', slug, kind }) as unknown as ChangeEvent;

test('the scene never starts a read; the canvas does, once, and the item is drawn again when it is there', async (t) => {
  const { parts, asks, refreshed, put } = rig(t);
  const [name = ''] = put(['sales#revenue', 480, 320]);
  assert.deepEqual(parts.shown(name), { kind: 'picture', asOf: null });
  await wait();
  assert.equal(asks.length, 0);
  assert.deepEqual(parts.picture(name), { kind: 'loading' });
  parts.picture(name);
  await wait();
  assert.deepEqual(asks, [{ slug: 'sales', part: 'revenue', scheme: 'light', width: '474', height: '288' }]);
  assert.deepEqual(refreshed, ['dp_0']);
  assert.equal(parts.picture(name)?.kind, 'image');
  assert.deepEqual(parts.shown(name), { kind: 'picture', asOf: 'As of 19 Dec 2026, 09:40' });
  assert.equal(parts.picture('assets/a.png'), null, 'a file of the board is not ours');
});

test('a resize keeps the picture it has and asks once, for the size it ends at', async (t) => {
  const { parts, asks, put } = rig(t);
  const [first = ''] = put(['sales#revenue', 480, 320]);
  parts.picture(first);
  await wait();
  for (let w = 490; w <= 600; w += 10) assert.equal(parts.picture(put(['sales#revenue', w, 320])[0] ?? '')?.kind, 'image');
  await wait(400);
  assert.deepEqual(asks.map((ask) => ask.width), ['474', '594']);
});

test('gone, unanswered and hostile answers are one sentence; a page that fails later keeps its last picture', async (t) => {
  let mode: 'gone' | 'other' | 'down' | 'script' | 'ok' = 'gone';
  const { parts, put } = rig(t, () => {
    if (mode === 'gone') return new ServiceError('not-found', 'No.', 404);
    if (mode === 'other') return new ServiceError('conflict', 'Another type.', 409);
    if (mode === 'down') return new ServiceError('internal', 'Down.', 0);
    return { svg: mode === 'script' ? '<svg><script>x</script></svg>' : SVG, asOf: null, title: '', state: 'ok' };
  });
  const [name = ''] = put(['sales#revenue', 480, 320]);
  const next = async (to: typeof mode): Promise<unknown> => {
    mode = to;
    parts.changed({ reset: false, events: [event('sales', 'files')] });
    await wait(260);
    return parts.shown(name);
  };
  parts.picture(name);
  await wait();
  assert.deepEqual(parts.shown(name), { kind: 'message', text: BOARD_PART_GONE });
  assert.deepEqual(await next('other'), { kind: 'message', text: BOARD_PART_GONE });
  assert.deepEqual(await next('down'), { kind: 'message', text: BOARD_PART_NOT_DRAWN });
  assert.deepEqual(await next('script'), { kind: 'message', text: BOARD_PART_NOT_DRAWN });
  assert.deepEqual(await next('ok'), { kind: 'picture', asOf: null });
  assert.deepEqual(await next('down'), { kind: 'picture', asOf: null });
});

test('only a change of that data page reads again, and a burst is one read', async (t) => {
  const { parts, asks, put } = rig(t);
  const [name = ''] = put(['sales#revenue', 480, 320]);
  parts.picture(name);
  await wait();
  parts.changed({ reset: false, events: [event('other', 'files'), event('sales', 'thumb'), event('sales', 'comments')] });
  await wait(260);
  assert.equal(asks.length, 1);
  for (let n = 0; n < 5; n += 1) parts.changed({ reset: false, events: [event('sales', 'data')] });
  await wait(260);
  assert.equal(asks.length, 2);
  parts.changed({ reset: true, events: [] });
  await wait(260);
  assert.equal(asks.length, 3);
});

test('a page of hundreds of parts asks for so many, three at a time, and the rest say why', async (t) => {
  let now = 0;
  let most = 0;
  const { parts, asks, put } = rig(t, async () => {
    now += 1;
    most = Math.max(most, now);
    await wait(1);
    now -= 1;
    return { svg: SVG, asOf: null, title: '', state: 'ok' };
  });
  const names = put(...Array.from({ length: 300 }, (_, n): [string, number, number] => [`sales#p${n}`, 480, 320]));
  for (const name of names) parts.picture(name);
  await wait(400);
  assert.equal(asks.length, BOARD_PARTS_DRAWN_MAX);
  assert.equal(most, 3);
  assert.deepEqual(parts.shown(names[299] ?? ''), { kind: 'message', text: BOARD_PART_TOO_MANY });
  // Most are deleted: there is room, and what is left is asked for.
  const [last = ''] = put(['sales#p299', 480, 320]);
  parts.changed({ reset: true, events: [] });
  await wait(260);
  assert.equal(parts.shown(last).kind, 'picture');
  parts.picture(last);
  await wait();
  assert.equal(asks.at(-1)?.part, 'p299');
});

test('deleting parts makes room for the refused ones by itself; with none refused an edit costs nothing', async (t) => {
  const { parts, asks, put, refreshed } = rig(t);
  const count = BOARD_PARTS_DRAWN_MAX + 2;
  const names = put(...Array.from({ length: count }, (_, n): [string, number, number] => [`sales#p${n}`, 480, 320]));
  for (const name of names) parts.picture(name);
  await wait(300);
  const last = names.at(-1) ?? '';
  assert.deepEqual(parts.shown(last), { kind: 'message', text: BOARD_PART_TOO_MANY });
  // An edit that frees nothing leaves the sentence.
  parts.itemsChanged();
  await wait(400);
  assert.deepEqual(parts.shown(last), { kind: 'message', text: BOARD_PART_TOO_MANY });
  put([`sales#p${count - 1}`, 480, 320]);
  refreshed.length = 0;
  for (let n = 0; n < 5; n += 1) parts.itemsChanged();
  await wait(400);
  assert.deepEqual(parts.shown(last), { kind: 'picture', asOf: null });
  assert.deepEqual(refreshed, ['dp_0'], 'drawn again once');
  parts.picture(last);
  await wait();
  assert.equal(asks.at(-1)?.part, `p${count - 1}`);
  refreshed.length = 0;
  parts.itemsChanged();
  await wait(400);
  assert.deepEqual(refreshed, []);
});

test('a table larger than its box says there is more, on a card with room for the words', () => {
  assert.equal(partFootText({ kind: 'picture', asOf: 'As of today', cut: true }, 480), 'As of today · More on the data page');
  assert.equal(partFootText({ kind: 'picture', asOf: 'As of today', cut: true }, 300), 'As of today');
  assert.equal(partFootText({ kind: 'picture', asOf: null, cut: true }, 300), 'More on the data page');
  assert.equal(partFootText({ kind: 'picture', asOf: 'As of today' }, 480), 'As of today');
  assert.equal(partFootText({ kind: 'picture', asOf: null }, 480), null);
});

test('Open is on one selected data part, by its button and by activating it', (t) => {
  const { parts, opened, put, items } = rig(t);
  put(['sales#revenue', 480, 320], ['not a ref', 480, 320]);
  const [good, bad] = items();
  const [control] = parts.controls([good as BoardItem]);
  assert.equal(control?.text, 'Open');
  control?.run({} as HTMLElement);
  assert.equal(parts.activate(good), true);
  assert.deepEqual(opened, ['sales#revenue', 'sales#revenue']);
  assert.equal(parts.controls([bad as BoardItem])[0]?.disabled, BOARD_PART_GONE);
  assert.deepEqual(parts.controls(items()), []);
  assert.equal(parts.activate({ id: 'st', type: 'sticky' } as BoardItem), false);
});
