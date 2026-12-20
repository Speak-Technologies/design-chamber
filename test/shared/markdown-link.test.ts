// The shared link rule: `markdownLinkUrl` as the systems page has always had it (moved, same
// answers) and `noteLinkUrl`, the stricter http or https only rule for note text on the wall.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { markdownLinkUrl as fromSystems } from '../../src/service/systems/markdown-html.ts';
import { markdownLinkUrl, NOTE_LINK_URL_MAX, noteLinkUrl } from '../../src/shared/markdown-link.ts';

const HOSTILE = [
  'javascript:alert(1)',
  'JaVaScRiPt:alert(1)',
  ' javascript:alert(1)',
  'java\tscript:alert(1)',
  'java\nscript:alert(1)',
  'jav&#x61;script:alert(1)',
  '\u0001javascript:alert(1)',
  'data:text/html,<script>alert(1)</script>',
  'data:image/svg+xml;base64,AAAA',
  'file:///etc/passwd',
  'vbscript:msgbox(1)',
  'blob:https://example.com/x',
  'ftp://example.com/x',
  'about:blank',
  '//evil.example/x',
  '\\\\evil.example\\x',
  'https://user:pass@example.com/',
  'https://',
  'http:///nohost',
  'mailto:a@b.co',
  'notes/readme.md',
  '#frag',
  '',
  '   ',
  'https://exa mple.com',
  `https://example.com/${'a'.repeat(NOTE_LINK_URL_MAX)}`,
];

test('the old import path still answers the same', () => {
  assert.equal(fromSystems, markdownLinkUrl);
  assert.equal(markdownLinkUrl('  https://example.com  '), 'https://example.com');
  assert.equal(markdownLinkUrl('mailto:x@y.z'), 'mailto:x@y.z');
  assert.equal(markdownLinkUrl('notes/x.md'), 'notes/x.md');
  assert.equal(markdownLinkUrl('javascript:alert(1)'), null);
});

test('noteLinkUrl keeps http and https addresses with a host', () => {
  assert.equal(noteLinkUrl('https://example.com'), 'https://example.com');
  assert.equal(noteLinkUrl('  http://example.com/a?b=1#c '), 'http://example.com/a?b=1#c');
  assert.equal(noteLinkUrl('HTTPS://EXAMPLE.COM'), 'HTTPS://EXAMPLE.COM');
  assert.equal(noteLinkUrl('http://localhost:3000/x'), 'http://localhost:3000/x');
});

test('noteLinkUrl refuses every other scheme, relative form, login part, control character and long address', () => {
  for (const url of HOSTILE) assert.equal(noteLinkUrl(url), null, JSON.stringify(url));
});

test('fuzz: whatever noteLinkUrl keeps starts with http or https, has no control or space, and parses as that', () => {
  let seed = 7;
  const rand = (n: number): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % n;
  };
  const pieces = ['http', 'https', 'javascript', 'data', 'file', ':', '//', '/', '.', 'a', 'b.co', '@', '\\', ' ', '\t', '\u0000', '%0a', '&#', 'x', '?', '#', '​', '‮'];
  for (let run = 0; run < 3000; run += 1) {
    let url = '';
    for (let n = rand(8) + 1; n > 0; n -= 1) url += pieces[rand(pieces.length)];
    const kept = noteLinkUrl(url);
    if (kept === null) continue;
    assert.match(kept, /^https?:\/\/[^\s\u0000-\u001f\u007f-\u009f]+$/i, JSON.stringify(url));
    assert.ok(['http:', 'https:'].includes(new URL(kept).protocol), JSON.stringify(url));
  }
});

test('a long hostile address is refused fast', () => {
  const started = Date.now();
  assert.equal(noteLinkUrl(`https://example.com/${'%'.repeat(100_000)}`), null);
  assert.equal(noteLinkUrl('a'.repeat(100_000)), null);
  assert.ok(Date.now() - started < 200);
});
