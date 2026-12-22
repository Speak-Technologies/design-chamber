// Templates for how things connect: Flowchart, Mind map.

import { arrow, GAP, section, shape, template, TITLE_BAND, topic, type BoardTemplate } from './kit.ts';

const X = 260;
const W = 220;
const STEP_H = 90;
const DECISION_H = 160;
const DOWN = 70;
const y1 = TITLE_BAND + 20;
const y2 = y1 + STEP_H + DOWN;
const y3 = y2 + STEP_H + DOWN;
const y4 = y3 + DECISION_H + DOWN;
const y5 = y4 + STEP_H + DOWN;
const SIDE_X = X + W + 160;

export const flowchart: BoardTemplate = template('flowchart', 'Flowchart', 'Start, steps, a decision and an end', [
  section('fc', 'Flowchart', { x: 0, y: 0, w: SIDE_X + W + GAP * 2, h: y5 + STEP_H + GAP }),
  shape('fc_start', 'fc', 'ellipse', { x: X, y: y1, w: W, h: STEP_H }, 'Start', 'green'),
  shape('fc_step', 'fc', 'rounded', { x: X, y: y2, w: W, h: STEP_H }, 'Do the first step', 'blue'),
  shape('fc_check', 'fc', 'diamond', { x: X - 20, y: y3, w: W + 40, h: DECISION_H }, 'Is it ready?', 'yellow'),
  shape('fc_fix', 'fc', 'rounded', { x: SIDE_X, y: y3 + (DECISION_H - STEP_H) / 2, w: W, h: STEP_H }, 'Fix what is missing', 'orange'),
  shape('fc_share', 'fc', 'rounded', { x: X, y: y4, w: W, h: STEP_H }, 'Share it', 'blue'),
  shape('fc_end', 'fc', 'ellipse', { x: X, y: y5, w: W, h: STEP_H }, 'End', 'gray'),
  arrow('fc_a1', 'fc', 'fc_start', 'fc_step', { fromSide: 'bottom', toSide: 'top' }),
  arrow('fc_a2', 'fc', 'fc_step', 'fc_check', { fromSide: 'bottom', toSide: 'top' }),
  arrow('fc_a3', 'fc', 'fc_check', 'fc_share', { fromSide: 'bottom', toSide: 'top', label: 'Yes' }),
  arrow('fc_a4', 'fc', 'fc_check', 'fc_fix', { fromSide: 'right', toSide: 'left', label: 'No' }),
  arrow('fc_a5', 'fc', 'fc_fix', 'fc_step', { fromSide: 'top', toSide: 'right' }),
  arrow('fc_a6', 'fc', 'fc_share', 'fc_end', { fromSide: 'bottom', toSide: 'top' }),
]);

export const mindMap: BoardTemplate = template('mind-map', 'Mind map', 'One topic with branches on both sides', [
  section('mm', 'Mind map', { x: 0, y: 0, w: 1100, h: 560 }),
  {
    id: 'mm_map',
    type: 'mindmap',
    x: 460,
    y: 270,
    in: 'mm',
    layout: 'both',
    root: topic('mm_root', 'Main topic', [
      topic('mm_who', 'Who it is for', [topic('mm_who_1', 'People who use it'), topic('mm_who_2', 'People who pay')]),
      topic('mm_what', 'What it does', [topic('mm_what_1', 'The main job'), topic('mm_what_2', 'Nice extras')]),
      topic('mm_how', 'How we make it', [topic('mm_how_1', 'First steps'), topic('mm_how_2', 'What we need')]),
      topic('mm_risk', 'What could go wrong', [topic('mm_risk_1', 'Too slow'), topic('mm_risk_2', 'Too much')]),
    ]),
  },
]);
