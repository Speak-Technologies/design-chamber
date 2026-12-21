// The DataCard as data (documentation/specs/phase-4-data.md BD-4): what each read of a part says on screen, the
// picture's checked `data:` URL and accessible name, its size, the age wording and what on the change feed means
// "read again". Pure: no DOM.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { DataPictureResponse } from '../../src/shared/api.ts';
import { ServiceError } from '../../src/guest/service-client.ts';
import {
  asOfLine,
  dataCardView,
  dataChangeTouches,
  NO_PICTURE_TEXT,
  PAGE_GONE_TEXT,
  PART_GONE_TEXT,
  partNote,
  PICTURE_SVG_MAX,
  pictureAlt,
  pictureFailure,
  pictureSizeFor,
  pictureSrc,
  STALE_TEXT,
  type PartRead,
  type TimeOptions,
} from '../../src/ui/model/block-data-card-model.ts';

const TIME: TimeOptions = { locale: 'en-US', timeZone: 'UTC' };
const SIZE = { width: 360, height: 180 };
const svg = (title = 'Revenue', desc = 'A number: $48,210, up 12%.') =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="180" viewBox="0 0 360 180" role="img" aria-label="${title}"><title>${title}</title><desc>${desc}</desc><rect width="360" height="180"/></svg>`;
const picture = (over: Partial<DataPictureResponse> = {}): DataPictureResponse => ({ svg: svg(), asOf: '2026-12-19T09:40:00.000Z', title: 'Revenue', state: 'ok', ...over });
const ready = (over: Partial<Extract<PartRead, { state: 'ready' }>> = {}): PartRead => ({ state: 'ready', picture: picture(), stale: false, message: null, ...over });
const view = (read: PartRead, phone = false) => dataCardView(read, SIZE, TIME, phone);

// ---------------------------------------------------------------- the states

test('ready: the picture, the title, the age and nothing else to say', () => {
  const v = view(ready());
  assert.ok(v.kind === 'ready');
  if (v.kind !== 'ready') return;
  assert.equal(v.title, 'Revenue');
  assert.ok(v.src?.startsWith('data:image/svg+xml;base64,'));
  assert.equal(v.alt, 'Revenue. A number: $48,210, up 12%.');
  assert.equal(v.asOf, 'As of Dec 19, 2026, 09:40');
  assert.equal(v.note, null);
  assert.deepEqual(v.ratio, SIZE);
});

test('stale: the picture stays and one plain sentence says the numbers may be old', () => {
  const v = view(ready({ stale: true }));
  assert.ok(v.kind === 'ready' && v.src !== null);
  if (v.kind === 'ready') assert.equal(v.note, STALE_TEXT);
});

test('the source failed: the picture the service drew (its own sentence) and that sentence under it', () => {
  const read = ready({ picture: picture({ state: 'error', asOf: null }), message: 'Couldn’t load tickets.csv: the file was being written.' });
  const v = view(read);
  assert.ok(v.kind === 'ready');
  if (v.kind !== 'ready') return;
  assert.equal(v.note, 'Couldn’t load tickets.csv: the file was being written.');
  assert.equal(v.asOf, null, 'no age when there is no good read');
  assert.ok(v.src !== null);
  // Without a message, a plain fallback.
  const bare = view(ready({ picture: picture({ state: 'error' }), message: null }));
  assert.ok(bare.kind === 'ready' && bare.note === 'This part couldn’t be worked out. Try again in a moment.');
});

test('other part states have their own sentence', () => {
  const note = (state: DataPictureResponse['state']) => partNote({ state: 'ready', picture: picture({ state }), stale: false, message: null });
  assert.equal(note('empty'), 'This part has nothing to show yet.');
  assert.equal(note('no-rows'), 'There are no rows to show.');
  assert.equal(note('too-many'), 'This part is too big to show here. Open the data page to see it.');
});

test('the part is gone: the sentence and no button at all', () => {
  const v = view({ state: 'part-gone' });
  assert.deepEqual(v, { kind: 'notice', icon: 'chart', text: PART_GONE_TEXT, action: null });
  assert.equal(PART_GONE_TEXT, 'This part isn’t there any more.');
});

test('the data page is gone: its own sentence and no button', () => {
  const v = view({ state: 'page-gone' });
  assert.ok(v.kind === 'notice' && v.text === PAGE_GONE_TEXT && v.action === null);
  assert.equal(PAGE_GONE_TEXT, 'This data page isn’t here any more.');
});

test('a newer build\'s or another type\'s folder: the service\'s sentence, no button', () => {
  const v = view({ state: 'unavailable', text: 'This item was made by a newer version of Design Chamber.' });
  assert.deepEqual(v, { kind: 'notice', icon: 'folder', text: 'This item was made by a newer version of Design Chamber.', action: null });
});

test('a text part has no picture: its sentence, and Open is the way on', () => {
  const v = view({ state: 'no-picture', text: 'A text part has no picture.' });
  assert.ok(v.kind === 'notice' && v.action === 'open');
});

test('the service is down: a sentence and Try again, worded for a phone and for a paused extension', () => {
  const desktop = view({ state: 'error', paused: false });
  assert.ok(desktop.kind === 'notice' && desktop.action === 'retry' && desktop.text === 'Design Chamber isn’t responding.');
  const phone = view({ state: 'error', paused: false }, true);
  assert.ok(phone.kind === 'notice' && phone.text.includes('on your computer'));
  const paused = view({ state: 'error', paused: true });
  assert.ok(paused.kind === 'notice' && paused.text === 'Design Chamber is paused.' && paused.action === 'retry');
});

test('a picture that cannot be shown says so and keeps the card', () => {
  const v = view(ready({ picture: picture({ svg: '<script>alert(1)</script>' }) }));
  assert.ok(v.kind === 'ready');
  if (v.kind === 'ready') assert.deepEqual([v.src, v.note], [null, NO_PICTURE_TEXT]);
});

// ---------------------------------------------------------------- what a failed picture means

test('pictureFailure: not found asks the page, the rest has its own meaning', () => {
  assert.equal(pictureFailure(new ServiceError('not-found', 'x')), 'missing');
  assert.deepEqual(pictureFailure(new ServiceError('conflict', "That item isn't a data page.")), { state: 'unavailable', text: 'That item isn’t a data page.' });
  assert.deepEqual(pictureFailure(new ServiceError('invalid', 'A text part has no picture.')), { state: 'no-picture', text: 'A text part has no picture.' });
  assert.deepEqual(pictureFailure(new ServiceError('DISABLED', 'paused')), { state: 'error', paused: true });
  assert.deepEqual(pictureFailure(new ServiceError('REQUEST_FAILED', 'down')), { state: 'error', paused: false });
  assert.deepEqual(pictureFailure(new Error('boom')), { state: 'error', paused: false });
  assert.deepEqual(pictureFailure(new ServiceError('conflict', '')), { state: 'unavailable', text: PAGE_GONE_TEXT }, 'an empty sentence falls back');
});

// ---------------------------------------------------------------- the picture

test('pictureSrc: only a plain SVG within the cap becomes an image URL', () => {
  const src = pictureSrc(svg('A & B', 'x'));
  assert.ok(src?.startsWith('data:image/svg+xml;base64,'));
  assert.equal(Buffer.from((src ?? '').split(',')[1] ?? '', 'base64').toString('utf8'), svg('A & B', 'x'), 'the bytes are what the service sent, multi-byte text included');
  assert.ok(pictureSrc(svg('Café 日本', 'x'))?.length);
  for (const bad of ['', '   ', 'not svg', '<html></html>', '<svg><script>alert(1)</script></svg>', '<svg><foreignObject/></svg>', '<svg onload="x()"></svg>', '<svg><image onerror="x()"/></svg>', null, undefined, 5, {}]) {
    assert.equal(pictureSrc(bad), null, String(bad));
  }
  assert.equal(pictureSrc(`<svg>${'a'.repeat(PICTURE_SVG_MAX)}</svg>`), null, 'over the cap');
  assert.ok(pictureSrc(`<svg>${'a'.repeat(PICTURE_SVG_MAX - 20)}</svg>`)?.length, 'big but within the cap');
});

test('pictureSrc: a part titled like an attribute is a picture, a real event handler is not', () => {
  for (const title of ['Users online = 42', 'Where one = 1 store', 'once = 1', 'Revenue', 'Sales\nonline = yes']) {
    assert.ok(pictureSrc(svg(title, 'x'))?.startsWith('data:image/svg+xml;base64,'), `text "${title}" is only text`);
  }
  assert.ok(pictureSrc(svg('Users online = 42', 'Where one = 1 store')), 'the same words inside a quoted attribute value are text too');
  const handlers = [
    '<svg><rect onload=x /></svg>',
    '<svg/onload=x>',
    '<svg><g onclick = "y"></g></svg>',
    '<svg><g ONCLICK="y"></g></svg>',
    '<svg><g\tonclick\t=\t"y"></g></svg>',
    '<svg><g\nonclick\n=\n"y"></g></svg>',
    '<svg><g id="a"onclick="y"></g></svg>',
    "<svg><g id='a'onclick='y'></g></svg>",
    '<svg><g/onclick=y></g></svg>',
    '<svg><script>x()</script></svg>',
    '<svg><SCRIPT>x()</SCRIPT></svg>',
    '<svg><foreignObject></foreignObject></svg>',
    '<svg><iframe></iframe></svg>',
    '<svg><object></object></svg>',
    '<svg><embed></embed></svg>',
    '<svg>< script>x()</script></svg>',
    '<svg><g aria-label="a b" onclick="y"></g></svg>',
    '<svg><g data=a onclick=y></g></svg>',
    '<svg><g a="x onclick=y></g></svg>',
    '<svg><g a=\'it"s\' onclick="y"></g></svg>',
  ];
  for (const bad of handlers) assert.equal(pictureSrc(bad), null, JSON.stringify(bad));
});

test('pictureAlt: the title, then what the picture says; markup stays text', () => {
  assert.equal(pictureAlt(svg('Orders by day', 'A line chart with 2 series and 90 points. Orders rose.'), 'x'), 'Orders by day. A line chart with 2 series and 90 points. Orders rose.');
  assert.equal(pictureAlt(svg('Revenue', 'Revenue: 5'), 'x'), 'Revenue: 5', 'a description that starts with the title is not said twice');
  assert.equal(pictureAlt(svg('A &amp; B &lt;i&gt;', ''), 'x'), 'A & B <i>');
  assert.equal(pictureAlt('<svg></svg>', 'Fallback title'), 'Fallback title', 'no title in the picture: the part\'s');
  assert.equal(pictureAlt('', ''), '');
});

test('pictureSizeFor: steps of 40 px, between 240 and 520 wide, never taller than 200', () => {
  assert.deepEqual(pictureSizeFor(0), { width: 240, height: 120 });
  assert.deepEqual(pictureSizeFor(Number.NaN), { width: 240, height: 120 });
  assert.deepEqual(pictureSizeFor(-50), { width: 240, height: 120 });
  assert.deepEqual(pictureSizeFor(292), { width: 280, height: 140 });
  assert.deepEqual(pictureSizeFor(318), { width: 320, height: 160 });
  assert.deepEqual(pictureSizeFor(454), { width: 440, height: 200 });
  assert.deepEqual(pictureSizeFor(5000), { width: 520, height: 200 });
  for (let w = 0; w <= 1200; w += 7) {
    const s = pictureSizeFor(w);
    assert.ok(s.width >= 240 && s.width <= 520 && s.width % 40 === 0 && s.height >= 120 && s.height <= 200 && s.height % 20 === 0, `${w}: ${JSON.stringify(s)}`);
  }
});

// ---------------------------------------------------------------- when

test('asOfLine: the data page\'s own wording, in the reader\'s zone and locale', () => {
  assert.equal(asOfLine('2026-12-19T09:40:00.000Z', TIME), 'As of Dec 19, 2026, 09:40');
  assert.equal(asOfLine('2026-12-19T09:40:00.000Z', { locale: 'en-GB', timeZone: 'UTC' }), 'As of 19 Dec 2026, 09:40');
  assert.equal(asOfLine('2026-12-19T23:30:00.000Z', { locale: 'en-GB', timeZone: 'Asia/Tokyo' }), 'As of 20 Dec 2026, 08:30');
  assert.equal(asOfLine(null, TIME), null);
  assert.equal(asOfLine('not a date', TIME), null);
  assert.equal(asOfLine('2026-12-19T09:40:00.000Z', { locale: 'not a locale', timeZone: 'Nowhere/Land' })?.startsWith('As of '), true, 'a bad locale or zone never throws');
  assert.ok(!/[  ]/.test(asOfLine('2026-12-19T09:40:00.000Z', TIME) ?? ''), 'plain spaces only');
});

// ---------------------------------------------------------------- following

test('dataChangeTouches: this page\'s data, files, title and folder, a restart, a root change', () => {
  const at = (slug: string | null, kind: Parameters<typeof dataChangeTouches>[0]['events'][number]['kind']) => dataChangeTouches({ reset: false, events: [{ slug, kind }] }, 'sales');
  for (const kind of ['data', 'files', 'design', 'added', 'removed'] as const) assert.equal(at('sales', kind), true, kind);
  assert.equal(at(null, 'root'), true);
  assert.equal(dataChangeTouches({ reset: true, events: [] }, 'sales'), true, 'the service started over');
  for (const kind of ['thumb', 'checks', 'comments', 'versions', 'open', 'activity', 'page-state'] as const) assert.equal(at('sales', kind), false, kind);
  assert.equal(at('other', 'data'), false, 'another page');
  assert.equal(dataChangeTouches({ reset: false, events: [] }, 'sales'), false);
});
