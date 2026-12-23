// QA of C5: a value put back lands in the user's own element or is said to be lost, never in another one; and a value the
// agent's old copy reverted is never passed over because the same words stand somewhere else in the file.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cssAdapter, htmlAdapter, textEditOf } from '../../../src/service/guard/text-adapter.ts';
import { marksOf, placeOf } from '../../../src/shared/watch/place-splice.ts';

const card = (name: string, label = 'Learn more'): string => `      <article class="card">\n        <h3>${name}</h3>\n        <p>All about ${name}.</p>\n        <a class="btn" href="#">${label}</a>\n      </article>\n`;
const page = (...cards: string[]): string => `<!doctype html>\n<html>\n<body>\n  <h1>Plans</h1>\n  <div class="cards">\n${cards.join('')}  </div>\n</body>\n</html>\n`;
const rule = (name: string, radius = '8px'): string => `.${name} {\n  color: #222;\n  background: #fff;\n  border-radius: ${radius};\n}\n`;
const held = (adapter: typeof htmlAdapter, before: string, start: number, was: string, now: string) => {
  const after = before.slice(0, start) + now + before.slice(start + was.length);
  const edit = textEditOf('e_aaaaaaaaaaaa', 1, [{ after, runs: [{ start, end: start + now.length, was }] }], 'Home');
  assert.ok(edit !== null);
  return adapter.fold([], edit);
};
const NAMES = ['Starter', 'Team', 'Business'];
const ORDERS: [string, string[]][] = [
  ['adds one at the end', [...NAMES, 'Enterprise']],
  ['adds one at the start', ['Enterprise', ...NAMES]],
  ['removes the last', ['Starter', 'Team']],
  ['removes the first', ['Team', 'Business']],
  ['moves the last to the front', ['Business', 'Starter', 'Team']],
  ['moves the first to the end', ['Team', 'Business', 'Starter']],
];
for (const [what, order] of ORDERS) {
  for (const mine of NAMES) {
    test(`the agent ${what}: the button of ${mine} is the user's, or the line says it is lost`, () => {
      const before = page(...NAMES.map((name) => card(name)));
      const edits = held(htmlAdapter, before, before.indexOf('Learn more', before.indexOf(`<h3>${mine}<`)), 'Learn more', 'Contact sales');
      const { text, lost } = htmlAdapter.apply(page(...order.map((name) => card(name))), edits);
      if (text === null) assert.equal(lost.length, 1);
      else assert.equal(text, page(...order.map((name) => card(name, name === mine ? 'Contact sales' : 'Learn more'))));
    });
    test(`the agent ${what} (rules): the corners of .${mine} are the user's, or the line says it is lost`, () => {
      const before = NAMES.map((name) => rule(name)).join('');
      const edits = held(cssAdapter, before, before.indexOf('8px', before.indexOf(`.${mine} `)), '8px', '24px');
      const { text, lost } = cssAdapter.apply(order.map((name) => rule(name)).join(''), edits);
      if (text === null) assert.equal(lost.length, 1);
      else assert.equal(text, order.map((name) => rule(name, name === mine ? '24px' : '8px')).join(''));
    });
  }
}
for (const extra of ['  <p>Fresh from the sea every day</p>\n', '  <footer>About us: Fresh from the sea</footer>\n']) {
  test(`the user's heading is kept or listed when the agent writes the same words elsewhere: ${extra.trim()}`, () => {
    const before = page(card('Starter'));
    const edits = held(htmlAdapter, before, before.indexOf('Plans'), 'Plans', 'Fresh from the sea');
    const { text, lost } = htmlAdapter.apply(before.replace('</body>', `${extra}</body>`), edits);
    assert.ok(text?.includes('<h1>Fresh from the sea</h1>') === true || lost.length === 1, 'reverted, and nothing says so');
  });
}

test('a value that could stand in two places is never put in the first one', () => {
  const card = (...links: string[]): string => `<!doctype html>\n<html>\n<body>\n<section class="hero">\n  <h2>Fresh fish</h2>\n  <p>Caught this morning</p>\n  <p>Open until six</p>\n${links.map((words) => `  <a href="${words.split(' ')[0]?.toLowerCase()}.html">${words}</a>\n`).join('')}</section>\n</body>\n</html>\n`;
  const before = card('Order');
  const start = before.indexOf('Order');
  const after = card('Order now');
  const edit = textEditOf('e_00000000000000000001', 1, [{ after, runs: [{ start, end: start + 'Order now'.length, was: 'Order' }] }], 'Home');
  assert.ok(edit !== null);
  const held = htmlAdapter.fold([], edit);
  // The card holds one link more: still one place. The same link twice: either could be the user's.
  assert.equal(htmlAdapter.apply(card('Order', 'Menu'), held).text, card('Order now', 'Menu'));
  const twice = htmlAdapter.apply(card('Order', 'Order'), held);
  assert.deepEqual([twice.text, twice.lost.length], [null, 1]);
  // Nor is it sure again in a later copy with one of them.
  assert.equal(htmlAdapter.apply(card('Order', 'Menu'), twice.held as typeof held).text, null);

  const list = (...words: string[]): string => `<html><body>\n${words.map((one) => `<p>${one}</p>\n`).join('')}</body></html>\n`;
  const marks = marksOf(list('One', 'Two'), false, { start: 16, end: 19, known: ['One'] }, []);
  assert.equal(placeOf(list('One', 'Two', 'One'), false, marks, ['One']), 'two');
});

test('a held.json made to be slow ends in a line, not in a stuck service', { timeout: 30_000 }, () => {
  const parts = ['<p>', ...Array.from({ length: 40 }, () => [['a', 'aa', 'aaa'], '']).flat(), null, 'z</p>'];
  const want = { past: ['a'.repeat(200)], mine: 'x', stop: '', near: '>', only: false, closed: false, what: { kind: 'text', where: '', words: 'x' }, marks: [{ by: 'block', in: 'body', parts, signs: [], olds: [], alone: false, prev: null, next: null, levels: [{ tag: 'p', name: 'p', alone: false, slot: false, bare: true, label: '', signs: Array.from({ length: 200 }, (_, n) => `Fish ${n}`), nth: [0, 0], prev: null, next: null }], gone: [] }] };
  const edits = Array.from({ length: 300 }, (_, n) => htmlAdapter.fromJson({ id: `e_${String(n).padStart(12, '0')}`, at: 1, want }, null)).flatMap((edit) => (edit === null ? [] : [edit]));
  assert.equal(edits.length, 300);
  const result = htmlAdapter.apply(`<html><body>${`<p>${'a'.repeat(300)}</p>`.repeat(5000)}</body></html>`, edits);
  assert.deepEqual([result.text, result.lost.length], [null, 300]);
});
