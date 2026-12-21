// Templates for gathering and sorting ideas: Brainstorm, Retro, 2 × 2 matrix, SWOT.

import type { BoardItem } from '../schema.ts';
import { GAP, label, NOTE, section, shape, sticky, template, TITLE_BAND, type BoardTemplate } from './kit.ts';

/** Equal columns inside an outer section: a titled section each, with its notes stacked. */
export const columns = (outer: string, names: readonly { id: string; title: string; color: string; notes: readonly string[] }[], top: number, height: number): BoardItem[] => {
  const width = NOTE + GAP * 2;
  return names.flatMap(({ id, title, color, notes }, index) => {
    const x = GAP + index * (width + GAP);
    return [
      section(id, title, { x, y: top, w: width, h: height }, { in: outer, color }),
      ...notes.map((text, n) => sticky(`${id}_${n + 1}`, id, x + GAP, top + TITLE_BAND + n * (NOTE + GAP), text, color)),
    ];
  });
};

const columnsWidth = (count: number): number => GAP + count * (NOTE + GAP * 3);
const stackHeight = (notes: number): number => TITLE_BAND + notes * (NOTE + GAP);

const BRAINSTORM_TOP = TITLE_BAND + 80 + GAP;
export const brainstorm: BoardTemplate = template('brainstorm', 'Brainstorm', 'A question, room for ideas, a place to park', [
  section('bs', 'Brainstorm', { x: 0, y: 0, w: columnsWidth(4), h: BRAINSTORM_TOP + stackHeight(2) + GAP }),
  label('bs_question', 'bs', { x: GAP, y: TITLE_BAND, w: columnsWidth(4) - GAP * 2, h: 60 }, 'What are we trying to solve?', 'l'),
  ...columns(
    'bs',
    [
      { id: 'bs_quick', title: 'Quick wins', color: 'yellow', notes: ['Something we could do this week', 'Another small idea'] },
      { id: 'bs_big', title: 'Big ideas', color: 'blue', notes: ['Something worth a month of work', 'What if we started over?'] },
      { id: 'bs_odd', title: 'Wild cards', color: 'pink', notes: ['An idea nobody expects', 'The opposite of what we do now'] },
      { id: 'bs_parked', title: 'Parked', color: 'gray', notes: ['Good, but not now'] },
    ],
    BRAINSTORM_TOP,
    stackHeight(2),
  ),
]);

export const retro: BoardTemplate = template('retro', 'Retro', "What went well, what didn't, what to do next", [
  section('rt', 'Retro', { x: 0, y: 0, w: columnsWidth(3), h: TITLE_BAND + stackHeight(2) + GAP }),
  ...columns(
    'rt',
    [
      { id: 'rt_well', title: 'Went well', color: 'green', notes: ['Something to keep doing', 'Someone to thank'] },
      { id: 'rt_not', title: "Didn't go well", color: 'orange', notes: ['Something that slowed us down', 'A surprise we could have seen coming'] },
      { id: 'rt_actions', title: 'Actions', color: 'blue', notes: ['Who does what, by when'] },
    ],
    TITLE_BAND,
    stackHeight(2),
  ),
]);

/** Four quarters of a square, each a section with one note. */
const quarters = (outer: string, names: readonly { id: string; title: string; color: string; note: string }[], left: number, top: number, w: number, h: number): BoardItem[] =>
  names.flatMap(({ id, title, color, note }, index) => {
    const x = left + (index % 2) * (w + GAP);
    const y = top + Math.floor(index / 2) * (h + GAP);
    return [section(id, title, { x, y, w, h }, { in: outer, color }), sticky(`${id}_1`, id, x + GAP, y + TITLE_BAND, note, color)];
  });

const QUARTER_W = 480;
const QUARTER_H = TITLE_BAND + NOTE + GAP;

const MATRIX_LEFT = 180;
export const matrix: BoardTemplate = template('two-by-two', '2 × 2 matrix', 'Sort ideas by impact and effort', [
  section('mx', 'Impact and effort', { x: 0, y: 0, w: MATRIX_LEFT + QUARTER_W * 2 + GAP * 2, h: TITLE_BAND + QUARTER_H * 2 + GAP * 2 + 60 }),
  label('mx_high', 'mx', { x: GAP, y: TITLE_BAND + QUARTER_H / 2 - 20, w: 120, h: 56 }, 'High impact'),
  label('mx_low', 'mx', { x: GAP, y: TITLE_BAND + QUARTER_H * 1.5 + GAP - 20, w: 120, h: 56 }, 'Low impact'),
  ...quarters(
    'mx',
    [
      { id: 'mx_do', title: 'Do first', color: 'green', note: 'Easy, and people will notice' },
      { id: 'mx_plan', title: 'Plan', color: 'blue', note: 'Worth it, but needs time' },
      { id: 'mx_fill', title: 'Fill in', color: 'yellow', note: 'Nice when there is a spare hour' },
      { id: 'mx_skip', title: 'Skip', color: 'gray', note: 'Hard work for little gain' },
    ],
    MATRIX_LEFT,
    TITLE_BAND,
    QUARTER_W,
    QUARTER_H,
  ),
  label('mx_easy', 'mx', { x: MATRIX_LEFT, y: TITLE_BAND + QUARTER_H * 2 + GAP * 1.5, w: QUARTER_W, h: 36 }, 'Low effort', 'm', 'center'),
  label('mx_hard', 'mx', { x: MATRIX_LEFT + QUARTER_W + GAP, y: TITLE_BAND + QUARTER_H * 2 + GAP * 1.5, w: QUARTER_W, h: 36 }, 'High effort', 'm', 'center'),
]);

export const swot: BoardTemplate = template('swot', 'SWOT', 'Strengths, weaknesses, opportunities, threats', [
  section('sw', 'SWOT', { x: 0, y: 0, w: GAP * 3 + QUARTER_W * 2, h: TITLE_BAND + QUARTER_H * 2 + GAP * 2 }),
  ...quarters(
    'sw',
    [
      { id: 'sw_s', title: 'Strengths', color: 'green', note: 'What we do better than others' },
      { id: 'sw_w', title: 'Weaknesses', color: 'orange', note: 'Where we lose people' },
      { id: 'sw_o', title: 'Opportunities', color: 'blue', note: 'A change we could use' },
      { id: 'sw_t', title: 'Threats', color: 'pink', note: 'What could go wrong around us' },
    ],
    GAP,
    TITLE_BAND,
    QUARTER_W,
    QUARTER_H,
  ),
]);

const STAGES = [
  { id: 'find', title: 'Finds us', does: 'Searches, or hears from a friend', feels: 'Curious', fix: 'Say what it does in one line' },
  { id: 'try', title: 'Tries it', does: 'Opens it and looks around', feels: 'A little lost', fix: 'Start with an example' },
  { id: 'use', title: 'Uses it', does: 'Gets the first thing done', feels: 'Pleased', fix: 'Show what to do next' },
  { id: 'return', title: 'Comes back', does: 'Picks up where they stopped', feels: 'At home', fix: 'Remember their choices' },
] as const;
const JOURNEY_LEFT = 180;
const ROWS = [
  { key: 'does', title: 'What they do', color: 'yellow' },
  { key: 'feels', title: 'How it feels', color: 'pink' },
  { key: 'fix', title: 'What we could fix', color: 'green' },
] as const;
const HEAD_H = 80;
const rowY = (row: number): number => TITLE_BAND + HEAD_H + GAP + row * (NOTE + GAP);
const stageX = (stage: number): number => JOURNEY_LEFT + stage * (NOTE + GAP);

export const journey: BoardTemplate = template('user-journey', 'User journey', 'Each step someone takes, and how it feels', [
  section('uj', 'User journey', { x: 0, y: 0, w: stageX(STAGES.length), h: rowY(ROWS.length) }),
  ...STAGES.map((stage, n) => shape(`uj_${stage.id}`, 'uj', 'rounded', { x: stageX(n), y: TITLE_BAND, w: NOTE, h: HEAD_H }, stage.title, 'blue')),
  ...ROWS.flatMap((row, r) => [
    label(`uj_row_${row.key}`, 'uj', { x: GAP, y: rowY(r) + 72, w: 120, h: 56 }, row.title),
    ...STAGES.map((stage, n) => sticky(`uj_${row.key}_${stage.id}`, 'uj', stageX(n), rowY(r), stage[row.key], row.color)),
  ]),
]);
