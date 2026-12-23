// Visual harness only: the sample boards for the organising scenarios (WP-W5): align and tidy, find and replace, item
// links, nested pages and a board with many items. Listed by `whiteboards.seedOrganise()`.

import type { BoardFile, BoardItem, BoardPage } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';

const board = (pages: BoardPage[]): string => serializeBoard({ schema: 'design-chamber/board@1', pages } as BoardFile);

/** Six stickies scattered on purpose (a locked one among them), a section with three loose notes and a row of shapes. */
export const alignBoard = (): string =>
  board([
    {
      id: 'p_align',
      title: 'Scattered',
      items: [
        { id: 'al_1', type: 'sticky', x: 60, y: 90, w: 200, h: 200, text: 'One', color: 'yellow' },
        { id: 'al_2', type: 'sticky', x: 380, y: 40, w: 200, h: 200, text: 'Two', color: 'green' },
        { id: 'al_3', type: 'sticky', x: 700, y: 170, w: 200, h: 200, text: 'Three', color: 'blue' },
        { id: 'al_4', type: 'sticky', x: 150, y: 420, w: 200, h: 200, text: 'Four', color: 'pink' },
        { id: 'al_5', type: 'sticky', x: 520, y: 380, w: 200, h: 200, text: 'Five', color: 'orange' },
        { id: 'al_lock', type: 'sticky', x: 860, y: 470, w: 200, h: 200, text: 'Locked six', color: 'gray', lock: true },
        { id: 'al_shape1', type: 'shape', shape: 'rounded', x: 1140, y: 60, w: 220, h: 110, text: 'Wide', color: 'purple' },
        { id: 'al_shape2', type: 'shape', shape: 'ellipse', x: 1180, y: 250, w: 120, h: 160, text: 'Tall', color: 'blue' },
        { id: 'al_shape3', type: 'shape', shape: 'diamond', x: 1100, y: 480, w: 160, h: 160, text: 'Square', color: 'green' },
      ] as BoardItem[],
    },
  ]);

/** Words to find: the same word in a sticky, text, a shape, a section title, a table cell, a mind map, a locked note and on a second page. */
export const findBoard = (): string =>
  board([
    {
      id: 'p_main',
      title: 'Launch plan',
      items: [
        { id: 'tx_head', type: 'text', x: 40, y: 0, w: 600, h: 48, text: 'Launch plan', size: 'xl' },
        { id: 'sec_launch', type: 'section', x: 40, y: 80, w: 760, h: 300, title: 'Launch week', color: 'green' },
        { id: 'st_a', type: 'sticky', x: 80, y: 130, w: 200, h: 200, text: 'Launch email goes out Tuesday', color: 'yellow', in: 'sec_launch' },
        { id: 'st_b', type: 'sticky', x: 320, y: 130, w: 200, h: 200, text: 'Café launch party and the cafe menu', color: 'pink', in: 'sec_launch' },
        { id: 'st_c', type: 'sticky', x: 560, y: 130, w: 200, h: 200, text: 'Relaunching the blog (not the same word)', color: 'blue', in: 'sec_launch' },
        { id: 'sh_go', type: 'shape', shape: 'rounded', x: 900, y: 140, w: 220, h: 110, text: 'LAUNCH day', color: 'purple' },
        { id: 'st_lock', type: 'sticky', x: 900, y: 300, w: 200, h: 200, text: 'Locked launch note', color: 'gray', lock: true },
        { id: 'tb_dates', type: 'table', x: 40, y: 440, w: 480, h: 160, header: { row: true }, rows: [['Step', 'Date'], ['Launch review', 'Mon'], ['Press', 'Tue'], ['Launch', 'Wed']] },
      ] as BoardItem[],
    },
    {
      id: 'p_after',
      title: 'After launch',
      items: [
        { id: 'st_after1', type: 'sticky', x: 80, y: 80, w: 200, h: 200, text: 'Launch retro on Friday', color: 'yellow' },
        { id: 'st_after2', type: 'sticky', x: 320, y: 80, w: 200, h: 200, text: 'Nothing to see here', color: 'green' },
      ] as BoardItem[],
    },
    {
      id: 'p_empty_find',
      title: 'No matches here',
      items: [{ id: 'st_none', type: 'sticky', x: 80, y: 80, w: 200, h: 200, text: 'Different words', color: 'blue' }] as BoardItem[],
    },
  ]);

/** Item links: to an item on the same page, an item on another page, a page, a web address and one whose target is gone. */
export const linksBoard = (): string =>
  board([
    {
      id: 'p_start',
      title: 'Start here',
      items: [
        { id: 'ln_same', type: 'sticky', x: 60, y: 80, w: 200, h: 200, text: 'Jump to the pricing note', color: 'yellow', link: '#item:ln_target' },
        { id: 'ln_target', type: 'sticky', x: 700, y: 520, w: 200, h: 200, text: 'Pricing note', color: 'green' },
        { id: 'ln_other', type: 'sticky', x: 320, y: 80, w: 200, h: 200, text: 'Open the roadmap item', color: 'blue', link: '#item:ln_road' },
        { id: 'ln_page', type: 'shape', shape: 'rounded', x: 580, y: 100, w: 220, h: 110, text: 'See the roadmap page', color: 'purple', link: '#page:p_road' },
        { id: 'ln_web', type: 'sticky', x: 860, y: 80, w: 200, h: 200, text: 'Docs on the web', color: 'orange', link: 'https://example.com/docs' },
        { id: 'ln_broken', type: 'sticky', x: 60, y: 340, w: 200, h: 200, text: 'Points at a deleted note', color: 'pink', link: '#item:ln_gone' },
        { id: 'ln_plain', type: 'sticky', x: 320, y: 340, w: 200, h: 200, text: 'No link yet', color: 'gray' },
        { id: 'ln_locked', type: 'sticky', x: 1100, y: 340, w: 200, h: 200, text: 'Locked, no link', color: 'gray', lock: true },
      ] as BoardItem[],
    },
    {
      id: 'p_road',
      title: 'Roadmap',
      items: [
        { id: 'ln_road', type: 'sticky', x: 80, y: 80, w: 200, h: 200, text: 'Q1: ship the board', color: 'yellow' },
        { id: 'ln_road2', type: 'sticky', x: 320, y: 80, w: 200, h: 200, text: 'Q2: share it', color: 'green' },
      ] as BoardItem[],
    },
  ]);

/** Nested pages three deep with items on each, a long title and a page that is already at the depth cap. */
export const pagesBoard = (): string =>
  board([
    { id: 'pg_home', title: 'Home', items: [{ id: 'pg_i1', type: 'sticky', x: 80, y: 80, w: 200, h: 200, text: 'Home note', color: 'yellow' }, { id: 'pg_i2', type: 'sticky', x: 320, y: 80, w: 200, h: 200, text: 'Second home note', color: 'green' }, { id: 'pg_i2l', type: 'sticky', x: 560, y: 80, w: 200, h: 200, text: 'Locked home note', color: 'gray', lock: true }] as BoardItem[] },
    { id: 'pg_plan', title: 'Plan', items: [{ id: 'pg_i3', type: 'sticky', x: 80, y: 80, w: 200, h: 200, text: 'Plan note', color: 'blue' }] as BoardItem[] },
    { id: 'pg_q1', title: 'Q1', parent: 'pg_plan', items: [{ id: 'pg_i4', type: 'sticky', x: 80, y: 80, w: 200, h: 200, text: 'Q1 note', color: 'pink' }, { id: 'pg_i5', type: 'sticky', x: 320, y: 80, w: 200, h: 200, text: 'Q1 second', color: 'orange' }] as BoardItem[] },
    { id: 'pg_jan', title: 'January: the very long name of the page about the first month', parent: 'pg_q1', items: [{ id: 'pg_i6', type: 'sticky', x: 80, y: 80, w: 200, h: 200, text: 'January note', color: 'purple' }] as BoardItem[] },
    { id: 'pg_q2', title: 'Q2', parent: 'pg_plan', items: [] as BoardItem[] },
    { id: 'pg_notes', title: 'Notes', items: [{ id: 'pg_i7', type: 'sticky', x: 80, y: 80, w: 200, h: 200, text: 'A loose note', color: 'yellow' }] as BoardItem[] },
  ]);

/** 600 stickies that all hold the word "note", to reach the find cap of 500. */
export const manyBoard = (): string =>
  board([
    {
      id: 'p_many',
      title: 'Many notes',
      items: Array.from({ length: 600 }, (_, n) => ({ id: `mn_${n + 1}`, type: 'sticky', x: (n % 30) * 230, y: Math.floor(n / 30) * 230, w: 200, h: 200, text: `A note ${n + 1}`, color: 'yellow' })) as BoardItem[],
    },
  ]);

/** A mind map with a word on a branch, on a board of its own (a Find match or a link that names a topic). */
export const topicBoard = (): string =>
  board([
    {
      id: 'p_topic',
      title: 'Topics',
      items: [
        { id: 'mm_plan', type: 'mindmap', layout: 'right', x: 80, y: 80, root: { id: 'tp_root', text: 'Plan', children: [{ id: 'tp_a', text: 'Budget', children: [{ id: 'tp_a1', text: 'Zebra costs' }] }, { id: 'tp_b', text: 'People' }] } },
        { id: 'st_far', type: 'sticky', x: 900, y: 80, w: 200, h: 200, text: 'Zebra note', color: 'yellow' },
      ] as BoardItem[],
    },
  ]);
