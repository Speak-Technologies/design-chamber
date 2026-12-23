// The merge between two writers, over seeded random boards (whiteboard technical AD-8): the agent and the user edit
// the same board with ops of every kind, and both mint the same new ids (n_1, n_2, ...), so every add can collide.
// For each seed:
//   - the merge never throws, is deterministic, parses, and is exactly `theirs` plus the ops it keeps;
//   - the user's save landed and its answer was lost (any prefix of what the merge kept): merging again from the old
//     base gives the same board and lists no clash with the user's own save (KI-98);
//   - Use mine never throws;
//   - nothing the user changed (each key of each item, topic and page, an add, a remove) is missing from the merge
//     unless a clash names it, its page, its map or a topic above it.
// Seeded: a failure names its seed and replays. DC_TWO_WRITER_SEEDS=5000 runs more (the default keeps `npm test` quick).
// Mutations that must turn it red: count a taken id with the same content as an earlier rename that landed even when
// it is in base or another add of the merge took it (`renameFor`), or leave out `landedPrefix` in `rebase`.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { applyOps } from '../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import { indexBoard, rebase, useMineOps, type PendingTx, type RebaseResult } from '../../../src/shared/board/rebase.ts';
import type { BoardFile, BoardOp } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { int, randomBoard, randomOps, rng } from './helpers.ts';

const SEEDS = Number(process.env.DC_TWO_WRITER_SEEDS ?? 1_000);

const ser = (board: BoardFile): string => serializeBoard(board);
const ok = (board: BoardFile): boolean => parseBoard(ser(board)).ok;
const eq = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
type Obj = Record<string, unknown>;

/** Both writers mint the same ids: n_1, n_2, ... */
const collide = (ops: BoardOp[], seed: number, prefix: string): BoardOp[] => JSON.parse(JSON.stringify(ops).replaceAll(`${prefix}_${seed}_`, 'n_')) as BoardOp[];

type Case = { base: BoardFile; agent: BoardOp[]; txs: PendingTx[] };

const makeCase = (seed: number): Case | null => {
  const random = rng(seed * 7919);
  const base = randomBoard(seed, 10);
  if (!ok(base)) return null;
  const agent = collide(randomOps(base, seed + 1_000_000, int(random, 1, 4), 'ag'), seed + 1_000_000, 'ag');
  const userOps = collide(randomOps(base, seed + 2_000_000, int(random, 1, 6), 'us'), seed + 2_000_000, 'us');
  // The user's ops in transactions of one or two, each leaving a board that parses (as the open board's commit checks).
  const txs: PendingTx[] = [];
  let at = base;
  for (let i = 0; i < userOps.length; ) {
    const size = Math.min(userOps.length - i, int(random, 1, 2));
    const ops = userOps.slice(i, i + size);
    i += size;
    const next = applyOps(at, ops).board;
    if (next === at || !ok(next)) continue;
    at = next;
    txs.push({ id: `t${txs.length + 1}`, ops });
  }
  return { base, agent, txs };
};

const met = { cases: 0, renamed: 0, clashes: 0, replays: 0, landedClean: 0 };

/** The first property the case breaks, as a sentence, or null. */
const check = (c: Case): string | null => {
  const theirs = applyOps(c.base, c.agent).board;
  if (!ok(theirs)) return null;
  met.cases += 1;
  let r: RebaseResult;
  try {
    r = rebase(c.base, theirs, c.txs);
  } catch (error) {
    return `the merge throws: ${String(error)}`;
  }
  if (r.renamed.length > 0) met.renamed += 1;
  if (r.clashes.length > 0) met.clashes += 1;
  if (ser(applyOps(theirs, r.ops).board) !== ser(r.board)) return 'the merged board is not theirs plus the kept ops';
  if (!ok(r.board)) return 'the merged board does not parse';
  if (!eq(rebase(c.base, theirs, c.txs).ops, r.ops)) return 'the merge is not deterministic';

  // The save landed with its answer lost and forgotten: any prefix of what the merge kept is in the file.
  const kept = r.txs.filter((tx) => tx.ops.length > 0);
  for (let k = 1; k <= kept.length; k += 1) {
    met.replays += 1;
    const landed = applyOps(theirs, kept.slice(0, k).flatMap((tx) => tx.ops)).board;
    const again = rebase(theirs, landed, kept);
    if (ser(again.board) !== ser(r.board)) return `merging again after ${k} of ${kept.length} saved transactions landed gives another board`;
    if (again.clashes.length > 0) return `merging again after ${k} of ${kept.length} landed lists a clash with the user's own save: ${JSON.stringify(again.clashes.map((clash) => clash.entity))}`;
    met.landedClean += 1;
  }

  try {
    applyOps(r.board, useMineOps(r.clashes));
  } catch (error) {
    return `Use mine throws: ${String(error)}`;
  }

  // Nothing the user changed is missing unless a clash names it, its page, its map or a topic above it.
  const mine = applyOps(c.base, c.txs.flatMap((tx) => tx.ops)).board;
  const ib = indexBoard(c.base);
  const im = indexBoard(mine);
  const ir = indexBoard(r.board);
  const renamed = new Map(r.renamed.map((entry) => [entry.from, entry.to]));
  const named = new Set(r.clashes.flatMap((clash) => [clash.id, clash.page ?? '', clash.entity]));
  const listed = (...ids: (string | null | undefined)[]): boolean => ids.some((id) => typeof id === 'string' && (named.has(id) || named.has(renamed.get(id) ?? id)));
  /** Keys the user changed (or set on something new) whose value is not in the merge. */
  const missing = (was: Obj | undefined, mineValue: Obj, now: Obj, skip: readonly string[]): string[] =>
    [...new Set([...Object.keys(was ?? {}), ...Object.keys(mineValue)])].filter((key) => !skip.includes(key) && !(was !== undefined && eq(was[key], mineValue[key])) && !eq(mineValue[key], now[key]));

  for (const [id, entry] of im.items) {
    const was = ib.items.get(id);
    if (was !== undefined && eq(was.item, entry.item)) continue;
    const now = ir.items.get(renamed.get(id) ?? id);
    if (now === undefined) {
      if (!listed(id, entry.page, was?.page)) return `the user's item ${id} is gone from the merge and no clash lists it`;
      continue;
    }
    const lost = missing(was?.item, entry.item, now.item, ['root', 'id', 'in', 'from', 'to', 'link']);
    if (lost.length > 0 && !listed(id, entry.page, was?.page)) return `the user's ${lost.join(', ')} on ${id} are not in the merge and no clash lists it`;
  }
  for (const [id, was] of ib.items) {
    if (im.items.has(id) || !ir.items.has(id)) continue;
    if (!listed(id, was.page, ir.items.get(id)?.page)) return `the user removed ${id}, it is still there, and no clash lists it`;
  }
  for (const [id, entry] of im.topics) {
    const was = ib.topics.get(id);
    if (was !== undefined && eq({ ...was.topic, children: 0 }, { ...entry.topic, children: 0 })) continue;
    const above: string[] = [entry.map, im.items.get(entry.map)?.page ?? ''];
    for (let at = entry.parent; at !== null; at = im.topics.get(at)?.parent ?? null) above.push(at);
    const now = ir.topics.get(renamed.get(id) ?? id);
    if (now === undefined) {
      if (!listed(id, ...above)) return `the user's topic ${id} is gone from the merge and no clash lists it`;
      continue;
    }
    const lost = missing(was?.topic, entry.topic, now.topic, ['children', 'id']);
    if (lost.length > 0 && !listed(id, ...above)) return `the user's ${lost.join(', ')} on topic ${id} are not in the merge and no clash lists it`;
  }
  for (const [id, entry] of im.pages) {
    const was = ib.pages.get(id);
    if (was !== undefined && eq({ ...was.page, items: 0 }, { ...entry.page, items: 0 })) continue;
    const now = ir.pages.get(renamed.get(id) ?? id);
    if (now === undefined) {
      if (!listed(id)) return `the user's page ${id} is gone from the merge and no clash lists it`;
      continue;
    }
    const lost = missing(was?.page, entry.page, now.page, ['items', 'id', 'parent']);
    if (lost.length > 0 && !listed(id)) return `the user's ${lost.join(', ')} on page ${id} are not in the merge and no clash lists it`;
  }
  for (const [id] of ib.pages) if (!im.pages.has(id) && ir.pages.has(id) && !listed(id)) return `the user removed page ${id}, it is still there, and no clash lists it`;
  return null;
};

test(`${SEEDS} seeded merges of two writers whose new ids collide: nothing of the user's is lost unlisted, and a landed save merges back as the user's`, () => {
  for (let seed = 1; seed <= SEEDS; seed += 1) {
    const c = makeCase(seed);
    if (c === null) continue;
    const failed = check(c);
    assert.equal(failed, null, `seed ${seed}: ${failed}\nbase ${JSON.stringify(c.base)}\nagent ${JSON.stringify(c.agent)}\nuser ${JSON.stringify(c.txs)}`);
  }
  // The runs really met what they are about (numbers well under what the seeds give today).
  assert.ok(met.cases > SEEDS * 0.9, JSON.stringify(met));
  assert.ok(met.renamed > SEEDS * 0.05 && met.clashes > SEEDS * 0.05 && met.replays > SEEDS, JSON.stringify(met));
});
