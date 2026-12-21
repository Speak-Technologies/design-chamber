// A mind map's ⋯ menu (requirement spec "Grow and collapse", "Auto layout", "Look", "Convert"): what it offers for the
// map as it is now, and the edit each choice makes. Choices that would change nothing are left out (the layout in use,
// the shape in use), so the menu stays short. Pure: the controller opens it with the kit's menu and runs the answer.

import { collapseTo, type MapRef, type TopicEdit } from '../../../../shared/board/mindmap/tree.ts';
import type { BoardItem, BoardMapLayout, BoardOp } from '../../../../shared/board/schema.ts';
import { mapSettingOps } from './edits.ts';
import { mapSettings, type TopicShape } from './geometry.ts';

export type MapMenuId =
  | 'collapse-all'
  | 'expand-all'
  | 'level-1'
  | 'level-2'
  | 'level-3'
  | 'layout-right'
  | 'layout-both'
  | 'layout-down'
  | 'free'
  | 'tidy'
  | 'lines-curved'
  | 'lines-elbow'
  | 'shape-rounded'
  | 'shape-pill'
  | 'shape-underline'
  | 'shape-none'
  | 'copy-outline'
  | 'convert'
  | 'ask';

export type MapMenuEntry = { id: MapMenuId; label: string; hint?: string } | { separator: true };

const LAYOUTS: ReadonlyArray<{ id: MapMenuId; layout: BoardMapLayout; label: string }> = [
  { id: 'layout-right', layout: 'right', label: 'Lay out to the right' },
  { id: 'layout-both', layout: 'both', label: 'Lay out on both sides' },
  { id: 'layout-down', layout: 'down', label: 'Lay out as an org chart' },
];

const SHAPES: ReadonlyArray<{ id: MapMenuId; shape: TopicShape; label: string }> = [
  { id: 'shape-rounded', shape: 'rounded', label: 'Rounded topics' },
  { id: 'shape-pill', shape: 'pill', label: 'Pill topics' },
  { id: 'shape-underline', shape: 'underline', label: 'Underlined topics' },
  { id: 'shape-none', shape: 'none', label: 'Plain topics' },
];

/** The menu for `item`, with `branch` the selected topic's words when one is selected (the ask names it). */
export const mapMenu = (item: BoardItem, options: { readOnly: boolean; branch: string | null }): MapMenuEntry[] => {
  const settings = mapSettings(item);
  const out: MapMenuEntry[] = [
    { id: 'collapse-all', label: 'Collapse all' },
    { id: 'expand-all', label: 'Expand all' },
    { id: 'level-1', label: 'Expand to level 1' },
    { id: 'level-2', label: 'Expand to level 2' },
    { id: 'level-3', label: 'Expand to level 3' },
    { separator: true },
  ];
  if (!options.readOnly) {
    for (const entry of LAYOUTS) if (entry.layout !== settings.layout) out.push({ id: entry.id, label: entry.label });
    out.push(settings.free ? { id: 'tidy', label: 'Tidy up' } : { id: 'free', label: 'Let topics stay where I drop them' });
    out.push(settings.lines === 'curved' ? { id: 'lines-elbow', label: 'Use right-angle lines' } : { id: 'lines-curved', label: 'Use curved lines' });
    for (const entry of SHAPES) if (entry.shape !== settings.shape) out.push({ id: entry.id, label: entry.label });
    out.push({ separator: true });
  }
  out.push({ id: 'copy-outline', label: 'Copy as outline' });
  if (!options.readOnly) {
    out.push({ id: 'convert', label: 'Convert to stickies' });
    out.push({ id: 'ask', label: options.branch === null ? 'Ask the agent to expand this map' : 'Ask the agent to expand this branch' });
  }
  return out;
};

/** How many levels a "level" entry keeps open: level N shows the topics N steps from the central topic. */
const OPEN_TO: Readonly<Partial<Record<MapMenuId, number | 'all'>>> = { 'collapse-all': 0, 'expand-all': 'all', 'level-1': 2, 'level-2': 3, 'level-3': 4 };

export type MenuResult =
  | { kind: 'ops'; ops: BoardOp[]; label: string }
  | { kind: 'refused'; message: string }
  | { kind: 'copy-outline' }
  | { kind: 'convert' }
  | { kind: 'ask' }
  | { kind: 'none' };

const fromEdit = (edit: TopicEdit, label: string): MenuResult => (edit.ok ? { kind: 'ops', ops: edit.ops, label } : { kind: 'refused', message: edit.message });

/** What a choice does to the map: operations to commit as one step, or something the controller does itself. */
export const runMapMenu = (item: BoardItem, id: string): MenuResult => {
  const ref: MapRef = { id: item.id, root: item.root };
  const open = Object.hasOwn(OPEN_TO, id) ? OPEN_TO[id as MapMenuId] : undefined;
  if (open !== undefined) return fromEdit(collapseTo(ref, open), id === 'expand-all' || id.startsWith('level') ? 'Expand topics' : 'Collapse topics');
  const layout = LAYOUTS.find((entry) => entry.id === id);
  if (layout !== undefined) return { kind: 'ops', ops: mapSettingOps(item, { layout: layout.layout }), label: 'Change mind map layout' };
  const shape = SHAPES.find((entry) => entry.id === id);
  if (shape !== undefined) return { kind: 'ops', ops: mapSettingOps(item, { topicShape: shape.shape }), label: 'Change topic shape' };
  switch (id) {
    case 'free':
      return { kind: 'ops', ops: mapSettingOps(item, { free: true }), label: 'Turn on free layout' };
    case 'tidy':
      return { kind: 'ops', ops: mapSettingOps(item, { free: false }), label: 'Tidy up mind map' };
    case 'lines-curved':
      return { kind: 'ops', ops: mapSettingOps(item, { branchStyle: 'curved' }), label: 'Change branch lines' };
    case 'lines-elbow':
      return { kind: 'ops', ops: mapSettingOps(item, { branchStyle: 'elbow' }), label: 'Change branch lines' };
    case 'copy-outline':
      return { kind: 'copy-outline' };
    case 'convert':
      return { kind: 'convert' };
    case 'ask':
      return { kind: 'ask' };
    default:
      return { kind: 'none' };
  }
};
