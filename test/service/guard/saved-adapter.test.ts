// The rules for the rows a user types into a data page (src/service/guard/saved-adapter.ts).

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { savedAdapter, savedDatasetOf, savedEditOf, savedLedgerEdits, type SavedEdit } from '../../../src/service/guard/saved-adapter.ts';
import { randomOf } from './history-rig.ts';

type Values = Record<string, unknown>;
type Row = { id: string; values: Values };
const NAME = 'saved/targets.json';
const idOf = (n: number): string => `s_${String(n).padStart(10, '0')}`;
const row = (n: number, values: Values): Row => ({ id: idOf(n), values });
const file = (rows: readonly unknown[], extra: object = {}): string => `${JSON.stringify({ schema: 'design-chamber/saved@1', dataset: 'targets', ...extra, rows }, null, 2)}\n`;
const rowsOf = (text: string): Row[] => (JSON.parse(text) as { rows: Row[] }).rows;
let made = 0;
const save = (held: readonly SavedEdit[], before: string, after: string): SavedEdit[] => {
  const edit = savedEditOf(`e_${String((made += 1)).padStart(20, '0')}`, made, before, after);
  assert.ok(edit !== null);
  return savedAdapter.fold(held, edit);
};
const OLD = file([row(1, { goal: 1, note: 'a' }), row(2, { goal: 2, note: 'b' })]);

test('a cell, a new row and a deleted row go back into an older copy; the rest is the agent\'s', () => {
  const mine = file([row(1, { goal: 10, note: 'a' }), row(3, { goal: 3 })]);
  const theirs = file([row(1, { goal: 1, note: 'agent' }), row(2, { goal: 2, note: 'b' }), row(4, { goal: 4 })], { agentNote: 'x' });
  const { text, kept, lost } = savedAdapter.apply(theirs, save([], OLD, mine));
  assert.equal(text, file([row(1, { goal: 10, note: 'agent' }), row(3, { goal: 3 }), row(4, { goal: 4 })], { agentNote: 'x' }));
  assert.deepEqual([kept.length, lost.length], [3, 0]);
  const back = kept.find((draft) => draft.key === `row:${idOf(2)}`);
  assert.deepEqual(kept.map((draft) => [draft.key, draft.what.removed]).sort(), [1, 2, 3].map((n) => [`row:${idOf(n)}`, n === 2 ? true : undefined]), 'a deleted row is said as removed');
  assert.deepEqual(rowsOf(savedAdapter.useAgents(text ?? '', back?.undo ?? null) ?? '').map((one) => one.id), [1, 2, 3, 4].map(idOf));
});

test('where both wrote, the agent\'s stays and the user\'s is listed', () => {
  const held = save([], OLD, file([row(1, { goal: 10, note: 'a' }), row(3, { goal: 3 })]));
  const theirs = file([row(1, { goal: 5, note: 'a' }), row(2, { goal: 7, note: 'b' }), row(3, { goal: 30 })]);
  const { text, lost } = savedAdapter.apply(theirs, held);
  assert.equal(text, null);
  assert.deepEqual(lost.map((draft) => draft.key).sort(), [1, 2, 3].map((n) => `row:${idOf(n)}`));
});

test('a row that is there twice, a file that can\'t be read, and a newer one are never written', () => {
  const held = save([], OLD, OLD.replace('"goal": 1,', '"goal": 10,'));
  for (const theirs of [file([row(1, { goal: 1 }), row(1, { goal: 1 })]), '{', '[]', OLD.replace('saved@1', 'saved@9')]) {
    const { text, lost } = savedAdapter.apply(theirs, held);
    assert.deepEqual([text, lost.length], [null, 1], theirs);
  }
});

test('held rows survive the disk, and a damaged one is dropped', () => {
  const held = save([], '', OLD);
  assert.equal(held.length, 2);
  const again = held.map((edit) => {
    const { json, blob } = savedAdapter.toJson(edit);
    return savedAdapter.fromJson(JSON.parse(JSON.stringify(json)), blob);
  });
  assert.deepEqual(again, held);
  const { json } = savedAdapter.toJson(held[0] as SavedEdit); // Safe: two are held, asserted above.
  for (const bad of [null, {}, { ...(json as object), id: '../x' }, { ...(json as object), want: null }, { ...(json as object), want: { id: 'x', past: [], mine: null, after: null } }]) assert.equal(savedAdapter.fromJson(bad, null), null);
  assert.equal(savedAdapter.names(NAME), NAME);
  for (const rel of ['saved/../data.json', 'saved/a/b.json', 'saved/x.txt', 'data.json']) assert.equal(savedDatasetOf(rel), null, rel);
  assert.deepEqual(savedLedgerEdits('targets', OLD, file([row(1, { goal: 9 })])), [{ kind: 'saved-rows', dataset: 'targets', added: 0, changed: 1, deleted: 1 }]);
});

test('random turns: no cell of the user\'s is set back unsaid, none of the agent\'s is written over', () => {
  let put = 0;
  for (let seed = 1; seed <= 3000; seed += 1) {
    const random = randomOf(seed);
    const below = (n: number): number => Math.floor(random() * n);
    let n = 2;
    let words = 0;
    let rows = rowsOf(OLD);
    let held: SavedEdit[] = [];
    const copies = [rows];
    const story: string[] = [];
    /** Every value a cell has had in front of the user: a copy with one of those is an older one. */
    const seen = new Set<string>();
    const look = (): void => rows.forEach((one) => ['goal', 'note'].forEach((key) => seen.add(`${one.id}.${key} ${String(one.values[key])}`)));
    look();
    const show = (list: readonly Row[]): string => list.map((one) => `${one.id.slice(-1)}:${String(one.values.goal)}/${String(one.values.note)}`).join(' ');
    // Per cell and per row: what the user last left there.
    const wants = new Map<string, { mine: unknown }>();
    const change = (list: readonly Row[], who: string): Row[] => {
      const at = below(list.length);
      const one = list[at];
      const roll = below(4);
      if (one === undefined || roll === 0) return [...list, row((n += 1), { goal: `${who}${(words += 1)}`, note: 'n' })];
      if (roll === 1) return list.filter((_, k) => k !== at);
      return list.map((each, k) => (k === at ? { ...each, values: { ...each.values, [random() < 0.5 ? 'goal' : 'note']: `${who}${(words += 1)}` } } : each));
    };
    for (let step = 0; step < 12; step += 1) {
      if (random() < 0.5) {
        const after = change(rows, 'U');
        held = save(held, file(rows), file(after));
        story.push(`user ${show(after)}`);
        for (const id of new Set([...rows, ...after].map((one) => one.id))) {
          const [was, now] = [rows, after].map((list) => list.find((one) => one.id === id));
          if (was === now) continue;
          // What the agent took over before this save is the agent's from here on.
          if (was !== undefined && wants.get(id)?.mine === false) for (const key of [id, `${id}.goal`, `${id}.note`]) wants.delete(key);
          if (was !== undefined) for (const key of ['goal', 'note']) if (wants.get(`${id}.${key}`)?.mine !== was.values[key]) wants.delete(`${id}.${key}`);
          if ((was === undefined) !== (now === undefined)) wants.set(id, { mine: now !== undefined });
          if (was !== undefined && now !== undefined) for (const key of ['goal', 'note']) if (was.values[key] !== now.values[key]) wants.set(`${id}.${key}`, { mine: now.values[key] });
        }
        rows = after;
      } else {
        const theirs = change(copies[below(copies.length)] ?? rows, 'A');
        const result = savedAdapter.apply(file(theirs), held);
        const out = result.text === null ? theirs : rowsOf(result.text);
        const lost = new Set(result.lost.map((draft) => draft.key.slice('row:'.length)));
        put += result.kept.length;
        story.push(`agent ${show(theirs)} => ${show(out)} lost ${[...lost].join(' ')}`);
        const at = `seed ${seed}\n${story.join('\n')}\n`;
        for (const id of new Set([...theirs, ...out].map((one) => one.id).concat([...wants.keys()].filter((key) => !key.includes('.'))))) {
          const [was, now] = [theirs, out].map((list) => list.find((one) => one.id === id));
          const own = wants.get(id);
          if ((was === undefined) !== (now === undefined)) assert.equal(own?.mine, now !== undefined, `${at}${id} is not the user's to add or remove`);
          else if (own !== undefined && own.mine !== (now !== undefined)) assert.ok(lost.has(id), `${at}${id} unsaid`);
          if (was === undefined || now === undefined) continue;
          for (const key of ['goal', 'note']) {
            const cell = wants.get(`${id}.${key}`);
            if (was.values[key] !== now.values[key]) assert.ok(cell !== undefined && cell.mine === now.values[key] && seen.has(`${id}.${key} ${String(was.values[key])}`), `${at}${id}.${key} ${String(was.values[key])} -> ${String(now.values[key])}`);
            else if (cell !== undefined && cell.mine !== now.values[key] && own?.mine !== false) assert.ok(lost.has(id), `${at}${id}.${key} unsaid`);
          }
        }
        held = result.held as SavedEdit[]; // Safe: the adapter's own edits.
        rows = out;
      }
      look();
      copies.push(rows);
    }
  }
  assert.ok(put > 3000, `it still puts rows back: ${put}`);
});
