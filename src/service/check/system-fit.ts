// A1 (library and canvas spec §L): a design against its linked system. The pure half: from the design's copy of
// the system (`system/tokens.css`, `system/system.json`) and the screens' own CSS, find the fonts the system does
// not have, the colours written out that a system token already holds, and the spacing, radius and font-size
// values that are not on the system's scales.
//
// What this never reports: anything in the design's own tokens.css. Its overrides (the names it sets again, such
// as after "Reset to system") are the user's choice, so a screen that uses an overridden value is not told off for
// it, and the values are not looked for in tokens.css itself, only in the screens. A design with no linked system
// is not given to this file at all (`system: null` returns nothing).
//
// Text in a finding is a name, a token name, a count or an example value; the sentences come from `report-text.ts`.
// One run is capped (`SYSTEM_FIT_FINDINGS_MAX`, per screen `SYSTEM_FIT_*_PER_SCREEN`), so a huge design cannot
// flood the report. It reads nothing and writes nothing: the caller hands over the text it already has.

import { cleanDetail, COLOUR_PARAM, EXAMPLE_PARAM, FINDING_TOKENS_MAX, hardcodedColourSentence, offScaleSentence, systemFontSentence, type OffScaleKind } from '../../shared/checks.ts';
import { CHECK_DETAIL_MAX } from '../../shared/limits.ts';
import { overridesOf, tokenValues } from '../../shared/system-copy.ts';
import { classifyToken } from '../../shared/token-edit.ts';
import { colourKey, type TokenFix } from '../../shared/token-use.ts';
import { dropDefinitions, dropFontFaces, dropFunctions, dropVarFallbacks, styleBlocks, withoutCssComments, withoutHtmlComments } from './css-scan.ts';

/** Findings one run returns, warnings first. */
export const SYSTEM_FIT_FINDINGS_MAX = 30;
/** Fonts and hardcoded colours named per screen; the rest of that screen are dropped. */
export const SYSTEM_FIT_FONTS_PER_SCREEN = 3;
export const SYSTEM_FIT_COLOURS_PER_SCREEN = 5;
/** Screens looked at in one run, and the CSS read from one screen. */
export const SYSTEM_FIT_SCREENS_MAX = 60;
export const SYSTEM_FIT_CSS_BYTES = 256 * 1024;
/** A scale needs this many values before anything can be off it. */
export const SYSTEM_FIT_SCALE_MIN = 2;
const EXAMPLES_SHOWN = 3;

export type SystemFitCode = 'system-font' | 'system-colour-token' | 'system-off-scale';
export type { OffScaleKind };

/** What the check needs of the design's copy; `null` for no linked system (nothing is reported). */
export type SystemFitSystem = {
  name: string;
  /** `system/tokens.css` of the design's copy. */
  copyCss: string | null;
  /** `system/system.json` of the design's copy (type styles and font files add to the families and sizes). */
  systemJson: string | null;
  /** The design's own `tokens.css`: its overrides are exempt. */
  designCss: string | null;
};

/**
 * One document of the design: a page's `index.html` or one canvas screen. `name` is how the sentence calls it. `fixFor` is the
 * token that is safe to use in place of a colour on it (`tokenFixer`); absent, nothing is offered.
 */
export type SystemFitDoc = { file: string; screen: string | null; name: string; html: string; fixFor?: (colour: string) => TokenFix | null };

export type SystemFitFinding = {
  code: SystemFitCode;
  /** Warnings for a font or a colour, a note (`info`) for off-scale values. */
  severity: 'warning' | 'info';
  file: string;
  screen: string | null;
  /** The exact sentence, from `report-text.ts`. */
  message: string;
  /** The first examples (off-scale only), one line, clipped. */
  detail?: string;
  params: { system: string; name: string; font?: string; colour?: string; tokens?: string[]; fix?: string; fixDark?: string; scale?: OffScaleKind; count?: number; example?: string };
};

// ---- reading CSS ----
//
// The text is the agent's, so every scan is linear (`css-scan.ts`); the patterns below only fail over a bounded stretch.

/** The CSS a document carries itself: `<style>` blocks and `style=""` values, comments and `@font-face` blocks out. */
const cssOf = (html: string): string[] => {
  const bare = withoutHtmlComments(html).slice(0, SYSTEM_FIT_CSS_BYTES);
  const css = styleBlocks(bare);
  // Linear as it is: each quote's `[^"]*` stops at the next quote, so only the last start of each kind can fail.
  for (const match of bare.matchAll(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) css.push(match[1] ?? match[2] ?? '');
  return css.map((block) => dropFontFaces(withoutCssComments(block)));
};

type Declaration = { property: string; value: string };

/** `property: value` pairs; custom property definitions are the design's own tokens and are left out. */
const declarationsOf = (css: string): Declaration[] => {
  const out: Declaration[] = [];
  for (const match of css.matchAll(/(?:^|[;{}\s])([a-z][a-z-]*)\s*:\s*([^;{}]+)/gi)) {
    out.push({ property: (match[1] ?? '').toLowerCase(), value: (match[2] ?? '').replace(/!\s*important\s*$/i, '').trim() });
  }
  return out;
};

// ---- fonts ----

const GENERIC_FAMILIES = new Set([
  'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-sans-serif', 'ui-serif', 'ui-monospace', 'ui-rounded',
  'emoji', 'math', 'fangsong', '-apple-system', 'blinkmacsystemfont', 'inherit', 'initial', 'unset', 'revert', 'revert-layer',
]);

/** One family of a `font-family` list: unquoted, lower case; empty when it is a variable or other function. */
const familyKey = (name: string): string => {
  const text = name.trim().replace(/^(["'])(.*)\1$/, '$2').trim().toLowerCase();
  return text.includes('(') ? '' : text;
};

const familyList = (value: string): string[] => value.split(',').map(familyKey).filter((name) => name !== '');

/** The first family as written (for the sentence) and normalised (for the match). */
const firstFamily = (value: string): { shown: string; key: string } | null => {
  const first = value.split(',')[0]?.trim() ?? '';
  const key = familyKey(first);
  if (key === '') return null;
  return { shown: first.replace(/^(["'])(.*)\1$/, '$2').trim(), key };
};

const NOT_A_FAMILY_NAME = /size|weight|leading|line-height|tracking|letter|spacing|^--fs-/i;
// `\d+(?:\.\d*)?` is `\d+\.?\d*` without the two ways to split a run of digits (quadratic on a long one).
const PLAIN_NUMBER_OR_LENGTH = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:px|rem|em|%|pt|vw|vh)?$/i;
const FONT_KEYWORD = /^(?:normal|bold|bolder|lighter|italic|oblique|inherit|initial|unset)$/i;

const jsonOf = (text: string | null): unknown => {
  if (text === null) return null;
  try {
    return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return null;
  }
};

const listOf = (raw: unknown, key: string): Record<string, unknown>[] => {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw) || !Object.hasOwn(raw, key)) return [];
  const list = (raw as Record<string, unknown>)[key];
  return Array.isArray(list) ? list.filter((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null && !Array.isArray(entry)) : [];
};

/** Every family the system names: its font tokens, its type styles and its font files. */
export const systemFamilies = (copyCss: string | null, systemJson: string | null): Set<string> => {
  const families = new Set<string>();
  for (const [name, values] of tokenValues(copyCss)) {
    for (const value of [values.light, values.dark]) {
      if (value === null || NOT_A_FAMILY_NAME.test(name) || classifyToken(name, value) !== 'typography') continue;
      if (PLAIN_NUMBER_OR_LENGTH.test(value.trim()) || FONT_KEYWORD.test(value.trim())) continue;
      for (const family of familyList(value)) families.add(family);
    }
  }
  const raw = jsonOf(systemJson);
  for (const style of listOf(raw, 'type')) if (typeof style.family === 'string') for (const family of familyList(style.family)) families.add(family);
  for (const font of listOf(raw, 'fonts')) if (typeof font.family === 'string') for (const family of familyList(font.family)) families.add(family);
  return families;
};

// ---- colours ----

/** Hex and rgb()/hsl() literals with plain characters inside, the shapes a stored finding keeps (`COLOUR_PARAM`). */
const COLOUR_LITERAL = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|\b(?:rgba?|hsla?)\([0-9a-z.,%\s/+-]{1,60}\)/gi;

/** System colour tokens by value, names in the system's order. Both schemes count. */
export const colourTokensOf = (copyCss: string | null): Map<string, string[]> => {
  const byValue = new Map<string, string[]>();
  for (const [name, values] of tokenValues(copyCss)) {
    for (const value of [values.light, values.dark]) {
      if (value === null || classifyToken(name, value) !== 'colours') continue;
      const key = colourKey(value);
      const names = byValue.get(key) ?? [];
      if (!names.includes(name)) names.push(name);
      byValue.set(key, names);
    }
  }
  return byValue;
};

// ---- scales ----

const LENGTH = /^(-?(?:\d+(?:\.\d*)?|\.\d+))(px|rem)$/i;

/** A `px` or `rem` length as pixels (1rem = 16px); null for anything else (0, em, %, a function, a keyword). */
const pixelsOf = (text: string): number | null => {
  const match = LENGTH.exec(text.trim());
  if (match === null) return null;
  const amount = Number(match[1]);
  return Number.isFinite(amount) ? Math.abs(match[2]?.toLowerCase() === 'rem' ? amount * 16 : amount) : null;
};

const SPACING_PROPERTY = /^(?:margin|padding)(?:-(?:top|right|bottom|left|block|inline)(?:-(?:start|end))?)?$|^(?:gap|row-gap|column-gap|grid-gap)$/;
const RADIUS_PROPERTY = /^border(?:-(?:top|bottom|start|end)-(?:left|right|start|end))?-radius$/;
/** A pill (`9999px`) is "as round as possible", not a step on a scale. */
const PILL_PX = 999;

export type Scales = Record<OffScaleKind, number[]>;

/** The system's spacing, radius and font-size steps in pixels (tokens, plus the sizes of its type styles). */
export const scalesOf = (copyCss: string | null, systemJson: string | null): Scales => {
  const scales: Scales = { spacing: [], radius: [], 'font-size': [] };
  const add = (kind: OffScaleKind, value: string | null): void => {
    const px = value === null ? null : pixelsOf(value);
    if (px !== null && !scales[kind].includes(px)) scales[kind].push(px);
  };
  for (const [name, values] of tokenValues(copyCss)) {
    for (const value of [values.light, values.dark]) {
      if (value === null) continue;
      const section = classifyToken(name, value);
      if (section === 'spacing') add('spacing', value);
      else if (section === 'radius') add('radius', value);
      else if (section === 'typography' && /size|^--fs-|text-/i.test(name)) add('font-size', value);
    }
  }
  for (const style of listOf(jsonOf(systemJson), 'type')) if (typeof style.size === 'string') add('font-size', style.size);
  return scales;
};

/** The lengths a value writes out in pixels, with the text as written; functions and keywords are skipped. */
const literalLengths = (value: string): { text: string; px: number }[] => {
  const out: { text: string; px: number }[] = [];
  for (const part of dropFunctions(value).split(/[\s/]+/)) {
    const px = pixelsOf(part);
    if (px !== null && px > 0) out.push({ text: part, px });
  }
  return out;
};

const onScale = (scale: readonly number[], px: number): boolean => scale.some((step) => Math.abs(step - px) < 0.01);

// ---- the check ----

type Exempt = { families: Set<string>; colours: Set<string>; lengths: number[] };

/** The values the design's own tokens.css sets again (overrides): the user's choice, never reported. */
const exemptionsOf = (copyCss: string | null, designCss: string | null): Exempt => {
  const exempt: Exempt = { families: new Set(), colours: new Set(), lengths: [] };
  for (const override of overridesOf(copyCss, designCss)) {
    for (const family of familyList(override.value)) exempt.families.add(family);
    exempt.colours.add(colourKey(override.value));
    const px = pixelsOf(override.value);
    if (px !== null) exempt.lengths.push(px);
  }
  return exempt;
};

const docFindings = (doc: SystemFitDoc, system: SystemFitSystem, known: { families: Set<string>; colours: Map<string, string[]>; scales: Scales }, exempt: Exempt): SystemFitFinding[] => {
  const where = { file: doc.file, screen: doc.screen };
  const fonts = new Map<string, string>();
  const colours = new Map<string, { shown: string; tokens: string[]; fix: TokenFix | null }>();
  const off: Record<OffScaleKind, { count: number; examples: string[] }> = {
    spacing: { count: 0, examples: [] },
    radius: { count: 0, examples: [] },
    'font-size': { count: 0, examples: [] },
  };
  const scaleCheck = (kind: OffScaleKind, value: string): void => {
    if (known.scales[kind].length < SYSTEM_FIT_SCALE_MIN) return;
    for (const length of literalLengths(value)) {
      if (kind === 'radius' && length.px >= PILL_PX) continue;
      if (onScale(known.scales[kind], length.px) || onScale(exempt.lengths, length.px) || !EXAMPLE_PARAM.test(length.text)) continue;
      off[kind].count += 1;
      if (off[kind].examples.length < EXAMPLES_SHOWN && !off[kind].examples.includes(length.text)) off[kind].examples.push(length.text);
    }
  };

  for (const css of cssOf(doc.html)) {
    for (const { property, value } of declarationsOf(css)) {
      if (property === 'font-family') {
        const family = firstFamily(value);
        if (family !== null && known.families.size > 0 && !GENERIC_FAMILIES.has(family.key) && !known.families.has(family.key) && !exempt.families.has(family.key) && !fonts.has(family.key)) {
          fonts.set(family.key, family.shown);
        }
      } else if (property === 'font-size') scaleCheck('font-size', value);
      else if (RADIUS_PROPERTY.test(property)) scaleCheck('radius', value);
      else if (SPACING_PROPERTY.test(property)) scaleCheck('spacing', value);
    }
    // Colours outside a token definition and a `var()` fallback, as the token check reads them.
    const bare = dropDefinitions(dropVarFallbacks(css));
    for (const match of bare.matchAll(COLOUR_LITERAL)) {
      const key = colourKey(match[0]);
      const tokens = known.colours.get(key);
      const shown = match[0].trim();
      if (tokens === undefined || exempt.colours.has(key) || colours.has(key) || !COLOUR_PARAM.test(shown)) continue;
      // Asked only for the colours that are reported, and offered only when the token is one of the system's own.
      const fix = colours.size < SYSTEM_FIT_COLOURS_PER_SCREEN ? (doc.fixFor?.(shown) ?? null) : null;
      colours.set(key, { shown, tokens: tokens.slice(0, FINDING_TOKENS_MAX), fix: fix !== null && tokens.includes(fix.fix) ? fix : null });
    }
  }

  const out: SystemFitFinding[] = [];
  for (const [, shown] of [...fonts].slice(0, SYSTEM_FIT_FONTS_PER_SCREEN)) {
    out.push({ code: 'system-font', severity: 'warning', ...where, message: systemFontSentence(doc.name, shown, system.name), params: { system: system.name, name: doc.name, font: shown } });
  }
  for (const [, colour] of [...colours].slice(0, SYSTEM_FIT_COLOURS_PER_SCREEN)) {
    out.push({
      code: 'system-colour-token',
      severity: 'warning',
      ...where,
      message: hardcodedColourSentence(doc.name, colour.shown, colour.tokens),
      params: { system: system.name, name: doc.name, colour: colour.shown, tokens: colour.tokens, ...colour.fix },
    });
  }
  for (const kind of ['spacing', 'radius', 'font-size'] as const) {
    const { count, examples } = off[kind];
    const [example] = examples;
    if (count === 0 || example === undefined) continue;
    out.push({
      code: 'system-off-scale',
      severity: 'info',
      ...where,
      message: offScaleSentence(doc.name, kind, count, example),
      detail: cleanDetail(examples.join(', '), CHECK_DETAIL_MAX),
      params: { system: system.name, name: doc.name, scale: kind, count, example },
    });
  }
  return out;
};

/**
 * The A1 findings for a design: warnings (a font the system does not have, a colour a token already holds), then
 * notes (values off the spacing, radius or font-size scale), capped at `SYSTEM_FIT_FINDINGS_MAX`. `system: null`
 * (no linked system, or a design that follows the project) returns none.
 */
export const systemFitFindings = (system: SystemFitSystem | null, docs: readonly SystemFitDoc[]): SystemFitFinding[] => {
  if (system === null) return [];
  const fit = startSystemFit(system);
  for (const doc of docs) fit.add(doc);
  return fit.findings();
};

/** One run of the check a document at a time, so the caller can hold it to its time budget between documents. */
export type SystemFitRun = {
  /** Look at one more document (past `SYSTEM_FIT_SCREENS_MAX` it is skipped). */
  add: (doc: SystemFitDoc) => void;
  /** The findings so far, sorted and capped as `systemFitFindings` returns them. */
  findings: () => SystemFitFinding[];
};

export const startSystemFit = (system: SystemFitSystem): SystemFitRun => {
  const known = { families: systemFamilies(system.copyCss, system.systemJson), colours: colourTokensOf(system.copyCss), scales: scalesOf(system.copyCss, system.systemJson) };
  const exempt = exemptionsOf(system.copyCss, system.designCss);
  const found: SystemFitFinding[] = [];
  let seen = 0;
  return {
    add: (doc) => {
      if (seen >= SYSTEM_FIT_SCREENS_MAX) return;
      seen += 1;
      found.push(...docFindings(doc, system, known, exempt));
    },
    // Warnings first, so the cap drops notes before it drops a font or a colour; the order is kept within a severity.
    findings: () => [...found.filter((finding) => finding.severity === 'warning'), ...found.filter((finding) => finding.severity === 'info')].slice(0, SYSTEM_FIT_FINDINGS_MAX),
  };
};
