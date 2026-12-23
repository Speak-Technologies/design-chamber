// Flow marks in design.json (documentation/specs/flow-rows-technical.md §2): the per-screen
// `"flow": "<name>"` mark, the list-wide rules and the warnings they degrade to. design.json is
// agent-written and untrusted, so every broken case must fall back to a normal row, never throw.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  FLOW_NAME_FORBIDDEN,
  FLOW_WARNING_CODES,
  flowGroups,
  flowKeyOf,
  flowProblemOf,
  flowProblemSentence,
  normalizeDesign,
  parseFlowName,
  sharedViewports,
  type NormalizeOptions,
} from '../../src/shared/design-json.ts';
import { parseFindingData } from '../../src/shared/checks.ts';
import { FLOW_NAME_MAX, FLOW_STEPS_MAX, SCREENS_MAX } from '../../src/shared/limits.ts';
import type { DesignWarning, FlowProblem, JsonObject, JsonValue, Screen, Viewport } from '../../src/shared/types.ts';

const OPTS: NormalizeOptions = { fallbackTitle: 'shop', fallbackTime: '2026-01-01T00:00:00.000Z' };

const LAPTOP: Viewport = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 };
const PHONE: Viewport = { id: 'phone', label: 'Phone', width: 390, height: 844 };

const step = (id: string, flow: JsonValue, extra: JsonObject = {}): JsonObject => ({ id, title: id, flow, ...extra });
const plain = (id: string, extra: JsonObject = {}): JsonObject => ({ id, title: id, ...extra });
const times = <T>(count: number, value: T): T[] => Array.from({ length: count }, () => value);
const direction = (id: string, of: string, letter: string, extra: JsonObject = {}): JsonObject =>
  ({ id, title: id, direction: { of, letter, name: `Option ${letter}` }, ...extra });

const canvas = (screens: JsonValue[], viewports: JsonValue[] = [LAPTOP, PHONE]): JsonObject =>
  ({ kind: 'canvas', title: 'Shop', viewports, screens });

const run = (screens: JsonValue[], viewports?: JsonValue[]) => normalizeDesign(canvas(screens, viewports), OPTS);

/** Each screen's mark, `null` when it has none. */
const marks = (screens: readonly Screen[]): (Screen['flow'] | null)[] => screens.map((s) => s.flow ?? null);
const codes = (warnings: readonly DesignWarning[]): string[] => warnings.map((w) => w.code);

describe('parseFlowName', () => {
  test('answers the trimmed name with every whitespace run collapsed to one space', () => {
    assert.equal(parseFlowName('Checkout'), 'Checkout');
    assert.equal(parseFlowName('  Check   out  '), 'Check out');
    assert.equal(parseFlowName('Sign\u00a0 up'), 'Sign up');
    assert.equal(parseFlowName('x'.repeat(FLOW_NAME_MAX)), 'x'.repeat(FLOW_NAME_MAX));
    // The length counts after trimming: padding never makes a good name too long.
    assert.equal(parseFlowName(`   ${'x'.repeat(FLOW_NAME_MAX)}   `), 'x'.repeat(FLOW_NAME_MAX));
    assert.equal(parseFlowName('Ünïcødé flow · 2'), 'Ünïcødé flow · 2');
  });

  test('refuses anything that is not a 1 to 40 character string', () => {
    for (const value of [undefined, null, 3, true, {}, [], ['Checkout'], '', '   ', 'x'.repeat(FLOW_NAME_MAX + 1)]) {
      assert.equal(parseFlowName(value), null, JSON.stringify(value));
    }
  });

  test('refuses control, line, bidi, zero-width and invisible format characters anywhere', () => {
    const forbidden = [
      '\u0000', '\u0007', '\t', '\n', '\r', '\u001f', '\u007f', '\u0085', '\u009f',
      '\u061c', '\u200b', '\u200c', '\u200d', '\u200e', '\u200f',
      '\u2028', '\u2029', '\u202a', '\u202b', '\u202c', '\u202d', '\u202e',
      '\u2060', '\u2061', '\u2062', '\u2063', '\u2064', '\u2066', '\u2067', '\u2068', '\u2069',
      '\ufeff', '\ufff9', '\ufffa', '\ufffb',
    ];
    for (const ch of forbidden) {
      const code = `U+${ch.charCodeAt(0).toString(16).padStart(4, '0')}`;
      assert.equal(parseFlowName(`Check${ch}out`), null, `${code} inside`);
      // Even at an edge, where trimming would otherwise have hidden some of them.
      assert.equal(parseFlowName(`Checkout${ch}`), null, `${code} at the end`);
      assert.equal(FLOW_NAME_FORBIDDEN.test(ch), true, code);
    }
  });

  test('refuses the default-ignorable and invisible characters the flow-rows QA found (main-agent ruling)', () => {
    // One char per new range (endpoints), so widening or narrowing any range is caught.
    const forbidden = ['\u00ad', '\u034f', '\u180e', '\u206a', '\u206f', '\u3164', '\uffa0', '\ufe00', '\ufe0f', '\u{e0000}', '\u{e007f}'];
    for (const ch of forbidden) {
      const code = `U+${(ch.codePointAt(0) ?? 0).toString(16).padStart(4, '0')}`;
      assert.equal(parseFlowName(`Check${ch}out`), null, `${code} inside`);
      assert.equal(parseFlowName(`Checkout${ch}`), null, `${code} at the end`);
      assert.equal(FLOW_NAME_FORBIDDEN.test(ch), true, code);
    }
  });

  test('a bidi override and a zero-width space are rejected (the two the spec names)', () => {
    // A right-to-left override would reverse the label around the name.
    assert.equal(parseFlowName('Check\u202eout'), null);
    // A zero-width space would make two flows that look the same.
    assert.equal(parseFlowName('Check\u200bout'), null);
  });

  test('the neighbours of the forbidden ranges are allowed', () => {
    for (const ch of ['\u00a0', '\u00a1', '\u00ac', '\u00ae', '\u0350', '\u061b', '\u061d', '\u180f', '\u2027', '\u202f', '\u205f', '\u2065', '\u2070', '\u3163', '\ufe10', '\ufefe', '\uffa1', '\ufff8', '\ufffc', '\u{e0080}']) {
      assert.equal(FLOW_NAME_FORBIDDEN.test(ch), false, `U+${(ch.codePointAt(0) ?? 0).toString(16)}`);
    }
  });
});

test('a forged check.json flowName with a new invisible character is dropped (checks.ts reuses parseFlowName)', () => {
  const finding = (flowName: string) => parseFindingData({ code: 'design-json-flow', file: 'design.json', screen: 'cart', viewport: null, params: { flow: 'split', flowName } });
  for (const ch of ['\u00ad', '\u206a', '\ufe00', '\u{e0001}']) {
    const parsed = finding(`Check${ch}out`);
    assert.ok(parsed !== null);
    assert.deepEqual(parsed.params, { flow: 'split' }, `U+${(ch.codePointAt(0) ?? 0).toString(16)}`);
  }
  // A clean name still survives.
  assert.deepEqual(finding('Checkout')?.params, { flow: 'split', flowName: 'Checkout' });
});

describe('flowKeyOf and sharedViewports', () => {
  test('the key ignores case and Unicode composition', () => {
    assert.equal(flowKeyOf('Checkout'), 'checkout');
    assert.equal(flowKeyOf('CHECKOUT'), flowKeyOf('checkout'));
    // "é" written as one code point and as e + combining acute is one flow.
    assert.equal(flowKeyOf('Caf\u00e9'), flowKeyOf('Cafe\u0301'));
  });

  test('the viewports every screen shows, in design order; an absent list means all', () => {
    const viewports = [LAPTOP, PHONE, { id: 'tablet', label: 'Tablet', width: 820, height: 1180 }];
    assert.deepEqual(sharedViewports([{}, {}], viewports).map((v) => v.id), ['laptop', 'phone', 'tablet']);
    assert.deepEqual(sharedViewports([{ viewports: ['tablet', 'phone'] }, {}], viewports).map((v) => v.id), ['phone', 'tablet']);
    assert.deepEqual(sharedViewports([{ viewports: ['phone'] }, { viewports: ['laptop'] }], viewports), []);
    assert.deepEqual(sharedViewports([], viewports).map((v) => v.id), ['laptop', 'phone', 'tablet']);
  });
});

describe('flow warning codes and sentences', () => {
  test('every problem has a code and the inverse lookup answers it back', () => {
    const problems: FlowProblem[] = ['invalid', 'single-step', 'too-long', 'on-direction', 'split', 'no-shared-size', 'paused'];
    assert.deepEqual(Object.keys(FLOW_WARNING_CODES).sort(), [...problems].sort());
    for (const problem of problems) assert.equal(flowProblemOf(FLOW_WARNING_CODES[problem]), problem);
    for (const other of ['invalid-direction', 'direction-orphan', '', 'flow', 'toString', '__proto__', 'constructor']) {
      assert.equal(flowProblemOf(other), null, other);
    }
  });

  test('a quote in the name becomes an apostrophe and a missing fact reads as ?', () => {
    assert.equal(
      flowProblemSentence('single-step', { name: 'The "big" one' }),
      'Flow "The \'big\' one" has only one screen, so it shows as a normal screen. Add the other steps or remove the mark.',
    );
    assert.equal(
      flowProblemSentence('too-long', {}),
      'Flow "?" has ? steps. Design Chamber shows the first 20 as the flow and the rest as normal screens.',
    );
    assert.equal(
      flowProblemSentence('paused', { name: 'Checkout' }),
      'Flow "Checkout" shows as separate rows while screen "?" has directions. It comes back when the user keeps one.',
    );
  });

  test('no sentence carries an em or en dash', () => {
    for (const problem of Object.keys(FLOW_WARNING_CODES) as FlowProblem[]) {
      const sentence = flowProblemSentence(problem, { screen: 'cart', name: 'Checkout', count: 13 });
      assert.doesNotMatch(sentence, /[\u2013\u2014]/, problem);
    }
  });
});

describe('normalizeDesign: valid flows', () => {
  test('four screens with one name in list order are one flow; other screens have no mark', () => {
    const { design, warnings } = run([step('cart', 'Checkout'), step('shipping', 'Checkout'), step('payment', 'Checkout'), step('done', 'Checkout'), plain('account')]);
    assert.deepEqual(warnings, []);
    const mark = { key: 'checkout', name: 'Checkout' };
    assert.deepEqual(marks(design.screens), [mark, mark, mark, mark, null]);
    assert.deepEqual(flowGroups(design.screens).map((g) => ({ key: g.key, name: g.name, steps: g.steps.map((s) => s.id) })), [
      { key: 'checkout', name: 'Checkout', steps: ['cart', 'shipping', 'payment', 'done'] },
    ]);
  });

  test('names differing only in case or spacing are one flow, titled with the first step\'s spelling', () => {
    const { design, warnings } = run([step('cart', '  Check   Out '), step('shipping', 'check out'), step('payment', 'CHECK OUT')]);
    assert.deepEqual(warnings, []);
    assert.deepEqual(marks(design.screens), times(3, { key: 'check out', name: 'Check Out' }));
  });

  test('"flow": null is no mark and no warning', () => {
    const { design, warnings } = run([step('cart', null), step('shipping', null), plain('account')]);
    assert.deepEqual(warnings, []);
    assert.deepEqual(marks(design.screens), [null, null, null]);
    assert.equal(Object.hasOwn(design.screens[0] ?? {}, 'flow'), false);
  });

  test('two flows group by first appearance, steps in list order', () => {
    const { design, warnings } = run([step('a1', 'Sign up'), step('a2', 'Sign up'), step('b1', 'Checkout'), step('b2', 'Checkout'), step('b3', 'Checkout')]);
    assert.deepEqual(warnings, []);
    assert.deepEqual(flowGroups(design.screens).map((g) => [g.name, g.steps.map((s) => s.id)]), [
      ['Sign up', ['a1', 'a2']],
      ['Checkout', ['b1', 'b2', 'b3']],
    ]);
  });

  test('a step with directions between it and the next step is not a split', () => {
    const { design, warnings } = run([step('cart', 'Checkout'), direction('cart-b', 'cart', 'B'), step('shipping', 'Checkout')]);
    // Only the paused note: cart has directions. The direction row in between does not split the flow.
    assert.deepEqual(codes(warnings), ['flow-paused']);
    assert.deepEqual(marks(design.screens).map((m) => m?.key ?? null), ['checkout', null, 'checkout']);
  });

  test('a screen past the screen cap never counts as a step', () => {
    const screens: JsonValue[] = [step('s1', 'Checkout')];
    for (let i = 2; i <= SCREENS_MAX; i += 1) screens.push(plain(`p${i}`));
    screens.push(step('late', 'Checkout'));
    const { design, warnings } = run(screens);
    assert.deepEqual(codes(warnings), ['too-many-screens', 'flow-single-step']);
    assert.equal(design.screens[0]?.flow, undefined);
  });
});

/**
 * One test per row of the requirement spec's "Broken input" table (flow-rows.md): the wall's
 * fallback (which screens keep a mark), the code, the sentence, the field and the `data` facts.
 */
describe('normalizeDesign: broken flow input degrades with a warning', () => {
  const only = (warnings: readonly DesignWarning[], code: string): DesignWarning => {
    const found = warnings.filter((w) => w.code === code);
    assert.equal(found.length, 1, `${code} in ${JSON.stringify(codes(warnings))}`);
    // Safe: the length was asserted just above.
    return found[0] as DesignWarning;
  };

  test('invalid: not a string, empty, over 40 characters or a forbidden character', () => {
    const bad: JsonValue[] = [42, true, { name: 'Checkout' }, ['Checkout'], '', '   ', 'x'.repeat(FLOW_NAME_MAX + 1), 'Check\u0007out', 'Check\u202eout', 'Check\u200bout'];
    for (const value of bad) {
      const { design, warnings } = run([step('cart', value), step('shipping', 'Checkout'), step('payment', 'Checkout')]);
      const label = JSON.stringify(value);
      assert.equal(design.screens[0]?.flow, undefined, label);
      assert.deepEqual(codes(warnings), ['invalid-flow'], label);
      assert.deepEqual(warnings[0], {
        code: 'invalid-flow',
        field: 'screens[0].flow',
        message: 'Screen "cart" has a flow mark Design Chamber can\'t read, so it shows as a normal screen.',
        data: { screen: 'cart' },
      }, label);
      // The rest of the flow is untouched.
      assert.deepEqual(marks(design.screens).slice(1), [{ key: 'checkout', name: 'Checkout' }, { key: 'checkout', name: 'Checkout' }], label);
    }
  });

  test('single-step: only one screen carries the name, so it shows as a normal screen', () => {
    const { design, warnings } = run([plain('home'), step('cart', 'Checkout'), plain('account')]);
    assert.deepEqual(marks(design.screens), [null, null, null]);
    assert.deepEqual(only(warnings, 'flow-single-step'), {
      code: 'flow-single-step',
      field: 'screens[1].flow',
      message: 'Flow "Checkout" has only one screen, so it shows as a normal screen. Add the other steps or remove the mark.',
      data: { screen: 'cart', name: 'Checkout' },
    });
    assert.equal(warnings.length, 1);
  });

  test('too-long: 21 steps keep the first 20; the 21st is a normal screen in its place', () => {
    const screens: JsonValue[] = [];
    for (let i = 1; i <= FLOW_STEPS_MAX + 1; i += 1) screens.push(step(`s${i}`, 'Checkout'));
    screens.push(plain('account'));
    const { design, warnings } = run(screens);
    assert.deepEqual(design.screens.map((s) => s.id), [...Array.from({ length: FLOW_STEPS_MAX + 1 }, (_, i) => `s${i + 1}`), 'account']);
    const mark = { key: 'checkout', name: 'Checkout' };
    assert.deepEqual(marks(design.screens), [...times(FLOW_STEPS_MAX, mark), null, null]);
    assert.deepEqual(only(warnings, 'flow-too-long'), {
      code: 'flow-too-long',
      field: 'screens[0].flow',
      message: 'Flow "Checkout" has 21 steps. Design Chamber shows the first 20 as the flow and the rest as normal screens.',
      data: { screen: 's1', name: 'Checkout', count: FLOW_STEPS_MAX + 1 },
    });
    assert.equal(warnings.length, 1);
    assert.equal(flowGroups(design.screens)[0]?.steps.length, FLOW_STEPS_MAX);
  });

  test('on-direction: the flow mark is ignored and the direction works as today', () => {
    const { design, warnings } = run([
      step('cart', 'Checkout'),
      step('shipping', 'Checkout'),
      direction('shipping-b', 'shipping', 'B', { flow: 'Checkout' }),
      step('payment', 'Checkout'),
    ]);
    assert.deepEqual(design.screens[2]?.direction, { of: 'shipping', letter: 'B', name: 'Option B' });
    assert.equal(design.screens[2]?.flow, undefined);
    assert.deepEqual(only(warnings, 'flow-on-direction'), {
      code: 'flow-on-direction',
      field: 'screens[2].flow',
      message: 'Screen "shipping-b" is a direction, so its flow mark is ignored. Put the flow mark on the original screen only.',
      data: { screen: 'shipping-b', name: 'Checkout' },
    });
  });

  test('a direction never counts as a step: one plain step plus a direction is a single-step flow', () => {
    const { design, warnings } = run([step('cart', 'Checkout'), direction('cart-b', 'cart', 'B', { flow: 'Checkout' })]);
    assert.deepEqual(marks(design.screens), [null, null]);
    assert.deepEqual(codes(warnings), ['flow-on-direction', 'flow-single-step']);
    assert.deepEqual(warnings[1]?.data, { screen: 'cart', name: 'Checkout' });
  });

  test('an invalid direction mark leaves a normal screen, so its flow mark counts', () => {
    const { design, warnings } = run([step('cart', 'Checkout'), step('shipping', 'Checkout', { direction: 'broken' })]);
    assert.deepEqual(codes(warnings), ['invalid-direction']);
    assert.deepEqual(marks(design.screens).map((m) => m?.key ?? null), ['checkout', 'checkout']);
  });

  test('split: steps apart in the list stay one flow, drawn where the first step is (a note)', () => {
    const { design, warnings } = run([step('cart', 'Checkout'), plain('account'), step('shipping', 'Checkout'), plain('help')]);
    const mark = { key: 'checkout', name: 'Checkout' };
    assert.deepEqual(marks(design.screens), [mark, null, mark, null]);
    assert.deepEqual(only(warnings, 'flow-split'), {
      code: 'flow-split',
      field: 'screens[0].flow',
      message: 'The steps of flow "Checkout" are not next to each other in screens. The wall draws them together where the first step is.',
      data: { screen: 'cart', name: 'Checkout' },
    });
    assert.equal(warnings.length, 1);
  });

  test('split: a step of another flow in between splits it too', () => {
    const { warnings } = run([step('a1', 'One'), step('b1', 'Two'), step('a2', 'One'), step('b2', 'Two')]);
    assert.deepEqual(codes(warnings), ['flow-split', 'flow-split']);
    assert.deepEqual(warnings.map((w) => w.data), [{ screen: 'a1', name: 'One' }, { screen: 'b1', name: 'Two' }]);
  });

  test('split: a step after the 20 kept does not count as one in the gap', () => {
    const screens: JsonValue[] = [];
    for (let i = 1; i <= FLOW_STEPS_MAX; i += 1) screens.push(step(`s${i}`, 'Checkout'));
    screens.push(plain('account'));
    screens.push(step(`s${FLOW_STEPS_MAX + 1}`, 'Checkout'));
    const { warnings } = run(screens);
    assert.deepEqual(codes(warnings), ['flow-too-long']);
  });

  test('no-shared-size: steps with no viewport in common all show as normal screens', () => {
    const { design, warnings } = run([
      step('cart', 'Checkout', { viewports: ['phone'] }),
      step('shipping', 'Checkout', { viewports: ['laptop'] }),
      step('payment', 'Checkout'),
    ]);
    assert.deepEqual(marks(design.screens), [null, null, null]);
    assert.deepEqual(only(warnings, 'flow-no-shared-size'), {
      code: 'flow-no-shared-size',
      field: 'screens[0].flow',
      message: 'The steps of flow "Checkout" have no device size in common, so they show as normal screens.',
      data: { screen: 'cart', name: 'Checkout' },
    });
    assert.equal(warnings.length, 1);
  });

  test('a shared size among subsets keeps the flow', () => {
    const { design, warnings } = run([step('cart', 'Checkout', { viewports: ['phone', 'laptop'] }), step('shipping', 'Checkout', { viewports: ['phone'] })]);
    assert.deepEqual(warnings, []);
    assert.deepEqual(marks(design.screens).map((m) => m?.key ?? null), ['checkout', 'checkout']);
  });

  test('too-long and no-shared-size together: both warn and no step keeps a mark', () => {
    const screens: JsonValue[] = [step('s1', 'Checkout', { viewports: ['phone'] })];
    for (let i = 2; i <= FLOW_STEPS_MAX + 1; i += 1) screens.push(step(`s${i}`, 'Checkout', { viewports: ['laptop'] }));
    const { design, warnings } = run(screens);
    assert.deepEqual(codes(warnings), ['flow-too-long', 'flow-no-shared-size']);
    assert.ok(design.screens.every((s) => s.flow === undefined));
  });

  test('paused: a step with directions keeps every mark and notes the step (a note)', () => {
    const { design, warnings } = run([
      step('cart', 'Checkout'),
      step('shipping', 'Checkout'),
      step('payment', 'Checkout'),
      direction('payment-b', 'payment', 'B'),
      direction('payment-c', 'payment', 'C'),
      step('done', 'Checkout'),
    ]);
    const mark = { key: 'checkout', name: 'Checkout' };
    // Marks stay so the flow comes back when the user keeps a direction.
    assert.deepEqual(marks(design.screens), [mark, mark, mark, null, null, mark]);
    assert.deepEqual(only(warnings, 'flow-paused'), {
      code: 'flow-paused',
      field: 'screens[2].flow',
      message: 'Flow "Checkout" shows as separate rows while screen "payment" has directions. It comes back when the user keeps one.',
      data: { screen: 'payment', name: 'Checkout' },
    });
    // The directions in between are not a split.
    assert.equal(warnings.length, 1);
  });

  test('paused names the first step with directions only', () => {
    const { warnings } = run([step('cart', 'Checkout'), direction('cart-b', 'cart', 'B'), step('shipping', 'Checkout'), direction('shipping-b', 'shipping', 'B')]);
    assert.deepEqual(codes(warnings), ['flow-paused']);
    assert.deepEqual(warnings[0]?.data, { screen: 'cart', name: 'Checkout' });
  });

  test('a step whose file is missing still draws: no flow warning', () => {
    // The parser does not read files; a listed screen is a step whether or not its HTML exists.
    const { warnings } = run([step('cart', 'Checkout'), step('shipping', 'Checkout')]);
    assert.deepEqual(warnings, []);
  });

  test('a duplicate id: the later entry is hidden and its mark has no effect', () => {
    const { design, warnings } = run([step('cart', 'Checkout'), step('cart', 'Checkout'), plain('account')]);
    assert.deepEqual(codes(warnings), ['duplicate-screen', 'flow-single-step']);
    assert.deepEqual(marks(design.screens), [null, null]);
  });

  test('a hostile name is never fatal and never reaches a sentence', () => {
    const { design, warnings } = run([step('cart', '"\u202e'), step('shipping', '\u202e"')]);
    assert.deepEqual(marks(design.screens), [null, null]);
    assert.deepEqual(codes(warnings), ['invalid-flow', 'invalid-flow']);
    for (const warning of warnings) assert.doesNotMatch(warning.message, /\u202e/);
  });
});

describe('backward compatibility', () => {
  test('a design.json without flow marks normalises exactly as before this feature', () => {
    // The expected value is the output captured from the parser before flow marks existed.
    const raw: JsonObject = {
      version: 1, kind: 'canvas', title: 'Shop', created: '2026-10-26T18:00:00.000Z', updated: '2026-10-26T18:20:00.000Z',
      viewports: [{ id: 'laptop', label: 'Laptop', width: 1280, height: 800 }, { id: 'phone', label: 'Phone', width: 390, height: 844 }],
      screens: [
        { id: 'cart', title: 'Cart', file: 'screens/cart.html', viewports: ['phone'] },
        { id: 'cart-b', title: 'Cart B', direction: { of: 'cart', letter: 'B', name: 'Bold' } },
        { id: 'shipping', title: '  Shipping  ', description: 'Address' },
        { id: 'orphan', direction: { of: 'gone', letter: 'A', name: 'Lost' } },
        { id: 'Bad id' },
        { id: 'shipping' },
      ],
      $extra: { keep: true },
    };
    const before = JSON.parse(
      '{"design":{"version":1,"kind":"canvas","title":"Shop","created":"2026-10-26T18:00:00.000Z","updated":"2026-10-26T18:20:00.000Z","brief":"","sessionId":null,"projectDirectory":null,"preset":null,"entry":null,"viewports":[{"id":"laptop","label":"Laptop","width":1280,"height":800},{"id":"phone","label":"Phone","width":390,"height":844}],"screens":[{"id":"cart","title":"Cart","file":"screens/cart.html","viewports":["phone"]},{"id":"cart-b","title":"Cart B","file":"screens/cart-b.html","direction":{"of":"cart","letter":"B","name":"Bold"}},{"id":"shipping","title":"Shipping","file":"screens/shipping.html","description":"Address"},{"id":"orphan","title":"orphan","file":"screens/orphan.html"}],"designSystem":{"confirmed":false},"tweaks":[],"comments":[]},"extra":{"$extra":{"keep":true}},"warnings":[{"code":"invalid-screen","field":"screens[4]","message":"Screen 5 has no valid id (lower-case letters, digits and -), so it is not shown."},{"code":"duplicate-screen","field":"screens[5]","message":"Screen \\"shipping\\" is listed twice; only the first is shown."},{"code":"direction-orphan","field":"screens[3].direction","message":"Screen \\"orphan\\" is marked as a direction of \\"gone\\", which is not a screen here, so it shows as a normal screen."}]}',
    ) as unknown;
    assert.deepEqual(normalizeDesign(raw, OPTS), before);
  });

  test('flow is not a top-level field: a page ignores marks with its screen list', () => {
    const { design, warnings, extra } = normalizeDesign({ kind: 'page', title: 'X', screens: [step('cart', 'Checkout'), step('shipping', 'Checkout')] }, OPTS);
    assert.deepEqual(design.screens, []);
    assert.deepEqual(codes(warnings), ['screens-ignored']);
    assert.deepEqual(extra, {});
  });
});
