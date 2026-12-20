// Shared fixtures for the mind-map tests: seeded random trees and a board that holds one map.

import type { BoardFile, Topic } from '../../../../src/shared/board/schema.ts';
import { board, int, page, parsed, pick, rng } from '../helpers.ts';

export const WORDS = ['plan', 'risk', 'idea', 'Q1', 'launch', 'pricing', 'ship it', 'naïve café', '東京', '🙂 ok', 'a much longer line of words that wraps in the box', 'x'];

/**
 * A random tree of exactly `size` topics (ids `<prefix>1`...), each new topic under a random earlier one, so shapes vary
 * from long chains to wide stars. `maxDepth` keeps it within the depth cap.
 */
export const randomTree = (seed: number, size: number, options: { prefix?: string; maxDepth?: number; text?: boolean } = {}): Topic => {
  const random = rng(seed);
  const prefix = options.prefix ?? 't';
  const maxDepth = options.maxDepth ?? 12;
  const nodes: { topic: Topic & { children?: Topic[] }; depth: number }[] = [];
  const make = (n: number): Topic => ({ id: `${prefix}${n}`, text: options.text === false ? '' : pick(random, WORDS) });
  nodes.push({ topic: make(1), depth: 1 });
  for (let n = 2; n <= size; n += 1) {
    // Favour recent topics a little, so there are both deep branches and wide ones.
    const candidates = nodes.filter((node) => node.depth < maxDepth);
    const parent = random() < 0.4 ? (candidates[candidates.length - 1 - int(random, 0, Math.min(3, candidates.length - 1))] as (typeof nodes)[number]) : pick(random, candidates);
    const topic = make(n);
    if (random() < 0.15) topic.collapsed = true;
    parent.topic.children = [...(parent.topic.children ?? []), topic];
    nodes.push({ topic, depth: parent.depth + 1 });
  }
  return nodes[0]?.topic as Topic;
};

/** A parsed board with one page holding the map `m` and a sticky. */
export const mapBoard = (root: Topic, extra: Record<string, unknown> = {}): BoardFile =>
  parsed(board([page('p1', [{ id: 'stk', type: 'sticky', text: 'A', x: 0, y: 0 }, { id: 'm', type: 'mindmap', root, ...extra }])]));

export const rootOf = (value: BoardFile, map = 'm'): Topic => {
  for (const entry of value.pages) for (const item of entry.items) if (item.id === map) return (item as unknown as { root: Topic }).root;
  throw new Error(`no map ${map}`);
};

/** A map's tree as nested ids: `r(a(b),c)`. */
export const shape = (topic: Topic): string => {
  const kids = topic.children ?? [];
  return kids.length === 0 ? topic.id : `${topic.id}(${kids.map(shape).join(',')})`;
};
