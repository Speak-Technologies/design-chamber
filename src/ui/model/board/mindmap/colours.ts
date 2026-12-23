// Branch colours stay put (WB AD-16). A first-level branch with no colour of its own is drawn in the palette colour of its
// place among the central topic's children, so adding, moving or removing one would repaint the others. Every such
// edit therefore also writes the colour each branch had, in the same transaction, on the branches it would repaint;
// a new main branch takes a colour no other one has, and a main branch moved under another loses its own so it takes
// that branch's. An edit that repaints nothing writes nothing. Pure.

import { applyOps } from '../../../../shared/board/ops.ts';
import type { BoardColor, BoardFile, BoardItem, BoardOp, Topic } from '../../../../shared/board/schema.ts';
import { BRANCH_COLOURS } from './scene.ts';

const kids = (topic: unknown): Topic[] => {
  const children = (topic as Topic | undefined)?.children;
  return Array.isArray(children) ? children.filter((child): child is Topic => typeof child === 'object' && child !== null) : [];
};

const own = (topic: Topic): string | undefined => (typeof topic.color === 'string' && topic.color !== '' ? topic.color : undefined);

const palette = (index: number): string => BRANCH_COLOURS[index % BRANCH_COLOURS.length] as string;

/** The colour every topic under the central one is drawn in. */
const drawn = (root: unknown): Map<string, string> => {
  const out = new Map<string, string>();
  const walk = (topic: Topic, inherited: string): void => {
    const colour = own(topic) ?? inherited;
    out.set(topic.id, colour);
    for (const child of kids(topic)) walk(child, colour);
  };
  kids(root).forEach((branch, index) => walk(branch, palette(index)));
  return out;
};

/** The `topic-set` ops that keep `map`'s branch colours through `ops`, to commit with them. */
export const keepBranchColours = (map: BoardItem, ops: readonly BoardOp[]): BoardOp[] => {
  const mine = ops.filter((op) => (op.op === 'topic-add' || op.op === 'topic-move' || op.op === 'topic-remove' || op.op === 'topic-set') && op.map === map.id);
  if (mine.length === 0) return [];
  const file = { schema: 'design-chamber/board@1', pages: [{ id: 'p', title: 'P', items: [map] }] } as BoardFile;
  const after = applyOps(file, mine).board.pages[0]?.items[0];
  if (after === undefined) return [];
  const had = drawn(map.root);
  const branches = kids(after.root);
  const wants = branches.map((branch) => own(branch) ?? had.get(branch.id));
  const used = new Set(wants.filter((colour): colour is string => colour !== undefined));
  const out: BoardOp[] = [];
  // A main branch now deeper in the map joins the colour of the branch it is in.
  const mains = new Set(branches.map((branch) => branch.id));
  const still = drawn(after.root);
  for (const branch of kids(map.root)) {
    if (!mains.has(branch.id) && still.has(branch.id) && own(branch) !== undefined) out.push({ op: 'topic-set', map: map.id, id: branch.id, props: { color: null } });
  }
  branches.forEach((branch, index) => {
    if (own(branch) !== undefined) return;
    let colour = wants[index];
    if (colour === undefined) {
      // A new branch: its place's colour, unless another has it already.
      colour = used.has(palette(index)) ? (BRANCH_COLOURS.find((name) => !used.has(name)) ?? palette(index)) : palette(index);
      used.add(colour);
    }
    if (colour !== palette(index)) out.push({ op: 'topic-set', map: map.id, id: branch.id, props: { color: colour as BoardColor } });
  });
  return out;
};
