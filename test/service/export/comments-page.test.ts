// The review PDF's comment list pages (src/service/export/comments-page.ts, phase-3-technical.md AD-5,
// B14-2, §17): open and sent comments numbered as their markers are, untrusted text escaped and
// cleaned, a document with no script and a CSP, and long lists split over pages without losing one.
//
// Mutations proved red while writing (each changed, the named test failed, changed back):
// - the body written without escapeHtml → "comment text cannot become markup"
// - resolved comments kept by commentsForArtboard → "the comments an artboard lists"
// - pagination that drops the item that overflows → "a long list is split"

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cleanBody, commentDate, commentsForArtboard, commentsPageHtml, COMMENTS_PAGE_WIDTH } from '../../../src/service/export/comments-page.ts';
import type { CommentsPageItem } from '../../../src/service/export/contracts.ts';
import { COMMENT_BODY_MAX } from '../../../src/shared/limits.ts';
import type { Comment } from '../../../src/shared/types.ts';

const comment = (id: string, extra: Partial<Comment> = {}): Comment => ({
  id,
  screen: 'cart',
  viewport: 'phone',
  anchor: { selector: 'button', text: 'Continue', html: '<button>', rect: { x: 10, y: 20, w: 100, h: 40 }, point: { x: 0.5, y: 0.5 } },
  body: `Comment ${id}`,
  status: 'open',
  created: '2026-12-19T10:00:00.000Z',
  sentAt: null,
  sentVersion: null,
  ...extra,
});

const item = (number: number, body: string, extra: Partial<CommentsPageItem> = {}): CommentsPageItem => ({ number, status: 'open', created: '2026-12-19T10:00:00.000Z', body, ...extra });

const listedNumbers = (html: string): number[] => [...html.matchAll(/<span class="n">(\d+)<\/span>/g)].map((match) => Number(match[1]));

test('the comments an artboard lists: open and sent on that screen and size, oldest first, numbered from 1', () => {
  const all = [
    comment('c3', { created: '2026-12-19T12:00:00.000Z', status: 'sent', sentAt: '2026-12-19T13:00:00.000Z', sentVersion: 4 }),
    comment('c1', { created: '2026-12-18T09:00:00.000Z' }),
    comment('c2', { created: '2026-12-19T12:00:00.000Z' }),
    comment('gone', { status: 'resolved' }),
    comment('other-size', { viewport: 'laptop' }),
    comment('other-screen', { screen: 'pay' }),
    comment('page', { screen: null }),
  ];
  const listed = commentsForArtboard(all, 'cart', 'phone');
  assert.deepEqual(listed.map(({ comment: each }) => each.id), ['c1', 'c2', 'c3'], 'ties broken by id');
  assert.deepEqual(listed.map(({ item: each }) => [each.number, each.status]), [[1, 'open'], [2, 'open'], [3, 'sent']]);
  assert.deepEqual(commentsForArtboard(all, null, 'phone').map(({ item: each }) => each.number), [1]);
  assert.deepEqual(commentsForArtboard(all, 'cart', 'tablet'), []);
});

test('one page lists number, status, date and text under the screen and size', () => {
  const pages = commentsPageHtml({ screenTitle: 'Cart', viewportLabel: 'Phone 390×844', items: [item(1, 'Make it blue.'), item(2, 'Line one\nLine two', { status: 'sent' })] }, COMMENTS_PAGE_WIDTH);
  assert.equal(pages.length, 1);
  const html = pages[0] ?? '';
  assert.ok(html.includes('<h1>Comments on Cart, Phone 390×844</h1>'));
  assert.ok(html.includes('2 comments. Numbers match the markers on the screen before.'));
  assert.deepEqual(listedNumbers(html), [1, 2]);
  assert.ok(html.includes('<p class="meta">Open · 19 Dec 2026</p><p class="body">Make it blue.</p>'));
  assert.ok(html.includes('<p class="meta">Sent · 19 Dec 2026</p><p class="body">Line one\nLine two</p>'), 'line breaks are kept for pre-wrap');
  assert.ok(html.includes(`content="default-src 'none'; style-src 'unsafe-inline'"`));
  assert.doesNotMatch(html, /<script|https?:\/\/|src=/i);
  assert.deepEqual(commentsPageHtml({ screenTitle: 'Cart', viewportLabel: 'Phone', items: [] }, 816), [], 'no comments, no page');
});

test('comment text cannot become markup, and controls and bidi marks are removed', () => {
  const hostile = '</p></li></ol><script>fetch("http://x")</script><img src=x onerror=alert(1)> ‮txt.exe\u0007 & \'quoted\'';
  const [html = ''] = commentsPageHtml({ screenTitle: '<b>Cart</b>⁦', viewportLabel: '"Phone"', items: [item(1, hostile)] }, 816);
  assert.doesNotMatch(html, /<script|<img|<b>/i);
  assert.ok(html.includes('&lt;/p&gt;&lt;/li&gt;&lt;/ol&gt;&lt;script&gt;fetch(&quot;http://x&quot;)&lt;/script&gt;&lt;img src=x onerror=alert(1)&gt; txt.exe &amp; &#39;quoted&#39;'));
  assert.ok(html.includes('<h1>Comments on &lt;b&gt;Cart&lt;/b&gt;, &quot;Phone&quot;</h1>'));
  assert.ok(!/[‮⁦\u0007]/.test(html));
  // Only our own tags are in the document.
  const tags = new Set([...html.matchAll(/<\/?([a-z0-9]+)/gi)].map((match) => (match[1] ?? '').toLowerCase()));
  assert.deepEqual([...tags].sort(), ['body', 'div', 'h1', 'head', 'header', 'html', 'li', 'meta', 'ol', 'p', 'span', 'style', 'title']);
});

test('a long list is split over pages in number order, none lost, and a huge comment gets a page of its own', () => {
  const items = Array.from({ length: 60 }, (_, index) => item(index + 1, `Comment ${index + 1}. ${'words '.repeat(20 + (index % 7) * 15)}`));
  items.splice(30, 0, item(999, 'x'.repeat(COMMENT_BODY_MAX + 500)));
  const pages = commentsPageHtml({ screenTitle: 'Cart', viewportLabel: 'Phone', items }, 816);
  assert.ok(pages.length > 3, `${pages.length} pages`);
  const numbers = pages.flatMap(listedNumbers);
  assert.deepEqual(numbers, items.map((each) => each.number), 'every comment once, in order');
  pages.forEach((html, index) => assert.ok(html.includes(`, page ${index + 1} of ${pages.length}.`)));
  const huge = pages.find((html) => listedNumbers(html).includes(999)) ?? '';
  assert.deepEqual(listedNumbers(huge), [999], 'a comment taller than a page stands alone');
  assert.ok(huge.includes('x'.repeat(COMMENT_BODY_MAX)) && !huge.includes('x'.repeat(COMMENT_BODY_MAX + 1)), 'the body is cut at the comment limit');
});

test('width is clamped to something that lays out', () => {
  const [narrow = ''] = commentsPageHtml({ screenTitle: 'Cart', viewportLabel: 'Phone', items: [item(1, 'a')] }, 10);
  const [nan = ''] = commentsPageHtml({ screenTitle: 'Cart', viewportLabel: 'Phone', items: [item(1, 'a')] }, Number.NaN);
  assert.ok(narrow.includes('body{width:320px}'));
  assert.ok(nan.includes(`body{width:${COMMENTS_PAGE_WIDTH}px}`));
});

test('dates and bodies', () => {
  assert.equal(commentDate('2026-01-05T23:59:59.000Z'), '5 Jan 2026');
  assert.equal(commentDate('2026-13-05T00:00:00Z'), '');
  assert.equal(commentDate('yesterday'), '');
  assert.equal(cleanBody('a\r\nb\r\n\r\n\r\n\r\nc\t‏d  '), 'a\nb\n\nc d');
});
