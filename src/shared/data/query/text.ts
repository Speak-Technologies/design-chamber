// Text parts and summaries (documentation/specs/phase-4-data-technical.md AD-D6 "Text parts"): an inline grammar
// parsed by hand into nodes, never markup. `**bold**`, `*italic*`, `[label](https://...)` (http, https and mailto
// only), line breaks, and value placeholders `{{formulaId}}` or `{{formulaId:percent}}`. Anything that doesn't fit
// the grammar is plain text. Pure.

import { DATA_ID_PATTERN } from '../../limits.ts';
import { stripInvisible } from '../../display-text.ts';

export type ValueAs = 'number' | 'money' | 'percent' | 'compact';
const AS: ReadonlySet<string> = new Set(['number', 'money', 'percent', 'compact']);

export type InlineNode =
  | { t: 'text'; text: string; bold: boolean; italic: boolean }
  | { t: 'link'; text: string; href: string; bold: boolean; italic: boolean }
  | { t: 'break' }
  | { t: 'value'; formula: string; as: ValueAs | null; bold: boolean; italic: boolean };

/** Nodes one text part may hold; the rest of a longer text is one plain node. */
export const INLINE_NODES_MAX = 400;
const HREF_MAX = 2_000;
const PLACEHOLDER_MAX = 64;

const SAFE_HREF = /^(https?:\/\/[^\s<>"`]+|mailto:[^\s<>"`]+)$/i;

const clean = (text: string): string => stripInvisible(text).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '');

/** A placeholder's inside (`revenue` or `share:percent`), or null when it isn't one. */
export const readPlaceholder = (inside: string): { formula: string; as: ValueAs | null } | null => {
  if (inside.length === 0 || inside.length > PLACEHOLDER_MAX) return null;
  const colon = inside.indexOf(':');
  const formula = (colon < 0 ? inside : inside.slice(0, colon)).trim();
  const as = colon < 0 ? null : inside.slice(colon + 1).trim();
  if (!DATA_ID_PATTERN.test(formula)) return null;
  if (as !== null && !AS.has(as)) return null;
  return { formula, as: as as ValueAs | null };
};

/** A text part's nodes. */
export const parseInlineText = (source: string): InlineNode[] => {
  const text = typeof source === 'string' ? source : '';
  const out: InlineNode[] = [];
  let bold = false;
  let italic = false;
  let buffer = '';
  const flush = (): void => {
    if (buffer !== '') {
      const cleaned = clean(buffer);
      if (cleaned !== '') out.push({ t: 'text', text: cleaned, bold, italic });
    }
    buffer = '';
  };
  let i = 0;
  while (i < text.length) {
    if (out.length >= INLINE_NODES_MAX - 1) {
      buffer += text.slice(i);
      break;
    }
    const c = text[i] as string;
    if (c === '\r' || c === '\n') {
      flush();
      out.push({ t: 'break' });
      i += c === '\r' && text[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    if (c === '*') {
      flush();
      if (text[i + 1] === '*') {
        bold = !bold;
        i += 2;
      } else {
        italic = !italic;
        i += 1;
      }
      continue;
    }
    if (c === '{' && text[i + 1] === '{') {
      const end = text.indexOf('}}', i + 2);
      const placeholder = end < 0 || end - i > PLACEHOLDER_MAX + 4 ? null : readPlaceholder(text.slice(i + 2, end));
      if (placeholder !== null) {
        flush();
        out.push({ t: 'value', formula: placeholder.formula, as: placeholder.as, bold, italic });
        i = end + 2;
        continue;
      }
    }
    if (c === '[') {
      const close = text.indexOf('](', i + 1);
      const end = close < 0 ? -1 : text.indexOf(')', close + 2);
      const newline = text.slice(i, end < 0 ? i : end).search(/[\r\n]/);
      if (close > i && end > close && newline < 0 && end - close - 2 <= HREF_MAX) {
        const label = clean(text.slice(i + 1, close)).trim();
        const href = text.slice(close + 2, end).trim();
        if (label !== '' && SAFE_HREF.test(href)) {
          flush();
          out.push({ t: 'link', text: label, href, bold, italic });
          i = end + 1;
          continue;
        }
      }
    }
    buffer += c;
    i += 1;
  }
  flush();
  return out;
};

/** A summary or title with its placeholders filled by `value(formula, as)`; anything else is left as written. */
export const fillPlaceholders = (text: string, value: (formula: string, as: ValueAs | null) => string): string => {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const start = text.indexOf('{{', i);
    if (start < 0) {
      out += text.slice(i);
      break;
    }
    const end = text.indexOf('}}', start + 2);
    const placeholder = end < 0 ? null : readPlaceholder(text.slice(start + 2, end));
    if (placeholder === null) {
      out += text.slice(i, start + 2);
      i = start + 2;
      continue;
    }
    out += text.slice(i, start) + value(placeholder.formula, placeholder.as);
    i = end + 2;
  }
  return out;
};
