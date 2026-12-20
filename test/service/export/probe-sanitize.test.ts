// WP-A2a: the export probe's answer is untrusted (AD-7): it is shaped, capped and clamped.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { EXPORT_PROBE_ANCHORS_MAX, EXPORT_PROBE_COPY_CHARS_MAX, EXPORT_PROBE_LINKS_MAX } from '../../../src/shared/limits.ts';
import { clampRect, EXPORT_LINK_URL_MAX, sanitizeExportProbe, webTarget } from '../../../src/service/export/probe-sanitize.ts';

const known = { files: new Set(['screens/cart.html', 'screens/pay.html']), width: 400, height: 800, anchorIds: new Set(['c_1', 'c_2']) };
const rect = { x: 10, y: 10, width: 50, height: 20 };

test('anything that is not the probe shape reads as empty', () => {
  for (const raw of [null, 7, 'x', [], { links: 'no', copy: {}, anchors: 3, docHeight: -1 }]) {
    assert.deepEqual(sanitizeExportProbe(raw, known), { docHeight: null, links: [], copy: [], anchors: [] });
  }
});

test('rects are clamped to the picture and empty ones dropped', () => {
  assert.deepEqual(clampRect({ x: -20, y: 790, width: 100, height: 50 }, 400, 800), { x: 0, y: 790, width: 80, height: 10 });
  assert.equal(clampRect({ x: 500, y: 0, width: 10, height: 10 }, 400, 800), null);
  assert.equal(clampRect({ x: 0, y: 0, width: Number.NaN, height: 10 }, 400, 800), null);
  assert.equal(clampRect({ x: 0, y: 0, width: -5, height: 10 }, 400, 800), null);
  assert.equal(clampRect('0,0,1,1', 400, 800), null);
});

test('only http and https web links without credentials survive', () => {
  assert.equal(webTarget('https://example.com/a?b'), 'https://example.com/a?b');
  assert.equal(webTarget('javascript:alert(1)'), null);
  assert.equal(webTarget('file:///etc/passwd'), null);
  assert.equal(webTarget('data:text/html,hi'), null);
  assert.equal(webTarget('https://user:pw@example.com/'), null);
  assert.equal(webTarget(`https://example.com/${'a'.repeat(EXPORT_LINK_URL_MAX)}`), null);
});

test('screen links must name a screen in this export; forged ones go', () => {
  const probe = sanitizeExportProbe(
    {
      docHeight: 1200,
      links: [
        { rect, kind: 'screen', target: 'screens/cart.html' },
        { rect, kind: 'screen', target: '../../secret.html' },
        { rect, kind: 'screen', target: 'screens/other.html' },
        { rect, kind: 'web', target: 'https://example.com' },
        { rect, kind: 'web', target: 'javascript:void 0' },
        { rect, kind: 'file', target: 'x' },
      ],
    },
    known,
  );
  assert.equal(probe.docHeight, 1200);
  assert.deepEqual(probe.links.map((link) => `${link.kind}:${link.target}`), ['screen:screens/cart.html', 'web:https://example.com/']);
});

test('links, copy and anchors are capped; anchors only for ids asked about, once each', () => {
  const many = Array.from({ length: EXPORT_PROBE_LINKS_MAX + 50 }, () => ({ rect, kind: 'web', target: 'https://example.com' }));
  assert.equal(sanitizeExportProbe({ links: many }, known).links.length, EXPORT_PROBE_LINKS_MAX);
  const copy = sanitizeExportProbe({ copy: ['a\u0000b‮  c', 'x'.repeat(EXPORT_PROBE_COPY_CHARS_MAX * 2), 'never'] }, known).copy;
  assert.equal(copy[0], 'a b c');
  assert.ok(copy.join('').length <= EXPORT_PROBE_COPY_CHARS_MAX);
  const anchors = sanitizeExportProbe({ anchors: [{ id: 'c_1', rect }, { id: 'c_1', rect }, { id: 'c_9', rect }, { id: 'c_2', rect: { x: 900, y: 0, width: 1, height: 1 } }] }, known).anchors;
  assert.deepEqual(anchors.map((anchor) => anchor.id), ['c_1']);
  const lots = Array.from({ length: EXPORT_PROBE_ANCHORS_MAX + 5 }, (_, i) => ({ id: `a${i}`, rect }));
  assert.equal(sanitizeExportProbe({ anchors: lots }, { ...known, anchorIds: new Set(lots.map((one) => one.id)) }).anchors.length, EXPORT_PROBE_ANCHORS_MAX);
});
