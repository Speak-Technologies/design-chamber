// The stylesheet of the check's data document (documentation/specs/phase-4-data-technical.md AD-D24 item 2): the same
// boxes, type and colours the window draws a data page with, so a check picture is what the user sees.
//
// Three parts, all fixed text or values we wrote ourselves:
// 1. Variables: the chrome tokens (`chrome-tokens.ts`, parsed hex and px only) under the host's own names (`--oc-bg`,
//    `--oc-elevated`, ...), the spacing and tone mixes `src/ui/styles.css` builds from them, and the plan's metrics
//    (`dataViewCssVars`, which the window's `data-view.ts` sets too).
// 2. `DATA_VIEW_SHARED_CSS`: the window's own rules for the bar, the chips, the cards, their states and their text,
//    copied from `src/ui/styles.css` and `src/ui/styles/data-view.css`. `test/shared/data/view-css.test.ts` reads those
//    files and holds every rule here to the window's declarations, so the two cannot drift. Left out on purpose
//    (`WINDOW_ONLY_DECLARATIONS`): `content-visibility` and `contain-intrinsic-size` (an off-screen card would come out
//    blank in a picture) and `animation` (a picture is one still frame).
// 3. A few rules of the document's own: the root size and scheme, the system sans (the face the scene's estimator
//    assumes, no font file), the scene's SVG as a block, and words drawn as spans where the window has controls.
//
// Pure: no DOM, no Node. Deterministic.

import type { ChromeColourToken, ChromeTokens } from './chrome-tokens.ts';
import type { PaletteScheme } from './scene/palette.ts';
import { SCENE_FONT_STACK } from './scene/scene-svg.ts';
import { DATA_VIEW_METRICS } from './view-plan.ts';

/** Declarations the window has and the document leaves out (see the header). */
export const WINDOW_ONLY_DECLARATIONS: readonly string[] = Object.freeze(['content-visibility', 'contain-intrinsic-size', 'animation']);

const px = (n: number): string => `${Math.round(n * 1000) / 1000}px`;

/** The plan's metrics as the CSS variables the card rules read. The window sets the same list on its data view. */
export const dataViewCssVars = (): [string, string][] => {
  const m = DATA_VIEW_METRICS;
  return [
    ['--dc-data-card-pad', px(m.card.padding)],
    ['--dc-data-text-pad-y', px(m.text.padY)],
    ['--dc-data-title-h', px(m.card.title)],
    ['--dc-data-heading-size', px(m.text.heading.size)],
    ['--dc-data-heading-line', px(m.text.heading.line)],
    ['--dc-data-body-size', px(m.text.body.size)],
    ['--dc-data-body-line', px(m.text.body.line)],
    ['--dc-data-note-size', px(m.text.note.size)],
    ['--dc-data-note-line', px(m.text.note.line)],
    ['--dc-data-spark-h', px(m.number.sparkline)],
  ];
};

/** Each chrome colour token and the host variable the window reads it as (the SDK's `applyHostTheme` names). */
const HOST_VARS: readonly (readonly [ChromeColourToken, string])[] = [
  ['background', '--oc-bg'],
  ['elevated', '--oc-elevated'],
  ['elevatedForeground', '--oc-elevated-fg'],
  ['foreground', '--oc-fg'],
  ['muted', '--oc-muted'],
  ['mutedSurface', '--oc-muted-surface'],
  ['border', '--oc-border'],
  ['hover', '--oc-hover'],
  ['primary', '--oc-primary'],
  ['info', '--oc-info'],
  ['infoText', '--oc-info-text'],
  ['success', '--oc-success'],
  ['successText', '--oc-success-text'],
  ['warning', '--oc-warning'],
  ['warningText', '--oc-warning-text'],
  ['error', '--oc-error'],
  ['errorText', '--oc-error-text'],
];

const HEX = /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/;

/** The chrome tokens as host variables. A value that is not parsed hex (a set built by hand, not parsed) is left out. */
export const chromeCssVars = (tokens: ChromeTokens): [string, string][] => {
  const out: [string, string][] = [];
  for (const [name, variable] of HOST_VARS) {
    const value = tokens[name];
    if (typeof value === 'string' && HEX.test(value)) out.push([variable, value]);
  }
  if (Number.isFinite(tokens.radius) && tokens.radius >= 0 && tokens.radius <= 32) out.push(['--oc-radius', px(tokens.radius)]);
  return out;
};

/** What `src/ui/styles.css` builds from the host variables for the rules below (its `.dc-app` and `:root` blocks). */
const DERIVED_VARS = `
  --dc-s1: 4px;
  --dc-s2: 8px;
  --dc-s3: 12px;
  --dc-s4: 16px;
  --dc-s5: 24px;
  --dc-s6: 32px;
  --dc-r: calc(var(--oc-radius, 9px) - 2px);
  --dc-r-lg: var(--oc-radius, 9px);
  --dc-hair: color-mix(in srgb, var(--oc-border) 70%, transparent);
  --dc-warning-text: color-mix(in srgb, var(--oc-warning-text) 75%, var(--oc-fg));
  --dc-success-text: color-mix(in srgb, var(--oc-success-text) 75%, var(--oc-fg));
  --dc-error-text: color-mix(in srgb, var(--oc-error-text) 75%, var(--oc-fg));`;

/** The window's rules, as they are in `src/ui/styles.css` and `src/ui/styles/data-view.css` (see the header). */
export const DATA_VIEW_SHARED_CSS = `
[hidden] {
  display: none !important;
}
*,
*::before,
*::after {
  box-sizing: border-box;
}
.dc-app :where(p, h1, h2, h3, ul) {
  margin: 0;
}
.dc-skel {
  display: block;
  border-radius: 6px;
  background: linear-gradient(90deg, var(--oc-hover) 25%, color-mix(in srgb, var(--oc-fg) 10%, transparent) 50%, var(--oc-hover) 75%);
  background-size: 200% 100%;
}
.dc-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--dc-s2) var(--dc-s4);
  padding: var(--dc-s2) var(--dc-s3);
  border-bottom: 1px solid var(--dc-hair);
  background: var(--oc-bg);
}
.dc-toolbar-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--dc-s2);
  min-width: 0;
}
.dc-title-text {
  flex: 1;
  min-width: 0;
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.9375rem;
  font-weight: 600;
}
.dc-data-bar .dc-toolbar-group:first-child {
  flex: 1 1 auto;
  min-width: 0;
}
.dc-data-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dc-data-meta {
  display: flex;
  align-items: center;
  gap: var(--dc-s2);
  min-width: 0;
  font-size: 0.75rem;
  color: var(--oc-muted);
}
.dc-data-meta:not(:has(> :not([hidden]))) {
  display: none;
}
.dc-data-asof {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.dc-data-chip {
  display: inline-flex;
  align-items: center;
  flex: none;
  gap: var(--dc-s1);
  padding: 1px var(--dc-s2);
  border-radius: 9999px;
  font-size: 0.6875rem;
  font-weight: 600;
  line-height: 1.4;
  white-space: nowrap;
}
.dc-data-chip[hidden] {
  display: none;
}
.dc-data-chip[data-tone='warning'] {
  color: var(--dc-warning-text);
  background: color-mix(in srgb, var(--oc-warning) 16%, transparent);
}
.dc-data-chip[data-tone='warning']::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--oc-warning);
}
.dc-data-chip[data-tone='info'] {
  color: var(--oc-info-text);
  background: color-mix(in srgb, var(--oc-info) 14%, transparent);
}
.dc-data-chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--dc-s1) var(--dc-s2);
  margin: 0;
  padding: var(--dc-s2) var(--dc-s3);
  list-style: none;
  border-bottom: 1px solid var(--dc-hair);
}
.dc-data-chips[hidden] {
  display: none;
}
.dc-data-filter {
  max-width: 100%;
  overflow: hidden;
  color: var(--oc-muted);
  font-size: 0.75rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dc-data-filter + .dc-data-filter::before {
  content: '·';
  margin-inline-end: var(--dc-s2);
}
.dc-data-grid {
  position: relative;
}
.dc-data-part {
  position: absolute;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  padding: var(--dc-data-card-pad);
  overflow: hidden;
  border-radius: var(--dc-r-lg);
  background: var(--oc-elevated);
  color: var(--oc-elevated-fg);
  box-shadow: inset 0 0 0 1px var(--dc-hair);
  container-type: inline-size;
}
.dc-data-part[data-kind='text'] {
  padding-block: var(--dc-data-text-pad-y);
  background: transparent;
  box-shadow: none;
}
.dc-data-part-head {
  display: flex;
  align-items: center;
  flex: none;
  gap: var(--dc-s2);
  height: var(--dc-data-title-h);
  min-width: 0;
}
.dc-data-part-head[hidden] {
  display: none;
}
.dc-data-part-title {
  flex: 0 1 auto;
  min-width: min(55%, max-content);
  margin: 0 auto 0 0;
  overflow: hidden;
  font-size: 0.8125rem;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dc-data-part-asof {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--oc-muted);
  font-size: 0.6875rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dc-data-part-asof[hidden] {
  display: none;
}
@container (max-width: 340px) {
  .dc-data-part-asof {
    display: none;
  }
}
@container (max-width: 200px) {
  .dc-data-part-head .dc-data-chip[data-tone='warning'] {
    gap: 0;
    padding: 0;
    font-size: 0;
  }
  .dc-data-part-head .dc-data-chip[data-tone='warning']::before {
    width: 14px;
    height: 14px;
    color: var(--oc-elevated);
    font-size: 10px;
    font-weight: 700;
    line-height: 14px;
    text-align: center;
    content: '!';
  }
}
.dc-data-part-body {
  position: relative;
  flex: none;
  min-width: 0;
  overflow: hidden;
}
.dc-data-part[data-kind='table'][data-state='ok'] .dc-data-part-body {
  overflow: auto;
}
.dc-data-scene {
  position: relative;
}
.dc-data-mark {
  position: absolute;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: var(--dc-r);
  background: transparent;
  cursor: pointer;
  pointer-events: auto;
}
.dc-data-text {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}
.dc-data-text :is(h3, p) {
  margin: 0;
  overflow-wrap: anywhere;
}
.dc-data-text[data-style='heading'] h3 {
  font-size: var(--dc-data-heading-size);
  line-height: var(--dc-data-heading-line);
  font-weight: 600;
}
.dc-data-text[data-style='body'] p {
  font-size: var(--dc-data-body-size);
  line-height: var(--dc-data-body-line);
}
.dc-data-text[data-style='note'] p {
  color: var(--oc-muted);
  font-size: var(--dc-data-note-size);
  line-height: var(--dc-data-note-line);
}
.dc-data-skel {
  display: flex;
  box-sizing: border-box;
  height: 100%;
}
.dc-data-skel[data-kind='number'] {
  flex-direction: column;
  justify-content: center;
  gap: var(--dc-s2);
}
.dc-data-skel-value {
  width: 55%;
  height: 32px;
}
.dc-data-skel-line {
  width: 35%;
  height: 12px;
}
.dc-data-skel-spark {
  width: 100%;
  height: var(--dc-data-spark-h);
  margin-top: auto;
}
.dc-data-skel:is([data-kind='line'], [data-kind='area'], [data-kind='bar'], [data-kind='scatter'], [data-kind='combo']) {
  align-items: flex-end;
  gap: var(--dc-s2);
  padding: var(--dc-s3) 0 var(--dc-s4) var(--dc-s6);
}
.dc-data-skel-bar {
  flex: 1 1 0;
  border-radius: var(--dc-r) var(--dc-r) 0 0;
}
.dc-data-skel[data-kind='donut'] {
  align-items: center;
  justify-content: center;
}
.dc-data-skel-ring {
  height: min(100%, 220px);
  aspect-ratio: 1;
  box-sizing: border-box;
  border: calc(var(--dc-s6) - var(--dc-s2)) solid var(--oc-hover);
  border-radius: 50%;
}
.dc-data-skel:is([data-kind='table'], [data-kind='text']) {
  flex-direction: column;
  gap: var(--dc-s3);
  padding-top: var(--dc-s2);
}
.dc-data-skel-row {
  height: 12px;
}
.dc-data-part-message {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: var(--dc-s2);
  height: 100%;
}
.dc-data-part-text {
  margin: 0;
  color: var(--oc-muted);
  font-size: 0.8125rem;
  overflow-wrap: anywhere;
}
.dc-data-part-message[data-tight='true'] {
  gap: var(--dc-s1);
}
.dc-data-part-message[data-tight='true'] .dc-data-part-text {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 1;
  overflow: hidden;
}
.dc-data-part[data-state='error'] .dc-data-part-text {
  color: var(--dc-error-text);
}
.dc-data-screen {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--dc-s3);
  min-height: 240px;
  padding: var(--dc-s6) var(--dc-s4);
  text-align: center;
}
.dc-data-screen[hidden] {
  display: none;
}
.dc-data-screen-text {
  max-width: 46ch;
  margin: 0;
  color: var(--oc-muted);
}
.dc-data-note {
  margin: 0 var(--dc-s4) var(--dc-s4);
  color: var(--oc-muted);
  font-size: 0.75rem;
}
.dc-data-note[hidden] {
  display: none;
}
.dc-data-mark.dc-data-text-value {
  position: static;
  display: inline;
  padding: 0 2px;
  color: inherit;
  font: inherit;
  font-variant-numeric: tabular-nums;
  text-decoration: underline dotted;
  text-underline-offset: 3px;
}
.dc-data-link {
  color: var(--oc-primary);
}
`;

/**
 * The document's own rules: the root, the view, and where the window has a control the document has words. A value
 * in a sentence is a button in the window (an inline replaced box), so its span is an inline block here; a link is an
 * underlined span (no `href` in a check picture).
 */
const DOCUMENT_CSS = (fontSize: number, scheme: PaletteScheme): string => `
html { font-size: ${px(fontSize)}; color-scheme: ${scheme}; }
html,
body {
  margin: 0;
  background: var(--oc-bg);
  color: var(--oc-fg);
  font-family: ${SCENE_FONT_STACK};
  line-height: 1.45;
}
.dc-app {
  font-size: 0.875rem;
  line-height: 1.45;
  background: var(--oc-bg);
  color: var(--oc-fg);
}
.dc-data-view {
  position: relative;
  background: var(--oc-bg);
  color: var(--oc-fg);
}
.dc-data-scene > svg {
  display: block;
}
.dc-data-viewname {
  white-space: nowrap;
}
.dc-data-story {
  display: flex;
  flex-direction: column;
  gap: var(--dc-s1);
  padding: var(--dc-s3) var(--dc-s3) 0;
}
.dc-data-story-title {
  font-size: 0.9375rem;
  font-weight: 600;
}
.dc-data-story p {
  max-width: 72ch;
  overflow-wrap: anywhere;
}
span.dc-data-text-value {
  display: inline-block;
}
span.dc-data-link {
  text-decoration: underline;
}
`;

export type DataViewCssInput = { tokens: ChromeTokens; scheme: PaletteScheme };

/** The whole stylesheet for one scheme. Deterministic: the same tokens give the same text. */
export const dataViewCss = ({ tokens, scheme }: DataViewCssInput): string => {
  const vars = [...chromeCssVars(tokens), ...dataViewCssVars()].map(([name, value]) => `  ${name}: ${value};`).join('\n');
  const fontSize = Number.isFinite(tokens.fontSize) && tokens.fontSize >= 8 && tokens.fontSize <= 32 ? tokens.fontSize : 14;
  return `:root {\n${vars}${DERIVED_VARS}\n}\n${DOCUMENT_CSS(fontSize, scheme === 'dark' ? 'dark' : 'light')}${DATA_VIEW_SHARED_CSS}`;
};
