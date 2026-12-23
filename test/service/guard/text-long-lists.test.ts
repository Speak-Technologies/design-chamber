// Long lists and tables whose rows differ by one word: the user types in several rows, and the agent then saves its older
// copy, as it was or with one change of its own. Each value goes back to its own row; how many do has a floor.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { htmlAdapter, textEditOf } from '../../../src/service/guard/text-adapter.ts';

const page = (rows: string[], heading = 'Prices', open = '<ul>', close = '</ul>'): string => `<!doctype html>\n<html>\n<body>\n<h1>${heading}</h1>\n${open}\n${rows.join('\n')}\n${close}\n<p>All prices with tax.</p>\n</body>\n</html>\n`;
type Shape = { row: (label: string, price: string) => string; open: string; close: string };
const SHAPES: Record<string, Shape> = {
  'a list of cards': { open: '<div class="grid">', close: '</div>', row: (label, price) => `  <section class="card" style="margin: 0">\n    <h2>${label}</h2>\n    <p>Same words in each of these cards.</p>\n    <b>${price}</b>\n    <a href="#">More</a>\n  </section>` },
  'a table with three columns': { open: '<table>\n<tbody>', close: '</tbody>\n</table>', row: (label, price) => `  <tr><td>${label}</td><td>${price}</td><td>In stock</td></tr>` },
  'a table with two columns': { open: '<table>\n<tbody>', close: '</tbody>\n</table>', row: (label, price) => `  <tr><td>${label}</td><td>${price}</td></tr>` },
  'a list of a word and a price': { open: '<ul>', close: '</ul>', row: (label, price) => `  <li><span>${label}</span> <b>${price}</b></li>` },
};
const labelOf = (n: number): string => `Fish ${n}`;
type Row = [label: string, price: string];
const AGENT: Record<string, (rows: Row[]) => [Row[], string]> = {
  'saves its old copy': (rows) => [rows, 'Prices'],
  'changes the heading': (rows) => [rows, 'Our prices'],
  'changes a row far away': (rows) => [rows.map((row, n): Row => (n === rows.length - 12 ? ['Crab', row[1]] : row)), 'Prices'],
  'adds a row at the end': (rows) => [[...rows, ['Crab', '£9']], 'Prices'],
};

type Held = ReturnType<typeof htmlAdapter.fold>;
const drawOf = (shape: Shape) => (rows: Row[], heading: string): string => page(rows.map(([label, price]) => shape.row(label, price)), heading, shape.open, shape.close);
/** The rows as the agent wrote them, and what is held once the user typed in these. */
const typeIn = (shape: Shape, count: number, edits: readonly number[], cell: 0 | 1): [Row[], Held] => {
  const draw = drawOf(shape);
  const old = Array.from({ length: count }, (_, n): Row => [labelOf(n), '£12']);
  const now = structuredClone(old);
  let held: Held = [];
  for (const n of edits) {
    const row = now[n];
    assert.ok(row !== undefined);
    const was = row[cell];
    // Where it stands: a mark in its place.
    const start = draw(now.map((one, k): Row => (k !== n ? one : cell === 0 ? ['\uE000', one[1]] : [one[0], '\uE000'])), 'Prices').indexOf('\uE000');
    row[cell] = `Mine ${n}`;
    const made = textEditOf(`e_${String(n).padStart(20, '0')}`, 1, [{ after: draw(now, 'Prices'), runs: [{ start, end: start + row[cell].length, was }] }], 'Home');
    assert.ok(made !== null);
    held = htmlAdapter.fold(held, made);
  }
  return [old, held];
};
/** How many go back into the agent's next copy. */
const back = (shape: Shape, edits: readonly number[], cell: 0 | 1, agent: (rows: Row[]) => [Row[], string], old: Row[], held: Held): number => {
  const draw = drawOf(shape);
  const [rows, heading] = agent(structuredClone(old));
  const result = htmlAdapter.apply(draw(rows, heading), held);
  assert.equal(result.kept.length + result.lost.length, edits.length, 'each is said');
  const kept = new Set(result.kept.map((one) => one.what.words));
  const want = rows.map((row, n): Row => (!kept.has(`Mine ${n}`) ? row : cell === 0 ? [`Mine ${n}`, row[1]] : [row[0], `Mine ${n}`]));
  assert.equal(result.text ?? draw(rows, heading), draw(want, heading), 'each in its own row, and nothing else');
  return kept.size;
};

for (const [name, shape] of Object.entries(SHAPES))
  for (const [cell, what] of [[1, 'price'], [0, 'label']] as const)
    test(`${name}: every ${what} the user typed ${cell === 0 ? 'is listed, as nothing else tells its row' : 'goes back to its row'}`, () => {
      for (const [doing, agent] of Object.entries(AGENT))
        // First and last row, rows beside each other, and sixty at once.
        for (const [count, edits] of [[40, [0]], [40, [39]], [40, [10, 11, 12]], [300, Array.from({ length: 60 }, (_, n) => n * 4)]] as const) {
          const [old, held] = typeIn(shape, count, edits, cell);
          // The last row is not sure when one was added after it: eight before it, but its end is not the end any more.
          const floor = doing === 'adds a row at the end' && edits[0] === 39 && name === 'a table with three columns' ? 0 : edits.length;
          const went = back(shape, edits, cell, agent, old, held);
          assert.ok(cell === 0 ? went === 0 : went >= floor, `${name}, ${what}, the agent ${doing}: ${edits.length} of ${count} rows`);
        }
    });

test('a row of a long table is not sure when a row near it changed, nor where every row is the same', () => {
  const table = SHAPES['a table with three columns'];
  assert.ok(table !== undefined);
  const [old, held] = typeIn(table, 40, [20], 1);
  for (const n of [12, 19, 21, 28]) assert.equal(back(table, [20], 1, (rows) => [rows.map((row, k): Row => (k === n ? ['Crab', row[1]] : row)), 'Prices'], old, held), 0, `row ${n} changed`);
  // The row itself at another place in the list: its neighbours are not the ones it had.
  assert.equal(back(table, [20], 1, (rows) => [rows.flatMap((row, k) => (k === 20 ? [] : k === 5 ? [rows[20] ?? row, row] : [row])), 'Prices'], old, held), 0);
  const same = drawOf(table)(Array.from({ length: 40 }, (_, n): Row => [n === 20 ? 'Crab' : 'Fish', '£12']), 'Prices');
  const start = same.indexOf('£12', same.indexOf('Crab'));
  const made = textEditOf('e_00000000000000000001', 1, [{ after: `${same.slice(0, start)}£9${same.slice(start + 3)}`, runs: [{ start, end: start + 2, was: '£12' }] }], 'Home');
  assert.ok(made !== null);
  assert.equal(htmlAdapter.apply(same.replace('>Fish<', '>Cod<'), htmlAdapter.fold([], made)).text, null, 'rows that are all the same say nothing');
});

test('the rows around a row come back from held.json, and a damaged list of them is dropped', () => {
  const table = SHAPES['a table with three columns'];
  assert.ok(table !== undefined);
  const [old, held] = typeIn(table, 300, [150], 1);
  const again = (change: (json: string) => string): Held =>
    held.map((one) => {
      const { json, blob } = htmlAdapter.toJson(one);
      const read = htmlAdapter.fromJson(JSON.parse(change(JSON.stringify(json))), blob);
      assert.ok(read !== null);
      return read;
    });
  const agent = AGENT['adds a row at the end'];
  assert.ok(agent !== undefined);
  assert.equal(back(table, [150], 1, agent, old, again((json) => json)), 1);
  assert.equal(back(table, [150], 1, agent, old, again((json) => json.replaceAll('"run":[[[', '"run":[[[7,'))), 0);
});
