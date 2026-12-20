// Which pictures a board check makes (documentation/specs/phase-4-whiteboard-technical.md AD-26, §19.1
// picture-plan row): an overview per page; the large-page rule (overview scale under 0.5 or more than 150 items)
// adds section and area pictures; tiles are at most 4 of at most 1,600 px at scale 0.5 or more; the caps (12 detail
// pictures a page, 60 pictures and 400 MP a run, 20 pages) with what was left out counted and named.
// Mutations that must turn it red: readable floor 0 (no detail pictures), tiles uncapped, tile side 4,096.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  BOARD_CHECK_DETAIL_ITEMS,
  BOARD_CHECK_PAGES_MAX,
  BOARD_CHECK_PICTURE_PIXELS_MAX,
  BOARD_CHECK_PICTURE_SIDE_MAX,
  BOARD_CHECK_PNGS_MAX,
  BOARD_CHECK_RUN_PIXELS_MAX,
  BOARD_CHECK_SECTION_PICTURES_MAX,
  BOARD_CHECK_TILES_MAX,
  LOOK_SCALE_MIN,
  LOOK_SIDE_MAX,
} from '../../../src/shared/limits.ts';
import { looseAreas, planBoardPictures, readingOrder, tilingOf, type PlanPage, type PlanSection } from '../../../src/shared/board/picture-plan.ts';

const page = (id: string, fields: Partial<PlanPage> = {}): PlanPage => ({ id, content: { x: 0, y: 0, w: 1000, h: 800 }, itemCount: 10, sections: [], loose: [], ...fields });
const section = (id: string, x: number, y: number, w: number, h: number, parent: string | null = null): PlanSection => ({ id, box: { x, y, w, h }, parent });
/** A page whose overview is too small to read (so details are planned). */
const huge = { x: 0, y: 0, w: 40_000, h: 20_000 };

describe('planBoardPictures: overviews', () => {
  test('a small page gets one readable overview at 100% with its margin', () => {
    const plan = planBoardPictures([page('pg_main')]);
    assert.equal(plan.pictures.length, 1);
    const [overview] = plan.pictures;
    assert.equal(overview?.name, 'page-pg_main');
    assert.equal(overview?.kind, 'page');
    assert.deepEqual(overview?.region, { x: -80, y: -80, w: 1160, h: 960 });
    assert.equal(overview?.scale, 1);
    assert.equal(overview?.readable, true);
    assert.equal(plan.skipped, 0);
  });

  test('every page gets an overview, in file order; an empty page too', () => {
    const plan = planBoardPictures([page('pg_a'), page('pg_b', { content: null, itemCount: 0 })]);
    assert.deepEqual(plan.pictures.map((p) => p.name), ['page-pg_a', 'page-pg_b']);
    assert.ok((plan.pictures[1]?.width ?? 0) > 0);
  });

  test('a big page overview keeps to 4,096 px a side and 16 MP', () => {
    const plan = planBoardPictures([page('pg_1', { content: huge })]);
    const overview = plan.pictures[0];
    assert.ok(overview !== undefined);
    assert.ok(overview.width <= BOARD_CHECK_PICTURE_SIDE_MAX && overview.height <= BOARD_CHECK_PICTURE_SIDE_MAX);
    assert.ok(overview.width * overview.height <= BOARD_CHECK_PICTURE_PIXELS_MAX);
    assert.ok(overview.scale < LOOK_SCALE_MIN);
    assert.equal(overview.readable, false);
  });
});

describe('planBoardPictures: the large-page rule', () => {
  test('a page under the readable floor adds section pictures in reading order, then loose areas', () => {
    const plan = planBoardPictures([
      page('pg_1', {
        content: huge,
        sections: [section('sec_b', 2000, 0, 800, 600), section('sec_a', 0, 50, 800, 600), section('sec_c', 0, 2000, 800, 600)],
        loose: [{ id: 'st_1', box: { x: 30_000, y: 15_000, w: 200, h: 200 } }],
      }),
    ]);
    assert.deepEqual(plan.pictures.map((p) => p.name), ['page-pg_1', 'section-pg_1-sec_a', 'section-pg_1-sec_b', 'section-pg_1-sec_c', 'area-pg_1-1']);
    for (const detail of plan.pictures.slice(1)) {
      assert.equal(detail.readable, true);
      assert.ok(detail.scale >= LOOK_SCALE_MIN);
      assert.ok(Math.max(detail.width, detail.height) <= LOOK_SIDE_MAX);
    }
    assert.deepEqual(plan.pictures[1]?.region, { x: -40, y: 10, w: 880, h: 680 });
  });

  test('more than 150 items makes a readable page large too; 150 does not', () => {
    const sections = [section('sec_1', 0, 0, 400, 300)];
    const over = planBoardPictures([page('pg_1', { itemCount: BOARD_CHECK_DETAIL_ITEMS + 1, sections })]);
    const at = planBoardPictures([page('pg_1', { itemCount: BOARD_CHECK_DETAIL_ITEMS, sections })]);
    assert.equal(over.pictures.length, 2);
    assert.equal(at.pictures.length, 1);
  });

  test('a small page has no detail pictures', () => {
    const plan = planBoardPictures([page('pg_1', { sections: [section('sec_1', 0, 0, 400, 300)], loose: [{ id: 'x', box: { x: 0, y: 0, w: 10, h: 10 } }] })]);
    assert.equal(plan.pictures.length, 1);
  });
});

describe('tiles', () => {
  test('a section too big for one picture at 0.5 is tiled at 0.5, at most 1,600 px a tile', () => {
    const plan = planBoardPictures([page('pg_1', { content: huge, sections: [section('sec_big', 0, 0, 5000, 5000)] })]);
    const tiles = plan.pictures.filter((p) => p.section === 'sec_big');
    assert.equal(tiles.length, 4);
    assert.deepEqual(tiles.map((t) => t.name), ['section-pg_1-sec_big-t1', 'section-pg_1-sec_big-t2', 'section-pg_1-sec_big-t3', 'section-pg_1-sec_big-t4']);
    assert.deepEqual(tiles.map((t) => t.tile), [1, 2, 3, 4]);
    for (const tile of tiles) {
      assert.equal(tile.scale, LOOK_SCALE_MIN);
      assert.ok(tile.width <= LOOK_SIDE_MAX && tile.height <= LOOK_SIDE_MAX, `${tile.width}x${tile.height}`);
      assert.equal(tile.cut, null);
    }
    // The tiles cover the region exactly.
    const covered = tiles.reduce((sum, t) => sum + t.region.w * t.region.h, 0);
    assert.equal(covered, 5080 * 5080);
  });

  test('past 4 tiles: 4 tiles at the scale that fits, marked unreadable with the count it needed', () => {
    const plan = planBoardPictures([page('pg_1', { content: huge, sections: [section('sec_vast', 0, 0, 12_000, 12_000)] })]);
    const tiles = plan.pictures.filter((p) => p.section === 'sec_vast');
    assert.equal(tiles.length, BOARD_CHECK_TILES_MAX);
    for (const tile of tiles) {
      assert.ok(tile.scale < LOOK_SCALE_MIN);
      assert.equal(tile.readable, false);
      assert.ok(tile.width <= LOOK_SIDE_MAX && tile.height <= LOOK_SIDE_MAX);
      assert.equal(tile.cut, 16);
    }
  });

  test('tilingOf picks the grid with the largest scale for a long strip', () => {
    const tiling = tilingOf({ x: 0, y: 0, w: 40_000, h: 1000 });
    assert.equal(tiling.cols * tiling.rows <= BOARD_CHECK_TILES_MAX, true);
    assert.equal(tiling.cols, 4);
    assert.equal(tiling.rows, 1);
  });

  test('nested sections of a parent that needed tiles get their own pictures; those of a readable parent do not', () => {
    const plan = planBoardPictures([
      page('pg_1', {
        content: huge,
        sections: [section('sec_big', 0, 0, 6000, 3000), section('sec_in', 100, 100, 800, 600, 'sec_big'), section('sec_small', 8000, 0, 800, 600), section('sec_in2', 8100, 100, 200, 200, 'sec_small')],
      }),
    ]);
    const names = plan.pictures.map((p) => p.name);
    assert.ok(names.includes('section-pg_1-sec_in'));
    assert.ok(!names.includes('section-pg_1-sec_in2'));
  });
});

describe('caps', () => {
  test('12 detail pictures a page; the sections left out are named and counted', () => {
    const sections = Array.from({ length: 20 }, (_, n) => section(`sec_${n}`, n * 1000, 0, 800, 600));
    const plan = planBoardPictures([page('pg_1', { content: huge, sections })]);
    assert.equal(plan.pictures.length, 1 + BOARD_CHECK_SECTION_PICTURES_MAX);
    assert.equal(plan.skipped, 8);
    assert.deepEqual(plan.gaps, [{ page: 'pg_1', pictures: 8, sections: sections.slice(12).map((s) => s.id), areas: 0, overview: false }]);
  });

  test('60 pictures a run, 20 pages; overviews come first', () => {
    const sections = Array.from({ length: 12 }, (_, n) => section(`sec_${n}`, n * 1000, 0, 800, 600));
    const pages = Array.from({ length: 25 }, (_, n) => page(`pg_${n}`, { itemCount: 200, sections }));
    const plan = planBoardPictures(pages);
    assert.equal(plan.pictures.length, BOARD_CHECK_PNGS_MAX);
    const overviews = plan.pictures.filter((p) => p.kind === 'page');
    assert.equal(overviews.length, BOARD_CHECK_PAGES_MAX);
    // Pages past the cap get nothing, and say so.
    assert.ok(plan.gaps.some((gap) => gap.page === 'pg_24' && gap.overview));
    assert.equal(plan.skipped, 25 + 25 * 12 - BOARD_CHECK_PNGS_MAX);
    // In page order.
    assert.deepEqual(plan.pictures.slice(0, 2).map((p) => p.name), ['page-pg_0', 'section-pg_0-sec_0']);
  });

  test('400 MP a run', () => {
    const pages = Array.from({ length: 20 }, (_, n) =>
      page(`pg_${n}`, { content: { x: 0, y: 0, w: 4000, h: 4000 }, itemCount: 200, sections: Array.from({ length: 3 }, (_, s) => section(`sec_${s}`, s * 2000, 0, 1500, 1500)) }),
    );
    const plan = planBoardPictures(pages);
    const pixels = plan.pictures.reduce((sum, p) => sum + p.width * p.height, 0);
    assert.ok(pixels <= BOARD_CHECK_RUN_PIXELS_MAX, String(pixels));
    assert.ok(plan.pictures.length < BOARD_CHECK_PNGS_MAX);
    assert.ok(plan.skipped > 0);
  });

  test('the same input gives the same plan', () => {
    const pages = [page('pg_1', { content: huge, sections: [section('a', 0, 0, 900, 900), section('b', 0, 0, 900, 900)], loose: [{ id: 'z', box: { x: 9000, y: 9000, w: 10, h: 10 } }] })];
    assert.deepEqual(planBoardPictures(pages), planBoardPictures(pages));
  });
});

describe('loose areas and reading order', () => {
  test('items cluster by 1,600-unit cells, adjacent cells joined, biggest first, at most 4 pictured', () => {
    const box = (x: number, y: number): { id: string; box: { x: number; y: number; w: number; h: number } } => ({ id: `i${x}_${y}`, box: { x, y, w: 100, h: 100 } });
    const areas = looseAreas([box(0, 0), box(1700, 0), box(20_000, 0), box(20_100, 100), box(20_200, 200), box(50_000, 0)]);
    assert.deepEqual(areas.map((a) => a.count), [3, 2, 1]);
    const many = Array.from({ length: 6 }, (_, n) => ({ id: `s${n}`, box: { x: n * 10_000, y: 0, w: 10, h: 10 } }));
    const plan = planBoardPictures([page('pg_1', { content: huge, loose: many })]);
    assert.equal(plan.pictures.filter((p) => p.kind === 'area').length, 4);
  });

  test('reading order is rows from the top, left to right within a row', () => {
    const order = readingOrder([section('c', 0, 700, 10, 100), section('b', 500, 20, 10, 100), section('a', 0, 0, 10, 100)]);
    assert.deepEqual(order.map((s) => s.id), ['a', 'b', 'c']);
  });

  test('file names stay short and only from safe ids', () => {
    const long = 'x'.repeat(64);
    const plan = planBoardPictures([page(long, { content: huge, sections: [section(long, 0, 0, 100, 100)] })]);
    for (const picture of plan.pictures) {
      assert.match(picture.name, /^[A-Za-z0-9_-]+$/);
      assert.ok(picture.name.length <= 100);
    }
  });
});
