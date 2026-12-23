import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { artboardIdOf, BRIDGE_KEYS, BRIDGE_PRESENT_SCROLL_KEYS, BRIDGE_WALL_KEYS, parseFrameMessage, parsePageMessage } from '../../src/shared/bridge-protocol.ts';

const env = { dc: 1, artboardId: 'home@laptop', nonce: 'n1' };

test('valid frame → page messages parse', () => {
  const messages = [
    { ...env, type: 'ready', docWidth: 1280, docHeight: 3000, title: 'Home' },
    { ...env, type: 'size', docWidth: 1280, docHeight: 3100 },
    { ...env, type: 'scroll', x: 0, y: 420 },
    { ...env, type: 'hit', x: 10, y: 20, element: { selector: 'main > h1', text: 'Hi', html: '<h1>', rect: { x: 0, y: 0, w: 10, h: 10 }, tag: 'h1' } },
    { ...env, type: 'hit', x: 10, y: 20, element: null },
    { ...env, type: 'anchors', results: [{ id: 'c_1', found: true, rect: { x: 1, y: 2, w: 3, h: 4 }, exact: false }, { id: 'c_2', found: false, rect: null, exact: false }] },
    { ...env, type: 'navigate', href: 'screens/checkout.html', hash: '' },
    { ...env, type: 'open-external', url: 'https://example.com/a' },
    { ...env, type: 'wheel', deltaX: 0, deltaY: -120, x: 5, y: 5, ctrl: true },
    { ...env, type: 'key', key: 'Escape', ctrl: false, meta: false, shift: false },
  ];
  for (const message of messages) assert.notEqual(parseFrameMessage(message), null, JSON.stringify(message));
});

test('malformed or foreign frame messages are rejected', () => {
  const bad: unknown[] = [
    null,
    'ready',
    { ...env, type: 'ready', docWidth: 1, docHeight: 1, title: 'x', dc: 2 },
    { ...env, type: 'ready', docWidth: Number.NaN, docHeight: 1, title: 'x' },
    { ...env, type: 'size', docWidth: -1, docHeight: 1 },
    { ...env, type: 'teleport' },
    { ...env, type: 'toString' },
    { ...env, type: 'scroll', x: 0, y: 0, artboardId: '' },
    { ...env, type: 'scroll', x: 0, y: 0, nonce: undefined },
    { ...env, type: 'open-external', url: 'javascript:alert(1)' },
    { ...env, type: 'open-external', url: 'file:///C:/Windows' },
    { ...env, type: 'navigate', href: 'a.html', hash: 'no-hash-sign' },
    { ...env, type: 'key', key: 'F5', ctrl: false, meta: false, shift: false },
    { ...env, type: 'anchors', results: 'all' },
    { ...env, type: 'hit', x: 1, y: 1, element: { selector: 's', text: 't', html: '<a>', rect: { x: 0, y: 0, w: 1, h: 1 }, tag: '' } },
    { ...env, type: 'wheel', deltaX: 0, deltaY: 1e9, x: 0, y: 0, ctrl: false },
  ];
  for (const message of bad) assert.equal(parseFrameMessage(message), null, JSON.stringify(message));
});

test('page → frame messages parse, and frame types are not accepted as page types', () => {
  assert.notEqual(parsePageMessage({ ...env, type: 'set-mode', mode: 'play' }), null);
  assert.notEqual(parsePageMessage({ ...env, type: 'highlight', selector: null }), null);
  assert.notEqual(parsePageMessage({ ...env, type: 'resolve-anchors', anchors: [{ id: 'c_1', selector: 'h1', text: 't', html: '<h1>' }] }), null);
  assert.equal(parsePageMessage({ ...env, type: 'set-mode', mode: 'admin' }), null);
  assert.equal(parsePageMessage({ ...env, type: 'ready', docWidth: 1, docHeight: 1, title: '' }), null);
  assert.equal(parseFrameMessage({ ...env, type: 'init-ack' }), null);
});

test('artboard ids combine screen (or page) and viewport', () => {
  assert.equal(artboardIdOf('home', 'laptop'), 'home@laptop');
  assert.equal(artboardIdOf(null, 'phone'), 'page@phone');
});

// ---- Phase 2 messages (§10.4) ----

const probe = {
  tag: 'h1',
  id: null,
  leaf: true,
  text: 'Ship faster',
  truncated: false,
  sameIndex: 0,
  sameCount: 1,
  dir: 'ltr',
  rect: { x: 0, y: 0, w: 100, h: 40 },
};

describe('edit-probe and edit-probe-result', () => {
  test('valid points and probes parse in their own direction only', () => {
    assert.notEqual(parsePageMessage({ ...env, type: 'edit-probe', x: 10, y: 20 }), null);
    assert.notEqual(parseFrameMessage({ ...env, type: 'edit-probe-result', x: 10, y: 20, probe }), null);
    assert.notEqual(parseFrameMessage({ ...env, type: 'edit-probe-result', x: 10, y: 20, probe: null }), null);
    // sameCount 0 means "not counted": sameIndex 0 is fine then.
    assert.notEqual(parseFrameMessage({ ...env, type: 'edit-probe-result', x: 0, y: 0, probe: { ...probe, sameIndex: 0, sameCount: 0 } }), null);
    assert.equal(parseFrameMessage({ ...env, type: 'edit-probe', x: 1, y: 1 }), null);
    assert.equal(parsePageMessage({ ...env, type: 'edit-probe-result', x: 1, y: 1, probe: null }), null);
  });

  test('malformed points and probes are rejected', () => {
    const bad: unknown[] = [
      { ...env, type: 'edit-probe', x: '10', y: 20 },
      { ...env, type: 'edit-probe', x: Number.NaN, y: 20 },
      { ...env, type: 'edit-probe', x: 1e9, y: 0 },
      { ...env, type: 'edit-probe-result', x: 0, y: 0, probe: { ...probe, tag: '' } },
      { ...env, type: 'edit-probe-result', x: 0, y: 0, probe: { ...probe, tag: 'x'.repeat(65) } },
      { ...env, type: 'edit-probe-result', x: 0, y: 0, probe: { ...probe, id: '' } },
      { ...env, type: 'edit-probe-result', x: 0, y: 0, probe: { ...probe, id: 'x'.repeat(201) } },
      { ...env, type: 'edit-probe-result', x: 0, y: 0, probe: { ...probe, leaf: 'yes' } },
      { ...env, type: 'edit-probe-result', x: 0, y: 0, probe: { ...probe, text: 'x'.repeat(5002) } },
      { ...env, type: 'edit-probe-result', x: 0, y: 0, probe: { ...probe, truncated: 1 } },
      { ...env, type: 'edit-probe-result', x: 0, y: 0, probe: { ...probe, sameIndex: 1, sameCount: 1 } },
      { ...env, type: 'edit-probe-result', x: 0, y: 0, probe: { ...probe, sameIndex: -1, sameCount: 2 } },
      { ...env, type: 'edit-probe-result', x: 0, y: 0, probe: { ...probe, sameIndex: 0.5, sameCount: 2 } },
      { ...env, type: 'edit-probe-result', x: 0, y: 0, probe: { ...probe, sameCount: 5001 } },
      { ...env, type: 'edit-probe-result', x: 0, y: 0, probe: { ...probe, sameCount: -1 } },
      { ...env, type: 'edit-probe-result', x: 0, y: 0, probe: { ...probe, dir: 'auto' } },
      { ...env, type: 'edit-probe-result', x: 0, y: 0, probe: { ...probe, rect: { x: 0, y: 0, w: -1, h: 1 } } },
      { ...env, type: 'edit-probe-result', x: 0, y: 0, probe: 'h1' },
    ];
    for (const message of bad) assert.equal(parseFrameMessage(message), null, JSON.stringify(message));
    // The text cap is TEXT_EDIT_MAX + 1: one over is refused, the bound itself parses.
    assert.notEqual(parseFrameMessage({ ...env, type: 'edit-probe-result', x: 0, y: 0, probe: { ...probe, text: 'x'.repeat(5001), truncated: true } }), null);
    // An id of exactly 200 chars parses; the probe's id may be null.
    assert.notEqual(parseFrameMessage({ ...env, type: 'edit-probe-result', x: 0, y: 0, probe: { ...probe, id: 'x'.repeat(200) } }), null);
  });
});

describe('hit entry (Phase 2.5 §4.2)', () => {
  const element = { selector: 'main > h1', text: 'Hi', html: '<h1>', rect: { x: 0, y: 0, w: 10, h: 10 }, tag: 'h1' };
  test('absent, null or a board entry key parses', () => {
    for (const entry of [undefined, null, 'token:--brand-500', 'type:body', 'font:3', 'logo:12', 'component:button', 'overview', 'note:history', 'pattern:empty-states', 'brand:hero']) {
      const message = { ...env, type: 'hit', x: 1, y: 1, element: entry === undefined ? element : { ...element, entry } };
      assert.notEqual(parseFrameMessage(message), null, String(entry));
    }
  });
  test('anything off the entry pattern drops the whole message', () => {
    for (const entry of ['', 'token:brand', 'token:--a b', 'type:Body', 'font:1234', 'section:colours', 'overview ', 'note:../x', `pattern:${'a'.repeat(41)}`, 7, {}, ['overview']]) {
      assert.equal(parseFrameMessage({ ...env, type: 'hit', x: 1, y: 1, element: { ...element, entry } }), null, JSON.stringify(entry));
    }
  });
});

describe('hit container (borrowed features, item 4)', () => {
  const element = { selector: 'main > h1', text: 'Hi', html: '<h1>', rect: { x: 0, y: 0, w: 10, h: 10 }, tag: 'h1' };
  const hit = (container: unknown) => parseFrameMessage({ ...env, type: 'hit', x: 1, y: 1, element: { ...element, container } });
  test('absent, null or a box parses', () => {
    for (const container of [undefined, null, { x: -4, y: 0, w: 300, h: 0 }]) assert.notEqual(hit(container), null, JSON.stringify(container));
  });
  test('a bad box drops the whole message, as a bad rect does', () => {
    // Mutation: dropping the container line in isHitElement turns this red.
    for (const container of [{}, [], 'main', 7, { x: 0, y: 0, w: -1, h: 1 }, { x: 0, y: 0, w: 1 }, { x: Number.NaN, y: 0, w: 1, h: 1 }, { x: 0, y: 0, w: Number.POSITIVE_INFINITY, h: 1 }, { x: 1e12, y: 0, w: 1, h: 1 }, { x: '0', y: 0, w: 1, h: 1 }]) {
      assert.equal(hit(container), null, JSON.stringify(container));
    }
  });
});

describe('set-tokens', () => {
  test('valid preview values parse, including an empty list (clear)', () => {
    assert.notEqual(parsePageMessage({ ...env, type: 'set-tokens', vars: [] }), null);
    assert.notEqual(parsePageMessage({ ...env, type: 'set-tokens', vars: [{ name: '--accent-h', value: '210' }] }), null);
    assert.notEqual(parsePageMessage({ ...env, type: 'set-tokens', vars: [{ name: '--radius', value: '8px' }, { name: '--density', value: '1.2' }] }), null);
    // Phase 2.5 §4.2: the board previews a whole system, so the cap is TOKEN_PREVIEW_VARS_MAX (512)
    // and names may be up to 80 characters after `--` (a superset of the Tweaks pattern).
    const all = Array.from({ length: 512 }, (_, i) => ({ name: `--v${i}`, value: '1' }));
    assert.notEqual(parsePageMessage({ ...env, type: 'set-tokens', vars: all }), null);
    assert.notEqual(parsePageMessage({ ...env, type: 'set-tokens', vars: [{ name: `--${'x'.repeat(80)}`, value: '1' }] }), null);
    assert.notEqual(parsePageMessage({ ...env, type: 'set-tokens', vars: [{ name: '--dc-dark-brand_500', value: '#8ab4f8' }] }), null);
  });

  test('malformed names, values and lists are rejected', () => {
    const bad: unknown[] = [
      { ...env, type: 'set-tokens', vars: 'all' },
      { ...env, type: 'set-tokens', vars: Array.from({ length: 513 }, (_, i) => ({ name: `--v${i}`, value: '1' })) },
      { ...env, type: 'set-tokens', vars: [{ name: 'accent-h', value: '1' }] },
      { ...env, type: 'set-tokens', vars: [{ name: '--', value: '1' }] },
      { ...env, type: 'set-tokens', vars: [{ name: `--${'x'.repeat(81)}`, value: '1' }] },
      { ...env, type: 'set-tokens', vars: [{ name: '--accent; color: red', value: '1' }] },
      { ...env, type: 'set-tokens', vars: [{ name: '--accent', value: '1; color: red' }] },
      { ...env, type: 'set-tokens', vars: [{ name: '--accent', value: '{red}' }] },
      { ...env, type: 'set-tokens', vars: [{ name: '--accent', value: '<script>' }] },
      { ...env, type: 'set-tokens', vars: [{ name: '--accent', value: 'x'.repeat(101) }] },
      { ...env, type: 'set-tokens', vars: [{ name: '--accent', value: "it's" }] },
      { ...env, type: 'set-tokens', vars: [{ name: '--accent', value: 'say "hi' }] },
      { ...env, type: 'set-tokens', vars: [{ name: '--accent', value: 210 }] },
      { ...env, type: 'set-tokens', vars: [{ name: '--accent' }] },
    ];
    for (const message of bad) assert.equal(parsePageMessage(message), null, JSON.stringify(message));
    // Balanced quotes are fine; the value pattern allows them. Parentheses are allowed too:
    // the pattern guards against declaration breakout (`; { } < > \ *`), not against formulas.
    assert.notEqual(parsePageMessage({ ...env, type: 'set-tokens', vars: [{ name: '--font', value: '"Georgia", serif' }] }), null);
    assert.notEqual(parsePageMessage({ ...env, type: 'set-tokens', vars: [{ name: '--gap', value: 'calc(1 + 2)' }] }), null);
    assert.equal(parseFrameMessage({ ...env, type: 'set-tokens', vars: [] }), null, 'set-tokens is page → frame only');
  });
});

describe('storage-sync and storage-batch', () => {
  test('valid changes parse in their own direction only', () => {
    const changes = [['checklist:done', '[1,3,4]'], ['theme', 'dark'], ['gone', null]];
    assert.notEqual(parsePageMessage({ ...env, type: 'storage-sync', clear: false, changes }), null);
    assert.notEqual(parseFrameMessage({ ...env, type: 'storage-batch', clear: true, changes: [] }), null);
    assert.notEqual(parseFrameMessage({ ...env, type: 'storage-batch', clear: false, changes }), null);
    assert.equal(parseFrameMessage({ ...env, type: 'storage-sync', clear: false, changes }), null);
    assert.equal(parsePageMessage({ ...env, type: 'storage-batch', clear: false, changes }), null);
  });

  test('malformed shapes are rejected', () => {
    const bad: unknown[] = [
      { ...env, type: 'storage-batch', clear: 'yes', changes: [] },
      { ...env, type: 'storage-batch', clear: false, changes: 'all' },
      { ...env, type: 'storage-batch', clear: false, changes: [['k']] },
      { ...env, type: 'storage-batch', clear: false, changes: [['k', 'v', 'extra']] },
      { ...env, type: 'storage-batch', clear: false, changes: [['k', 42]] },
      { ...env, type: 'storage-batch', clear: false, changes: [[42, 'v']] },
      { ...env, type: 'storage-batch', clear: false, changes: ['k', 'v'] },
      { ...env, type: 'storage-batch', clear: false },
    ];
    for (const message of bad) assert.equal(parseFrameMessage(message), null, JSON.stringify(message));
    for (const message of bad) {
      const rec = message as Record<string, unknown>;
      assert.equal(parsePageMessage({ ...rec, type: 'storage-sync' }), null, JSON.stringify(message));
    }
  });

  test('the entry cap and the character total are enforced (counted while validating)', () => {
    const tooMany = Array.from({ length: 10_001 }, (_, i) => [`k${i}`, 'v']);
    assert.equal(parseFrameMessage({ ...env, type: 'storage-batch', clear: false, changes: tooMany }), null);
    const atCap = Array.from({ length: 10_000 }, (_, i) => [`k${i}`, 'v']);
    assert.notEqual(parseFrameMessage({ ...env, type: 'storage-batch', clear: false, changes: atCap }), null);
    // One value over the whole character cap: refused.
    const huge = [['k', 'x'.repeat(1_048_577)]];
    assert.equal(parseFrameMessage({ ...env, type: 'storage-batch', clear: false, changes: huge }), null);
    assert.equal(parsePageMessage({ ...env, type: 'storage-sync', clear: false, changes: huge }), null);
    // Keys count too, and the sum across entries is what matters.
    assert.equal(parseFrameMessage({ ...env, type: 'storage-batch', clear: false, changes: [['x'.repeat(1_048_577), '']] }), null);
    const split = [['a', 'x'.repeat(1_048_570)], ['b', 'xxxxxxx']];
    assert.equal(parseFrameMessage({ ...env, type: 'storage-batch', clear: false, changes: split }), null);
    // Exactly at the cap parses (keys plus values).
    const exact = [['k', 'x'.repeat(1_048_575)]];
    assert.notEqual(parseFrameMessage({ ...env, type: 'storage-batch', clear: false, changes: exact }), null);
  });
});

// ---- Phase 3: present mode and the drop layer (phase-3-technical.md §9) ----

describe('present mode (Phase 3 §9)', () => {
  test('set-mode takes present, with keys sequence or scroll only beside present', () => {
    assert.notEqual(parsePageMessage({ ...env, type: 'set-mode', mode: 'present' }), null);
    assert.notEqual(parsePageMessage({ ...env, type: 'set-mode', mode: 'present', keys: 'sequence' }), null);
    assert.notEqual(parsePageMessage({ ...env, type: 'set-mode', mode: 'present', keys: 'scroll' }), null);
    assert.equal(parsePageMessage({ ...env, type: 'set-mode', mode: 'present', keys: 'all' }), null);
    assert.equal(parsePageMessage({ ...env, type: 'set-mode', mode: 'present', keys: null }), null);
    assert.equal(parsePageMessage({ ...env, type: 'set-mode', mode: 'play', keys: 'sequence' }), null);
    assert.equal(parsePageMessage({ ...env, type: 'set-mode', mode: 'edit', keys: 'scroll' }), null);
    assert.equal(parsePageMessage({ ...env, type: 'set-mode', mode: 'Present' }), null);
  });

  test('the present keys are forwardable; anything else is still refused', () => {
    for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', 'Enter', 'h', 'H', 'l', 'L', 'p', 'P', '2', '5', '9']) {
      assert.notEqual(parseFrameMessage({ ...env, type: 'key', key, ctrl: false, meta: false, shift: false }), null, key);
    }
    for (const key of ['Tab', 'Backspace', 'a', 'F11', 'ArrowLeftX', '10', 'Delete']) {
      assert.equal(parseFrameMessage({ ...env, type: 'key', key, ctrl: false, meta: false, shift: false }), null, key);
    }
  });

  test('Edit and Play forward the old wall keys plus P; a page design in present forwards only Esc, H and L', () => {
    assert.deepEqual([...BRIDGE_WALL_KEYS], ['Escape', ' ', '+', '=', '-', '0', '1', 'p', 'P']);
    assert.deepEqual([...BRIDGE_PRESENT_SCROLL_KEYS], ['Escape', 'h', 'H', 'l', 'L']);
    for (const key of [...BRIDGE_WALL_KEYS, ...BRIDGE_PRESENT_SCROLL_KEYS]) assert.ok((BRIDGE_KEYS as readonly string[]).includes(key), key);
    // Arrows and H pan the wall and toggle its pan tool, so they must never ride in Edit or Play.
    for (const key of ['ArrowLeft', 'ArrowDown', 'h', 'H', 'l', 'L', 'Home', 'Enter']) assert.ok(!BRIDGE_WALL_KEYS.includes(key as (typeof BRIDGE_KEYS)[number]), key);
  });

  test('activity and drag-files are envelope only, frame to page only', () => {
    assert.notEqual(parseFrameMessage({ ...env, type: 'activity' }), null);
    assert.notEqual(parseFrameMessage({ ...env, type: 'drag-files' }), null);
    assert.equal(parsePageMessage({ ...env, type: 'activity' }), null);
    assert.equal(parsePageMessage({ ...env, type: 'drag-files' }), null);
    assert.equal(parseFrameMessage({ ...env, type: 'activity', dc: 2 }), null);
    assert.equal(parseFrameMessage({ ...env, type: 'drag-files', nonce: '' }), null);
  });

  test('swipe takes next or previous, frame to page only', () => {
    assert.notEqual(parseFrameMessage({ ...env, type: 'swipe', direction: 'next' }), null);
    assert.notEqual(parseFrameMessage({ ...env, type: 'swipe', direction: 'previous' }), null);
    for (const direction of ['left', 'Next', '', null, 1, undefined]) {
      assert.equal(parseFrameMessage({ ...env, type: 'swipe', direction }), null, String(direction));
    }
    assert.equal(parsePageMessage({ ...env, type: 'swipe', direction: 'next' }), null);
  });
});

// Phase 4 library and canvas AD-H1, AD-H3, AD-H4, J.1: the element target beside a probe, inspect and its
// report, and the style preview. Advisory messages: each validates here, bounded, in its own direction only.
describe('Phase 4: element target, inspect, preview-style', () => {
  const target = { steps: [{ tag: 'main', nth: 0, of: 1, children: 2 }, { tag: 'h1', nth: 2, of: 3, children: 5 }], id: null, className: 'hero big', textHead: 'Simple pricing' };
  const report = {
    target,
    computed: [['color', 'rgb(0, 0, 0)'], ['--brand', '#123']],
    rules: [{ selectorText: '.hero h1', declarations: 'color: black;', src: 'assets/site.css', matches: 3 }],
    ownStyle: 'margin: 0',
    layout: { parentDisplay: 'flex', position: 'static' },
    media: null,
  };

  test('edit-probe-result carries a target only beside a probe', () => {
    assert.notEqual(parseFrameMessage({ ...env, type: 'edit-probe-result', x: 1, y: 1, probe, target }), null);
    assert.equal(parseFrameMessage({ ...env, type: 'edit-probe-result', x: 1, y: 1, probe: null, target }), null);
    for (const bad of [
      { ...target, steps: Array.from({ length: 65 }, () => ({ tag: 'div', nth: 0, of: 1, children: 1 })) },
      { ...target, steps: [{ tag: 'div', nth: -1, of: 1, children: 1 }] },
      { ...target, steps: [{ tag: '', nth: 0 }] },
      // QA C5a #1: each step carries its parent's counts, and they agree with each other.
      { ...target, steps: [{ tag: 'div', nth: 0 }] },
      { ...target, steps: [{ tag: 'div', nth: 0, of: 0, children: 1 }] },
      { ...target, steps: [{ tag: 'div', nth: 1, of: 1, children: 1 }] },
      { ...target, steps: [{ tag: 'div', nth: 0, of: 2, children: 1 }] },
      { ...target, steps: [{ tag: 'div', nth: 0, of: 1, children: 5001 }] },
      { ...target, steps: [{ tag: 'div', nth: 0, of: 1.5, children: 2 }] },
      { ...target, id: '' },
      { ...target, className: 'x'.repeat(201) },
      { ...target, textHead: 'x'.repeat(81) },
      { ...target, textHead: undefined },
    ]) {
      assert.equal(parseFrameMessage({ ...env, type: 'edit-probe-result', x: 1, y: 1, probe, target: bad }), null, JSON.stringify(bad).slice(0, 80));
    }
  });

  test('inspect goes page to frame; inspect-result frame to page, with a report or null', () => {
    assert.notEqual(parsePageMessage({ ...env, type: 'inspect', x: 5, y: 6 }), null);
    assert.equal(parseFrameMessage({ ...env, type: 'inspect', x: 5, y: 6 }), null);
    assert.notEqual(parseFrameMessage({ ...env, type: 'inspect-result', x: 5, y: 6, report }), null);
    assert.notEqual(parseFrameMessage({ ...env, type: 'inspect-result', x: 5, y: 6, report: null }), null);
    assert.notEqual(parseFrameMessage({ ...env, type: 'inspect-result', x: 5, y: 6, report: { ...report, media: { tag: 'img', source: 'file', width: 640, height: 480 } } }), null);
    assert.equal(parsePageMessage({ ...env, type: 'inspect-result', x: 5, y: 6, report: null }), null);
  });

  test('a report out of shape or over a cap is dropped whole', () => {
    for (const bad of [
      { ...report, computed: [['Not A Prop', 'x']] },
      { ...report, computed: [['color']] },
      { ...report, computed: Array.from({ length: 65 }, () => ['color', 'red']) },
      { ...report, rules: Array.from({ length: 51 }, () => report.rules[0]) },
      { ...report, rules: [{ ...report.rules[0], matches: 1000 }] },
      { ...report, rules: [{ ...report.rules[0], src: '' }] },
      { ...report, ownStyle: 'x'.repeat(4001) },
      { ...report, layout: { parentDisplay: 'x'.repeat(41), position: 'static' } },
      { ...report, media: { tag: 'canvas', source: 'file', width: 1, height: 1 } },
      { ...report, media: { tag: 'img', source: 'ftp', width: 1, height: 1 } },
    ]) {
      assert.equal(parseFrameMessage({ ...env, type: 'inspect-result', x: 0, y: 0, report: bad }), null, JSON.stringify(bad).slice(0, 120));
    }
  });

  test('inspect-result over the whole-message byte cap is dropped even when every field is within its own cap', () => {
    // 50 rules of 2,000 characters each pass the field caps and add up to about 100 KB, over 64 KiB.
    const rules = Array.from({ length: 50 }, () => ({ selectorText: 'h1', declarations: 'x'.repeat(2_000), src: null, matches: 1 }));
    assert.equal(parseFrameMessage({ ...env, type: 'inspect-result', x: 0, y: 0, report: { ...report, rules } }), null);
    assert.notEqual(parseFrameMessage({ ...env, type: 'inspect-result', x: 0, y: 0, report: { ...report, rules: rules.slice(0, 20) } }), null);
  });

  test('preview-style sets plain declarations or clears; never both, never CSS text', () => {
    assert.notEqual(parsePageMessage({ ...env, type: 'preview-style', decls: [{ prop: 'color', value: 'red' }, { prop: '--gap', value: '12px' }] }), null);
    assert.notEqual(parsePageMessage({ ...env, type: 'preview-style', clear: true }), null);
    assert.equal(parseFrameMessage({ ...env, type: 'preview-style', clear: true }), null);
    for (const bad of [
      { clear: true, decls: [] },
      { clear: false },
      {},
      { decls: Array.from({ length: 51 }, () => ({ prop: 'color', value: 'red' })) },
      { decls: [{ prop: 'color; background', value: 'red' }] },
      { decls: [{ prop: 'Color', value: 'red' }] },
      { decls: [{ prop: 'color', value: 'red\n}' }] },
      { decls: [{ prop: 'color', value: 'red\u0085' }] },
      { decls: [{ prop: 'color', value: 'x'.repeat(2_001) }] },
    ]) {
      assert.equal(parsePageMessage({ ...env, type: 'preview-style', ...bad }), null, JSON.stringify(bad).slice(0, 80));
    }
  });
});

describe('Phase 4 Data: open-part (DATA AD-D18, §9; typed in T0-D)', () => {
  test('a part link is frame to page only, and carries a slug#part ref and nothing else of use', () => {
    assert.deepEqual(parseFrameMessage({ ...env, type: 'open-part', ref: 'sales#revenue' }), { ...env, type: 'open-part', ref: 'sales#revenue' });
    assert.equal(parsePageMessage({ ...env, type: 'open-part', ref: 'sales#revenue' }), null, 'never page to frame');
  });

  test('a ref that is not a slug#part is dropped, and so is a broken envelope', () => {
    for (const ref of [undefined, null, 3, '', 'sales', '#revenue', 'sales#', 'Sales#revenue', 'sales#Revenue', '../etc#revenue', 'sales/x#revenue', 'sales#revenue#x', 'sales#rev enue', `sales#${'a'.repeat(49)}`, `${'a'.repeat(64)}#revenue`]) {
      assert.equal(parseFrameMessage({ ...env, type: 'open-part', ref }), null, String(ref));
    }
    assert.equal(parseFrameMessage({ ...env, type: 'open-part', ref: 'sales#revenue', nonce: '' }), null);
    assert.equal(parseFrameMessage({ ...env, dc: 2, type: 'open-part', ref: 'sales#revenue' }), null);
  });
});
