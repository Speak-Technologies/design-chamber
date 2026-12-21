// The bundled whiteboard templates (documentation/specs/phase-4-whiteboard-technical.md AD-22; requirement spec
// "Templates"), in the order the strip shows them. Offline data in the build; each is one section the editor inserts
// at the centre of the view in one step, with new ids. `Blank` holds nothing: choosing it only closes the strip.

import type { BoardItem, Topic } from '../schema.ts';
import { flowchart, mindMap } from './diagrams.ts';
import { brainstorm, journey, matrix, retro, swot } from './ideas.ts';
import { template, type BoardTemplate } from './kit.ts';
import { kanban, roadmap, timeline } from './plans.ts';

export type { BoardTemplate } from './kit.ts';

export const BLANK_TEMPLATE_ID = 'blank';

export const BOARD_TEMPLATES: readonly BoardTemplate[] = Object.freeze([
  template(BLANK_TEMPLATE_ID, 'Blank', 'An empty board', []),
  brainstorm,
  retro,
  flowchart,
  roadmap,
  timeline,
  mindMap,
  kanban,
  matrix,
  journey,
  swot,
]);

const topicsUnder = (topic: Topic): number => (topic.children ?? []).reduce((sum, child) => sum + 1 + topicsUnder(child), 0);

/** What inserting these items adds to the board's count (`BOARD_ITEMS_MAX`): each item, and each mind map topic. */
export const countFragmentItems = (items: readonly BoardItem[]): number =>
  items.reduce((sum, item) => {
    const root = item.type === 'mindmap' ? (item as { root?: Topic }).root : undefined;
    return sum + 1 + (typeof root === 'object' && root !== null ? 1 + topicsUnder(root) : 0);
  }, 0);
