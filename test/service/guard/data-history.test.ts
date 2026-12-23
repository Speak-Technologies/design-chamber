// The guard on a data page's data.json (documentation/specs/phase-5-watch.md, C5): random turns first, then the cases.
// The user's changes go through the same `applyDataEdits` a hand edit does. More seeds: `DC_GUARD_SEEDS=20000`.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dataAdapter, dataEditOf, dataLedgerEdits, type DataEdit } from '../../../src/service/guard/data-adapter.ts';
import { parseDataJson } from '../../../src/shared/data/data-json.ts';
import { applyDataEdits, DATA_LAYOUT_WHAT_PATTERN, parseDataEditOps, type DataEdit as DataOp } from '../../../src/shared/data/edit-ops.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { playTurns, type Kind } from './history-rig.ts';

const SEEDS = Number(process.env.DC_GUARD_SEEDS ?? 400);
const FROM = Number(process.env.DC_GUARD_FROM ?? 1);
let ids = 0;
const editId = (): string => `e_${String((ids += 1)).padStart(20, '0')}`;

type Part = Record<string, unknown> & { id: string };
type Page = { schema: string; datasets: unknown[]; parts: Part[]; layout?: { rows: { parts: { part: string; span: number }[] }[] }; [key: string]: unknown };
const chart = (id: string, title: string): Part => ({ id, kind: 'bar', title, summary: 'What it shows', dataset: 'sales', x: { column: 'region' }, y: [{ measure: { expr: 'sum(amount)' } }] });
const START: Page = {
  schema: 'design-chamber/data@1',
  datasets: [{ id: 'sales', title: 'Sales', columns: [{ name: 'region', type: 'text' }, { name: 'amount', type: 'number' }], source: { kind: 'file', path: 'sources/sales.csv' } }],
  parts: [chart('one', 'First'), chart('two', 'Second'), chart('three', 'Third'), { id: 'words', kind: 'text', text: 'Some words' }, chart('five', 'Fifth')],
  layout: { rows: [{ parts: [{ part: 'one', span: 6 }, { part: 'two', span: 6 }] }, { parts: [{ part: 'three', span: 12 }] }, { parts: [{ part: 'words', span: 12 }] }] },
};
const textOf = (page: unknown): string => `${JSON.stringify(page, null, 2)}\n`;
const pageOf = (text: string): Page => JSON.parse(text) as Page;
const edited = (before: string, ops: unknown[]): string | null => {
  const definition = parseDataJson(before).definition;
  const parsed = parseDataEditOps(ops);
  assert.ok(definition !== null && parsed.ok, 'the page opens');
  const applied = applyDataEdits(JSON.parse(before) as Record<string, unknown>, definition, parsed.ops);
  return applied.ok ? textOf(applied.raw) : null;
};
/** Everything but the values a hand edit can change, and the order. */
const bones = (text: string): unknown => {
  const { parts, layout, appearance: _appearance, ...rest } = pageOf(text);
  return { rest, parts: parts.map((part) => part.id).sort(), spans: layout?.rows.map((row) => row.parts.length) };
};
const slots = (page: Page): string[] => {
  const placed = page.layout?.rows.flatMap((row) => row.parts.map((entry) => entry.part)) ?? [];
  return [...placed, ...page.parts.map((part) => part.id).filter((id) => !placed.includes(id))];
};

test('START is a page Design Chamber reads', () => assert.equal(parseDataJson(textOf(START)).definition?.parts.length, 5));

/** Parts that were on the page when the user changed it: those the user can have moved past. */
const seen = new Set<string>();
const dataKind: Kind = {
  file: 'data.json',
  start: textOf(START),
  user: (dice, before) => {
    const page = pageOf(before);
    for (const one of page.parts) seen.add(one.id);
    const part = page.parts.length === 0 ? undefined : dice.pick(page.parts);
    if (part === undefined) return null;
    const ops: unknown[] = dice.pick<() => unknown[]>([
      () => [{ op: 'set-text', part: part.id, field: part.kind === 'text' ? 'text' : 'title', value: dice.word('U') }],
      () => [{ op: 'set-text', part: part.id, field: part.kind === 'text' ? 'text' : 'summary', value: dice.word('U') }],
      () => [{ op: 'move', part: part.id, dir: dice.pick(['up', 'down']) }],
      () => [{ op: 'hide', part: part.id, hidden: part.hidden !== true }],
      () => [{ op: 'show-as', part: part.id, kind: dice.pick(['line', 'area', 'bar', 'donut']) }],
      () => [{ op: 'set-appearance', value: dice.pick(['light', 'dark', 'follow']) }],
    ])();
    const after = edited(before, ops);
    const [op] = ops as DataOp[];
    return after === null ? null : { after, value: op?.op === 'set-text' ? `${op.part} ${op.field}` : '', edit: (at) => dataEditOf(editId(), at, before, after) };
  },
  agent: (dice, copy) => {
    const page = pageOf(copy);
    for (let n = dice.below(4); n >= 0; n -= 1) {
      const at = dice.below(page.parts.length || 1);
      const part = page.parts[at];
      const roll = dice.below(8);
      if (roll < 2 || part === undefined) {
        const made = chart(`a${dice.below(1e6)}`, dice.word('A'));
        page.parts.splice(dice.below(page.parts.length + 1), 0, made);
        if (dice.chance(0.6)) page.layout?.rows.splice(dice.below(4), 0, { parts: [{ part: made.id, span: 12 }] });
      } else if (roll === 2) {
        page.parts.splice(at, 1);
        page.layout = { rows: (page.layout?.rows ?? []).map((row) => ({ ...row, parts: row.parts.filter((entry) => entry.part !== part.id) })).filter((row) => row.parts.length > 0) };
      } else if (roll === 3) page.layout?.rows.reverse();
      else if (roll === 4) page.notes = dice.word('A');
      else if (roll === 5 && part.kind !== 'text') part.summary = dice.word('A');
      else part[part.kind === 'text' ? 'text' : 'title'] = dice.word('A');
    }
    return textOf(page);
  },
  check: (agents, result) => {
    assert.deepEqual(bones(result), bones(agents));
    assert.equal(parseDataJson(result).definition?.parts.length, parseDataJson(agents).definition?.parts.length, 'every part still shows');
    // The parts the user has never seen stay where the agent put them.
    const [was, is] = [slots(pageOf(agents)), slots(pageOf(result))];
    was.forEach((id, n) => assert.ok(seen.has(id) || is[n] === id, `${id} moved: ${was} → ${is}`));
  },
};

test("random turns on data.json: nothing of the user's is lost unsaid, nothing of the agent's is undone", { timeout: 600_000 }, async (t) => {
  const tmp = await useTmpRoot(t, 'dc-guard-history-');
  let putBacks = 0;
  for (let seed = FROM; seed <= SEEDS; seed += 1) putBacks += (await playTurns(dataKind, tmp.at(`s${seed}`), seed, 6 + (seed % 14))).putBacks;
  assert.ok(putBacks > (SEEDS - FROM) / 2, `the guard worked: ${putBacks} put-backs`);
});

// ---- the cases ----

const hold = (before: string, ...changes: DataOp[][]): { held: DataEdit[]; after: string } =>
  changes.reduce<{ held: DataEdit[]; after: string }>(
    ({ held, after }, ops) => {
      const next = edited(after, ops);
      assert.ok(next !== null);
      const edit = dataEditOf(editId(), 1, after, next);
      return { held: edit === null ? held : dataAdapter.fold(held, edit), after: next };
    },
    { held: [], after: before },
  );
const BASE = textOf(START);

test('every kind of hand edit survives a rewrite from the old copy that adds a part', () => {
  const { held } = hold(
    BASE,
    [{ op: 'set-text', part: 'one', field: 'title', value: 'Mine' }],
    [{ op: 'hide', part: 'two', hidden: true }],
    [{ op: 'show-as', part: 'three', kind: 'donut' }],
    [{ op: 'move', part: 'words', dir: 'up' }],
    [{ op: 'set-appearance', value: 'dark' }],
  );
  const theirs = pageOf(BASE);
  theirs.parts.push(chart('fresh', 'New'));
  theirs.layout?.rows.unshift({ parts: [{ part: 'fresh', span: 12 }] });
  const { text, kept, lost } = dataAdapter.apply(textOf(theirs), held);
  assert.ok(text !== null);
  const page = pageOf(text);
  const by = new Map(page.parts.map((part) => [part.id, part]));
  assert.equal(by.get('one')?.title, 'Mine');
  assert.equal(by.get('two')?.hidden, true);
  assert.deepEqual([by.get('three')?.kind, by.get('three')?.slice, by.get('three')?.x], ['donut', { column: 'region' }, undefined]);
  assert.equal(page.appearance, 'dark');
  assert.deepEqual(slots(page), ['fresh', 'one', 'two', 'words', 'three', 'five']);
  assert.deepEqual([kept.length, lost.length], [5, 0]);
  assert.equal(dataAdapter.apply(text, held).text, null, 'once is enough');
  // Each goes back by itself.
  for (const draft of kept) {
    const back = dataAdapter.useAgents(text, draft.undo);
    assert.ok(back !== null, draft.key);
    assert.ok(dataLedgerEdits(text, back).every((edit) => edit.kind === 'data-text' || DATA_LAYOUT_WHAT_PATTERN.test(edit.what)), draft.key);
    assert.equal(dataAdapter.useAgents(back, draft.undo), null, 'not twice');
  }
});

test("where the agent wrote something else, the agent's stays and the user's is lost", () => {
  const { held } = hold(BASE, [{ op: 'set-text', part: 'one', field: 'title', value: 'Mine' }], [{ op: 'show-as', part: 'three', kind: 'donut' }]);
  const theirs = pageOf(BASE);
  Object.assign(theirs.parts[0] as Part, { title: 'Agent' });
  Object.assign(theirs.parts[2] as Part, { series: { column: 'region' } });
  const { text, lost } = dataAdapter.apply(textOf(theirs), held);
  assert.equal(text, null);
  assert.deepEqual(lost.map((draft) => draft.what.words).sort(), ['Mine', 'Third']);
});

test("a chart shown another way keeps the agent's new numbers", () => {
  const { held } = hold(BASE, [{ op: 'show-as', part: 'one', kind: 'line' }]);
  const theirs = pageOf(BASE);
  Object.assign(theirs.parts[0] as Part, { x: { column: 'amount' } });
  const part = pageOf(dataAdapter.apply(textOf(theirs), held).text ?? '{}').parts[0];
  assert.deepEqual([part?.kind, part?.x], ['line', { column: 'amount' }]);
});

test('half a file, a newer schema, a part there twice and keys this build does not know', () => {
  const { held } = hold(BASE, [{ op: 'set-text', part: 'one', field: 'title', value: 'Mine' }]);
  const half = dataAdapter.apply(BASE.slice(0, 300), held);
  assert.deepEqual([half.text, half.unread, half.lost.length], [null, true, 1]);
  assert.equal(dataAdapter.apply(BASE.replace('data@1', 'data@9'), held).text, null);
  const twice = pageOf(BASE);
  twice.parts.push(chart('one', 'First'));
  assert.equal(dataAdapter.apply(textOf(twice), held).text, null);
  const odd = BASE.replace('"parts": [', '"__proto__": { "x": 1 }, "later": [1.50, null],\n  "parts": [');
  assert.match(dataAdapter.apply(`\ufeff${odd}`, held).text ?? '', /"__proto__": \{\s*"x": 1\s*\}/);
});

test('what is held comes back from held.json, and nothing else does', () => {
  const { held, after } = hold(BASE, [{ op: 'set-text', part: 'one', field: 'title', value: 'Mine' }], [{ op: 'move', part: 'one', dir: 'down' }]);
  const back = held.map((edit) => {
    const { json, blob } = dataAdapter.toJson(edit);
    return dataAdapter.fromJson(JSON.parse(JSON.stringify(json)), blob);
  });
  assert.deepEqual(back, held);
  assert.deepEqual(dataAdapter.owed(held).map((one) => one.text), [after]);
  const good = JSON.parse(JSON.stringify(dataAdapter.toJson(held[0] as DataEdit).json)) as { want: Record<string, unknown> };
  for (const want of [null, { ...good.want, key: 'datasets' }, { ...good.want, key: 'part:../x:title' }, { ...good.want, key: 'part:one:kind' }, { ...good.want, past: 'x' }]) assert.equal(dataAdapter.fromJson({ ...good, want }, null), null, JSON.stringify(want));
});
