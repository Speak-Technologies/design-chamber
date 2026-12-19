// WP-I (phase-3-technical AD-13, A6): the bundle's pure parts. interactions.md lists every link and
// `data-dc-goto` with the element's text, the tweaks, then the agent's notes; copy.md marks strings
// shown at only some sizes; the token map matches by normalised light value, first three matches.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { copyMd, mergeCopy } from '../../../src/service/handoff/copy-md.ts';
import { interactionsMd, screenLinks } from '../../../src/service/handoff/interactions-md.ts';
import { bundleRelOf } from '../../../src/service/handoff/build.ts';
import { matchTokens } from '../../../src/service/handoff/token-map.ts';
import type { SystemToken } from '../../../src/shared/types.ts';

const titles: Record<string, string> = { 'screens/cart.html': 'Cart', 'screens/shipping.html': 'Shipping' };
const titleOfFile = (file: string): string | null => titles[file] ?? null;

test('interactions: every link and goto, with the element text, in document order', () => {
  const html = `<!doctype html><body>
    <a href="shipping.html">Continue <b>now</b></a>
    <button data-dc-goto="cart" aria-label="Back to cart"></button>
    <a href="https://example.com/help">Help</a>
    <a href="#top">Top</a>
    <a href="javascript:alert(1)">Bad</a>
    <a href="gone.html">Old</a>
    <script>document.write('<a href="shipping.html">Hidden</a>')</script>
  </body>`;
  const links = screenLinks({ title: 'Cart', file: 'screens/cart.html', html }, titleOfFile);
  assert.deepEqual(links, [
    { label: 'Continue now', target: { kind: 'screen', title: 'Shipping' } },
    { label: 'Back to cart', target: { kind: 'screen', title: 'Cart' } },
    { label: 'Help', target: { kind: 'web', url: 'https://example.com/help' } },
    { label: 'Old', target: { kind: 'missing', file: 'screens/gone.html' } },
  ]);
  const md = interactionsMd({
    screens: [{ title: 'Cart', links }],
    tweaks: [{ var: '--radius', label: 'Corners', kind: 'number', min: 0, max: 24, step: 1, unit: 'px' }],
    notes: 'Validation: the email field\n# shows an error on blur',
  });
  assert.match(md, /^- On Cart, "Continue now" goes to Shipping\.$/m);
  assert.match(md, /^- On Cart, "Back to cart" goes to Cart\.$/m);
  assert.match(md, /^- On Cart, "Help" opens https:\/\/example\.com\/help\.$/m);
  assert.match(md, /^- On Cart, "Old" goes to screens\/gone\.html, which isn't in this handoff\.$/m);
  assert.match(md, /^- Corners sets `--radius` \(from 0px to 24px\)\.$/m);
  assert.match(md, /^## Notes from the design agent$/m);
  assert.match(md, /^> \\# shows an error on blur$/m, 'the notes never add headings');
  assert.match(interactionsMd({ screens: [], tweaks: [], notes: null }), /No links between screens were found\./);
});

test('copy: strings at every size once, the others marked with their sizes', () => {
  const merged = mergeCopy([
    { label: 'Laptop', copy: ['Cart', 'Free shipping over $50', 'Pay'] },
    { label: 'Phone', copy: ['Cart', 'Pay', 'Menu'] },
  ]);
  assert.deepEqual(merged, [
    { text: 'Cart', only: null },
    { text: 'Free shipping over $50', only: ['Laptop'] },
    { text: 'Pay', only: null },
    { text: 'Menu', only: ['Phone'] },
  ]);
  const md = copyMd([{ title: 'Cart', sizes: [{ label: 'Laptop', copy: ['Hi\n# there', 'key ghp_0123456789abcdefghijklmnopqrstuvwxyzAB'] }, { label: 'Phone', copy: [] }] }]);
  assert.match(md, /^## "Cart"$/m);
  assert.match(md, /^- "Hi # there" \(Laptop only\)$/m);
  assert.match(md, /^- "key \[removed\]" \(Laptop only\)$/m);
});

test('token map: exact normalised light value, first three matches, unmatched named', () => {
  const token = (name: string, light: string | null): SystemToken => ({ name, light: light === null ? null : { text: light }, dark: null }) as unknown as SystemToken;
  const map = matchTokens(
    [token('--brand', '#FF0000'), token('--space', '8px'), token('--new', '#123456'), token('--dark-only', null)],
    [
      { name: '--color-primary', light: '#ff0000', file: 'src/tokens.css' },
      { name: '--red', light: ' #ff0000 ', file: 'src/a.css' },
      { name: '--danger', light: '#ff0000', file: 'src/b.css' },
      { name: '--alert', light: '#ff0000', file: 'src/c.css' },
      { name: '--gap', light: '8px', file: 'src/tokens.css' },
    ],
  );
  assert.equal(map.found, true);
  assert.deepEqual(map.rows.map((row) => [row.token, row.matches.map((match) => match.name)]), [
    ['--brand', ['--color-primary', '--red', '--danger']],
    ['--space', ['--gap']],
  ]);
  assert.deepEqual(map.unmatched, ['--new']);
  assert.deepEqual(matchTokens([token('--brand', '#f00')], []), { rows: [], unmatched: [], found: false, more: 0 });
});

test('design files land under source/ (HTML, CSS) or assets/ (everything else), one assets/ prefix', () => {
  assert.equal(bundleRelOf('screens/cart.html'), 'source/screens/cart.html');
  assert.equal(bundleRelOf('tokens.css'), 'source/tokens.css');
  assert.equal(bundleRelOf('assets/logo.png'), 'assets/logo.png');
  assert.equal(bundleRelOf('img/hero.jpg'), 'assets/img/hero.jpg');
  assert.equal(bundleRelOf('system/fonts/a.woff2'), 'assets/system/fonts/a.woff2');
});
