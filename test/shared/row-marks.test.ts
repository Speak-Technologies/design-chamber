// Row marks in design.json (documentation/specs/row-marks-technical.md §2): the per-screen
// `"row": "<name>"` mark and its `"rowColumns"` value (L1), the list-wide rules and the warnings
// they degrade to. design.json is agent-written and untrusted, so every broken case must fall
// back to a normal row (or one line), never throw.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  ROW_WARNING_CODES,
  normalizeDesign,
  rowMarkGroups,
  rowProblemOf,
  rowProblemSentence,
  type NormalizeOptions,
} from '../../src/shared/design-json.ts';
import { FLOW_NAME_MAX, FLOW_STEPS_MAX, ROW_COLUMNS_MAX, ROW_SCREENS_MAX, ROW_SCREENS_MIN, SCREENS_MAX } from '../../src/shared/limits.ts';
import type { DesignWarning, JsonObject, JsonValue, RowProblem, Screen, Viewport } from '../../src/shared/types.ts';

const OPTS: NormalizeOptions = { fallbackTitle: 'shop', fallbackTime: '2026-01-01T00:00:00.000Z' };

const LAPTOP: Viewport = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 };
const PHONE: Viewport = { id: 'phone', label: 'Phone', width: 390, height: 844 };

const member = (id: string, row: JsonValue, extra: JsonObject = {}): JsonObject => ({ id, title: id, row, ...extra });
const plain = (id: string, extra: JsonObject = {}): JsonObject => ({ id, title: id, ...extra });
const step = (id: string, flow: JsonValue, extra: JsonObject = {}): JsonObject => ({ id, title: id, flow, ...extra });
const direction = (id: string, of: string, letter: string, extra: JsonObject = {}): JsonObject =>
  ({ id, title: id, direction: { of, letter, name: `Option ${letter}` }, ...extra });
const times = <T>(count: number, value: T): T[] => Array.from({ length: count }, () => value);

const canvas = (screens: JsonValue[], viewports: JsonValue[] = [LAPTOP, PHONE]): JsonObject =>
  ({ kind: 'canvas', title: 'Shop', viewports, screens });
const run = (screens: JsonValue[], viewports?: JsonValue[]) => normalizeDesign(canvas(screens, viewports), OPTS);

/** Each screen's row mark, `null` when it has none. */
const rows = (screens: readonly Screen[]): (Screen['row'] | null)[] => screens.map((s) => s.row ?? null);
const keys = (screens: readonly Screen[]): (string | null)[] => screens.map((s) => s.row?.key ?? null);
const codes = (warnings: readonly DesignWarning[]): string[] => warnings.map((w) => w.code);

const only = (warnings: readonly DesignWarning[], code: string): DesignWarning => {
  const found = warnings.filter((w) => w.code === code);
  assert.equal(found.length, 1, `${code} in ${JSON.stringify(codes(warnings))}`);
  // Safe: the length was asserted just above.
  return found[0] as DesignWarning;
};

const HOME = { key: 'home', name: 'Home' };

describe('row warning codes and sentences', () => {
  const problems: RowProblem[] = ['invalid', 'single-screen', 'too-long', 'on-direction', 'on-flow', 'split', 'no-shared-size', 'paused', 'columns'];

  test('every problem has its code and the inverse lookup answers it back', () => {
    assert.deepEqual({ ...ROW_WARNING_CODES }, {
      invalid: 'invalid-row',
      'single-screen': 'row-single-screen',
      'too-long': 'row-too-long',
      'on-direction': 'row-on-direction',
      'on-flow': 'row-on-flow',
      split: 'row-split',
      'no-shared-size': 'row-no-shared-size',
      paused: 'row-paused',
      columns: 'row-columns',
    });
    for (const problem of problems) assert.equal(rowProblemOf(ROW_WARNING_CODES[problem]), problem);
    for (const other of ['invalid-flow', 'flow-split', 'invalid-direction', '', 'row', 'toString', '__proto__', 'constructor']) {
      assert.equal(rowProblemOf(other), null, other);
    }
  });

  test('the exact sentences, with the limits filled in', () => {
    const facts = { screen: 'home-b', name: 'Home', count: 15 };
    assert.deepEqual(Object.fromEntries(problems.map((p) => [p, rowProblemSentence(p, facts)])), {
      invalid: 'Screen "home-b" has a row mark Design Chamber can\'t read, so it shows as a normal screen.',
      'single-screen': 'Row "Home" has only one screen, so it shows as a normal screen. Add the other screens or remove the mark.',
      'too-long': `Row "Home" has 15 screens. Design Chamber shows the first ${ROW_SCREENS_MAX} as the row and the rest as normal screens.`,
      'on-direction': 'Screen "home-b" is a direction, so its row mark is ignored. Its directions already sit in one row with the original.',
      'on-flow': 'Screen "home-b" is a step of a flow, so its row mark is ignored. A screen can be in a flow or a row, not both.',
      split: 'The screens of row "Home" are not next to each other in screens. The wall draws them together where the first one is.',
      'no-shared-size': 'The screens of row "Home" have no device size in common, so they show as normal screens.',
      paused: 'Row "Home" shows as separate rows while screen "home-b" has directions. It comes back when the user keeps one.',
      columns: `Row "Home" asks for a number of screens per line Design Chamber can't use (a whole number from 1 to ${ROW_COLUMNS_MAX}), so it shows on one line.`,
    });
  });

  test('a quote in the name becomes an apostrophe and a missing fact reads as ?', () => {
    assert.equal(
      rowProblemSentence('single-screen', { name: 'The "big" one' }),
      'Row "The \'big\' one" has only one screen, so it shows as a normal screen. Add the other screens or remove the mark.',
    );
    assert.equal(rowProblemSentence('too-long', {}), 'Row "?" has ? screens. Design Chamber shows the first 20 as the row and the rest as normal screens.');
    assert.equal(rowProblemSentence('on-flow', {}), 'Screen "?" is a step of a flow, so its row mark is ignored. A screen can be in a flow or a row, not both.');
  });

  test('no sentence carries an em or en dash', () => {
    for (const problem of problems) {
      assert.doesNotMatch(rowProblemSentence(problem, { screen: 'home', name: 'Home', count: 13 }), /[–—]/, problem);
    }
  });

  test('the limits are the flow numbers (decision R5)', () => {
    assert.equal(ROW_SCREENS_MIN, 2);
    assert.equal(ROW_SCREENS_MAX, 20);
    assert.equal(ROW_SCREENS_MAX, FLOW_STEPS_MAX, 'a row holds as many screens as a flow has steps (Phase 4: both 20)');
    assert.equal(ROW_COLUMNS_MAX, 12);
  });
});

describe('normalizeDesign: valid rows', () => {
  test('three screens with one name in list order are one row; other screens have no mark', () => {
    const { design, warnings } = run([member('home-a', 'Home'), member('home-b', 'Home'), member('home-c', 'Home'), plain('account')]);
    assert.deepEqual(warnings, []);
    assert.deepEqual(rows(design.screens), [HOME, HOME, HOME, null]);
    assert.deepEqual(rowMarkGroups(design.screens).map((g) => ({ key: g.key, name: g.name, members: g.members.map((s) => s.id) })), [
      { key: 'home', name: 'Home', members: ['home-a', 'home-b', 'home-c'] },
    ]);
  });

  test('names differing only in case, spacing or composition are one row, titled with the first spelling', () => {
    const { design, warnings } = run([member('a', '  Café   Menu '), member('b', 'café menu'), member('c', 'CAFÉ MENU')]);
    assert.deepEqual(warnings, []);
    assert.deepEqual(rows(design.screens), times(3, { key: 'café menu', name: 'Café Menu' }));
  });

  test('"row": null is no mark and no warning', () => {
    const { design, warnings } = run([member('a', null), member('b', null)]);
    assert.deepEqual(warnings, []);
    assert.deepEqual(rows(design.screens), [null, null]);
    assert.equal(Object.hasOwn(design.screens[0] ?? {}, 'row'), false);
  });

  test('two rows group by first appearance, members in list order', () => {
    const { design, warnings } = run([member('h1', 'Home'), member('h2', 'Home'), member('p1', 'Pricing'), member('p2', 'Pricing')]);
    assert.deepEqual(warnings, []);
    assert.deepEqual(rowMarkGroups(design.screens).map((g) => [g.name, g.members.map((s) => s.id)]), [
      ['Home', ['h1', 'h2']],
      ['Pricing', ['p1', 'p2']],
    ]);
  });

  test('a row and a flow with the same name are separate groups', () => {
    const { design, warnings } = run([member('o1', 'Checkout'), member('o2', 'Checkout'), step('s1', 'Checkout'), step('s2', 'Checkout')]);
    assert.deepEqual(warnings, []);
    assert.deepEqual(keys(design.screens), ['checkout', 'checkout', null, null]);
    assert.deepEqual(design.screens.map((s) => s.flow?.key ?? null), [null, null, 'checkout', 'checkout']);
  });

  test('exactly 12 members is a row with no warning', () => {
    const screens: JsonValue[] = [];
    for (let i = 1; i <= ROW_SCREENS_MAX; i += 1) screens.push(member(`m${i}`, 'Home'));
    const { design, warnings } = run(screens);
    assert.deepEqual(warnings, []);
    assert.deepEqual(rows(design.screens), times(ROW_SCREENS_MAX, HOME));
  });

  test('a direction row between two members does not split the row', () => {
    const { design, warnings } = run([member('a', 'Home'), plain('x'), direction('x-b', 'x', 'B'), member('b', 'Home')]);
    // `x` is a plain screen between the members, so this one does split; the direction does not add a second note.
    assert.deepEqual(codes(warnings), ['row-split']);
    const clean = run([member('a', 'Home'), direction('a-b', 'a', 'B'), member('b', 'Home')]);
    assert.deepEqual(codes(clean.warnings), ['row-paused']);
    assert.deepEqual(keys(design.screens), ['home', null, null, 'home']);
  });

  test('a screen past the screen cap never counts as a member', () => {
    const screens: JsonValue[] = [member('s1', 'Home')];
    for (let i = 2; i <= SCREENS_MAX; i += 1) screens.push(plain(`p${i}`));
    screens.push(member('late', 'Home'));
    const { design, warnings } = run(screens);
    assert.deepEqual(codes(warnings), ['too-many-screens', 'row-single-screen']);
    assert.equal(design.screens[0]?.row, undefined);
  });

  test('a row mark on a page is ignored with the screen list', () => {
    const { design, warnings, extra } = normalizeDesign({ kind: 'page', title: 'X', screens: [member('a', 'Home'), member('b', 'Home')] }, OPTS);
    assert.deepEqual(design.screens, []);
    assert.deepEqual(codes(warnings), ['screens-ignored']);
    assert.deepEqual(extra, {});
  });
});

/** One test per row of the requirement spec's "Broken input" table (row-marks.md). */
describe('normalizeDesign: broken row input degrades with a warning', () => {
  test('invalid: not a string, empty, over 40 characters or a forbidden character', () => {
    const bad: JsonValue[] = [42, true, { name: 'Home' }, ['Home'], '', '   ', 'x'.repeat(FLOW_NAME_MAX + 1), 'Ho\u0007me', 'Ho‮me', 'Ho​me', 'Home\n'];
    for (const value of bad) {
      const { design, warnings } = run([member('home-a', value), member('home-b', 'Home'), member('home-c', 'Home')]);
      const label = JSON.stringify(value);
      assert.equal(design.screens[0]?.row, undefined, label);
      assert.deepEqual(warnings, [{
        code: 'invalid-row',
        field: 'screens[0].row',
        message: 'Screen "home-a" has a row mark Design Chamber can\'t read, so it shows as a normal screen.',
        data: { screen: 'home-a' },
      }], label);
      // The rest of the row is untouched.
      assert.deepEqual(rows(design.screens).slice(1), [HOME, HOME], label);
    }
  });

  test('a bidi override and a zero-width space are refused; the same name without them is read', () => {
    for (const ch of ['‮', '​']) {
      const { design, warnings } = run([member('a', `Ho${ch}me`), member('b', `Ho${ch}me`)]);
      assert.deepEqual(codes(warnings), ['invalid-row', 'invalid-row']);
      assert.deepEqual(rows(design.screens), [null, null]);
      for (const warning of warnings) assert.doesNotMatch(warning.message, new RegExp(ch));
    }
    assert.deepEqual(rows(run([member('a', 'Home'), member('b', 'Home')]).design.screens), [HOME, HOME]);
  });

  test('a name of exactly 40 characters is read', () => {
    const name = 'x'.repeat(FLOW_NAME_MAX);
    const { design, warnings } = run([member('a', name), member('b', name)]);
    assert.deepEqual(warnings, []);
    assert.equal(design.screens[0]?.row?.name, name);
  });

  test('single-screen: only one screen carries the name, so it shows as a normal screen', () => {
    const { design, warnings } = run([plain('account'), member('home-a', 'Home'), plain('help')]);
    assert.deepEqual(rows(design.screens), [null, null, null]);
    assert.deepEqual(warnings, [{
      code: 'row-single-screen',
      field: 'screens[1].row',
      message: 'Row "Home" has only one screen, so it shows as a normal screen. Add the other screens or remove the mark.',
      data: { screen: 'home-a', name: 'Home' },
    }]);
  });

  test('too-long: 21 members keep the first 20; the 21st is a normal screen in its place', () => {
    const screens: JsonValue[] = [];
    for (let i = 1; i <= ROW_SCREENS_MAX + 1; i += 1) screens.push(member(`m${i}`, 'Home'));
    screens.push(plain('account'));
    const { design, warnings } = run(screens);
    assert.deepEqual(design.screens.map((s) => s.id), [...Array.from({ length: ROW_SCREENS_MAX + 1 }, (_, i) => `m${i + 1}`), 'account']);
    assert.deepEqual(rows(design.screens), [...times(ROW_SCREENS_MAX, HOME), null, null]);
    assert.deepEqual(warnings, [{
      code: 'row-too-long',
      field: 'screens[0].row',
      message: 'Row "Home" has 21 screens. Design Chamber shows the first 20 as the row and the rest as normal screens.',
      data: { screen: 'm1', name: 'Home', count: ROW_SCREENS_MAX + 1 },
    }]);
    assert.equal(rowMarkGroups(design.screens)[0]?.members.length, ROW_SCREENS_MAX);
  });

  test('on-direction: the row mark is ignored and the direction works as today', () => {
    const { design, warnings } = run([
      member('home-a', 'Home'),
      member('home-b', 'Home'),
      direction('home-b-x', 'home-b', 'B', { row: 'Home' }),
      member('home-c', 'Home'),
    ]);
    assert.deepEqual(design.screens[2]?.direction, { of: 'home-b', letter: 'B', name: 'Option B' });
    assert.equal(design.screens[2]?.row, undefined);
    assert.deepEqual(only(warnings, 'row-on-direction'), {
      code: 'row-on-direction',
      field: 'screens[2].row',
      message: 'Screen "home-b-x" is a direction, so its row mark is ignored. Its directions already sit in one row with the original.',
      data: { screen: 'home-b-x', name: 'Home' },
    });
  });

  test('a direction never counts as a member: one plain member plus a direction is a single-screen row', () => {
    const { design, warnings } = run([member('home-a', 'Home'), direction('home-a-b', 'home-a', 'B', { row: 'Home' })]);
    assert.deepEqual(rows(design.screens), [null, null]);
    assert.deepEqual(codes(warnings), ['row-on-direction', 'row-single-screen']);
    assert.deepEqual(warnings[1]?.data, { screen: 'home-a', name: 'Home' });
  });

  test('on-flow: a step of a valid flow keeps its flow; its row mark is ignored', () => {
    const { design, warnings } = run([
      member('home-a', 'Home'),
      member('home-b', 'Home'),
      step('cart', 'Checkout', { row: 'Home' }),
      step('pay', 'Checkout'),
    ]);
    assert.deepEqual(design.screens.map((s) => s.flow?.key ?? null), [null, null, 'checkout', 'checkout']);
    assert.deepEqual(keys(design.screens), ['home', 'home', null, null]);
    assert.deepEqual(warnings, [{
      code: 'row-on-flow',
      field: 'screens[2].row',
      message: 'Screen "cart" is a step of a flow, so its row mark is ignored. A screen can be in a flow or a row, not both.',
      data: { screen: 'cart', name: 'Home' },
    }]);
  });

  test('on-flow: a step of a paused flow keeps its flow mark too (T6)', () => {
    const { design, warnings } = run([
      step('cart', 'Checkout', { row: 'Home' }),
      direction('cart-b', 'cart', 'B'),
      step('pay', 'Checkout', { row: 'Home' }),
    ]);
    assert.deepEqual(codes(warnings), ['flow-paused', 'row-on-flow', 'row-on-flow']);
    assert.deepEqual(design.screens.map((s) => s.flow?.key ?? null), ['checkout', null, 'checkout']);
    assert.deepEqual(keys(design.screens), [null, null, null]);
  });

  test('on-flow: a flow mark that degrades leaves the row mark working (R9)', () => {
    const single = run([step('home-a', 'Checkout', { row: 'Home' }), member('home-b', 'Home')]);
    assert.deepEqual(codes(single.warnings), ['flow-single-step']);
    assert.deepEqual(rows(single.design.screens), [HOME, HOME]);
    assert.deepEqual(single.design.screens.map((s) => s.flow ?? null), [null, null]);

    const unreadable = run([step('home-a', 42, { row: 'Home' }), member('home-b', 'Home')]);
    assert.deepEqual(codes(unreadable.warnings), ['invalid-flow']);
    assert.deepEqual(rows(unreadable.design.screens), [HOME, HOME]);
  });

  test('split: members apart in the list stay one row, drawn where the first one is (a note)', () => {
    const { design, warnings } = run([member('home-a', 'Home'), plain('account'), member('home-b', 'Home'), plain('help')]);
    assert.deepEqual(rows(design.screens), [HOME, null, HOME, null]);
    assert.deepEqual(warnings, [{
      code: 'row-split',
      field: 'screens[0].row',
      message: 'The screens of row "Home" are not next to each other in screens. The wall draws them together where the first one is.',
      data: { screen: 'home-a', name: 'Home' },
    }]);
  });

  test('split: a flow step in between splits a row', () => {
    const { warnings } = run([member('h1', 'Home'), step('s1', 'Checkout'), step('s2', 'Checkout'), member('h2', 'Home')]);
    assert.deepEqual(codes(warnings), ['row-split']);
  });

  test('no-shared-size: members with no viewport in common all show as normal screens', () => {
    const { design, warnings } = run([
      member('home-a', 'Home', { viewports: ['phone'] }),
      member('home-b', 'Home', { viewports: ['laptop'] }),
      member('home-c', 'Home'),
    ]);
    assert.deepEqual(rows(design.screens), [null, null, null]);
    assert.deepEqual(warnings, [{
      code: 'row-no-shared-size',
      field: 'screens[0].row',
      message: 'The screens of row "Home" have no device size in common, so they show as normal screens.',
      data: { screen: 'home-a', name: 'Home' },
    }]);
  });

  test('paused: a member with directions keeps every mark and notes the member (a note)', () => {
    const { design, warnings } = run([
      member('home-a', 'Home'),
      member('home-b', 'Home'),
      direction('home-b-b', 'home-b', 'B'),
      direction('home-b-c', 'home-b', 'C'),
      member('home-c', 'Home'),
    ]);
    // Marks stay so the row comes back when the user keeps a direction.
    assert.deepEqual(rows(design.screens), [HOME, HOME, null, null, HOME]);
    assert.deepEqual(warnings, [{
      code: 'row-paused',
      field: 'screens[1].row',
      message: 'Row "Home" shows as separate rows while screen "home-b" has directions. It comes back when the user keeps one.',
      data: { screen: 'home-b', name: 'Home' },
    }]);
  });

  test('a member whose file is missing still counts: no row warning', () => {
    const { warnings } = run([member('home-a', 'Home'), member('home-b', 'Home')]);
    assert.deepEqual(warnings, []);
  });

  test('a duplicate id: the later entry is hidden and its mark has no effect', () => {
    const { design, warnings } = run([member('home-a', 'Home'), member('home-a', 'Home'), plain('account')]);
    assert.deepEqual(codes(warnings), ['duplicate-screen', 'row-single-screen']);
    assert.deepEqual(rows(design.screens), [null, null]);
  });

  test('a hostile name is never fatal and never reaches a sentence', () => {
    const { design, warnings } = run([member('a', '"‮'), member('b', '‮"')]);
    assert.deepEqual(rows(design.screens), [null, null]);
    assert.deepEqual(codes(warnings), ['invalid-row', 'invalid-row']);
    for (const warning of warnings) assert.doesNotMatch(warning.message, /‮/);
  });
});

describe('normalizeDesign: rowColumns (L1)', () => {
  test('a readable value on the first member is carried on every member', () => {
    const { design, warnings } = run([member('a', 'Home', { rowColumns: 3 }), member('b', 'Home'), member('c', 'Home'), member('d', 'Home')]);
    assert.deepEqual(warnings, []);
    assert.deepEqual(rows(design.screens), times(4, { key: 'home', name: 'Home', columns: 3 }));
  });

  test('the first kept member that carries the key decides; later values are ignored silently', () => {
    const { design, warnings } = run([member('a', 'Home'), member('b', 'Home', { rowColumns: 2 }), member('c', 'Home', { rowColumns: 5 })]);
    assert.deepEqual(warnings, []);
    assert.deepEqual(rows(design.screens), times(3, { key: 'home', name: 'Home', columns: 2 }));
  });

  test('null is no value: the next carrier decides', () => {
    const { design, warnings } = run([member('a', 'Home', { rowColumns: null }), member('b', 'Home', { rowColumns: 4 })]);
    assert.deepEqual(warnings, []);
    assert.deepEqual(rows(design.screens), times(2, { key: 'home', name: 'Home', columns: 4 }));
    const none = run([member('a', 'Home', { rowColumns: null }), member('b', 'Home')]);
    assert.deepEqual(none.warnings, []);
    assert.deepEqual(rows(none.design.screens), [HOME, HOME]);
  });

  test('the bounds 1 and 12 are read; a value above the member count is kept without a note', () => {
    for (const columns of [1, ROW_COLUMNS_MAX]) {
      const { design, warnings } = run([member('a', 'Home', { rowColumns: columns }), member('b', 'Home')]);
      assert.deepEqual(warnings, [], String(columns));
      assert.equal(design.screens[0]?.row?.columns, columns);
    }
  });

  test('an unreadable value draws one line with a note naming the carrier', () => {
    for (const value of [0, ROW_COLUMNS_MAX + 1, 2.5, -1, '3', true, [3], { n: 3 }, Number.MAX_SAFE_INTEGER]) {
      const label = JSON.stringify(value);
      const { design, warnings } = run([member('a', 'Home'), member('b', 'Home', { rowColumns: value }), member('c', 'Home', { rowColumns: 3 })]);
      assert.deepEqual(rows(design.screens), times(3, HOME), label);
      assert.deepEqual(warnings, [{
        code: 'row-columns',
        field: 'screens[1].rowColumns',
        message: 'Row "Home" asks for a number of screens per line Design Chamber can\'t use (a whole number from 1 to 12), so it shows on one line.',
        data: { screen: 'b', name: 'Home' },
      }], label);
    }
  });

  test('rowColumns is ignored on a screen that is in no row, and on a member past the cut', () => {
    assert.deepEqual(run([plain('a', { rowColumns: 0 }), plain('b', { rowColumns: 3 })]).warnings, []);
    const screens: JsonValue[] = [];
    for (let i = 1; i <= ROW_SCREENS_MAX; i += 1) screens.push(member(`m${i}`, 'Home'));
    screens.push(member(`m${ROW_SCREENS_MAX + 1}`, 'Home', { rowColumns: 99 }));
    const { design, warnings } = run(screens);
    assert.deepEqual(codes(warnings), ['row-too-long']);
    assert.equal(design.screens[0]?.row?.columns, undefined);
  });

  test('a group that degrades reads no rowColumns', () => {
    const { warnings } = run([member('a', 'Home', { rowColumns: 99 })]);
    assert.deepEqual(codes(warnings), ['row-single-screen']);
  });
});

describe('backward compatibility', () => {
  test('a design.json without row keys normalises exactly as before this feature', () => {
    // The expected value is the output captured from the parser before row marks existed.
    const raw: JsonObject = {
      version: 1, kind: 'canvas', title: 'Shop', created: '2026-12-09T10:00:00.000Z', updated: '2026-12-09T10:20:00.000Z',
      viewports: [{ id: 'laptop', label: 'Laptop', width: 1280, height: 800 }, { id: 'phone', label: 'Phone', width: 390, height: 844 }],
      screens: [
        { id: 'home', title: 'Home', viewports: ['laptop'] },
        { id: 'home-b', title: 'Home B', direction: { of: 'home', letter: 'B', name: 'Bold' } },
        { id: 'cart', title: 'Cart', flow: 'Checkout' },
        { id: 'pay', title: 'Pay', flow: ' checkout ' },
        { id: 'lone', title: 'Lone', flow: 'Solo' },
        { id: 'bad', title: 'Bad', flow: 42 },
        { id: 'help', title: 'Help', description: 'FAQ', rowColumnsX: 3 },
        { id: 'Bad id' },
      ],
      $extra: { keep: true },
    };
    const before = JSON.parse(String.raw`{"design":{"version":1,"kind":"canvas","title":"Shop","created":"2026-12-09T10:00:00.000Z","updated":"2026-12-09T10:20:00.000Z","brief":"","sessionId":null,"projectDirectory":null,"preset":null,"entry":null,"viewports":[{"id":"laptop","label":"Laptop","width":1280,"height":800},{"id":"phone","label":"Phone","width":390,"height":844}],"screens":[{"id":"home","title":"Home","file":"screens/home.html","viewports":["laptop"]},{"id":"home-b","title":"Home B","file":"screens/home-b.html","direction":{"of":"home","letter":"B","name":"Bold"}},{"id":"cart","title":"Cart","file":"screens/cart.html","flow":{"key":"checkout","name":"Checkout"}},{"id":"pay","title":"Pay","file":"screens/pay.html","flow":{"key":"checkout","name":"Checkout"}},{"id":"lone","title":"Lone","file":"screens/lone.html"},{"id":"bad","title":"Bad","file":"screens/bad.html"},{"id":"help","title":"Help","file":"screens/help.html","description":"FAQ"}],"designSystem":{"confirmed":false},"tweaks":[],"comments":[]},"extra":{"$extra":{"keep":true}},"warnings":[{"code":"invalid-flow","field":"screens[5].flow","message":"Screen \"bad\" has a flow mark Design Chamber can't read, so it shows as a normal screen.","data":{"screen":"bad"}},{"code":"invalid-screen","field":"screens[7]","message":"Screen 8 has no valid id (lower-case letters, digits and -), so it is not shown."},{"code":"flow-single-step","field":"screens[4].flow","message":"Flow \"Solo\" has only one screen, so it shows as a normal screen. Add the other steps or remove the mark.","data":{"screen":"lone","name":"Solo"}}]}`) as unknown;
    assert.deepEqual(normalizeDesign(raw, OPTS), before);
  });
});
