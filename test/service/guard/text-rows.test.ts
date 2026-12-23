// A value of one of several like rows (QA of C5, round 3): the user changes one price, and the agent moves prices from row to
// row. The user's price is never written into another row: it is listed. Where the agent changed something else, it goes back.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { htmlAdapter, textEditOf, type TextEdit } from '../../../src/service/guard/text-adapter.ts';

const wrap = (b: string) => `<!doctype html>\n<html>\n<body>\n<h1>Harbour</h1>\n${b}\n<p>All prices with tax.</p>\n</body>\n</html>\n`;
type R = [string, string];
const S: Record<string, (r: R[]) => string> = {
  'cards (grid)': (r) => wrap(`<div class="grid">\n${r.map(([a, b]) => `  <article class="card"><h3>${a}</h3><p class="price">${b}</p><a class="btn" href="order.html">Learn more</a></article>`).join('\n')}\n</div>`),
  'cards with a line of text': (r) => wrap(`<div class="grid">\n${r.map(([a, b]) => `  <article class="card"><h3>${a}</h3><p class="price">${b}</p><p>Best for ${a} days</p><a class="btn" href="order.html">Learn more</a></article>`).join('\n')}\n</div>`),
  'table 2 cols': (r) => wrap(`<table>\n${r.map(([a, b]) => `  <tr><td>${a}</td><td>${b}</td></tr>`).join('\n')}\n</table>`),
  'table 3 cols': (r) => wrap(`<table class="prices">\n${r.map(([a, b]) => `  <tr><td>${a}</td><td>${b}</td><td>In stock</td></tr>`).join('\n')}\n</table>`),
  'list label + price': (r) => wrap(`<ul class="menu">\n${r.map(([a, b]) => `  <li><span>${a}</span> <b>${b}</b></li>`).join('\n')}\n</ul>`),
  'dl flat': (r) => wrap(`<dl class="prices">\n${r.map(([a, b]) => `  <dt>${a}</dt><dd>${b}</dd>`).join('\n')}\n</dl>`),
  'cards in named wraps': (r) => wrap(`<div class="grid">\n${r.map(([a, b]) => `  <article class="card"><div class="top"><h3>${a}</h3></div><div class="foot"><p>${b}</p><a>Buy</a></div></article>`).join('\n')}\n</div>`),
  'stats': (r) => wrap(`<div class="stats">\n${r.map(([a, b]) => `  <div class="stat"><span class="label">${a}</span><strong>${b}</strong></div>`).join('\n')}\n</div>`),
};
const base: R[] = [['Small', '£12'], ['Medium', '£16'], ['Large', '£20'], ['Family', '£24']];
const at = (n: number, v: string) => (r: R[]) => r.map((x, i): R => (i === n ? [x[0], v] : x));
const A: Record<string, (r: R[], n: number) => R[] | null> = {
  'raises every price by £4': (r) => r.map(([a, b]) => [a, `£${Number(b.slice(1)) + 4}`]),
  'lowers every price by £4': (r) => r.map(([a, b]) => [a, `£${Number(b.slice(1)) - 4}`]),
  'swaps this price with the next': (r, n) => { const m = n + 1; if (!r[m]) return null; return r.map((x, i): R => (i === n ? [x[0], r[m]![1]] : i === m ? [x[0], r[n]![1]] : x)); },
  'new price here, the old one on the next row': (r, n) => { const m = n + 1; if (!r[m]) return null; return r.map((x, i): R => (i === n ? [x[0], '£17'] : i === m ? [x[0], r[n]![1]] : x)); },
  'removes this row, next gets its price': (r, n) => { const m = n + 1; if (!r[m]) return null; return at(m, r[n]![1])(r).filter((_, i) => i !== n); },
  'another row stands in its place with that price': (r, n) => r.map((x, i): R => (i === n ? ['Duo', x[1]] : x)),
  'removes this row, adds another with that price': (r, n) => [...r.filter((_, i) => i !== n), ['Duo', r[n]![1]]],
};
const mine = '£18.50';
/** The user's price in row `n`, or their name for it. */
const typed = (draw: (r: R[]) => string, rows: R[], n: number, cell: 0 | 1, now: string, held: TextEdit[] = []): { rows: R[]; held: TextEdit[] } => {
  const put = (words: string): R[] => rows.map((x, i): R => (i !== n ? x : cell === 0 ? [words, x[1]] : [x[0], words]));
  // A name can stand in its row twice: the first one is typed over.
  const [was, other] = [rows[n]?.[cell] ?? '', draw(rows)];
  const start = draw(put('\uE000')).indexOf('\uE000');
  const made = textEditOf(`e_${String(held.length + 1).padStart(20, '0')}`, 1, [{ after: other.slice(0, start) + now + other.slice(start + was.length), runs: [{ start, end: start + now.length, was }] }], 'Home');
  assert.ok(made !== null);
  return { rows: put(now), held: htmlAdapter.fold(held, made) };
};

for (const [shape, draw] of Object.entries(S))
  test(`${shape}: a price is never put into another row`, () => {
    for (const [doing, agent] of Object.entries(A))
      for (let n = 0; n < base.length; n += 1) {
        const theirs = agent(base, n);
        if (theirs === null) continue;
        const result = htmlAdapter.apply(draw(theirs), typed(draw, base, n, 1, mine).held);
        assert.deepEqual([result.text, result.lost.map((one) => one.what.words)], [null, [mine]], `${base[n]?.[0]}, the agent ${doing}`);
      }
  });

for (const [shape, draw] of Object.entries(S))
  test(`${shape}: a price goes back to its row when the agent changed something else`, () => {
    for (let n = 0; n < base.length; n += 1) {
      const { held } = typed(draw, base, n, 1, mine);
      const want = draw(at(n, mine)(base));
      const heading = (text: string): string => text.replace('Harbour', 'The harbour');
      assert.equal(htmlAdapter.apply(heading(draw(base)), held).text, heading(want), `${base[n]?.[0]}`);
    }
  });

test('a row whose name the user changed too has nothing that tells it: both are listed', () => {
  const draw = S['table 3 cols'];
  assert.ok(draw !== undefined);
  const name = typed(draw, base, 1, 0, 'Middle');
  const both = typed(draw, name.rows, 1, 1, mine, name.held);
  const raise = A['raises every price by £4'];
  assert.ok(raise !== undefined);
  // The agent read the user's name, and wrote it in another row with the price the user changed.
  for (const theirs of [raise(base, 1), base.map((x, i): R => (i === 0 ? ['Middle', '£16'] : x))]) {
    const result = htmlAdapter.apply(draw(theirs ?? []), both.held);
    assert.deepEqual([result.text, result.lost.length], [null, 2]);
  }
});
