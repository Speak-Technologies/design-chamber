// The check document's stylesheet (documentation/specs/phase-4-data-technical.md AD-D24 item 2): generated from the
// plan's metrics and the chrome tokens, with the card rules the window's stylesheet uses, so the two drawings cannot
// drift. The drift test reads the window's CSS files and holds every shared rule to the same declarations.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

import { DATA_CHECK_STAND_IN_TOKENS } from '../../../src/shared/data/chrome-tokens.ts';
import { chartPalette } from '../../../src/shared/data/scene/palette.ts';
import { DATA_VIEW_METRICS } from '../../../src/shared/data/view-plan.ts';
import { chromeCssVars, dataViewCss, dataViewCssVars, DATA_VIEW_SHARED_CSS, WINDOW_ONLY_DECLARATIONS } from '../../../src/shared/data/view-css.ts';

/** `selector -> declarations` of a stylesheet, one level of at-rules folded into the key; comments dropped. */
const rulesOf = (css: string): Map<string, string[]> => {
  const out = new Map<string, string[]>();
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let i = 0;
  const read = (prefix: string, end: number): void => {
    while (i < end) {
      const open = text.indexOf('{', i);
      if (open < 0 || open >= end) return;
      const head = text.slice(i, open).trim().replace(/\s+/g, ' ');
      if (head.startsWith('@')) {
        // Find the matching close of the at-rule, then read inside it.
        let depth = 1;
        let j = open + 1;
        while (j < text.length && depth > 0) {
          if (text[j] === '{') depth += 1;
          else if (text[j] === '}') depth -= 1;
          j += 1;
        }
        i = open + 1;
        read(`${head} `, j - 1);
        i = j;
        continue;
      }
      const close = text.indexOf('}', open);
      const body = text.slice(open + 1, close);
      const decls = body
        .split(';')
        .map((d) => d.trim().replace(/\s+/g, ' '))
        .filter(Boolean);
      const key = `${prefix}${head}`;
      out.set(key, [...(out.get(key) ?? []), ...decls]);
      i = close + 1;
    }
  };
  read('', text.length);
  return out;
};

const windowCss = (): Map<string, string[]> => {
  const root = new URL('../../../src/ui/', import.meta.url);
  return rulesOf(readFileSync(new URL('styles.css', root), 'utf8') + readFileSync(new URL('styles/data-view.css', root), 'utf8'));
};

describe('the shared rules', () => {
  test('every rule the document shares with the window has the window’s declarations (window-only ones aside)', () => {
    const window = windowCss();
    const shared = rulesOf(DATA_VIEW_SHARED_CSS);
    assert.ok(shared.size >= 30, `${shared.size} shared rules`);
    for (const [selector, decls] of shared) {
      const theirs = window.get(selector);
      assert.ok(theirs, `the window has ${selector}`);
      const kept = theirs.filter((d) => !WINDOW_ONLY_DECLARATIONS.includes(d.split(':')[0]?.trim() ?? ''));
      assert.deepEqual(decls, kept, selector);
    }
  });

  test('the card, its title row, body, states and chips are among them', () => {
    const shared = rulesOf(DATA_VIEW_SHARED_CSS);
    for (const selector of ['.dc-data-part', '.dc-data-part-head', '.dc-data-part-title', '.dc-data-part-asof', '@container (max-width: 340px) .dc-data-part-asof', '.dc-data-part-body', '.dc-data-part-message', '.dc-data-chip', '.dc-data-chips', '.dc-data-text[data-style=\'body\'] p', '.dc-skel']) {
      assert.ok(shared.has(selector), selector);
    }
  });
});

describe('the variables', () => {
  test('the metric variables are the plan’s metrics, the ones the window sets', () => {
    const vars = new Map(dataViewCssVars());
    assert.equal(vars.get('--dc-data-card-pad'), `${DATA_VIEW_METRICS.card.padding}px`);
    assert.equal(vars.get('--dc-data-title-h'), `${DATA_VIEW_METRICS.card.title}px`);
    assert.equal(vars.get('--dc-data-body-line'), `${DATA_VIEW_METRICS.text.body.line}px`);
    assert.equal(vars.get('--dc-data-spark-h'), `${DATA_VIEW_METRICS.number.sparkline}px`);
  });

  test('chrome variables are the host names the window reads, with parsed values only', () => {
    const tokens = DATA_CHECK_STAND_IN_TOKENS.light;
    const vars = new Map(chromeCssVars(tokens));
    assert.equal(vars.get('--oc-bg'), tokens.background);
    assert.equal(vars.get('--oc-elevated-fg'), tokens.elevatedForeground);
    assert.equal(vars.get('--oc-radius'), `${tokens.radius}px`);
    for (const [name, value] of vars) {
      assert.match(name, /^--oc-[a-z-]+$/);
      assert.match(value, /^(#[0-9a-f]{6,8}|\d+(\.\d+)?px)$/);
    }
  });

  test('a token that is not parsed hex is left out, never written into the stylesheet', () => {
    // A set built by hand, not by the parser: the stylesheet checks each value itself.
    const tokens = { ...DATA_CHECK_STAND_IN_TOKENS.dark, background: 'red; } body { background: url(x)', border: '#ABCDEF', radius: 400 };
    const vars = new Map(chromeCssVars(tokens));
    assert.equal(vars.has('--oc-bg'), false);
    assert.equal(vars.has('--oc-border'), false, 'upper case is not what the parser writes');
    assert.equal(vars.has('--oc-radius'), false, 'a radius out of range');
    assert.equal(vars.get('--oc-fg'), tokens.foreground, 'the good ones stay');
    assert.doesNotMatch(dataViewCss({ tokens, scheme: 'dark' }), /url\(|red;/);
  });

  test('the whole stylesheet: root size, scheme, no URL or import, deterministic', () => {
    const tokens = DATA_CHECK_STAND_IN_TOKENS.dark;
    const css = dataViewCss({ tokens, scheme: 'dark' });
    assert.equal(css, dataViewCss({ tokens, scheme: 'dark' }));
    assert.match(css, /html \{ font-size: 14px; color-scheme: dark; \}/);
    assert.doesNotMatch(css, /url\(|@import|expression\(|<\/style/i);
    assert.ok(css.includes(DATA_VIEW_SHARED_CSS));
    assert.ok(chartPalette({ system: null, host: null, scheme: 'dark' }), 'palette module loads');
  });
});
