// The whiteboard look's targets and plan (documentation/specs/phase-4-agent-playbook.md C.3, PB-4a; whiteboard
// technical AD-26 "Close-ups and areas"): the five targets parse strictly, a hostile one is a sentence and never a
// throw, ids are looked up as own keys only, and every region is drawn at scale 0.5 or more, within 1,600 px a
// side, at most six tiles, with the "Showing 6 of N" note past them.
// Mutations that must turn it red: look an id up on a plain object (`index[id]`); drop the region caps; draw below
// half size; let an unknown id through; echo a bidi or control character back.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { PAGE_MARGIN, DETAIL_MARGIN } from '../../../src/shared/board/picture-plan.ts';
import { BOARD_ANCHOR_IDS_MAX, BOARD_COORD_MAX, BOARD_LOOK_ITEM_MARGIN, LOOK_SCALE_MIN, LOOK_SIDE_MAX, LOOK_TILES_MAX } from '../../../src/shared/limits.ts';
import type { Rect } from '../../../src/shared/types.ts';
import { parseLookInput } from '../../../src/plugin/look-tool.ts';
import { parseLookArgs } from '../../../src/service/check/report-text.ts';
import { boardLookPart, lookBoardCutSentence, lookTiling, planBoardLook, type BoardLookIndex } from '../../../src/service/look/board-plan.ts';
import {
  boardWhatText,
  LOOK_BOARD_IDS_SENTENCE,
  LOOK_BOARD_REGION_SENTENCE,
  LOOK_BOARD_TARGETS,
  parseBoardWhat,
  parseDesignWhat,
  planDesignLook,
  type BoardWhat,
} from '../../../src/service/look/targets.ts';

const BIDI = /[\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c]/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

const index = (extra: Partial<BoardLookIndex> = {}): BoardLookIndex => ({
  pages: [
    { id: 'pg_main', content: { x: 0, y: 0, w: 1000, h: 800 } },
    { id: 'pg_two', content: null },
  ],
  sections: new Map([
    ['sec_a', { page: 'pg_main', box: { x: 100, y: 100, w: 600, h: 400 } }],
    ['sec_big', { page: 'pg_main', box: { x: 0, y: 0, w: 9000, h: 3000 } }],
  ]),
  items: new Map([
    ['st_1', { page: 'pg_main', box: { x: 100, y: 100, w: 200, h: 200 }, map: null }],
    ['st_2', { page: 'pg_main', box: { x: 500, y: 300, w: 200, h: 200 }, map: null }],
    ['st_far', { page: 'pg_two', box: { x: 0, y: 0, w: 50, h: 50 }, map: null }],
    ['sec_a', { page: 'pg_main', box: { x: 100, y: 100, w: 600, h: 400 }, map: null }],
    ['mm_1', { page: 'pg_main', box: { x: 0, y: 0, w: 300, h: 300 }, map: null }],
    ['top_1', { page: 'pg_main', box: { x: 0, y: 0, w: 300, h: 300 }, map: 'mm_1' }],
  ]),
  ...extra,
});

const parsed = (text: string): BoardWhat => {
  const out = parseBoardWhat(text);
  if ('error' in out) throw new Error(out.error);
  return out;
};

const plan = (texts: string[], at: BoardLookIndex = index()): ReturnType<typeof planBoardLook> => planBoardLook(at, texts.map(parsed));

const must = (result: ReturnType<typeof planBoardLook>): Extract<ReturnType<typeof planBoardLook>, { ok: true }> => {
  assert.ok(result.ok, result.ok ? '' : result.message);
  return result as Extract<ReturnType<typeof planBoardLook>, { ok: true }>;
};

describe('the grammar of the five whiteboard targets', () => {
  test('each form parses to its parts, and the text of a target comes back the same', () => {
    assert.deepEqual(parsed('page:pg_main'), { kind: 'page', id: 'pg_main' });
    assert.deepEqual(parsed('section:sec_a'), { kind: 'section', id: 'sec_a' });
    assert.deepEqual(parsed('item:st_1'), { kind: 'item', id: 'st_1' });
    assert.deepEqual(parsed('items:st_1,st_2,st_1'), { kind: 'items', ids: ['st_1', 'st_2'] });
    assert.deepEqual(parsed('region:pg_main:-100,0,800.5,600'), { kind: 'region', page: 'pg_main', x: -100, y: 0, w: 800.5, h: 600 });
    for (const text of ['page:pg_main', 'section:sec_a', 'item:st_1', 'items:st_1,st_2', 'region:pg_main:-100,0,800.5,600']) assert.equal(boardWhatText(parsed(text)), text);
  });

  test('parseDesignWhat hands a whiteboard word to the same parser, so the CLI and the tool take the same words', () => {
    assert.deepEqual(parseDesignWhat('section:sec_a'), { kind: 'board', what: { kind: 'section', id: 'sec_a' } });
    assert.ok('error' in parseDesignWhat('section:'));
    // a canvas screen id can never hold a colon, so no screen is shadowed
    assert.deepEqual(parseDesignWhat('home'), { kind: 'screen', id: 'home' });
    assert.deepEqual(parseDesignWhat('page'), { kind: 'page' });
  });

  test('the command line and the tool both take the targets, and a design refuses them in a sentence', () => {
    const cli = parseLookArgs(['look', 'retro', 'section:sec_a', 'region:pg_main:0,0,10,10', '--scheme', 'dark']);
    assert.equal(cli.kind, 'look');
    if (cli.kind === 'look') {
      assert.deepEqual(cli.what.map((what) => (what.kind === 'board' ? what.what.kind : what.kind)), ['section', 'region']);
      assert.equal(cli.options.scheme, 'dark');
    }
    const tool = parseLookInput({ design: 'retro', what: ['items:st_1,st_2'], scheme: 'dark' });
    assert.ok(tool.ok);
    const bad = parseLookInput({ design: 'retro', what: ['item:../x'] });
    assert.ok(!bad.ok && bad.message.includes(LOOK_BOARD_TARGETS), bad.ok ? '' : bad.message);
    const onPage = planDesignLook({
      slug: 'doc',
      design: { schema: 'design-chamber/design@1', kind: 'page', title: 'Doc', viewports: [{ id: 'laptop', label: 'Laptop', width: 1280, height: 800 }], screens: [] } as never,
      targets: [parsed('section:sec_a')].map((what) => ({ kind: 'board' as const, what })),
      options: { size: null, width: null, from: null, element: null, frames: null, scheme: null },
      open: null,
    });
    assert.ok(!onPage.ok && /is for a whiteboard/.test(onPage.message), onPage.ok ? '' : onPage.message);
  });

  const HOSTILE: [string, string][] = [
    ['empty id', 'page:'],
    ['path-like id', 'item:../../etc/passwd'],
    ['slash', 'section:a/b'],
    ['backslash', 'section:a\\b'],
    ['space', 'item:a b'],
    ['a newline', 'item:a\nb'],
    ['a NUL', 'item:a\u0000b'],
    ['a bidi override', 'item:a\u202eb'],
    ['a bidi isolate', 'section:\u2066a\u2069'],
    ['a line separator', 'item:a\u2028b'],
    ['an id of 65 characters', `item:${'a'.repeat(65)}`],
    ['an empty id in a list', 'items:a,,b'],
    ['a trailing comma', 'items:a,b,'],
    ['an id with a colon', 'item:a:b'],
    ['more than 50 ids', `items:${Array.from({ length: BOARD_ANCHOR_IDS_MAX + 1 }, (_, n) => `i${n}`).join(',')}`],
    ['10,000 ids', `items:${Array.from({ length: 10_000 }, (_, n) => `i${n}`).join(',')}`],
    ['a 1 MB word', `items:${'a,'.repeat(500_000)}`],
    ['region without a page', 'region:0,0,10,10'],
    ['region with three numbers', 'region:pg_main:0,0,10'],
    ['region with five numbers', 'region:pg_main:0,0,10,10,10'],
    ['region NaN', 'region:pg_main:NaN,0,10,10'],
    ['region Infinity', 'region:pg_main:0,0,Infinity,10'],
    ['region an exponent', 'region:pg_main:0,0,1e9,10'],
    ['region hex', 'region:pg_main:0x10,0,10,10'],
    ['region empty number', 'region:pg_main:,0,10,10'],
    ['region negative width', 'region:pg_main:0,0,-5,10'],
    ['region zero height', 'region:pg_main:0,0,10,0'],
    ['region negative zero width', 'region:pg_main:0,0,-0,10'],
    ['region x past the limit', `region:pg_main:${BOARD_COORD_MAX + 1},0,10,10`],
    ['region y before the limit', `region:pg_main:0,-${BOARD_COORD_MAX + 1},10,10`],
    ['region wider than the board', `region:pg_main:0,0,${BOARD_COORD_MAX * 2 + 1},10`],
    ['region a long number', `region:pg_main:${'9'.repeat(40)},0,10,10`],
    ['region too many decimals', 'region:pg_main:0.1234567,0,10,10'],
    ['a bidi page in a region', 'region:pg\u202e_main:0,0,10,10'],
    ['an unknown word', 'wall:pg_main'],
    ['upper case word', 'Page:pg_main'],
  ];

  for (const [name, text] of HOSTILE) {
    test(`refused with a sentence that names what is allowed, never a throw: ${name}`, () => {
      let out: ReturnType<typeof parseBoardWhat> | undefined;
      assert.doesNotThrow(() => {
        out = parseBoardWhat(text);
      });
      assert.ok(out !== undefined && 'error' in out, `${name} was accepted`);
      const message = out !== undefined && 'error' in out ? out.error : '';
      assert.ok(message.length > 0 && message.length < 600, message);
      assert.ok(!BIDI.test(message) && !CONTROL.test(message), 'no bidi or control character is echoed back');
      assert.ok(!message.includes('\u2014') && !message.includes('\u2013'));
      assert.ok(message.includes(LOOK_BOARD_TARGETS) || message === LOOK_BOARD_REGION_SENTENCE || message === LOOK_BOARD_IDS_SENTENCE, message);
      // the same words through the design grammar are a sentence too
      if (/^(?:page|section|items?|region):/.test(text)) {
        const viaDesign = parseDesignWhat(text);
        assert.ok('error' in viaDesign);
      }
    });
  }

  test('ids that look like object keys are valid ids to the parser (the lookup is what keeps them safe)', () => {
    for (const id of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf']) assert.deepEqual(parsed(`item:${id}`), { kind: 'item', id });
  });
});

describe('ids are looked up as own keys only', () => {
  for (const id of ['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty', 'valueOf', '__defineGetter__']) {
    test(`${id} is not on the board, whichever kind of target names it`, () => {
      for (const text of [`item:${id}`, `items:st_1,${id}`, `section:${id}`, `page:${id}`, `region:${id}:0,0,10,10`]) {
        const out = plan([text]);
        assert.ok(!out.ok, `${text} drew something`);
        assert.ok(!out.ok && out.message.startsWith('No '), out.ok ? '' : out.message);
      }
    });
  }

  test('a board that really holds an item called constructor finds it, and nothing else', () => {
    const at = index({ items: new Map([['constructor', { page: 'pg_main', box: { x: 10, y: 10, w: 20, h: 20 }, map: null }]]) });
    const found = must(plan(['item:constructor'], at));
    assert.deepEqual(found.targets[0]?.region, { x: -190, y: -190, w: 420, h: 420 });
    assert.ok(!plan(['item:__proto__'], at).ok);
  });
});

describe('the regions and the scales', () => {
  const first = (texts: string[], at?: BoardLookIndex) => must(plan(texts, at)).targets[0];

  test('page: the content box plus 80 units; an empty page is the empty region', () => {
    assert.deepEqual(first(['page:pg_main'])?.region, { x: -PAGE_MARGIN, y: -PAGE_MARGIN, w: 1000 + 2 * PAGE_MARGIN, h: 800 + 2 * PAGE_MARGIN });
    assert.deepEqual(first(['page:pg_two'])?.region, { x: -80, y: -80, w: 800, h: 600 });
  });

  test('section: the section box plus 40 units', () => {
    assert.deepEqual(first(['section:sec_a'])?.region, { x: 100 - DETAIL_MARGIN, y: 100 - DETAIL_MARGIN, w: 600 + 2 * DETAIL_MARGIN, h: 400 + 2 * DETAIL_MARGIN });
  });

  test('item: the item box plus 200 units, and a section is an item too', () => {
    assert.equal(BOARD_LOOK_ITEM_MARGIN, 200);
    assert.deepEqual(first(['item:st_1'])?.region, { x: -100, y: -100, w: 600, h: 600 });
    assert.deepEqual(first(['item:sec_a'])?.region, { x: -100, y: -100, w: 1000, h: 800 });
  });

  test('items: the box around all of them plus 200 units', () => {
    assert.deepEqual(first(['items:st_1,st_2'])?.region, { x: -100, y: -100, w: 1000, h: 800 });
  });

  test('region: exactly the rectangle asked for, on a page that exists', () => {
    assert.deepEqual(first(['region:pg_main:10,20,300,200'])?.region, { x: 10, y: 20, w: 300, h: 200 });
  });

  test('a topic of a mind map shows its whole map, and says so', () => {
    const one = first(['item:top_1']);
    assert.deepEqual(one?.region, { x: -200, y: -200, w: 700, h: 700 });
    assert.ok(one?.notes.some((note) => note.includes('top_1 is a topic of a mind map')), one?.notes.join('\n'));
  });

  test('a region that fits is one picture at scale 1; wider than 1,600 it shrinks, never below one half', () => {
    const small = lookTiling({ x: 0, y: 0, w: 800, h: 600 });
    assert.deepEqual([small.scale, small.pictures.length, small.total, small.pictures[0]?.tile], [1, 1, 1, null]);
    const wide = lookTiling({ x: 0, y: 0, w: 2400, h: 1000 });
    assert.ok(wide.scale >= LOOK_SCALE_MIN && wide.scale < 1);
    assert.equal(wide.pictures.length, 1);
    assert.ok((wide.pictures[0]?.width ?? 0) <= LOOK_SIDE_MAX);
    const edge = lookTiling({ x: 0, y: 0, w: 3200, h: 100 });
    assert.deepEqual([edge.scale, edge.pictures.length, edge.pictures[0]?.width], [0.5, 1, 1600]);
  });

  test('past what half size can show it is cut into tiles of at most 1,600 px, row by row, at scale 0.5', () => {
    const cut = lookTiling({ x: 100, y: 200, w: 6500, h: 3300 });
    // at most 3200 units a tile at 0.5: 3 columns by 2 rows, each tile the same size
    assert.equal(cut.total, 6);
    assert.equal(cut.pictures.length, 6);
    assert.deepEqual(cut.pictures.map((picture) => picture.tile), [1, 2, 3, 4, 5, 6]);
    assert.deepEqual(cut.pictures.slice(0, 3).map((picture) => Math.round(picture.region.x)), [100, 2267, 4433]);
    assert.deepEqual([cut.pictures[0]?.region.y, cut.pictures[3]?.region.y], [200, 1850]);
    for (const picture of cut.pictures) {
      assert.equal(picture.scale, LOOK_SCALE_MIN);
      assert.ok(picture.width <= LOOK_SIDE_MAX && picture.height <= LOOK_SIDE_MAX, `${picture.width}x${picture.height}`);
    }
    const covered = cut.pictures.reduce((sum, picture) => sum + picture.region.w * picture.region.h, 0);
    assert.ok(Math.abs(covered - 6500 * 3300) < 1, `${covered}`);
  });

  test('tiles are the same size: 3,201 units across is two tiles of about half, never a one-unit sliver', () => {
    const out = lookTiling({ x: 0, y: 0, w: 3201, h: 400 });
    assert.equal(out.total, 2);
    assert.deepEqual(out.pictures.map((picture) => picture.width), [800, 800]);
    assert.ok(out.pictures.every((picture) => Math.abs(picture.region.w - 1600.5) < 1e-9));
    const tall = lookTiling({ x: 0, y: 0, w: 400, h: 6401 });
    assert.deepEqual(tall.pictures.map((picture) => picture.height), [1067, 1067, 1067]);
    for (const w of [3201, 6401, 9601]) {
      const sizes = lookTiling({ x: 0, y: 0, w, h: 100 }).pictures.map((picture) => picture.width);
      assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1, `${w}: ${sizes.join(',')}`);
    }
  });

  test('more than six tiles: the first six are drawn and the note says how many there are and what to do', () => {
    // 9,080 by 3,080 units is 3 columns by 1 row of 3,200: three tiles, so no note
    const three = first(['section:sec_big']);
    assert.deepEqual([three?.pictures.length, three?.total, three?.notes], [3, 3, []]);
    const huge = first(['region:pg_main:0,0,20000,12000'], index());
    assert.equal(huge?.pictures.length, LOOK_TILES_MAX);
    assert.equal(huge?.total, 7 * 4);
    assert.deepEqual(huge?.notes, ['Showing 6 of 28 parts of region:pg_main:0,0,20000,12000. Look at a smaller region or a section inside it.']);
    assert.equal(lookBoardCutSentence(6, 14, 'section:sec_research'), 'Showing 6 of 14 parts of section:sec_research. Look at a smaller region or a section inside it.');
  });

  test('a region of the whole board at its limits is worked out, not walked: six tiles and a count, at once', () => {
    const started = Date.now();
    const out = first([`region:pg_main:-${BOARD_COORD_MAX},-${BOARD_COORD_MAX},${BOARD_COORD_MAX * 2},${BOARD_COORD_MAX * 2}`]);
    assert.ok(Date.now() - started < 200);
    assert.equal(out?.pictures.length, LOOK_TILES_MAX);
    assert.equal(out?.total, 625 * 625);
    assert.ok(out?.notes[0]?.startsWith('Showing 6 of 390,625 parts'), out?.notes[0]);
    for (const picture of out?.pictures ?? []) assert.ok(picture.scale >= LOOK_SCALE_MIN && picture.width <= LOOK_SIDE_MAX && picture.height <= LOOK_SIDE_MAX);
  });

  test('a region smaller than one unit is still a picture of at least one unit', () => {
    const tiny = first(['region:pg_main:0,0,0.0001,0.0001']);
    assert.deepEqual(tiny?.region, { x: 0, y: 0, w: 1, h: 1 });
    assert.deepEqual([tiny?.pictures[0]?.width, tiny?.pictures[0]?.height], [1, 1]);
  });

  test('every picture of every shape of region stays within the side cap and the readable floor', () => {
    const sizes = [1, 7, 799, 1600, 1601, 3199, 3200, 3201, 6400, 6401, 9999, 100_000, 2_000_000];
    for (const w of sizes) {
      for (const h of sizes) {
        const out = lookTiling({ x: -5, y: 7, w, h });
        assert.ok(out.pictures.length >= 1 && out.pictures.length <= LOOK_TILES_MAX && out.total >= out.pictures.length, `${w}x${h}`);
        for (const picture of out.pictures) {
          assert.ok(picture.scale >= LOOK_SCALE_MIN && picture.scale <= 1, `${w}x${h} scale ${picture.scale}`);
          assert.ok(picture.width >= 1 && picture.width <= LOOK_SIDE_MAX && picture.height >= 1 && picture.height <= LOOK_SIDE_MAX, `${w}x${h}: ${picture.width}x${picture.height}`);
        }
      }
    }
  });
});

describe('what the plan refuses', () => {
  test('the note of a 50-id items call names the first five ids and counts the rest, not the whole target', () => {
    const ids = Array.from({ length: 50 }, (_, n) => `it_${n}`);
    const spread = index({ items: new Map(ids.map((id, n) => [id, { page: 'pg_main', box: { x: n * 3000, y: 0, w: 100, h: 100 }, map: null }] as const)) });
    const out = must(plan([`items:${ids.join(',')}`], spread));
    const note = out.targets[0]?.notes[0] ?? '';
    assert.equal(note, 'Showing 6 of 47 parts of items:it_0,it_1,it_2,it_3,it_4 (and 45 more). Look at a smaller region or a section inside it.');
    assert.ok(note.length < 200);
    assert.ok(out.targets[0]?.text.length === `items:${ids.join(',')}`.length, 'the target itself is whole');
  });

  test('an empty group is refused with its own sentence', () => {
    const out = plan(['item:g_empty'], index({ empty: new Set(['g_empty']) }));
    assert.ok(!out.ok && out.message === 'Group "g_empty" has no items on the page, so there is nothing to picture.', out.ok ? '' : out.message);
  });

  test('an unknown id names itself and the ids that do exist, up to twenty, and nothing is planned', () => {
    const out = plan(['section:sec_nope']);
    assert.ok(!out.ok);
    assert.equal(out.ok ? '' : out.message, 'No section "sec_nope". Sections: sec_a, sec_big.');
    const items = plan(['items:st_1,nope_a,nope_b']);
    assert.equal(items.ok ? '' : items.message.split('.')[0], 'No item "nope_a", "nope_b"');
    const page = plan(['page:pg_nope']);
    assert.equal(page.ok ? '' : page.message, 'No board page "pg_nope". Board pages: pg_main, pg_two.');
    const many = index({ items: new Map(Array.from({ length: 30 }, (_, n) => [`it_${n}`, { page: 'pg_main', box: { x: 0, y: 0, w: 1, h: 1 }, map: null }] as const)) });
    const named = plan(['item:nope'], many);
    assert.ok(!named.ok && named.message.includes('it_19') && !named.message.includes('it_20') && named.message.includes('and 10 more'), named.ok ? '' : named.message);
  });

  test('one unknown target among good ones refuses the whole call', () => {
    assert.ok(!plan(['section:sec_a', 'item:nope']).ok);
  });

  test('a section that is only an item, or the reverse, is not the other kind', () => {
    assert.ok(!plan(['section:st_1']).ok);
    assert.ok(plan(['item:sec_a']).ok);
  });

  test('region on a page that does not exist names the board pages', () => {
    const out = plan(['region:pg_nope:0,0,10,10']);
    assert.ok(!out.ok && out.message.includes('Board pages: pg_main, pg_two'), out.ok ? '' : out.message);
  });

  test('items on two board pages are refused: look at one page at a time', () => {
    const out = plan(['items:st_1,st_far']);
    assert.ok(!out.ok && out.message.includes('Page 1, Page 2') && out.message.includes('one page at a time'), out.ok ? '' : out.message);
  });

  test('a board with no pages has nothing to picture', () => {
    const out = plan(['page:pg_main'], index({ pages: [] }));
    assert.ok(!out.ok && out.message === 'This whiteboard has no board pages yet, so there is nothing to picture.');
  });

  test('a repeated target is planned once', () => {
    assert.equal(must(plan(['item:st_1', 'item:st_1'])).targets.length, 1);
  });
});

describe('the part the adapter draws', () => {
  test('a plain JSON part with the region, scale, tile and scheme, and a name that is a number, never board text', () => {
    const target = must(plan(['section:sec_a'])).targets[0];
    assert.ok(target !== undefined && target.pictures[0] !== undefined);
    if (target === undefined || target.pictures[0] === undefined) return;
    const part = boardLookPart(target, target.pictures[0], 3, 'dark');
    assert.deepEqual(JSON.parse(JSON.stringify(part)), part);
    assert.equal(part.type, 'whiteboard');
    assert.equal(part.kind, 'section');
    assert.equal(part.id, 'sec_a');
    assert.equal(part.scheme, 'dark');
    assert.equal(part.name, 'look-3');
    assert.equal(part.label, 'Page 1, section sec_a');
    const rect: Rect = part.region as Rect;
    assert.deepEqual(rect, target.pictures[0].region);
  });

  test('items carry their ids, a region none', () => {
    const items = must(plan(['items:st_1,st_2', 'region:pg_main:0,0,5,5'])).targets;
    const one = items[0];
    const two = items[1];
    assert.ok(one !== undefined && two !== undefined && one.pictures[0] !== undefined && two.pictures[0] !== undefined);
    if (one === undefined || two === undefined || one.pictures[0] === undefined || two.pictures[0] === undefined) return;
    assert.deepEqual(boardLookPart(one, one.pictures[0], 1, 'light').ids, ['st_1', 'st_2']);
    assert.ok(!('ids' in boardLookPart(two, two.pictures[0], 2, 'light')) && !('id' in boardLookPart(two, two.pictures[0], 2, 'light')));
  });
});
