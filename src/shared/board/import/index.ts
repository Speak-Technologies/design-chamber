// Text turned into board operations (documentation/specs/phase-4-whiteboard-technical.md AD-24, W9): a Mermaid
// flowchart or mind map, or a Markdown outline. Anything else is refused with one sentence. Pure: the caller applies
// the ops (`applyOps`) or sends them in one patch, so an import is one undo step.
//
// The new content goes under what the board page already holds. Ids never collide with the board's.

import { BOARD_COORD_MAX, BOARD_ITEMS_MAX, BOARD_MERMAID_CHARS_MAX } from '../../limits.ts';
import type { JsonObject } from '../../types.ts';
import { layoutMap } from '../mindmap/layout.ts';
import { boardIds, freeId, topicIds } from '../ops.ts';
import { own } from '../parse.ts';
import { frameOf } from '../scene/build.ts';
import type { Box, Point } from '../scene/shapes.ts';
import type { BoardFile, BoardId, BoardItem, BoardOp, BoardPage, Topic } from '../schema.ts';
import { flowOps } from './flow-layout.ts';
import { MERMAID_ONLY, mermaidWord, parseMermaid, type MindNode } from './mermaid.ts';
import { outlineToStickies, outlineToTopic, readOutline } from './outline.ts';

export type ImportKind = 'flowchart' | 'mindmap' | 'outline';

export type ImportOptions = {
  board: BoardFile;
  /** The board page the content goes on. */
  page: BoardId;
  /** What an outline becomes: one mind map (the default) or stickies in a section per heading. */
  outlineAs?: 'mindmap' | 'stickies';
};

export type ImportResult =
  /** `ids`: the items added, in order. `notes`: sentences for anything left out. */
  { ok: true; kind: ImportKind; ops: BoardOp[]; ids: BoardId[]; notes: string[] } | { ok: false; message: string };

export const IMPORT_ONLY = 'Design Chamber can import Mermaid flowcharts, mind maps and Markdown outlines only.';

/** Below the page's content, past the reach of the connector router's look for obstacles. */
const GAP_BELOW = 240;

/** Mermaid's other diagram kinds, so their refusal names Mermaid. */
export const OTHER_DIAGRAMS: ReadonlySet<string> = new Set([
  'sequenceDiagram', 'classDiagram', 'classDiagram-v2', 'stateDiagram', 'stateDiagram-v2', 'erDiagram', 'journey', 'gantt', 'pie', 'gitGraph',
  'quadrantChart', 'requirementDiagram', 'timeline', 'zenuml', 'sankey-beta', 'xychart-beta', 'block-beta', 'packet-beta', 'kanban',
  'architecture-beta', 'C4Context', 'C4Container', 'C4Component', 'C4Dynamic', 'C4Deployment',
]);

/** Line ends made `\n`, a byte order mark and a surrounding ``` fence (plain, `mermaid` or `markdown`) taken off. */
export const importSource = (input: string): string => {
  const text = input.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').trim();
  const first = text.indexOf('\n');
  const last = text.lastIndexOf('\n');
  if (first === -1 || last === first) return text;
  const open = text.slice(0, first).trim().toLowerCase();
  if (!['```', '```mermaid', '```markdown', '```md'].includes(open) || text.slice(last + 1).trim() !== '```') return text;
  return text.slice(first + 1, last);
};

const mermaidKind = (word: string): 'flowchart' | 'mindmap' | null => (word === 'graph' || word === 'flowchart' ? 'flowchart' : word === 'mindmap' ? 'mindmap' : null);

/** What a text looks like, for a paste that offers to import it; null when it is none of them. */
export const importKind = (input: string): ImportKind | null => {
  if (input.length > BOARD_MERMAID_CHARS_MAX) return null;
  const text = importSource(input);
  const word = mermaidWord(text);
  const mermaid = mermaidKind(word);
  if (mermaid !== null) return mermaid;
  return !OTHER_DIAGRAMS.has(word) && !word.startsWith('%%{') && readOutline(text).ok ? 'outline' : null;
};

/** The room an item takes: its frame, or for a mind map everything its branches reach. Null for a link between items. */
export const extentOf = (item: BoardItem): Box | null => {
  const box = frameOf(item);
  if (box === null || item.type !== 'mindmap') return box;
  const bounds = layoutMap(own(item, 'root'), {}).bounds;
  return { x: box.x + bounds.x, y: box.y + bounds.y, w: bounds.w, h: bounds.h };
};

/** The top left corner for new content: under everything on the page, at its left edge. */
const originBelow = (page: BoardPage): Point => {
  let left = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const item of page.items) {
    const box = extentOf(item);
    if (box === null) continue;
    left = Math.min(left, box.x);
    bottom = Math.max(bottom, box.y + box.h);
  }
  return Number.isFinite(left) ? { x: Math.round(left), y: Math.round(bottom + GAP_BELOW) } : { x: 0, y: 0 };
};

const room = (board: BoardFile): number => {
  let used = 0;
  for (const page of board.pages) for (const item of page.items) used += 1 + (item.type === 'mindmap' ? topicIds(own(item, 'root')).length : 0);
  return BOARD_ITEMS_MAX - used;
};

const topicsOf = (root: MindNode, mint: (base: string) => string): Topic => {
  let count = 0;
  const topic = (node: MindNode): Topic => ({ id: mint(`t${(count += 1)}`), text: node.text, ...(node.shape === null ? {} : { shape: node.shape }) });
  const top = topic(root);
  const queue: { node: MindNode; topic: Topic }[] = [{ node: root, topic: top }];
  for (let head = 0; head < queue.length; head += 1) {
    const each = queue[head] as { node: MindNode; topic: Topic };
    if (each.node.children.length === 0) continue;
    each.topic.children = each.node.children.map((child) => {
      const made = topic(child);
      queue.push({ node: child, topic: made });
      return made;
    });
  }
  return top;
};

const mapOps = (page: BoardId, origin: Point, id: BoardId, root: Topic): BoardOp[] => {
  // The map's own x, y is its central topic's corner; branches can reach above it, so it is moved down by that much.
  const bounds = layoutMap(root, {}).bounds;
  const item: JsonObject = { id, type: 'mindmap', x: Math.round(origin.x - bounds.x), y: Math.round(origin.y - bounds.y), root: root as unknown as JsonObject };
  return [{ op: 'add', page, item }];
};

/** A diagram under a `--- ... ---` front matter block (title, config), which is not read. */
const hasFrontMatter = (text: string): boolean => {
  if (!text.startsWith('---\n')) return false;
  const close = text.indexOf('\n---\n', 3);
  return close !== -1 && mermaidKind(mermaidWord(text.slice(close + 5))) !== null;
};

/** False when what was placed reaches past the board's edge (content already near the limit). */
const onBoard = (ops: readonly BoardOp[]): boolean =>
  ops.every((op) => {
    if (op.op !== 'add') return true;
    const item = op.item as unknown as Record<string, unknown>;
    return (['x', 'y'] as const).every((key) => {
      const at = item[key];
      const side = item[key === 'x' ? 'w' : 'h'];
      return typeof at !== 'number' || (Math.abs(at) <= BOARD_COORD_MAX && Math.abs(at + (typeof side === 'number' ? side : 0)) <= BOARD_COORD_MAX);
    });
  });

const NO_ROOM: ImportResult = { ok: false, message: 'There is no room left under what is on this board page. Import onto a new page.' };

/** `input` as `add` ops for one board page, or one sentence saying why not. Never throws on any text. */
export const importText = (input: string, options: ImportOptions): ImportResult => {
  const result = convert(input, options);
  return result.ok && !onBoard(result.ops) ? NO_ROOM : result;
};

const convert = (input: string, options: ImportOptions): ImportResult => {
  if (input.length > BOARD_MERMAID_CHARS_MAX) return { ok: false, message: `That is too long to import. The most is ${BOARD_MERMAID_CHARS_MAX.toLocaleString('en-US')} characters.` };
  const page = options.board.pages.find((each) => each.id === options.page);
  if (page === undefined) return { ok: false, message: "That board page isn't there." };
  const text = importSource(input);
  const word = mermaidWord(text);
  if (OTHER_DIAGRAMS.has(word)) return { ok: false, message: MERMAID_ONLY };
  if (hasFrontMatter(text)) return { ok: false, message: "Line 1: the settings block between the --- lines can't be imported. Delete it and try again." };

  const used = boardIds(options.board);
  const mint = (base: string): string => {
    const id = freeId(base, (candidate) => used.has(candidate));
    used.add(id);
    return id;
  };
  const origin = originBelow(page);
  const left = room(options.board);
  const full = (needed: number): ImportResult => ({ ok: false, message: `The board is nearly full: it has room for ${Math.max(0, left)} more items and this needs ${needed}.` });

  if (mermaidKind(word) !== null || word.startsWith('%%{')) {
    const parsed = parseMermaid(text);
    if (!parsed.ok) return parsed;
    const diagram = parsed.diagram;
    if (diagram.kind === 'mindmap') {
      const id = mint('map');
      const root = topicsOf(diagram.root, mint);
      const needed = 1 + topicIds(root).length;
      if (needed > left) return full(needed);
      return { ok: true, kind: 'mindmap', ops: mapOps(page.id, origin, id, root), ids: [id], notes: parsed.notes };
    }
    const needed = diagram.nodes.length + diagram.groups.length + diagram.edges.length;
    if (needed > left) return full(needed);
    const flow = flowOps(diagram, { page: page.id, origin, mint });
    return flow.ok ? { ok: true, kind: 'flowchart', ops: flow.ops, ids: flow.ids, notes: parsed.notes } : flow;
  }

  const outline = readOutline(text);
  if (!outline.ok) return { ok: false, message: IMPORT_ONLY };
  if (options.outlineAs === 'stickies') {
    const stickies = outlineToStickies(outline.rows, { page: page.id, origin, mint });
    if (!stickies.ok) return stickies;
    if (stickies.ids.length > left) return full(stickies.ids.length);
    return { ok: true, kind: 'outline', ops: stickies.ops, ids: stickies.ids, notes: [...outline.notes, ...stickies.notes] };
  }
  const id = mint('map');
  if (left < 2) return full(2);
  const tree = outlineToTopic(outline.rows, { taken: (candidate) => used.has(candidate), maxTopics: left - 1 });
  if (tree.root === null) return { ok: false, message: tree.problems[0] ?? IMPORT_ONLY };
  return { ok: true, kind: 'outline', ops: mapOps(page.id, origin, id, tree.root), ids: [id], notes: [...outline.notes, ...tree.problems] };
};
