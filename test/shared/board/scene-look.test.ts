// The whiteboard's look (src/shared/board/scene/look.ts; documentation/specs/phase-4-whiteboard-technical.md AD-2,
// AD-26): every pair of fill and text ink the look produces passes WCAG 4.5:1 in the light and the dark rendering
// (so `board-contrast` only fires on custom colours), the colour names are the documented lists, every role answers
// a `#rrggbb` the SVG backend accepts, and roles fall back sensibly.
// Mutations that must turn it red: lighten one dark sticky fill, darken one light section tint, change one name.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import { contrastRatio, parseCssColor, type Rgba } from '../../../src/shared/color.ts';
import { isBoardColor } from '../../../src/shared/board/parse.ts';
import type { PaintRole } from '../../../src/shared/board/scene/build.ts';
import {
  BLOCK_COLOURS,
  BOARD_COLOURS,
  BOARD_PALETTES,
  DEFAULT_COLOURS,
  INK_COLOURS,
  darkLook,
  hexContrast,
  lightLook,
  lookFor,
  type BoardScheme,
} from '../../../src/shared/board/scene/look.ts';

const MIN = 4.5;
const SCHEMES: readonly BoardScheme[] = ['light', 'dark'];
const looks = { light: lightLook, dark: darkLook } as const;
const HEX = /^#[0-9a-f]{6}$/;
/** `white` is for dark fills: the one ink that is allowed to fail on the light board (documented in look.ts). */
const TEXT_INKS = INK_COLOURS.filter((name) => name !== 'white');

type Pair = { scheme: BoardScheme; what: string; ratio: number };
const pairs: Pair[] = [];
const rgba = (hex: string): Rgba => {
  const parsed = parseCssColor(hex);
  assert.notEqual(parsed, null, hex);
  return parsed as Rgba;
};
/** The ratio by the shared maths directly (a chain, as the check uses), so this test does not lean on `hexContrast`. */
const ratio = (fg: string, ...bg: string[]): number => contrastRatio(rgba(fg), bg.map(rgba));
const record = (scheme: BoardScheme, what: string, fg: string, ...bg: string[]): void => {
  const r = ratio(fg, ...bg);
  pairs.push({ scheme, what, ratio: r });
  assert.ok(r >= MIN, `${scheme}: ${what} is ${r.toFixed(2)}:1 (${fg} on ${bg.join(' on ')}), needs ${MIN}`);
};

describe('the colour names', () => {
  test('block and ink names are the documented palettes, in order', () => {
    assert.deepEqual([...BLOCK_COLOURS], ['yellow', 'orange', 'pink', 'green', 'blue', 'purple', 'gray', 'white']);
    assert.deepEqual([...INK_COLOURS], ['ink', 'terracotta', 'blue', 'green', 'purple', 'white']);
    assert.deepEqual(BOARD_COLOURS, { block: BLOCK_COLOURS, ink: INK_COLOURS });
  });

  test('the agent guide lists the same names (rules/reference/whiteboard.md)', () => {
    const guide = readFileSync(new URL('../../../rules/reference/whiteboard.md', import.meta.url), 'utf8').replace(/\s+/g, ' ');
    const listed = (label: string): string[] => {
      const match = new RegExp(`${label}:? ([a-z, ]+)\\.`).exec(guide);
      assert.ok(match, label);
      return (match[1] ?? '').split(',').map((name) => name.trim()).filter((name) => name !== '');
    };
    assert.deepEqual(listed('Stickies, shapes, sections'), [...BLOCK_COLOURS]);
    assert.deepEqual(listed('lines'), [...INK_COLOURS]);
  });

  test('both renderings define exactly the names, and the parser accepts each as a colour', () => {
    for (const scheme of SCHEMES) {
      assert.deepEqual(Object.keys(BOARD_PALETTES[scheme].block), [...BLOCK_COLOURS], scheme);
      assert.deepEqual(Object.keys(BOARD_PALETTES[scheme].ink), [...INK_COLOURS], scheme);
    }
    for (const name of [...BLOCK_COLOURS, ...INK_COLOURS]) assert.ok(isBoardColor(name), name);
  });

  test('the defaults are palette names', () => {
    assert.ok((BLOCK_COLOURS as readonly string[]).includes(DEFAULT_COLOURS.sticky));
    assert.ok((BLOCK_COLOURS as readonly string[]).includes(DEFAULT_COLOURS.shape));
    assert.ok((BLOCK_COLOURS as readonly string[]).includes(DEFAULT_COLOURS.section));
    assert.ok((BLOCK_COLOURS as readonly string[]).includes(DEFAULT_COLOURS.dot));
    assert.ok((INK_COLOURS as readonly string[]).includes(DEFAULT_COLOURS.ink));
  });
});

describe('contrast, every shipped pair, both renderings', () => {
  for (const scheme of SCHEMES) {
    const look = looks[scheme];

    test(`${scheme}: sticky, shape and dot fills against the ink that reads on them`, () => {
      for (const name of BLOCK_COLOURS) {
        for (const role of ['sticky', 'shape', 'dot'] as const) {
          const fill = look.paint(name, role);
          record(scheme, `${role} ${name} text`, look.inkOn(fill), fill);
          // On a section too (the check's chain is fill, section, board): the fill is opaque, so the first layer wins.
          record(scheme, `${role} ${name} text on a section`, look.inkOn(fill), fill, look.paint('gray', 'section'), look.background);
        }
      }
      for (const role of ['sticky', 'shape', 'dot'] as const) {
        const fill = look.paint(undefined, role);
        record(scheme, `${role} default text`, look.inkOn(fill), fill);
      }
    });

    test(`${scheme}: text inks on the board and on every section tint`, () => {
      for (const ink of TEXT_INKS) {
        const fg = look.paint(ink, 'text');
        record(scheme, `${ink} text on the board`, fg, look.background);
        for (const tint of BLOCK_COLOURS) record(scheme, `${ink} text on a ${tint} section`, fg, look.paint(tint, 'section'), look.background);
      }
      record(scheme, 'default text on the board', look.paint(undefined, 'text'), look.background);
    });

    test(`${scheme}: section titles on their tint, connector and line inks on the board`, () => {
      for (const tint of [...BLOCK_COLOURS, undefined]) {
        record(scheme, `section title on ${tint ?? 'default'} tint`, look.paint(tint, 'section-title'), look.paint(tint, 'section'), look.background);
      }
      for (const ink of TEXT_INKS) {
        record(scheme, `${ink} connector label`, look.paint(ink, 'text'), look.background);
        record(scheme, `${ink} line`, look.paint(ink, 'line'), look.background);
      }
    });

    test(`${scheme}: links read on the board and on every sticky and shape fill`, () => {
      record(scheme, 'link on the board', look.link, look.background);
      for (const name of BLOCK_COLOURS) {
        record(scheme, `link on ${name} sticky`, look.link, look.paint(name, 'sticky'));
        for (const tint of [name]) record(scheme, `link on ${tint} section`, look.link, look.paint(tint, 'section'), look.background);
      }
    });

    test(`${scheme}: the placeholder label reads on its fill`, () => {
      record(scheme, 'placeholder label', look.placeholder.ink, look.placeholder.fill);
    });
  }

  test('white ink reads on every dark block fill (it is made for them)', () => {
    for (const name of BLOCK_COLOURS) record('dark', `white ink on dark ${name}`, darkLook.paint('white', 'text'), darkLook.paint(name, 'sticky'));
  });

  test('inkOn reads on any custom fill: a sweep of the colour cube never drops below the minimum', () => {
    const steps = [0, 51, 102, 153, 204, 255];
    const hex = (n: number): string => n.toString(16).padStart(2, '0');
    for (const scheme of SCHEMES) {
      let lowest = Infinity;
      for (const r of steps) for (const g of steps) for (const b of steps) {
        const fill = `#${hex(r)}${hex(g)}${hex(b)}`;
        lowest = Math.min(lowest, ratio(looks[scheme].inkOn(fill), fill));
      }
      assert.ok(lowest >= MIN, `${scheme}: lowest ${lowest.toFixed(2)}`);
    }
  });

  test('the lowest ratio per scheme is reported', (t) => {
    for (const scheme of SCHEMES) {
      const mine = pairs.filter((p) => p.scheme === scheme);
      assert.ok(mine.length > 50, `${scheme}: only ${mine.length} pairs were checked`);
      const lowest = mine.reduce((a, b) => (b.ratio < a.ratio ? b : a));
      t.diagnostic(`${scheme}: ${mine.length} pairs, lowest ${lowest.ratio.toFixed(2)}:1 (${lowest.what})`);
    }
  });

  test('hexContrast agrees with the shared maths', () => {
    assert.equal(Math.round(hexContrast('#000000', '#ffffff')), 21);
    assert.equal(hexContrast('#ffffff', '#ffffff'), 1);
    assert.equal(hexContrast('red', '#ffffff'), 1);
    assert.ok(Math.abs(hexContrast('#a8481a', '#fbfaf7') - ratio('#a8481a', '#fbfaf7')) < 1e-9);
  });
});

describe('roles', () => {
  const ROLES: readonly PaintRole[] = ['sticky', 'shape', 'section', 'section-line', 'section-title', 'text', 'line', 'connector', 'stroke', 'dot'];

  test('every role answers #rrggbb for every name, a custom colour, a token, a stranger and nothing', () => {
    for (const scheme of SCHEMES) {
      for (const role of ROLES) {
        for (const colour of [...BLOCK_COLOURS, ...INK_COLOURS, '#12AbCd', 'token:--brand', 'chartreuse', 'red;background:url(x)', '', undefined]) {
          assert.match(looks[scheme].paint(colour, role), HEX, `${scheme} ${role} ${String(colour)}`);
        }
      }
    }
  });

  test('a name from the wrong palette, a token and a stranger draw the role default', () => {
    for (const scheme of SCHEMES) {
      const look = looks[scheme];
      assert.equal(look.paint('terracotta', 'sticky'), look.paint(undefined, 'sticky'));
      assert.equal(look.paint('chartreuse', 'shape'), look.paint(undefined, 'shape'));
      assert.equal(look.paint('token:--brand', 'section'), look.paint(undefined, 'section'));
      assert.equal(look.paint('yellow', 'text'), look.paint('ink', 'text'));
      assert.equal(look.paint(undefined, 'text'), BOARD_PALETTES[scheme].ink.ink);
      assert.equal(look.paint(undefined, 'sticky'), BOARD_PALETTES[scheme].block.yellow.fill);
    }
  });

  test('a custom colour is used as written, and a section tint mixes it into the board', () => {
    const look = lightLook;
    assert.equal(look.paint('#FF8800', 'sticky'), '#ff8800');
    assert.equal(look.paint('#ff8800', 'text'), '#ff8800');
    const tint = look.paint('#ff0000', 'section');
    assert.notEqual(tint, '#ff0000');
    assert.ok(ratio(look.paint('#ff0000', 'section-title'), tint, look.background) >= MIN);
    assert.ok(ratio(look.paint('#00ff00', 'section-title'), look.paint('#00ff00', 'section'), look.background) >= MIN);
  });

  test('lines and connectors take an ink name, else a block colour edge, else the default ink', () => {
    for (const scheme of SCHEMES) {
      const look = looks[scheme];
      assert.equal(look.paint('blue', 'connector'), BOARD_PALETTES[scheme].ink.blue);
      assert.equal(look.paint('yellow', 'line'), BOARD_PALETTES[scheme].block.yellow.edge);
      assert.equal(look.paint('yellow', 'stroke'), BOARD_PALETTES[scheme].block.yellow.edge);
      assert.equal(look.paint(undefined, 'line'), BOARD_PALETTES[scheme].ink.ink);
    }
  });

  test('the light and dark renderings differ and name their scheme', () => {
    assert.equal(lightLook.theme, 'light');
    assert.equal(darkLook.theme, 'dark');
    assert.notEqual(lightLook.background, darkLook.background);
    for (const name of BLOCK_COLOURS) assert.notEqual(lightLook.paint(name, 'sticky'), darkLook.paint(name, 'sticky'), name);
    assert.ok(ratio(darkLook.paint('ink', 'text'), darkLook.background) > 10);
    assert.ok(ratio(lightLook.paint('ink', 'text'), lightLook.background) > 10);
  });
});

describe('sizes, lines and the hand variant', () => {
  test('named sizes grow, a number is used as is, defaults are the medium size', () => {
    for (const kind of ['sticky', 'text', 'shape'] as const) {
      const sizes = (['s', 'm', 'l', 'xl', 'xxl'] as const).map((size) => lightLook.textSize(size, kind));
      assert.deepEqual([...sizes].sort((a, b) => a - b), sizes, kind);
      assert.equal(new Set(sizes).size, 5, kind);
      assert.equal(lightLook.textSize(undefined, kind), lightLook.textSize('m', kind), kind);
    }
    assert.equal(lightLook.textSize(33, 'text'), 33);
    assert.equal(lightLook.textSize('nonsense' as never, 'sticky'), lightLook.textSize('m', 'sticky'));
    for (const kind of ['section', 'connector', 'label'] as const) assert.ok(lightLook.textSize('xxl', kind) >= 10, kind);
    assert.ok(lightLook.stickyMinSize >= 10, 'a sticky never shrinks below the tiny-text threshold');
  });

  test('line widths and dashes', () => {
    assert.ok(lightLook.lineWidth(1) < lightLook.lineWidth(2) && lightLook.lineWidth(2) < lightLook.lineWidth(4));
    assert.equal(lightLook.lineWidth(undefined), lightLook.lineWidth(2));
    assert.equal(lightLook.dash('solid', 2), undefined);
    assert.equal(lightLook.dash(undefined, 2), undefined);
    assert.deepEqual(lightLook.dash('dashed', 2), [8, 6]);
    const dotted = lightLook.dash('dotted', 2);
    assert.ok(dotted !== undefined && dotted.every((n) => Number.isFinite(n) && n >= 0));
  });

  test('radii and padding are finite and positive', () => {
    for (const value of [...Object.values(lightLook.radius), ...Object.values(lightLook.padding)]) assert.ok(Number.isFinite(value) && value > 0);
  });

  test('the hand variant changes the sticky font only', () => {
    for (const scheme of SCHEMES) {
      const plain = lookFor(scheme);
      const hand = lookFor(scheme, { hand: true });
      assert.equal(plain.stickyFont, 'sans');
      assert.equal(hand.stickyFont, 'hand');
      assert.deepEqual({ ...hand, stickyFont: 'sans', paint: null, inkOn: null, textSize: null, lineWidth: null, dash: null }, { ...plain, paint: null, inkOn: null, textSize: null, lineWidth: null, dash: null });
      assert.equal(hand.paint('yellow', 'sticky'), plain.paint('yellow', 'sticky'));
    }
  });
});
