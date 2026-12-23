// The data page's check (documentation/specs/phase-4-data-technical.md AD-D20, AD-D24): the `CheckAdapter` the generic
// engine shell runs in `dc check`, `design_check` and the service's Checks badge, the trusted render of a view, and the
// views `dc look` can name. It needs no Design Chamber window and no service: the page's files are read here (data.json
// bounded, sources through the same no-link readers as the routes), worked out by the data engine, laid out by
// `planDataView` (the window's own plan) and drawn as script-free HTML by `viewPlanHtml`.
//
// - static: data.json's own problems, parts that read a dataset or column that isn't there, formulas without plain
//   words, datasets with no rows, parts that draw nothing or can't be drawn, and the layout estimated from the plan at
//   1,400 and 400 px (so they exist without Chrome).
// - plan: the pictures in AD-D24's table order: the dashboard at full width and beside the chat in the page's scheme,
//   the dashboard at full width in the other scheme, then each story step (at most 12). `only` takes `dashboard`,
//   `story` and `step:<n>`; any other name is refused with its sentence (exit 2). Compute past `DATA_CHECK_COMPUTE_MS`
//   leaves the rest out with a note, never a hang.
// - renderTrusted(part): `viewPlanHtml(planDataView(...))` for that view, width and scheme; with no part, the dashboard
//   for a thumbnail. Every document passes `assertTrustedDataDocument` before it is answered.
// - inspect: one measure of the loaded document in the isolated world (fixed `data-dc-*` attributes only), the plan
//   fingerprint compared with the one planned (a different plan is a finding, never a picture), sections cut at row
//   boundaries within `LOOK_SIDE_MAX` device px, and the measured layout findings.
// - record and reconcile: artboards by view, width and scheme with the plan fingerprint; a measured finding replaces
//   the static estimate for the same view and width.
//
// This module writes nothing: the engine writes the PNGs and check.json under `<dir>/.chamber/` through output.ts. It
// never fetches and never starts a refresh. A live source is drawn from the rows the window has, and the check says
// which ones aren't approved or changed outside.

import path from 'node:path';

import type { LookPart } from '../../shared/artifact-types.ts';
import type { PartResult } from '../../shared/api.ts';
import { cleanDetail } from '../../shared/checks.ts';
import { stripInvisible } from '../../shared/display-text.ts';
import { resolveChromeTokens, type ChromeTokens } from '../../shared/data/chrome-tokens.ts';
import { localeDateOrderOf } from '../../shared/data/read/locale-order.ts';
import { DATA_SVG_ATTRIBUTES, DATA_SVG_ELEMENTS } from '../../shared/data/scene/scene-svg.ts';
import { DATA_VIEW_DOCUMENT_CSP, dataViewEstimates, viewPlanHtml } from '../../shared/data/view-html.ts';
import { xmlAttr } from '../../shared/board/scene/svg-backend.ts';
import { planDataView, planFingerprint, type ViewPlan, type ViewPlanView } from '../../shared/data/view-plan.ts';
import {
  CHECK_DETAIL_MAX,
  CHECK_FINDINGS_PER_CODE,
  CHECK_SLICES_MAX,
  DATA_CHECK_BESIDE_CHAT_SCALE,
  DATA_CHECK_BESIDE_CHAT_WIDTH,
  DATA_CHECK_COMPUTE_MS,
  DATA_CHECK_FULL_WIDTH,
  DATA_CHECK_STORY_STEPS_MAX,
  DATA_ID_PATTERN,
  DATA_STORY_STEPS_MAX,
  LOOK_SIDE_MAX,
} from '../../shared/limits.ts';
import type { ArtboardCheck, CheckCode, CheckFindingData } from '../../shared/types.ts';
import { parseViewThemes, VIEW_FILE, viewLocaleOf, type ViewThemes } from '../../shared/view.ts';
import type { CheckAdapter, TrustedRender } from '../artifacts/registry.ts';
import type { InspectPage, InspectResult } from '../check/render.ts';
import { readOwnFileBounded } from '../root.ts';
import { settingsFilePath } from '../settings.ts';
import { dataStaticIssues, type DataIssue } from './check.ts';
import { windowDateOrder } from './date-order.ts';
import { createDataEngine, type DataEngine } from './engine.ts';
import { dataKeyFilePath } from './key.ts';
import { approvalState, projectAsk, readPageLive, type LiveRecord } from './live.ts';
import { DATA_SOURCE_KINDS_SHIPPED, type FilterValue, type SourceKind } from '../../shared/data/types.ts';
import { planSaying, stepOwnFilters } from '../../shared/data/step-filters.ts';
import { pageDatasets, readPage, type PageDataset, type PageFiles } from './page.ts';
import { setImmediateYield } from './store.ts';

// ---- names and sizes ----

/** `dc check --screen` names a data page knows (AD-D24): the dashboard, the whole story, one step. */
export const dataViewsRefusal = (steps: number): string =>
  steps === 0
    ? "Those aren't views of this data page. Use dashboard (this page has no story yet)."
    : `Those aren't views of this data page. Use dashboard, story or step:1 to step:${steps}.`;

/** A step named as the check and look take it: `step:<n>` (or `step-<n>`, the form a screen id allows). */
const STEP_NAME = /^step[:-]([1-9][0-9]?)$/;

/** The widths a data view is drawn at: the check's two (AD-D24) and the phone, which only `dc look` draws (PB-4b). */
export const DATA_LOOK_WIDTHS = Object.freeze([DATA_CHECK_FULL_WIDTH, DATA_CHECK_BESIDE_CHAT_WIDTH, 390] as const);
export type DataLookWidth = (typeof DATA_LOOK_WIDTHS)[number];
type DataViewport = 'full' | 'beside-chat' | 'phone';
const VIEWPORT_OF: Readonly<Record<DataLookWidth, DataViewport>> = { 1400: 'full', 400: 'beside-chat', 390: 'phone' };
const SCALE_OF: Readonly<Record<DataLookWidth, 1 | 2>> = { 1400: 1, 400: DATA_CHECK_BESIDE_CHAT_SCALE, 390: DATA_CHECK_BESIDE_CHAT_SCALE };

/** The parts one run draws: three dashboards and the pictured steps (at most 4 + 4 + 1 + 12 PNGs, under 24). */
export const DATA_CHECK_PARTS_MAX = 3 + DATA_CHECK_STORY_STEPS_MAX;
/** Views planned past the run's pictures are stashed for inspect; the stash keeps at most this many. */
const STASH_MAX = 48;
/**
 * The locale the check writes numbers and dates in when the window has never reported one, or when this runtime has
 * no data for it: the window's own default. The engine always works in it, as the service's engine does.
 */
export const DATA_CHECK_LOCALE = 'en-US';

/** Whether this runtime formats numbers and dates in `locale` (Node built with small ICU lacks most). */
const localeSupported = (locale: string): boolean => {
  try {
    return Intl.NumberFormat.supportedLocalesOf([locale]).length === 1 && Intl.DateTimeFormat.supportedLocalesOf([locale]).length === 1;
  } catch {
    return false;
  }
};

/**
 * The locale a run plans and draws in (QA WP-D1g round 1): the one the window last reported in view.json, checked
 * again; en-US with a stand-in note when none was ever reported, or when this runtime can't format in it. Pure.
 */
export const dataCheckLocale = (reported: string | null, supported: (locale: string) => boolean = localeSupported): { locale: string; standIn: null | 'none' | 'unsupported' } => {
  const tag = viewLocaleOf(reported);
  if (tag === null) return { locale: DATA_CHECK_LOCALE, standIn: 'none' };
  return supported(tag) ? { locale: tag, standIn: null } : { locale: DATA_CHECK_LOCALE, standIn: 'unsupported' };
};
/** The header and bottom padding a document adds above and below the plan's grid, as a first viewport guess. */
const HEADER_GUESS = 120;
/** view.json is read up to this size (the cap `dc read` uses). */
const VIEW_FILE_READ_MAX = 16 * 1024;

const serviceZone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};

// ---- the part a check or a look draws ----

/** One view of a data page at one width and scheme, as the engine carries it (plain JSON). */
export type DataLookPart = LookPart & {
  type: 'data';
  view: 'dashboard' | 'step' | 'part';
  step: number | null;
  part: string | null;
  width: DataLookWidth;
  scale: 1 | 2;
  scheme: 'light' | 'dark';
  viewport: DataViewport;
  /** The report's screen: `dashboard`, `step-<n>` or `part`. */
  screen: string;
  /** How many sections of it are pictured (1 to `CHECK_SLICES_MAX`). */
  sections: number;
  /** Whether its layout findings are measured (the page's scheme only, so one finding is not said twice). */
  measure: boolean;
  /** The fingerprint of the plan planned for it; the drawn document must carry the same. */
  plan: string;
  /** The PNG stem (`dashboard-light`), from fixed words and numbers only. */
  name: string;
};

type Checked = {
  view: DataLookPart['view'];
  step: number | null;
  part: string | null;
  width: DataLookWidth;
  scale: 1 | 2;
  scheme: 'light' | 'dark';
  viewport: DataViewport;
  screen: string;
  sections: number;
  measure: boolean;
  plan: string;
  name: string;
  label: string;
};

const isWidth = (value: unknown): value is DataLookWidth => typeof value === 'number' && (DATA_LOOK_WIDTHS as readonly number[]).includes(value);
const PLAN_PATTERN = /^[0-9a-f]{16}$/;
const NAME_PATTERN = /^[a-z0-9-]{1,80}$/;

/** A part handed back by the engine, checked field by field before anything is drawn from it; null when any is off. */
export const checkDataPart = (part: LookPart): Checked | null => {
  const { view, step, width, scheme } = part;
  if (part.type !== 'data' || (view !== 'dashboard' && view !== 'step' && view !== 'part')) return null;
  if (!isWidth(width) || (scheme !== 'light' && scheme !== 'dark')) return null;
  const stepNo = view === 'step' ? step : null;
  if (view === 'step' && !(typeof stepNo === 'number' && Number.isInteger(stepNo) && stepNo >= 1 && stepNo <= DATA_STORY_STEPS_MAX)) return null;
  const partId = view === 'part' ? part.part : null;
  if (view === 'part' && !(typeof partId === 'string' && DATA_ID_PATTERN.test(partId))) return null;
  const sections = typeof part.sections === 'number' && Number.isInteger(part.sections) && part.sections >= 1 && part.sections <= CHECK_SLICES_MAX ? part.sections : 1;
  const plan = typeof part.plan === 'string' && PLAN_PATTERN.test(part.plan) ? part.plan : '';
  const screen = view === 'dashboard' ? 'dashboard' : view === 'step' ? `step-${stepNo}` : 'part';
  const name = typeof part.name === 'string' && NAME_PATTERN.test(part.name) ? part.name : `${screen}-${scheme}`;
  return {
    view,
    step: typeof stepNo === 'number' ? stepNo : null,
    part: typeof partId === 'string' ? partId : null,
    width,
    scale: SCALE_OF[width],
    scheme,
    viewport: VIEWPORT_OF[width],
    screen,
    sections,
    measure: part.measure === true,
    plan,
    name,
    label: typeof part.label === 'string' ? cleanDetail(part.label, 120) : screen,
  };
};

const viewOf = (checked: Pick<Checked, 'view' | 'step' | 'part'>): ViewPlanView =>
  checked.view === 'step' ? { kind: 'step', step: checked.step ?? 1 } : checked.view === 'part' ? { kind: 'part', part: checked.part ?? '' } : { kind: 'dashboard' };

const widthWords = (width: DataLookWidth): string => (width === DATA_CHECK_FULL_WIDTH ? 'full width' : width === DATA_CHECK_BESIDE_CHAT_WIDTH ? 'beside the chat' : 'phone');

/** A view as a part to draw, with the plan fingerprint it must be drawn from. */
export const dataLookPart = (input: { view: 'dashboard' | 'step' | 'part'; step?: number; part?: string; width: DataLookWidth; scheme: 'light' | 'dark'; sections: number; measure: boolean; plan: string }): DataLookPart => {
  const screen = input.view === 'dashboard' ? 'dashboard' : input.view === 'step' ? `step-${input.step ?? 1}` : 'part';
  const what = input.view === 'dashboard' ? 'dashboard' : input.view === 'step' ? `story step ${input.step ?? 1}` : `part ${input.part ?? ''}`;
  return {
    type: 'data',
    label: `${what}, ${widthWords(input.width)}, ${input.scheme}`,
    view: input.view,
    step: input.view === 'step' ? (input.step ?? 1) : null,
    part: input.view === 'part' ? (input.part ?? null) : null,
    width: input.width,
    scale: SCALE_OF[input.width],
    scheme: input.scheme,
    viewport: VIEWPORT_OF[input.width],
    screen,
    sections: Math.max(1, Math.min(CHECK_SLICES_MAX, Math.floor(input.sections))),
    measure: input.measure,
    plan: input.plan,
    name: `${screen}-${input.scheme}`,
  };
};

// ---- the document gate ----

export const UNTRUSTED_DATA_DOCUMENT = "The picture of the data page held something Design Chamber doesn't draw, so it was not made.";

/** Attributes `viewPlanHtml` writes on its page tags (`ATTRS` in view-html.ts, less the head's own). */
const PAGE_ATTRIBUTES: ReadonlySet<string> = new Set(['class', 'role', 'aria-label', 'data-scheme', 'data-view', 'data-dc-part', 'data-dc-row', 'data-dc-k', 'data-kind', 'data-state', 'data-tone', 'data-style', 'data-tight', 'style']);
const SVG_ATTRIBUTES: ReadonlySet<string> = new Set(DATA_SVG_ATTRIBUTES);
const NONE: ReadonlySet<string> = new Set();
/** Each tag the two writers make (`viewPlanHtml`, `sceneToSvg`) with the attribute names it may carry; any other tag is refused. */
const DOCUMENT_TAGS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['html', new Set(['lang', 'data-scheme'])],
  ['head', NONE],
  ['meta', new Set(['name', 'content'])],
  ['title', NONE],
  ['style', NONE],
  ['body', NONE],
  ...['div', 'header', 'main', 'section', 'h1', 'h2', 'h3', 'p', 'span', 'ul', 'li', 'strong', 'em', 'br'].map((tag) => [tag, PAGE_ATTRIBUTES] as const),
  ...DATA_SVG_ELEMENTS.filter((tag) => tag !== 'title').map((tag) => [tag, SVG_ATTRIBUTES] as const),
]);
/** SVG elements may close themselves (`<rect .../>`); the page's tags never do. */
const SELF_CLOSING: ReadonlySet<string> = new Set(DATA_SVG_ELEMENTS);
/**
 * The document's first bytes, exactly as the writer makes them: the doctype, the root, the charset and the blocking
 * CSP, compared whole (an extra source, a second policy or another order is refused).
 */
const DOCUMENT_HEADS: readonly string[] = (['light', 'dark'] as const).map(
  (scheme) => `<!doctype html><html lang="en" data-scheme="${scheme}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${xmlAttr(DATA_VIEW_DOCUMENT_CSP)}">`,
);
/** One token: a tag (no `<` or `>` inside) or a run of text (no `<` or `>`: the writer escapes both). */
const TOKEN = /<[^<>]*>|[^<>]+/y;
/** A tag as the writer writes it: lower-case name, then ` name="value"` pairs with no quote, `<` or `>` in a value. */
const TAG_SHAPE = /^<(\/?)([a-z][a-z0-9]*)((?: [a-zA-Z][a-zA-Z0-9-]*="[^"<>]*")*)(\/?)>$/;
const ATTRIBUTE = / ([a-zA-Z][a-zA-Z0-9-]*)="([^"]*)"/g;
/** CSS that could reach out or hide what it does: an address, an import, a script, an escape or an entity. */
const CSS_REACH = /url\s*\(|image-set\s*\(|@import|expression\s*\(|\\|&/i;
/** The `<meta name>` values the writer uses after the charset and the CSP; no other meta is written. */
const META_NAMES: ReadonlySet<string> = new Set(['color-scheme', 'dc-plan']);

const refuse = (): never => {
  throw new Error(UNTRUSTED_DATA_DOCUMENT);
};

/**
 * Refuses a data document that is not exactly what our writers make (QA WP-D1g rounds 1 and 2): it must start with the
 * writer's head and its whole CSP; its one style element holds CSS with no `<`, no address (`url(`, `image-set(`), no
 * `@import`, `expression(`, backslash or `&`; everything else is tags and escaped text; each tag is one the writers make,
 * written `<name name="value" ...>` with only the attribute names that tag takes, none twice; a `style` value reaches
 * nothing either; and the only metas are the charset, the CSP and ours. Text and attribute values are page text and are
 * never judged as markup, so a title such as "JavaScript: The Good Parts" or "a href= b" is drawn.
 */
export const assertTrustedDataDocument = (html: string): void => {
  const head = DOCUMENT_HEADS.find((start) => html.startsWith(start));
  if (head === undefined) refuse();
  // The style element: exactly one, no attributes, its CSS judged on its own and taken out of the token walk.
  const open = html.indexOf('<style>');
  const close = html.indexOf('</style>', open);
  if (open < 0 || close < 0 || html.indexOf('<style', open + 1) >= 0) refuse();
  const css = html.slice(open + '<style>'.length, close);
  if (css.includes('<') || CSS_REACH.test(css)) refuse();
  const rest = html.slice(head?.length ?? 0, open + '<style>'.length) + html.slice(close);
  let at = 0;
  while (at < rest.length) {
    TOKEN.lastIndex = at;
    const token = TOKEN.exec(rest);
    if (token === null) refuse();
    const text = token?.[0] ?? '';
    at += text.length;
    if (!text.startsWith('<')) continue;
    const shape = TAG_SHAPE.exec(text);
    if (shape === null) refuse();
    const [, closing = '', name = '', attributes = '', selfClosing = ''] = shape ?? [];
    const allowed = DOCUMENT_TAGS.get(name);
    if (allowed === undefined) refuse();
    if (closing !== '' && (attributes !== '' || selfClosing !== '')) refuse();
    if (selfClosing !== '' && !SELF_CLOSING.has(name)) refuse();
    const seen = new Map<string, string>();
    for (const pair of attributes.matchAll(ATTRIBUTE)) {
      const key = pair[1] ?? '';
      // A name the tag never takes, or one written twice (a browser keeps the first, so a repeat could hide a value).
      if (!(allowed?.has(key) ?? false) || seen.has(key)) refuse();
      seen.set(key, pair[2] ?? '');
    }
    const inline = seen.get('style');
    if (inline !== undefined && CSS_REACH.test(inline)) refuse();
    if (name === 'meta') {
      const metaName = seen.get('name');
      // The charset and the CSP are in the head checked above; after them, only our named metas.
      if (metaName === undefined || !META_NAMES.has(metaName) || !seen.has('content')) refuse();
    }
  }
};

// ---- sections ----

export type RowBox = { top: number; bottom: number };
export type Sections = { sections: { y: number; height: number }[]; tall: { row: number; height: number }[]; left: number };

/**
 * The document cut into sections (AD-D24): runs of whole rows whose height stays within `limit` CSS px, the header on
 * the first. A row is never cut in half, except one taller than `limit` on its own: that section is its top `limit` px
 * and the row is named in `tall`. At most `max` sections; the rest are counted in `left`. Pure.
 */
export const cutSections = (input: readonly RowBox[], docHeight: number, limit: number, max: number): Sections => {
  // Whole CSS px: a row's top rounded down and its bottom up, so a cut never lands inside a card.
  const rows = input.map((row) => ({ top: Math.floor(row.top), bottom: Math.ceil(row.bottom) }));
  const out: { y: number; height: number }[] = [];
  const tall: { row: number; height: number }[] = [];
  const end = Math.max(1, Math.ceil(docHeight));
  const room = Math.max(1, Math.floor(limit));
  let start = 0;
  let inSection = 0;
  let index = 0;
  while (index < rows.length) {
    const row = rows[index] as RowBox; // index < rows.length
    if (row.bottom - start <= room) {
      inSection += 1;
      index += 1;
      continue;
    }
    if (inSection > 0 && row.top > start) {
      // Cut just above this row; it starts the next section.
      out.push({ y: start, height: Math.round(row.top - start) });
      start = row.top;
      inSection = 0;
      continue;
    }
    // One row (with the header above it, on the first) taller than a section: its top only.
    out.push({ y: start, height: room });
    tall.push({ row: index, height: Math.round(row.bottom - row.top) });
    const next = rows[index + 1];
    start = next === undefined ? end : next.top;
    inSection = 0;
    index += 1;
  }
  if (start < end) {
    // What is left after the last row: the bottom padding and any note under the grid, within one section.
    if (inSection > 0 || out.length === 0) out.push({ y: start, height: Math.min(room, end - start) });
  }
  return { sections: out.slice(0, max).filter((one) => one.height > 0), tall, left: Math.max(0, out.length - max) };
};

// ---- the measure (isolated world; reads only our own fixed attributes) ----

/**
 * What the check measures in a drawn view: the plan fingerprint in the head, the document height, each part's box,
 * row, title cut, a table scene wider than its card, value boxes past the card, and each axis group's label boxes and
 * smallest font size. Constant text: nothing from the page is spliced into it.
 */
export const DATA_MEASURE_EXPRESSION = `(() => {
  const box = (el) => { const b = el.getBoundingClientRect(); return { x: b.left + window.scrollX, y: b.top + window.scrollY, w: b.width, h: b.height }; };
  const meta = document.querySelector('meta[name="dc-plan"]');
  const doc = document.documentElement;
  const parts = [];
  for (const section of document.querySelectorAll('section[data-dc-part]')) {
    if (parts.length >= 200) break;
    const title = section.querySelector('[data-dc-k="title"]');
    const body = section.querySelector('.dc-data-part-body');
    const scene = section.querySelector('.dc-data-scene');
    const own = box(section);
    const axes = [];
    for (const axis of section.querySelectorAll('[data-dc-k="axis-x"], [data-dc-k="axis-y"]')) {
      if (axes.length >= 8) break;
      const labels = [];
      let smallest = 0;
      for (const text of axis.querySelectorAll('text')) {
        if (labels.length >= 200) break;
        if (!text.textContent) continue;
        labels.push(box(text));
        const size = parseFloat(getComputedStyle(text).fontSize) || 0;
        if (smallest === 0 || size < smallest) smallest = size;
      }
      axes.push({ labels, smallest });
    }
    let valueOut = false;
    for (const value of section.querySelectorAll('[data-dc-k="value"]')) {
      const b = box(value);
      if (b.x + b.w > own.x + own.w + 0.5 || b.x < own.x - 0.5) valueOut = true;
    }
    parts.push({
      id: section.getAttribute('data-dc-part'),
      row: Number(section.getAttribute('data-dc-row')),
      box: own,
      titleCut: title !== null && title.scrollWidth > title.clientWidth + 1,
      sceneWider: body !== null && scene !== null && scene.getBoundingClientRect().width > body.clientWidth + 1,
      valueOut,
      axes,
    });
  }
  return { plan: meta ? meta.getAttribute('content') : null, height: Math.max(doc.scrollHeight, document.body ? document.body.scrollHeight : 0), parts };
})()`;

type Box = { x: number; y: number; w: number; h: number };
type MeasuredPart = { id: string; row: number; box: Box; titleCut: boolean; sceneWider: boolean; valueOut: boolean; axes: { labels: Box[]; smallest: number }[] };
type Measure = { plan: string | null; height: number; parts: MeasuredPart[] };

const fin = (value: unknown, max = 1e7): number | null => (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= max ? value : null);
const boxOf = (value: unknown): Box | null => {
  if (typeof value !== 'object' || value === null) return null;
  const { x, y, w, h } = value as Record<string, unknown>;
  const [bx, by, bw, bh] = [fin(x), fin(y), fin(w), fin(h)];
  return bx === null || by === null || bw === null || bh === null || bw < 0 || bh < 0 ? null : { x: bx, y: by, w: bw, h: bh };
};

/** The measure as it came back from the page (a plain value over CDP): checked, never trusted. */
export const readMeasure = (raw: unknown): Measure | null => {
  if (typeof raw !== 'object' || raw === null) return null;
  const value = raw as Record<string, unknown>;
  const height = fin(value.height);
  if (height === null || !Array.isArray(value.parts)) return null;
  const parts: MeasuredPart[] = [];
  for (const entry of value.parts.slice(0, 200)) {
    if (typeof entry !== 'object' || entry === null) continue;
    const one = entry as Record<string, unknown>;
    const own = boxOf(one.box);
    const row = fin(one.row, 10_000);
    if (typeof one.id !== 'string' || !DATA_ID_PATTERN.test(one.id) || own === null || row === null || !Number.isInteger(row) || row < 0) continue;
    const axes = Array.isArray(one.axes)
      ? one.axes.slice(0, 8).map((axis) => {
          const a = (typeof axis === 'object' && axis !== null ? axis : {}) as Record<string, unknown>;
          const labels = Array.isArray(a.labels) ? a.labels.slice(0, 200).flatMap((label) => boxOf(label) ?? []) : [];
          return { labels, smallest: fin(a.smallest, 1_000) ?? 0 };
        })
      : [];
    parts.push({ id: one.id, row, box: own, titleCut: one.titleCut === true, sceneWider: one.sceneWider === true, valueOut: one.valueOut === true, axes });
  }
  return { plan: typeof value.plan === 'string' && PLAN_PATTERN.test(value.plan) ? value.plan : null, height, parts };
};

/** Two label boxes that cover each other by more than a pixel each way. */
const overlaps = (a: Box, b: Box): boolean => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1;

/** An axis whose labels overlap or are drawn under 10 px (AD-D24 `data-axis-unreadable`). */
export const axisUnreadable = (axes: readonly { labels: readonly Box[]; smallest: number }[]): boolean =>
  axes.some((axis) => (axis.smallest > 0 && axis.smallest < 10) || axis.labels.some((label, i) => axis.labels.some((other, j) => j > i && overlaps(label, other))));

// ---- the adapter ----

export type DataCheckDeps = {
  /** view.json (its saved themes); default beside settings.json; null reads none (every scheme a stand-in). */
  viewFile?: string | null;
  /** One engine for the adapter's life (its memo serves plan, render and inspect). Default: a new one. */
  engine?: DataEngine;
  timeZone?: string;
  /** The window's locale, instead of the one view.json holds (tests). */
  locale?: string;
  /** Whether this runtime formats in a locale (tests stand in a runtime without the data). */
  localeSupported?: (locale: string) => boolean;
  /** All the views' compute in one plan (default `DATA_CHECK_COMPUTE_MS`). Tests shorten it. */
  computeMs?: number;
  now?: () => number;
  /** The key that signs live rows; default the one beside settings.json. */
  keyFile?: string;
  /** The source kinds this build offers (tests). */
  kinds?: readonly SourceKind[];
};

export type DataCheck = {
  check: CheckAdapter;
  renderTrusted: (dir: string, signal: AbortSignal, part?: LookPart) => Promise<TrustedRender>;
  lookParts: (dir: string, signal: AbortSignal) => Promise<LookPart[]>;
};

/** The counts `dc check` prints first: datasets, parts and story steps, or null when data.json can't be read. */
export const readDataFacts = async (dir: string): Promise<{ datasets: number; parts: number; steps: number } | null> => {
  const page = await readPage(path.basename(dir), dir).catch(() => null);
  if (page === null || page.parsed.definition === null) return null;
  const definition = page.parsed.definition;
  return { datasets: definition.datasets.length, parts: definition.parts.length, steps: (definition.story ?? []).length };
};

/** Why a live source doesn't refresh, as the check's detail says it. */
const UNAPPROVED_PROJECT = 'approved for another project than the page has now';
const UNAPPROVED_WORDS = { pending: 'not approved yet', changed: 'changed since it was approved', declined: 'the user declined it' } as const;

type Loaded = { key: string; slug: string; page: PageFiles; datasets: PageDataset[]; live: LiveRecord };
/** A view's numbers, and the filter values the engine refused for it. */
type Queried = { results: PartResult[]; rejected: { filter: string; message: string }[]; filterOptions: Record<string, { values: string[] }> };
type Stashed = { plan: ViewPlan; screen: string; viewport: DataViewport; width: DataLookWidth; titles: Map<string, string>; kinds: Map<string, string>; estimates: ReturnType<typeof dataViewEstimates> };

const LAYOUT_CODES: ReadonlySet<CheckCode> = new Set<CheckCode>(['data-label-cut', 'data-axis-unreadable', 'data-table-clipped', 'data-number-clipped']);

/**
 * A finding's detail from the page's own text (a part's title, a dataset's): one line, nothing invisible
 * (`stripInvisible`: bidi and other controls, zero-width marks, tag characters, variation selectors and every other
 * character that draws as nothing, so the agent reads only what the user can see), and no markup: `<` and `>` become
 * `‹` and `›`, so a title like `</style><script>` reaches a report, a CLI line or the Checks list as plain words, never
 * as a tag.
 */
export const dataDetail = (text: string): string => cleanDetail(stripInvisible(text.replace(/\uFEFF/g, '').replace(/\s+/g, ' ')).replace(/</g, '‹').replace(/>/g, '›'), CHECK_DETAIL_MAX);

const detailOf = (text: string): string | undefined => {
  const clean = dataDetail(text);
  return clean === '' ? undefined : clean;
};

/**
 * At most `CHECK_FINDINGS_PER_CODE` of each code at each view and width, then one "and N more" finding (`field:
 * 'more'`) at that same view and width, so a measured view can replace a static view's findings and their count
 * together.
 */
export const capDataFindings = (findings: readonly CheckFindingData[]): CheckFindingData[] => {
  const out: CheckFindingData[] = [];
  const seen = new Map<string, { n: number; first: CheckFindingData }>();
  for (const finding of findings) {
    if (finding.params?.field === 'more') {
      out.push(finding);
      continue;
    }
    const key = JSON.stringify([finding.code, finding.screen, finding.viewport]);
    const known = seen.get(key) ?? { n: 0, first: finding };
    known.n += 1;
    seen.set(key, known);
    if (known.n <= CHECK_FINDINGS_PER_CODE) out.push(finding);
  }
  for (const { n, first } of seen.values()) {
    if (n > CHECK_FINDINGS_PER_CODE) out.push({ code: first.code, file: null, screen: first.screen, viewport: first.viewport, params: { count: n - CHECK_FINDINGS_PER_CODE, field: 'more' } });
  }
  return out;
};

const ISSUE_CODE: Readonly<Record<DataIssue['rule'], CheckCode>> = {
  definition: 'data-definition',
  'missing-dataset': 'data-missing-dataset',
  'missing-column': 'data-missing-column',
  'no-explain': 'data-no-explain',
};

/**
 * One static issue as a finding: its code, the part's id when there is one, and as the detail (data, for the agent) its
 * sentence followed by where it is in data.json, such as `(at parts[3].compare.label)`. The finding's own sentence
 * comes from the code and never names a path.
 */
export const issueFinding = (issue: DataIssue): CheckFindingData => {
  const detail = detailOf(issue.field === null ? issue.message : `${issue.message} (at ${issue.field})`);
  return {
    code: ISSUE_CODE[issue.rule],
    file: 'data.json',
    screen: null,
    viewport: null,
    ...(issue.part !== null && DATA_ID_PATTERN.test(issue.part) ? { params: { part: issue.part } } : {}),
    ...(detail !== undefined ? { detail } : {}),
  };
};

/** The layout findings a plan's estimates give for one view and width (AD-D24 "Findings"), in the plan's order. */
export const estimateFindings = (estimates: ReturnType<typeof dataViewEstimates>, where: { screen: string; viewport: DataViewport }): CheckFindingData[] => {
  const out: CheckFindingData[] = [];
  for (const part of estimates.parts) {
    const base = { file: null, screen: where.screen, viewport: where.viewport } as const;
    const params = DATA_ID_PATTERN.test(part.id) ? { part: part.id } : {};
    const detail = detailOf(part.title) === undefined ? {} : { detail: detailOf(part.title) };
    const push = (code: CheckCode, extra: Record<string, number> = {}): void => {
      out.push({ code, ...base, params: { ...params, ...extra }, ...detail });
    };
    if (part.titleCut) push('data-label-cut');
    const m = part.measures;
    if (m !== null) {
      if (m.axisUnreadable) push('data-axis-unreadable');
      if (m.columns !== null && m.columns.shown < m.columns.total) push('data-table-clipped', { count: m.columns.shown, max: m.columns.total });
      if (m.valueClipped) push('data-number-clipped');
      if (m.legendLines > 3 || m.series > 8) push('data-legend-crowded', { count: m.series, max: m.legendLines });
    }
    if (part.textClipped) push('data-text-clipped');
  }
  return out;
};

export const createDataCheckAdapter = (deps: DataCheckDeps = {}): DataCheck => {
  const timeZone = deps.timeZone ?? serviceZone();
  // The engine works as the service's does (en-US): the window gets its results from there.
  const engine = deps.engine ?? createDataEngine({ yieldNow: setImmediateYield, timeZone, locale: DATA_CHECK_LOCALE });
  const computeMs = deps.computeMs ?? DATA_CHECK_COMPUTE_MS;
  const now = deps.now ?? Date.now;
  const keyFile = deps.keyFile ?? dataKeyFilePath();
  const viewFile = deps.viewFile === undefined ? path.join(path.dirname(settingsFilePath()), VIEW_FILE) : deps.viewFile;

  /** Results per page state and query, so plan, render and inspect never work a view out twice in a run. */
  const results = new Map<string, Promise<Queried>>();
  /** Plans drawn by `renderTrusted`, by fingerprint, for `inspect` (which is given no folder). */
  const stash = new Map<string, Stashed>();

  const stopIfAborted = (signal: AbortSignal): void => {
    if (signal.aborted) throw new Error('The data page check ran out of time before the page was worked out.');
  };

  const load = async (dir: string): Promise<Loaded> => {
    const slug = path.basename(dir);
    const page = await readPage(slug, dir);
    // Slash dates no value decides are read in the window's order, as the window reads them. The order changes the
    // results without changing a file, so it is part of the key.
    const order = deps.locale !== undefined ? (localeDateOrderOf(deps.locale) ?? undefined) : await windowDateOrder(viewFile);
    const again = async () => (await readPageLive(dir, slug, keyFile)).live;
    const live = await again();
    const datasets = await pageDatasets(page, order, { live, again, now, ...(deps.kinds === undefined ? {} : { kinds: deps.kinds }) });
    const key = JSON.stringify([page.sha, order ?? null, datasets.map((one) => (one.source === null ? `x:${one.failed ?? ''}` : [one.source.key, one.asOf, one.stale]))]);
    return { key, slug, page, datasets, live };
  };

  type Saved = { themes: ViewThemes; locale: string; localeStandIn: null | 'none' | 'unsupported' };
  /** What the window last reported in view.json: its themes and its locale (checked again here). */
  const readSaved = async (): Promise<Saved> => {
    const of = (themes: ViewThemes, reported: string | null): Saved => {
      const chosen = dataCheckLocale(deps.locale ?? reported, deps.localeSupported);
      return { themes, locale: chosen.locale, localeStandIn: chosen.standIn };
    };
    if (viewFile === null) return of({}, null);
    const read = await readOwnFileBounded(viewFile, VIEW_FILE_READ_MAX).catch(() => null);
    if (read === null || read.kind !== 'ok') return of({}, null);
    try {
      const raw = JSON.parse(read.text) as unknown;
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return of({}, null);
      const record = raw as Record<string, unknown>;
      return of(parseViewThemes(record.themes), typeof record.locale === 'string' ? record.locale : null);
    } catch {
      return of({}, null);
    }
  };

  /** A story step's own filters, the ones the window puts on top of the page's when it asks for that step. */
  const stepFiltersOf = (loaded: Loaded, view: ViewPlanView): Record<string, FilterValue> =>
    view.kind === 'step' ? stepOwnFilters(loaded.page.definition, loaded.page.definition.story?.[view.step - 1]?.filters ?? {}) : {};

  /** The query the window sends for a view (`data-view.ts`): the dashboard, or one story step under its own filters. */
  const resultsFor = (loaded: Loaded, view: ViewPlanView): Promise<Queried> => {
    const steps = loaded.page.definition.story ?? [];
    const stepId = view.kind === 'step' ? steps[view.step - 1]?.id : undefined;
    if (view.kind === 'step' && stepId === undefined) return Promise.resolve({ results: [], rejected: [], filterOptions: {} });
    const body = view.kind === 'step' && stepId !== undefined ? { filters: stepFiltersOf(loaded, view), view: 'story' as const, step: stepId } : { filters: {}, view: 'dashboard' as const };
    const memoKey = JSON.stringify([loaded.key, body]);
    const known = results.get(memoKey);
    if (known !== undefined) return known;
    const started = engine.query({ definition: loaded.page.definition, datasets: loaded.datasets, body }).then(({ results: parts, rejected, filterOptions }): Queried => ({ results: parts, rejected, filterOptions }));
    // A run keeps a handful of views; older page states go first.
    if (results.size >= STASH_MAX) results.delete(results.keys().next().value ?? '');
    results.set(memoKey, started);
    started.catch(() => results.delete(memoKey));
    return started;
  };

  /** `planDataView` called exactly as the window calls it (`data-view.ts`), at this width and view. */
  const planOf = (loaded: Loaded, view: ViewPlanView, width: number, queried: Queried, locale: string): ViewPlan => {
    return planSaying({ slug: loaded.slug, title: loaded.page.title, definition: loaded.page.definition, results: queried.results, width, view, locale, timeZone }, stepFiltersOf(loaded, view), queried.rejected, queried.filterOptions);
  };

  const schemesOf = (loaded: Loaded, themes: ViewThemes): { page: 'light' | 'dark'; other: 'light' | 'dark' } => {
    const appearance = loaded.page.definition.appearance;
    const page = appearance === 'light' || appearance === 'dark' ? appearance : (themes.last ?? 'light');
    return { page, other: page === 'dark' ? 'light' : 'dark' };
  };

  const tokensOf = (themes: ViewThemes, scheme: 'light' | 'dark'): { tokens: ChromeTokens; standIn: boolean } => resolveChromeTokens(scheme, themes[scheme]);

  // ---- static ----

  const staticPass: CheckAdapter['static'] = async (dir, signal) => {
    const loaded = await load(dir);
    stopIfAborted(signal);
    const findings: CheckFindingData[] = dataStaticIssues(loaded.page.definition, loaded.page.parsed.warnings).map(issueFinding);
    if (loaded.page.parsed.definition === null) return { findings: capDataFindings(findings) };
    // Datasets with no rows: a file that isn't there, a link, a kind this build doesn't read, or rows that can't be read.
    const rowless = new Set<string>();
    for (const one of loaded.datasets) {
      const title = one.dataset.title || one.id;
      let failed = one.source === null ? (one.failed ?? 'it has no rows yet') : null;
      let outside = false;
      if (one.source !== null) {
        const read = await engine.store.load(one.source);
        if (!read.ok) {
          failed = read.message;
          outside = read.outside === true;
        } else if (read.table.store.rowCount === 0) rowless.add(one.id);
      }
      stopIfAborted(signal);
      const say = (field: string, words: string): void => {
        const detail = detailOf(words);
        findings.push({ code: 'data-stale', file: 'data.json', screen: null, viewport: null, params: { field }, ...(detail !== undefined ? { detail } : {}) });
      };
      if (failed !== null) rowless.add(one.id);
      if (failed !== null) say(outside ? 'outside' : 'failed', `${title}: ${failed}`);
      else if (one.stale) say('stale', title);
      const source = one.dataset.source;
      if ((source.kind === 'web' || source.kind === 'agent') && (deps.kinds ?? DATA_SOURCE_KINDS_SHIPPED).includes(source.kind)) {
        const state = approvalState(source, loaded.live.approvals[one.id], loaded.page.project);
        if (state !== 'approved') say('unapproved', `${title}: ${projectAsk(source, loaded.live.approvals[one.id], loaded.page.project) === null ? UNAPPROVED_WORDS[state] : UNAPPROVED_PROJECT}`);
      }
    }
    const dashboard: ViewPlanView = { kind: 'dashboard' };
    const queried = await resultsFor(loaded, dashboard);
    const partResults = queried.results;
    stopIfAborted(signal);
    /** A calculation has no rows when the source it is worked out from has none. */
    const sourceOf = (id: string): string => {
      const seen = new Set<string>();
      let at = id;
      for (;;) {
        const source = loaded.page.definition.datasets.find((dataset) => dataset.id === at)?.source;
        if (source?.kind !== 'calc' || seen.has(at)) return at;
        seen.add(at);
        at = source.from;
      }
    };
    // The dashboard was asked with nothing picked, so what it refused is a filter's own default.
    for (const one of queried.rejected) {
      const filter = loaded.page.definition.filters?.find((each) => each.id === one.filter);
      const detail = detailOf(`${filter?.label ?? one.filter} can't start as ${JSON.stringify(filter?.default)}. ${one.message}`);
      findings.push({ code: 'data-definition', file: 'data.json', screen: null, viewport: null, params: { field: 'filter-default' }, ...(detail !== undefined ? { detail } : {}) });
    }
    // A step whose filter the data refuses is drawn without it, so the story says something its numbers don't.
    for (const [index, step] of (loaded.page.definition.story ?? []).slice(0, DATA_STORY_STEPS_MAX).entries()) {
      const view: ViewPlanView = { kind: 'step', step: index + 1 };
      const own = stepFiltersOf(loaded, view);
      if (Object.keys(own).length === 0) continue;
      const { rejected } = await resultsFor(loaded, view);
      stopIfAborted(signal);
      for (const one of rejected) {
        if (!Object.hasOwn(own, one.filter)) continue;
        const filter = loaded.page.definition.filters?.find((each) => each.id === one.filter);
        // With no rows to look in, every value is refused. The cause is said above, and the step's value may well be right.
        if (filter?.target.some((target) => rowless.has(sourceOf(target.dataset))) === true) continue;
        const label = filter?.label ?? one.filter;
        const detail = detailOf(`Step ${index + 1}${step.title === undefined ? '' : `, ${step.title}`}: ${label} can't be ${JSON.stringify(own[one.filter])}. ${one.message}`);
        findings.push({ code: 'data-definition', file: 'data.json', screen: null, viewport: null, params: { field: 'step-filter' }, ...(detail !== undefined ? { detail } : {}) });
      }
    }
    const { themes, locale, localeStandIn } = await readSaved();
    // The window's locale, or en-US and a note saying so (the estimates and the pictures are written in it).
    if (localeStandIn !== null) findings.push({ code: 'data-locale-stand-in', file: null, screen: null, viewport: null, params: { field: localeStandIn } });
    const full = planOf(loaded, dashboard, DATA_CHECK_FULL_WIDTH, queried, locale);
    for (const part of full.parts) {
      const params = DATA_ID_PATTERN.test(part.id) ? { params: { part: part.id } } : {};
      const title = part.title || part.text[0] || part.id;
      if (part.state === 'empty' || part.state === 'no-rows') findings.push({ code: 'data-chart-empty', file: null, screen: 'dashboard', viewport: null, ...params, ...(detailOf(title) !== undefined ? { detail: detailOf(title) } : {}) });
      else if (part.state === 'error' || part.state === 'too-many' || part.state === 'unknown') {
        const detail = detailOf(`${title}: ${part.message ?? ''}`);
        findings.push({ code: 'data-part-error', file: null, screen: 'dashboard', viewport: null, ...params, ...(detail !== undefined ? { detail } : {}) });
      }
    }
    // The layout at both check widths in the page's scheme, from the plan alone (no browser needed).
    const scheme = schemesOf(loaded, themes).page;
    const fontSize = tokensOf(themes, scheme).tokens.fontSize;
    for (const width of [DATA_CHECK_FULL_WIDTH, DATA_CHECK_BESIDE_CHAT_WIDTH] as const) {
      const plan = width === DATA_CHECK_FULL_WIDTH ? full : planOf(loaded, dashboard, width, queried, locale);
      findings.push(...estimateFindings(dataViewEstimates(plan, partResults, { locale, timeZone, fontSize }), { screen: 'dashboard', viewport: VIEWPORT_OF[width] }));
    }
    return { findings: capDataFindings(findings) };
  };

  // ---- plan ----

  const plan: CheckAdapter['plan'] = async (dir, signal, only) => {
    const loaded = await load(dir);
    const steps = (loaded.page.definition.story ?? []).slice(0, DATA_STORY_STEPS_MAX);
    // Which views: everything, or the names given (each one known, or the whole ask is refused).
    let dashboard = only === null;
    let wanted: number[] = only === null ? steps.map((_, i) => i + 1) : [];
    if (only !== null) {
      for (const name of only) {
        const step = STEP_NAME.exec(name);
        if (name === 'dashboard') dashboard = true;
        else if (name === 'story' && steps.length > 0) wanted = [...wanted, ...steps.map((_, i) => i + 1)];
        else if (step !== null && Number(step[1]) <= steps.length) wanted.push(Number(step[1]));
        else return { refused: dataViewsRefusal(steps.length) };
      }
      wanted = [...new Set(wanted)].sort((a, b) => a - b);
    }
    const { themes, locale } = await readSaved();
    const schemes = schemesOf(loaded, themes);
    const started = now();
    const parts: LookPart[] = [];
    let skipped = 0;
    let outOfTime = 0;
    const notes: CheckFindingData[] = [];
    const used = new Set<'light' | 'dark'>();

    const add = async (input: { view: 'dashboard' | 'step'; step?: number; width: DataLookWidth; scheme: 'light' | 'dark'; sections: number; measure: boolean }): Promise<void> => {
      const view: ViewPlanView = input.view === 'step' ? { kind: 'step', step: input.step ?? 1 } : { kind: 'dashboard' };
      const planned = planOf(loaded, view, input.width, await resultsFor(loaded, view), locale);
      parts.push(dataLookPart({ ...input, plan: planFingerprint(planned) }));
      used.add(input.scheme);
    };

    if (dashboard) {
      stopIfAborted(signal);
      await add({ view: 'dashboard', width: DATA_CHECK_FULL_WIDTH, scheme: schemes.page, sections: CHECK_SLICES_MAX, measure: true });
      await add({ view: 'dashboard', width: DATA_CHECK_BESIDE_CHAT_WIDTH, scheme: schemes.page, sections: CHECK_SLICES_MAX, measure: true });
      await add({ view: 'dashboard', width: DATA_CHECK_FULL_WIDTH, scheme: schemes.other, sections: 1, measure: false });
    }
    const pictured = wanted.slice(0, DATA_CHECK_STORY_STEPS_MAX);
    const past = wanted.slice(DATA_CHECK_STORY_STEPS_MAX);
    for (const step of pictured) {
      if (signal.aborted || now() - started > computeMs) {
        outOfTime += 1;
        continue;
      }
      await add({ view: 'step', step, width: DATA_CHECK_FULL_WIDTH, scheme: schemes.page, sections: 1, measure: true });
    }
    skipped = past.length + outOfTime;
    const total = parts.length + skipped;
    if (past.length > 0) notes.push({ code: 'data-check-partial', file: null, screen: null, viewport: null, params: { field: 'steps', count: parts.length, max: total, min: past[0] ?? 1 } });
    if (outOfTime > 0) notes.push({ code: 'data-check-partial', file: null, screen: null, viewport: null, params: { field: 'time', count: parts.length, max: total } });
    for (const scheme of ['light', 'dark'] as const) {
      if (used.has(scheme) && tokensOf(themes, scheme).standIn) notes.push({ code: 'data-theme-stand-in', file: null, screen: null, viewport: null, params: { scheme } });
    }
    return { parts, skipped, notes };
  };

  // ---- render ----

  const renderTrusted: DataCheck['renderTrusted'] = async (dir, signal, part) => {
    const loaded = await load(dir);
    stopIfAborted(signal);
    const { themes, locale } = await readSaved();
    // No part: the thumbnail, the dashboard at full width in the page's scheme.
    const checked = part === undefined ? checkDataPart(dataLookPart({ view: 'dashboard', width: DATA_CHECK_FULL_WIDTH, scheme: schemesOf(loaded, themes).page, sections: 1, measure: false, plan: '' })) : checkDataPart(part);
    if (checked === null) throw new Error("That view of the data page can't be pictured.");
    const view = viewOf(checked);
    const queried = await resultsFor(loaded, view);
    const partResults = queried.results;
    stopIfAborted(signal);
    const planned = planOf(loaded, view, checked.width, queried, locale);
    const { tokens } = tokensOf(themes, checked.scheme);
    const html = viewPlanHtml(planned, partResults, { scheme: checked.scheme, tokens, locale, timeZone });
    assertTrustedDataDocument(html);
    const fingerprint = planFingerprint(planned);
    if (stash.size >= STASH_MAX) stash.delete(stash.keys().next().value ?? '');
    stash.set(`${fingerprint}|${checked.scheme}`, {
      plan: planned,
      screen: checked.screen,
      viewport: checked.viewport,
      width: checked.width,
      titles: new Map(planned.parts.map((one) => [one.id, one.title || one.text[0] || one.id])),
      kinds: new Map(planned.parts.map((one) => [one.id, one.kind])),
      estimates: dataViewEstimates(planned, partResults, { locale, timeZone, fontSize: tokens.fontSize }),
    });
    const limit = Math.floor(LOOK_SIDE_MAX / checked.scale);
    const height = Math.max(200, Math.min(limit, Math.ceil(planned.height + HEADER_GUESS)));
    return { html, width: planned.width, height, scale: checked.scale, scheme: checked.scheme };
  };

  // ---- inspect ----

  const inspect = async (part: LookPart, page: InspectPage, _signal: AbortSignal): Promise<InspectResult> => {
    const checked = checkDataPart(part);
    if (checked === null) return { findings: [], docHeight: 0, pngs: [] };
    const where = { file: null, screen: checked.screen, viewport: checked.viewport } as const;
    const measure = readMeasure(await page.evaluate(DATA_MEASURE_EXPRESSION, { awaitPromise: false }));
    const stashed = measure?.plan === null || measure === null ? undefined : stash.get(`${measure.plan}|${checked.scheme}`);
    // Plan equality (AD-D24): the document must be the plan the check planned for this view, or nothing is kept.
    if (measure === null || measure.plan !== checked.plan || stashed === undefined) {
      return { findings: [{ code: 'data-plan-mismatch', ...where }], docHeight: measure?.height ?? 0, pngs: [] };
    }
    const findings: CheckFindingData[] = [];
    // Rows as drawn: each row from the top of its highest card to the bottom of its lowest.
    const rows = new Map<number, RowBox>();
    for (const one of measure.parts) {
      const known = rows.get(one.row);
      const top = one.box.y;
      const bottom = one.box.y + one.box.h;
      rows.set(one.row, known === undefined ? { top, bottom } : { top: Math.min(known.top, top), bottom: Math.max(known.bottom, bottom) });
    }
    const ordered = [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, row]) => row);
    const limit = Math.floor(LOOK_SIDE_MAX / checked.scale);
    const cut = cutSections(ordered, measure.height, limit, checked.sections);
    const rowIds = [...rows.keys()].sort((a, b) => a - b);
    for (const tall of cut.tall) {
      const rowNo = rowIds[tall.row];
      for (const one of measure.parts.filter((entry) => entry.row === rowNo)) {
        const detail = detailOf(stashed.titles.get(one.id) ?? one.id);
        findings.push({ code: 'data-part-tall', ...where, params: { part: one.id, px: tall.height }, ...(detail !== undefined ? { detail } : {}) });
      }
    }
    // The other scheme's one-section picture is a colour proof: what it leaves out is the page scheme's own note.
    if (cut.left > 0 && checked.measure) findings.push({ code: 'data-check-partial', ...where, params: { field: 'sections', count: cut.left, max: checked.sections } });
    if (checked.measure) {
      const estimates = new Map(stashed.estimates.parts.map((one) => [one.id, one]));
      for (const one of measure.parts) {
        const detail = detailOf(stashed.titles.get(one.id) ?? one.id);
        const push = (code: CheckCode, extra: Record<string, number> = {}): void => {
          findings.push({ code, ...where, params: { part: one.id, ...extra }, ...(detail !== undefined ? { detail } : {}) });
        };
        const kind = stashed.kinds.get(one.id);
        // The scene's own geometry is the drawn SVG's (the same plan), so what it found cut stays found; the
        // measure adds what only the browser shows: HTML titles cut, labels drawn on top of each other.
        const scene = estimates.get(one.id)?.measures ?? null;
        if (one.titleCut) push('data-label-cut');
        if (axisUnreadable(one.axes) || scene?.axisUnreadable === true) push('data-axis-unreadable');
        const columns = scene?.columns ?? null;
        if (kind === 'table' && (one.sceneWider || (columns !== null && columns.shown < columns.total))) {
          push('data-table-clipped', columns === null ? {} : { count: columns.shown, max: columns.total });
        }
        if (kind === 'number' && (one.valueOut || one.sceneWider || scene?.valueClipped === true)) push('data-number-clipped');
      }
    }
    const pngs: string[] = [];
    for (const [index, section] of cut.sections.entries()) {
      const bytes = await page.capture({ x: 0, y: section.y, width: checked.width, height: section.height, beyond: true });
      pngs.push(await page.save(checked.name, index + 1, cut.sections.length, bytes));
    }
    return { findings, docHeight: Math.round(measure.height), pngs };
  };

  // ---- record and reconcile ----

  const record: NonNullable<CheckAdapter['record']> = (drawn) => ({
    artboards: drawn.flatMap(({ part, artboard }): ArtboardCheck[] => {
      const checked = checkDataPart(part);
      if (checked === null) return [];
      return [{ ...artboard, screen: checked.screen, viewport: checked.viewport, scheme: checked.scheme, ...(checked.plan !== '' ? { plan: checked.plan } : {}) }];
    }),
  });

  const reconcile: NonNullable<CheckAdapter['reconcile']> = ({ static: staticFindings, render, drawn }) => {
    const measured = new Set<string>();
    for (const { part, artboard } of drawn) {
      const checked = checkDataPart(part);
      if (checked !== null && checked.measure && checked.view === 'dashboard' && artboard.ok && artboard.pngs.length > 0) measured.add(`${checked.screen}|${checked.viewport}`);
    }
    const kept = staticFindings.filter((finding) => !(LAYOUT_CODES.has(finding.code) && measured.has(`${finding.screen ?? ''}|${finding.viewport ?? ''}`)));
    return { static: kept, render: capDataFindings(render) };
  };

  // ---- look ----

  const lookParts: DataCheck['lookParts'] = async (dir) => {
    const loaded = await load(dir);
    const { themes } = await readSaved();
    const scheme = schemesOf(loaded, themes).page;
    const steps = (loaded.page.definition.story ?? []).slice(0, DATA_STORY_STEPS_MAX);
    const make = (view: 'dashboard' | 'step' | 'part', extra: { step?: number; part?: string }): LookPart => dataLookPart({ view, ...extra, width: DATA_CHECK_FULL_WIDTH, scheme, sections: 1, measure: false, plan: '' });
    return [
      make('dashboard', {}),
      ...steps.map((_, i) => make('step', { step: i + 1 })),
      ...loaded.page.definition.parts.filter((one) => one.kind !== 'filter' && DATA_ID_PATTERN.test(one.id)).map((one) => make('part', { part: one.id })),
    ];
  };

  return {
    check: { static: staticPass, plan, inspect, partsMax: DATA_CHECK_PARTS_MAX, record, reconcile },
    renderTrusted,
    lookParts,
  };
};
