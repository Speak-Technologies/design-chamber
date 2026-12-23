// Templates for plans over time: Roadmap, Timeline, Kanban.

import type { BoardItem } from '../schema.ts';
import { columns } from './ideas.ts';
import { GAP, label, NOTE, section, shape, template, TITLE_BAND, type BoardTemplate } from './kit.ts';

const columnsWidth = (count: number): number => GAP + count * (NOTE + GAP * 3);
const stackHeight = (notes: number): number => TITLE_BAND + notes * (NOTE + GAP);

export const roadmap: BoardTemplate = template('roadmap', 'Roadmap', 'Now, next and later, by quarter', [
  section('rm', 'Roadmap', { x: 0, y: 0, w: columnsWidth(3), h: TITLE_BAND + stackHeight(2) + GAP }),
  ...columns(
    'rm',
    [
      { id: 'rm_now', title: 'Now (this quarter)', color: 'green', notes: ['What we are building', 'What we promised'] },
      { id: 'rm_next', title: 'Next quarter', color: 'blue', notes: ['Ready to start', 'Needs a decision'] },
      { id: 'rm_later', title: 'Later', color: 'gray', notes: ['An idea we like', 'A question to answer first'] },
    ],
    TITLE_BAND,
    stackHeight(2),
  ),
]);

export const kanban: BoardTemplate = template('kanban', 'Kanban', 'To do, doing, done', [
  section('kb', 'Kanban', { x: 0, y: 0, w: columnsWidth(3), h: TITLE_BAND + stackHeight(3) + GAP }),
  ...columns(
    'kb',
    [
      { id: 'kb_todo', title: 'To do', color: 'yellow', notes: ['First task', 'Second task', 'Third task'] },
      { id: 'kb_doing', title: 'Doing', color: 'blue', notes: ['The one thing in progress'] },
      { id: 'kb_done', title: 'Done', color: 'green', notes: ['Something finished'] },
    ],
    TITLE_BAND,
    stackHeight(3),
  ),
]);

const MILESTONES = [
  { id: 'start', date: 'January', text: 'We start', color: 'blue' },
  { id: 'draft', date: 'February', text: 'First version to show', color: 'yellow' },
  { id: 'test', date: 'March', text: 'People try it', color: 'orange' },
  { id: 'launch', date: 'April', text: 'We launch', color: 'green' },
  { id: 'look-back', date: 'May', text: 'We look back', color: 'purple' },
] as const;
const STEP = 260;
const LINE_Y = TITLE_BAND + 160;
const DOT = 24;
const TIMELINE_W = GAP * 2 + MILESTONES.length * STEP;

const milestone = ({ id, date, text, color }: (typeof MILESTONES)[number], n: number): BoardItem[] => {
  const x = GAP + n * STEP;
  const centre = x + STEP / 2;
  return [
    label(`tl_date_${id}`, 'tl', { x: centre - 100, y: LINE_Y - 80, w: 200, h: 36 }, date, 'm', 'center'),
    { id: `tl_dot_${id}`, type: 'dot', x: centre - DOT / 2, y: LINE_Y - DOT / 2, w: DOT, h: DOT, in: 'tl', color },
    shape(`tl_card_${id}`, 'tl', 'rounded', { x: centre - 100, y: LINE_Y + 50, w: 200, h: 100 }, text, color),
  ];
};

export const timeline: BoardTemplate = template('timeline', 'Timeline', 'Dates and milestones on one line', [
  section('tl', 'Timeline', { x: 0, y: 0, w: TIMELINE_W, h: LINE_Y + 50 + 100 + GAP }),
  ...MILESTONES.slice(1).map(
    ({ id }, n): BoardItem => ({
      id: `tl_line_${id}`,
      type: 'connector',
      in: 'tl',
      from: { item: `tl_dot_${MILESTONES[n]?.id ?? id}`, side: 'right' },
      to: { item: `tl_dot_${id}`, side: 'left' },
      route: 'straight',
      heads: { end: 'none' },
      line: { weight: 4 },
    }),
  ),
  ...MILESTONES.flatMap(milestone),
]);
