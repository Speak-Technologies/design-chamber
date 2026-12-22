// The comment list pages of a review PDF (documentation/specs/phase-3-technical.md AD-5, B14-2): used
// only when "Include comments" is ticked. After each artboard's page comes one or more pages listing
// that artboard's open and sent comments by the number its marker shows, with status, date and text.
//
// Each page is a complete HTML document we write, rendered to a picture by the offline export browser
// (so any language draws) and embedded as a picture page. Comment bodies, screen titles and viewport
// labels are untrusted (an agent can write design.json): every string is cleaned of controls and bidi
// marks, cut, and HTML-escaped; the document has no script, no remote URL and a CSP that forbids both,
// so nothing in a comment can turn into markup or reach anything. Pure.

import { stripDisplayControls } from '../../shared/display-text.ts';
import { COMMENT_BODY_MAX } from '../../shared/limits.ts';
import type { Comment } from '../../shared/types.ts';
import type { CommentsPageInput, CommentsPageItem } from './contracts.ts';

/** The page size we lay out for (CSS px): US Letter at 96 px to the inch. A page grows past it rather than lose text. */
export const COMMENTS_PAGE_WIDTH = 816;
export const COMMENTS_PAGE_HEIGHT = 1056;
/** Titles and labels are cut to this many characters. */
export const COMMENTS_TITLE_MAX = 200;

const MARGIN = 48;
const HEADING_HEIGHT = 72;
const ITEM_HEAD = 26;
const LINE_HEIGHT = 21;
const ITEM_GAP = 18;
/** Fewer characters per line than the font fits on average, so the estimate errs towards more lines, not fewer. */
const CHARS_PER_LINE_AT_LETTER = 62;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** `&`, `<`, `>`, `"` and `'` as entities: safe in text and in quoted attributes. */
export const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (char) => (char === '&' ? '&amp;' : char === '<' ? '&lt;' : char === '>' ? '&gt;' : char === '"' ? '&quot;' : '&#39;'));

/** One line of untrusted display text: no controls, no bidi marks, whitespace collapsed, at most `max` code points. */
export const cleanLine = (text: string, max: number): string => [...stripDisplayControls(text.replace(/\s+/g, ' ')).trim()].slice(0, max).join('');

/** A comment body: line breaks kept (at most one blank line in a row), every other control and bidi mark removed, at most `COMMENT_BODY_MAX` code points. */
export const cleanBody = (text: string): string => {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((line) => stripDisplayControls(line.replace(/\t/g, ' ')).trimEnd());
  const joined = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return [...joined].slice(0, COMMENT_BODY_MAX).join('');
};

/** "19 Dec 2026" from an ISO date, read as written (no time zone shift); anything else → "". */
export const commentDate = (iso: string): string => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (match === null) return '';
  const month = MONTHS[Number(match[2]) - 1];
  const day = Number(match[3]);
  if (month === undefined || day < 1 || day > 31) return '';
  return `${day} ${month} ${match[1]}`;
};

const statusWord = (status: CommentsPageItem['status']): string => (status === 'open' ? 'Open' : status === 'sent' ? 'Sent' : 'Resolved');

/**
 * The comments one artboard lists, numbered as its markers are: open and sent comments on `screen`
 * at `viewport`, oldest first (ties by id), numbered from 1. Resolved comments are never listed.
 */
export const commentsForArtboard = (comments: readonly Comment[], screen: string | null, viewport: string): { comment: Comment; item: CommentsPageItem }[] =>
  comments
    .filter((comment) => comment.screen === screen && comment.viewport === viewport && (comment.status === 'open' || comment.status === 'sent'))
    .sort((a, b) => (a.created < b.created ? -1 : a.created > b.created ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((comment, index) => ({ comment, item: { number: index + 1, status: comment.status, created: comment.created, body: comment.body } }));

/** Estimated height (CSS px) of one listed comment at `width`: generous, since a page that runs long grows instead of cutting. */
const itemHeight = (body: string, width: number): number => {
  const perLine = Math.max(16, Math.floor((CHARS_PER_LINE_AT_LETTER * (width - 2 * MARGIN)) / (COMMENTS_PAGE_WIDTH - 2 * MARGIN)));
  const lines = body.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil([...line].length / perLine)), 0);
  return ITEM_HEAD + lines * LINE_HEIGHT + ITEM_GAP;
};

const STYLE = [
  '*{box-sizing:border-box;margin:0;padding:0}',
  'html,body{background:#ffffff;color:#18181b}',
  `body{font:15px/${LINE_HEIGHT}px system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans","Helvetica Neue",Arial,sans-serif;padding:${MARGIN}px;min-height:${COMMENTS_PAGE_HEIGHT}px}`,
  `header{height:${HEADING_HEIGHT - 16}px;margin-bottom:16px;border-bottom:1px solid #d4d4d8}`,
  'h1{font-size:20px;line-height:28px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  'header p{color:#71717a;font-size:13px;line-height:20px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  'ol{list-style:none}',
  `li{display:grid;grid-template-columns:32px 1fr;column-gap:12px;margin-bottom:${ITEM_GAP}px;break-inside:avoid}`,
  '.n{width:24px;height:24px;border-radius:50%;background:#1d4ed8;color:#ffffff;font-size:12px;line-height:24px;text-align:center;font-weight:600;font-variant-numeric:tabular-nums}',
  `.meta{color:#71717a;font-size:13px;line-height:${ITEM_HEAD - 4}px}`,
  '.body{white-space:pre-wrap;overflow-wrap:anywhere}',
].join('');

const pageDocument = (title: string, subtitle: string, items: readonly CommentsPageItem[], width: number): string => {
  const rows = items.map((item) => {
    const date = commentDate(item.created);
    const meta = date === '' ? statusWord(item.status) : `${statusWord(item.status)} · ${date}`;
    return `<li><span class="n">${escapeHtml(String(item.number))}</span><div><p class="meta">${escapeHtml(meta)}</p><p class="body">${escapeHtml(cleanBody(item.body))}</p></div></li>`;
  });
  return [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">`,
    `<meta name="viewport" content="width=${width}">`,
    `<title>${escapeHtml(title)}</title>`,
    `<style>${STYLE}body{width:${width}px}</style>`,
    '</head><body>',
    `<header><h1>${escapeHtml(title)}</h1><p>${escapeHtml(subtitle)}</p></header>`,
    `<ol>${rows.join('')}</ol>`,
    '</body></html>',
  ].join('\n');
};

/**
 * The list pages for one artboard: one HTML document per page, items packed in number order by an
 * estimate of their height at `width` CSS px (a comment taller than a page gets a page of its own,
 * which grows). The job renders each at `width`, full length. No items → no pages. `width` is
 * clamped to 320..2048 so a phone-sized or absurd value still lays out.
 */
export const commentsPageHtml = (input: CommentsPageInput, width: number): string[] => {
  if (input.items.length === 0) return [];
  const pageWidth = Number.isFinite(width) ? Math.min(2048, Math.max(320, Math.round(width))) : COMMENTS_PAGE_WIDTH;
  const place = input.place ?? 'screen';
  const screen = cleanLine(input.screenTitle, COMMENTS_TITLE_MAX) || `Untitled ${place}`;
  const viewport = cleanLine(input.viewportLabel, COMMENTS_TITLE_MAX);
  const heading = viewport === '' ? `Comments on ${screen}` : `Comments on ${screen}, ${viewport}`;
  const room = COMMENTS_PAGE_HEIGHT - 2 * MARGIN - HEADING_HEIGHT;

  const groups: CommentsPageItem[][] = [];
  let current: CommentsPageItem[] = [];
  let used = 0;
  for (const item of input.items) {
    const height = itemHeight(cleanBody(item.body), pageWidth);
    if (current.length > 0 && used + height > room) {
      groups.push(current);
      current = [];
      used = 0;
    }
    current.push(item);
    used += height;
  }
  groups.push(current);

  const count = input.items.length;
  return groups.map((items, index) => {
    const part = groups.length > 1 ? `, page ${index + 1} of ${groups.length}` : '';
    const subtitle = `${count} ${count === 1 ? 'comment' : 'comments'}${part}. Numbers match the markers on the ${place} before.`;
    return pageDocument(heading, subtitle, items, pageWidth);
  });
};
