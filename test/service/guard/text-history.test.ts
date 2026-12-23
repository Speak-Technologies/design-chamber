// The guard on a screen and a stylesheet (documentation/specs/phase-5-watch.md, C5): random turns first, then 1,000 random
// rewrites byte for byte, then the cases the spec names. Fixed seeds, so a failure repeats; more of them with
// `DC_GUARD_SEEDS=20000`.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cssAdapter, htmlAdapter, textEditOf, type TextEdit, type TextStep } from '../../../src/service/guard/text-adapter.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { playTurns, randomOf, type Dice, type Kind } from './history-rig.ts';

const SEEDS = Number(process.env.DC_GUARD_SEEDS ?? 400);
const FROM = Number(process.env.DC_GUARD_FROM ?? 1);
let ids = 0;
const editId = (): string => `e_${String((ids += 1)).padStart(12, '0')}`;

type Card = { title: string; body: string; color: string; href: string };
const START_CARDS: Card[] = ['One', 'Two', 'Three', 'Four'].map((name) => ({ title: `Plan ${name}`, body: 'Same words in each.', color: 'red', href: '#' }));
const page = (heading: string, cards: readonly Card[]): string =>
  `<!doctype html>\n<html>\n<head><style>.card { color: black; padding: 4px }</style></head>\n<body>\n  <h1>${heading}</h1>\n  <main>\n${cards.map((card) => `    <section class="card" style="color: ${card.color}; margin: 0">\n      <h2>${card.title}</h2>\n      <p>${card.body}</p>\n      <a href="${card.href}">More</a>\n    </section>\n`).join('')}  </main>\n</body>\n</html>\n`;
const cardsOf = (text: string): { heading: string; cards: Card[] } => ({
  heading: /<h1>([^<]*)</.exec(text)?.[1] ?? '',
  cards: [...text.matchAll(/style="color: ([^;"]*); margin: 0">\s*<h2>([^<]*)<\/h2>\s*<p>([^<]*)<\/p>\s*<a href="([^"]*)"/g)].map(([, color = '', title = '', body = '', href = '']) => ({ color, title, body, href })),
});
const spliced = (text: string, start: number, end: number, now: string): { after: string; step: TextStep } => {
  const after = text.slice(0, start) + now + text.slice(end);
  return { after, step: { after, runs: [{ start, end: start + now.length, was: text.slice(start, end) }] } };
};
/** The values the user can edit, by where they stand. */
const VALUES = /<h1>([^<]*)<|<h2>([^<]*)<|<p>([^<]*)<|style="color: ([^;"]*);|href="([^"]*)"/g;
const htmlKind: Kind = {
  file: 'screens/home.html',
  start: page('Pricing', START_CARDS),
  user: (dice, before) => {
    const all = [...before.matchAll(VALUES)].map((match) => {
      const value = match.slice(1).find((one) => one !== undefined) ?? '';
      const start = match.index + match[0].length - (match[0].endsWith(value) ? value.length : value.length + 1);
      return { start, end: start + value.length, value };
    });
    if (all.length === 0) return null;
    const { start, end, value } = dice.pick(all);
    // Now and then only a part of a value is typed over, as the text op's own splice does.
    const from = dice.chance(0.3) && value.includes(' ') ? start + value.indexOf(' ') + 1 : start;
    const { after, step } = spliced(before, from, end, dice.word('U'));
    return { after, edit: (at) => textEditOf(editId(), at, [step], 'Home') };
  },
  agent: (dice, copy) => {
    const { heading, cards } = cardsOf(copy);
    let next = heading;
    for (let n = dice.below(4); n >= 0; n -= 1) {
      const roll = dice.below(8);
      const at = dice.below(cards.length || 1);
      const card = cards[at];
      if (roll === 0) next = dice.word('A');
      else if (roll < 3 || card === undefined) cards.splice(dice.below(cards.length + 1), 0, { title: dice.word('A'), body: dice.chance(0.5) ? 'Same words in each.' : dice.word('A'), color: 'red', href: '#' });
      else if (roll === 3) cards.splice(at, 1);
      else if (roll === 4) cards.push(...cards.splice(at, 1));
      else if (roll === 5) cards.splice(at, 0, { ...card });
      else cards[at] = { ...card, [dice.pick(['title', 'body', 'color', 'href'] as const)]: dice.word('A') };
    }
    return page(next, cards);
  },
  // The agent's cards stay as many and in their order: only values change.
  check: (agents, result) => assert.equal(result.replace(VALUES, ''), agents.replace(VALUES, '')),
};

type Rule = { name: string; value: string };
const sheet = (rules: readonly Rule[]): string => `:root {\n${rules.map(({ name, value }) => `  --${name}: ${value};\n`).join('')}}\n`;
const rulesOf = (text: string): Rule[] => [...text.matchAll(/--([a-z0-9]+): ([^;]*);/g)].map(([, name = '', value = '']) => ({ name, value }));
const cssKind: Kind = {
  file: 'tokens.css',
  start: sheet(['accent', 'surface', 'text', 'border', 'gap'].map((name) => ({ name, value: '#111' }))),
  user: (dice, before) => {
    const all = [...before.matchAll(/--[a-z0-9]+: ([^;]*);/g)];
    if (all.length === 0) return null;
    const match = dice.pick(all);
    const start = match.index + match[0].length - 1 - (match[1] ?? '').length;
    const { after, step } = spliced(before, start, start + (match[1] ?? '').length, dice.word('U'));
    return { after, edit: (at) => textEditOf(editId(), at, [step], 'tokens.css') };
  },
  agent: (dice, copy) => {
    const rules = rulesOf(copy);
    for (let n = dice.below(3); n >= 0; n -= 1) {
      const at = dice.below(rules.length || 1);
      const rule = rules[at];
      const roll = dice.below(4);
      if (roll === 0 || rule === undefined) rules.splice(dice.below(rules.length + 1), 0, { name: `new${dice.below(1e6)}`, value: '#111' });
      else if (roll === 1) rules.splice(at, 1);
      else rules[at] = { ...rule, value: dice.word('A') };
    }
    return sheet(rules);
  },
  // A user's value never lands on another token.
  check: (agents, result) => assert.deepEqual(rulesOf(result).map(({ name }) => name), rulesOf(agents).map(({ name }) => name)),
};

for (const [name, kind] of [['screen', htmlKind], ['tokens.css', cssKind]] as const) {
  test(`random turns on a ${name}: nothing of the user's is lost unsaid, nothing of the agent's is undone`, { timeout: 600_000 }, async (t) => {
    const tmp = await useTmpRoot(t, 'dc-guard-history-');
    let [putBacks, lost] = [0, 0];
    for (let seed = FROM; seed <= SEEDS; seed += 1) {
      const result = await playTurns(kind, tmp.at(`s${seed}`), seed, 6 + (seed % 14));
      putBacks += result.putBacks;
      lost += result.lost;
    }
    // Cards that differ in one text are mostly not sure enough to write into: 96 put-backs in 400 histories, 418 when it went by the characters around them.
    assert.ok(putBacks > (SEEDS - FROM) / 5, `the guard worked: ${putBacks} put-backs, ${lost} lost`);
  });
}

// ---- 1,000 random rewrites, byte for byte ----

const letters = 'abcdefgh ijkl mnop b>&amp;é漢\u{1f600}';
const noise = (dice: (count: number) => number): string => Array.from({ length: 3 + dice(30) }, () => [...letters][dice([...letters].length)] ?? '').join('');

test("1,000 random rewrites: what is put back stands where the user's value stood, and every other byte is the agent's", () => {
  let [kept, lost] = [0, 0];
  for (let seed = 1; seed <= 1000; seed += 1) {
    const random = randomOf(seed);
    const below = (count: number): number => Math.floor(random() * count);
    const lines = Array.from({ length: 12 }, (_, n) => `  <p id="p${n}">${noise(below)}</p>`);
    const wrap = (all: readonly string[]): string => `\ufeff<html>\r\n${all.join('\r\n')}\r\n</html>\r\n`;
    const base = wrap(lines);
    const at = below(lines.length);
    const old = /">(.*)<\/p>/.exec(lines[at] ?? '')?.[1] ?? '';
    const start = base.indexOf(`id="p${at}">`) + `id="p${at}">`.length;
    const { step } = spliced(base, start, start + old.length, `Mine ${seed} é&lt;\u{1f600}`);
    const edit = textEditOf(editId(), 1, [step], 'Home');
    assert.ok(edit !== null);
    const held = htmlAdapter.fold([], edit);
    // The agent rewrites from the old copy: lines changed, doubled, moved, taken out and added, the user's too.
    const theirs = [...lines];
    for (let n = 1 + below(5); n > 0; n -= 1) {
      const k = below(theirs.length);
      const roll = below(5);
      if (roll === 0) theirs.splice(k, 1);
      else if (roll === 1) theirs.splice(k, 0, theirs[k] ?? '');
      else if (roll === 2) theirs.splice(k, 0, `  <p>${noise(below)}</p>`);
      else if (roll === 3) theirs.push(...theirs.splice(k, 1));
      else theirs[k] = (theirs[k] ?? '').replace(/">.*</, () => `">${noise(below)}<`);
    }
    const agents = wrap(theirs);
    const result = htmlAdapter.apply(agents, held);
    if (result.text === null) {
      lost += 1;
      assert.equal(result.lost.length, 1, `seed ${seed}: said`);
      continue;
    }
    kept += 1;
    const mine = `Mine ${seed} é&lt;\u{1f600}`;
    const put = result.text.indexOf(mine);
    assert.equal(result.text.slice(0, put) + old + result.text.slice(put + mine.length), agents, `seed ${seed}`);
    assert.ok(result.text.slice(0, put).endsWith(`<p id="p${at}">`), `seed ${seed}: its own line`);
    assert.equal(Buffer.from(result.text, 'utf8').toString('utf8'), result.text);
  }
  assert.ok(kept > 500 && lost > 50, `${kept} kept, ${lost} lost`);
});

// ---- the cases the spec names ----

/** Each card with a link of its own, which tells it when the user changes its name. */
const HOME = page('Pricing', START_CARDS.map((card, n) => ({ ...card, href: `plan-${n + 1}.html` })));
const save = (held: readonly TextEdit[], before: string, find: string, now: string, adapter = htmlAdapter): { held: TextEdit[]; after: string } => {
  const start = before.indexOf(find);
  assert.ok(start !== -1 && before.indexOf(find, start + 1) === -1, `${find} is there once`);
  const { after, step } = spliced(before, start, start + find.length, now);
  const edit = textEditOf(editId(), 1, [step], 'Home');
  assert.ok(edit !== null);
  return { held: adapter.fold(held, edit), after };
};

test('an undo is the last word, a value typed twice is one, and the agent may have read any of them', () => {
  const one = save([], HOME, 'Plan Two', 'Second');
  const two = save(one.held, one.after, 'Second', 'Third time');
  const undone = save(two.held, two.after, 'Third time', 'Plan Two');
  assert.equal(undone.held.length, 1);
  for (const text of [one.after, two.after]) assert.equal(htmlAdapter.apply(text, undone.held).text, HOME);
  assert.equal(htmlAdapter.apply(HOME, undone.held).text, null);
  assert.equal(htmlAdapter.apply(one.after, two.held).text, two.after);
});

test("the agent's own newer value stays, and the user's is said to be lost with nothing written", () => {
  const { held } = save([], HOME, 'Plan Two', 'Mine');
  const result = htmlAdapter.apply(HOME.replace('Plan Two', 'Agent'), held);
  assert.deepEqual([result.text, result.lost.map((draft) => draft.what.words)], [null, ['Mine']]);
});

test('half a page is left alone, and a page whose words the agent moved is not', () => {
  const { held, after } = save([], HOME, 'Plan Two', 'The words of the user');
  const half = htmlAdapter.apply(HOME.slice(0, -40), held);
  assert.deepEqual([half.text, half.unread], [null, true]);
  const { heading, cards } = cardsOf(after);
  const moved = htmlAdapter.apply(page(heading, [...cards].reverse().map((card) => ({ ...card, body: 'New' }))), held);
  assert.deepEqual([moved.text, moved.lost.length], [null, 0], 'they are there');
});

test('two declarations of one rule, a new attribute, and one token of two themes', () => {
  const css = '.head {\n  color: red;\n}\n.card {\n  color: red;\n  margin: 0;\n}\n.note {\n  color: red;\n}\n';
  const rule = save([], css, 'margin: 0', 'margin: 8px', cssAdapter);
  const other = (text: string): string => text.replace(/red;\n}\n$/, 'blue;\n}\n');
  assert.equal(cssAdapter.apply(other(css), rule.held).text, other(rule.after));
  // The rules beside it say nothing: it is the only one with its name. With two of them, neither is sure.
  const green = other(css).replace('red', 'green');
  assert.equal(cssAdapter.apply(green, rule.held).text, green.replace('margin: 0', 'margin: 8px'));
  const twice = cssAdapter.apply(`${green}.card {\n  margin: 0;\n}\n`, rule.held);
  assert.deepEqual([twice.text, twice.lost.length], [null, 1]);
  assert.equal(cssAdapter.apply(green, twice.held as typeof rule.held).text, null, 'nor is it in a later copy with one');
  const attribute = save([], HOME, '<h1>', '<h1 style="color: blue">');
  assert.equal(htmlAdapter.apply(HOME.replace('Plan Four', 'Agent'), attribute.held).text, attribute.after.replace('Plan Four', 'Agent'));
  const themes = ':root {\n  --accent: red;\n}\n.dark {\n  --accent: red;\n}\n';
  const { held, after } = save([], themes, '.dark {\n  --accent: red', '.dark {\n  --accent: blue', cssAdapter);
  assert.equal(cssAdapter.apply(themes, held).text, after);
});

test("Use the agent's puts its value back once, and what is held comes back from held.json", () => {
  const { held, after } = save([], HOME, 'Plan Two', 'Mine');
  const [draft] = htmlAdapter.apply(HOME, held).kept;
  assert.ok(draft?.undo != null);
  assert.equal(htmlAdapter.useAgents(after, draft.undo), HOME);
  assert.equal(htmlAdapter.useAgents(HOME, draft.undo), null);
  const [edit] = held;
  assert.ok(edit !== undefined);
  const { json, blob } = htmlAdapter.toJson(edit);
  const back = htmlAdapter.fromJson(JSON.parse(JSON.stringify(json)), blob);
  assert.ok(back !== null);
  assert.equal(htmlAdapter.apply(HOME, [back]).text, after);
  assert.deepEqual(htmlAdapter.owed([back]).map((one) => one.text), [after]);
  for (const bad of [null, {}, { ...json, id: '../x' }, { ...json, want: null }, { ...json, want: { mine: 1 } }]) assert.equal(htmlAdapter.fromJson(bad, null), null);
  assert.equal(htmlAdapter.fromJson(json, '{"x":1}'), null);
});

test('only these files are held', () => {
  for (const rel of ['index.html', 'screens/home.html']) assert.equal(htmlAdapter.names(rel), rel);
  for (const rel of ['tokens.css', 'styles.css', 'css/base.css']) assert.equal(cssAdapter.names(rel), rel);
  for (const rel of ['../index.html', 'screens/../index.html', 'screens/a/b.html', 'other.html', 'system/tokens.css', 'references/a.css', 'design.json', '../x.css', 'screens\\home.html']) assert.deepEqual([htmlAdapter.names(rel), cssAdapter.names(rel)], [null, null], rel);
});
