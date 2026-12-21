// The window's SVG writer (src/ui/data/render/scene-dom.ts) may only write what its allowlist names. Scene text is
// the agent's data, so the list itself must hold no attribute that runs script, loads a URL or carries CSS (review
// nit). DOM-free: it reads the frozen list, it never draws.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { SVG_ELEMENTS } from '../../../src/ui/data/render/scene-dom.ts';

test('the SVG allowlist has no event handler, link, style or source attribute, and no element that loads or runs', () => {
  const banned = (attr: string): boolean => /^on/i.test(attr) || /^(xlink:)?href$/i.test(attr) || /^(style|src|srcset)$/i.test(attr) || /:/.test(attr);
  for (const [element, attrs] of Object.entries(SVG_ELEMENTS)) {
    assert.ok(Object.isFrozen(attrs), `${element}'s list is frozen`);
    for (const attr of attrs) assert.ok(!banned(attr), `${element} allows ${attr}`);
  }
  assert.ok(Object.isFrozen(SVG_ELEMENTS));
  for (const element of ['script', 'foreignObject', 'image', 'use', 'a', 'style', 'iframe', 'animate', 'set', 'feImage']) {
    assert.ok(!Object.hasOwn(SVG_ELEMENTS, element), `${element} is not written`);
  }
});
