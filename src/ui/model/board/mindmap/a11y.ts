// A mind map as a screen reader meets it (WB AD-19): when focus is on a topic, the board's mirror holds a `role="tree"`
// of `role="treeitem"` nodes, one per topic on show, each with its level, its place among its siblings, whether it is
// expanded and a name ("Pricing, level 2, 3 of 5, collapsed, 4 children"). The words come from `outlineLines` (topic
// text as plain, cleaned data) and are cut here; the tree sets them as attributes only. At most `TREE_NODES_MAX` nodes
// exist: the focused topic's ancestors first, then the topics nearest it in reading order. Pure.

import { outlineLines, type OutlineLine } from '../../../../shared/board/mindmap/outline.ts';
import { stripDisplayControls } from '../../../../shared/display-text.ts';

export const TREE_NODES_MAX = 200;
const WORDS_MAX = 80;

/** Said once per session, the first time a map gets focus. */
export const MAP_HINT = 'Tab adds a branch, Enter adds a sibling';

export type TreeItem = {
  id: string;
  level: number;
  position: number;
  siblings: number;
  /** null for a topic with nothing under it. */
  expanded: boolean | null;
  label: string;
};

const words = (text: string): string => {
  const flat = stripDisplayControls(text.replace(/\s+/g, ' ')).trim();
  return flat.length > WORDS_MAX ? `${flat.slice(0, WORDS_MAX - 1).trimEnd()}…` : flat;
};

const plural = (n: number, one: string, many: string): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** A topic's name: its words, where it sits, and what it holds. */
export const topicLabel = (line: OutlineLine): string => {
  const text = words(line.text) || 'Empty topic';
  if (line.level === 1) return `Central topic: ${text}${line.children > 0 ? `, ${plural(line.children, 'branch', 'branches')}` : ''}${line.collapsed ? ', collapsed' : ''}`;
  const parts = [text, `level ${line.level}`, `${line.position} of ${line.siblings}`];
  if (line.collapsed) parts.push('collapsed');
  if (line.children > 0) parts.push(plural(line.children, 'child', 'children'));
  return parts.join(', ');
};

/** The tree's nodes for a map focused on `focus`, in reading order. */
export const treeItems = (root: unknown, focus: string | null, max = TREE_NODES_MAX): TreeItem[] => {
  const { lines } = outlineLines(root, { skipHidden: true, maxChars: WORDS_MAX * 2 });
  const at = focus === null ? 0 : Math.max(0, lines.findIndex((line) => line.id === focus));
  let picked: OutlineLine[] = lines;
  if (lines.length > max) {
    // The focus's ancestors (each the nearest line before it one level up), then a window around it.
    const keep = new Set<number>();
    let level = lines[at]?.level ?? 1;
    for (let n = at; n >= 0 && level > 1; n -= 1) {
      const line = lines[n];
      if (line !== undefined && line.level < level) {
        keep.add(n);
        level = line.level;
      }
    }
    keep.add(at);
    for (let d = 1; keep.size < max && (at - d >= 0 || at + d < lines.length); d += 1) {
      if (at + d < lines.length) keep.add(at + d);
      if (keep.size < max && at - d >= 0) keep.add(at - d);
    }
    picked = [...keep].sort((a, b) => a - b).map((n) => lines[n] as OutlineLine);
  }
  return picked.map((line) => ({
    id: line.id,
    level: line.level,
    position: line.position,
    siblings: line.siblings,
    expanded: line.children === 0 ? null : !line.collapsed,
    label: topicLabel(line),
  }));
};

/** The tree's own name: "Mind map: Launch, 24 topics". */
export const treeLabel = (rootText: string, count: number): string => `Mind map${words(rootText) ? `: ${words(rootText)}` : ''}, ${plural(count, 'topic', 'topics')}`;
