// Linear scans over agent-written HTML and CSS, for the static check (`static.ts`) and the system fit
// (`system-fit.ts`). A pattern such as `/<!--[\s\S]*?-->/g` looks for its end again from every unclosed start, so
// 256 KB of `<!--` takes seconds; `/--[A-Za-z0-9_-]+\s*:/g` backtracks over a whole run of dashes from every dash in
// it. Each scanner here finds exactly the matches of the pattern in its comment, in one pass. Most use that once a
// start has no end after it, no later start has one either. test/service/check/system-fit-perf.test.ts holds every
// scanner to its pattern on seeded random text, and times each hostile shape.

/** Every `open … close` span taken out: `/open[\s\S]*?close/g` replaced with ''. */
export const removeSpans = (text: string, open: string, close: string): string => {
  let out = '';
  let pos = 0;
  for (;;) {
    const start = text.indexOf(open, pos);
    if (start < 0) break;
    const end = text.indexOf(close, start + open.length);
    if (end < 0) break;
    out += text.slice(pos, start);
    pos = end + close.length;
  }
  return out + text.slice(pos);
};

/**
 * Every match of `head` (a global pattern that only fails over a bounded stretch) run on to the first `stop` after
 * it, replaced with `replacement`: `/<head>[^<stop>]*<stop>/g`.
 */
const removeRunsTo = (text: string, head: RegExp, stop: string, replacement: string): string => {
  let out = '';
  let pos = 0;
  head.lastIndex = 0;
  for (let match = head.exec(text); match !== null; match = head.exec(text)) {
    const end = text.indexOf(stop, head.lastIndex);
    if (end < 0) break;
    out += text.slice(pos, match.index) + replacement;
    pos = end + stop.length;
    head.lastIndex = pos;
  }
  return out + text.slice(pos);
};

/** HTML comments out: `/<!--[\s\S]*?-->/g`. */
export const withoutHtmlComments = (html: string): string => removeSpans(html, '<!--', '-->');

/** CSS comments out: `/\/\*[\s\S]*?\*\//g`. */
export const withoutCssComments = (css: string): string => removeSpans(css, '/*', '*/');

/** `<style …>` blocks' content: `/<style\b[^>]*>([\s\S]*?)<\/style>/gi`. */
export const styleBlocks = (html: string): string[] => {
  const blocks: string[] = [];
  const opener = /<style\b/gi;
  const closer = /<\/style>/gi;
  for (let open = opener.exec(html); open !== null; open = opener.exec(html)) {
    const tagEnd = html.indexOf('>', opener.lastIndex);
    if (tagEnd < 0) break;
    closer.lastIndex = tagEnd + 1;
    const close = closer.exec(html);
    if (close === null) break;
    blocks.push(html.slice(tagEnd + 1, close.index));
    opener.lastIndex = closer.lastIndex;
  }
  return blocks;
};

/**
 * Whether some tag that `opener` starts (a case-insensitive global pattern such as `/<meta\b/gi`) holds `inside`
 * before its first `>`: `/<meta\b[^>]*<inside>/i` when `inside` cannot match a `>`. A start inside a tag already
 * looked at sees a part of the same text, so the scan goes on after that tag's `>`.
 */
export const someTagHas = (html: string, opener: RegExp, inside: RegExp): boolean => {
  opener.lastIndex = 0;
  for (let open = opener.exec(html); open !== null; open = opener.exec(html)) {
    const tagEnd = html.indexOf('>', opener.lastIndex);
    if (inside.test(html.slice(open.index, tagEnd < 0 ? html.length : tagEnd))) return true;
    if (tagEnd < 0) break;
    opener.lastIndex = tagEnd + 1;
  }
  return false;
};

/** The first tag `opener` starts that has a `>`, up to and with it: `/<html\b[^>]*>/i`. Null when there is none. */
export const firstTag = (html: string, opener: RegExp): string | null => {
  opener.lastIndex = 0;
  const open = opener.exec(html);
  if (open === null) return null;
  // A later start has no `>` after it either when this one has none.
  const tagEnd = html.indexOf('>', opener.lastIndex);
  return tagEnd < 0 ? null : html.slice(open.index, tagEnd + 1);
};

/** Whether some tag `opener` starts has, after its `>`, any space and then a character that is not `<`: `/<title\b[^>]*>\s*[^\s<]/i`. */
export const someTagIsFollowedByText = (html: string, opener: RegExp): boolean => {
  const text = /\s*[^\s<]/y;
  opener.lastIndex = 0;
  for (let open = opener.exec(html); open !== null; open = opener.exec(html)) {
    const tagEnd = html.indexOf('>', opener.lastIndex);
    if (tagEnd < 0) return false;
    text.lastIndex = tagEnd + 1;
    if (text.test(html)) return true;
    opener.lastIndex = tagEnd + 1;
  }
  return false;
};

/** `@font-face` blocks out: `/@font-face\s*\{[^}]*\}/gi`. */
export const dropFontFaces = (css: string): string => removeRunsTo(css, /@font-face\s*\{/gi, '}', '');

/** `var(--name, fallback)` calls out: `/var\(\s*--[A-Za-z0-9_-]+\s*,[^)]*\)/g`. */
export const dropVarFallbacks = (css: string): string => removeRunsTo(css, /var\(\s*--[A-Za-z0-9_-]+\s*,/g, ')', '');

const isFunctionNameChar = (code: number): boolean => (code >= 97 && code <= 122) || (code >= 65 && code <= 90) || code === 45;

/**
 * Function calls replaced with a space: `/[a-z-]+\([^)]*\)/gi`. A call starts where the run of name characters
 * before its `(` starts, and ends at the first `)`; the `)` found is kept for the next `(` before it.
 */
export const dropFunctions = (value: string): string => {
  let out = '';
  let pos = 0;
  let from = 0;
  let close = -1;
  for (;;) {
    const open = value.indexOf('(', from);
    if (open < 0) break;
    let start = open;
    while (start > pos && isFunctionNameChar(value.charCodeAt(start - 1))) start -= 1;
    if (start === open) {
      from = open + 1;
      continue;
    }
    if (close < open) close = value.indexOf(')', open + 1);
    if (close < 0) break;
    out += `${value.slice(pos, start)} `;
    pos = close + 1;
    from = pos;
  }
  return out + value.slice(pos);
};

const isCustomNameChar = (code: number): boolean => (code >= 97 && code <= 122) || (code >= 65 && code <= 90) || (code >= 48 && code <= 57) || code === 95 || code === 45;
const WHITESPACE = /\s/;

/** One custom property definition: `name` is `--…`, `value` what follows the `:` (empty without `withValue`). */
export type CustomDefinition = { start: number; end: number; name: string; value: string };

/**
 * Custom property definitions, read a run of name characters at a time. With `withValue`, as
 * `/(--[A-Za-z0-9_-]+)\s*:([^;}]*)/g` finds them (a match runs on to the next `;` or `}`); without, as
 * `/(--[A-Za-z0-9_-]+)\s*:/g` does (a match ends at its `:`). Every start inside one run shares the run's end, so a
 * match starts at the run's first `--` with a name character after it, and needs a `:` after the run and any space.
 */
export const customDefinitions = (css: string, withValue: boolean): CustomDefinition[] => {
  const found: CustomDefinition[] = [];
  const length = css.length;
  let at = 0;
  while (at < length) {
    if (!isCustomNameChar(css.charCodeAt(at))) {
      at += 1;
      continue;
    }
    let runEnd = at;
    while (runEnd < length && isCustomNameChar(css.charCodeAt(runEnd))) runEnd += 1;
    let colon = runEnd;
    while (colon < length && WHITESPACE.test(css.charAt(colon))) colon += 1;
    let start = -1;
    if (css.charAt(colon) === ':') {
      for (let dash = at; dash + 2 < runEnd; dash += 1) {
        if (css.charCodeAt(dash) === 45 && css.charCodeAt(dash + 1) === 45) {
          start = dash;
          break;
        }
      }
    }
    if (start < 0) {
      at = runEnd;
      continue;
    }
    let end = colon + 1;
    if (withValue) while (end < length && css.charAt(end) !== ';' && css.charAt(end) !== '}') end += 1;
    found.push({ start, end, name: css.slice(start, runEnd), value: withValue ? css.slice(colon + 1, end) : '' });
    at = end;
  }
  return found;
};

/** Custom property definitions out: `/--[A-Za-z0-9_-]+\s*:[^;}]*` + `/g` replaced with ''. */
export const dropDefinitions = (css: string): string => {
  let out = '';
  let pos = 0;
  for (const definition of customDefinitions(css, true)) {
    out += css.slice(pos, definition.start);
    pos = definition.end;
  }
  return out + css.slice(pos);
};
