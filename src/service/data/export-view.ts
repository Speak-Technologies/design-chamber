// The views a data export draws (documentation/specs/phase-4-data-technical.md AD-D19, AD-D16): the dashboard or each
// story step of a page, worked out by the data engine as the window asks for them (the filters the user chose to
// carry, else each filter's default; a story step's own filters on top), laid out by `planDataView` at the export's
// width, and drawn by `view-html.ts` as script-free trusted HTML with the page's palette (its design system copy when
// it holds one, else the window's last theme, else the stand-in theme).
//
// Reads only: the page's files through the routes' own readers (`DataExportSource`), view.json beside settings.json
// (bounded, own file only). Every document passes `assertTrustedDataDocument` before it is handed on.

import type { PartResult } from '../../shared/api.ts';
import type { DataJson, FilterValue } from '../../shared/data/types.ts';
import { resolveChromeTokens, type ChromeTokens } from '../../shared/data/chrome-tokens.ts';
import { systemTokensOfCss, type PaletteScheme, type PaletteSystemToken } from '../../shared/data/scene/palette.ts';
import { snapshotHtml, viewPlanHtml, type DrawnView } from '../../shared/data/view-html.ts';
import { planDataView, type ViewPlan, type ViewPlanView } from '../../shared/data/view-plan.ts';
import { DATA_STORY_STEPS_MAX } from '../../shared/limits.ts';
import { parseViewThemes, viewLocaleOf, type ViewThemes } from '../../shared/view.ts';
import { readOwnFileBounded } from '../root.ts';
import { assertTrustedDataDocument, dataCheckLocale } from './check-adapter.ts';
import type { DataEngine, EngineQuery } from './engine.ts';
import type { PageFiles } from './page.ts';
import { readSystemTokensCss } from './system-copy.ts';

/** What the export kinds read of the data routes (set by `registerDataRoutes`, so both read a page the same way). */
export type DataExportSource = {
  /** The page's folder under the data guard (slug pattern, containment, the type); throws the route's 404 or 409. */
  locate: (slug: string) => Promise<{ slug: string; dir: string }>;
  read: (slug: string, dir: string) => Promise<PageFiles>;
  /** The page's datasets as the engine reads them. */
  input: (page: PageFiles) => Promise<Omit<EngineQuery, 'body'>>;
  engine: () => DataEngine;
  /** view.json beside settings.json (the window's themes and locale), or null for none. */
  viewFile: () => string | null;
};

const VIEW_FILE_READ_MAX = 16 * 1024;

/** How a page is drawn for an export: its scheme, the chrome tokens, the palette's system tokens, locale and zone. */
export type ExportLook = { scheme: PaletteScheme; tokens: ChromeTokens; system: PaletteSystemToken[] | null; locale: string; timeZone: string };

const serviceZone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};

/** The window's saved themes and locale from view.json; none when it is missing, a link, too large or not JSON. */
const readView = async (viewFile: string | null): Promise<{ themes: ViewThemes; locale: string | null }> => {
  if (viewFile === null) return { themes: {}, locale: null };
  const read = await readOwnFileBounded(viewFile, VIEW_FILE_READ_MAX).catch(() => null);
  if (read === null || read.kind !== 'ok') return { themes: {}, locale: null };
  try {
    const raw = JSON.parse(read.text) as unknown;
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { themes: {}, locale: null };
    const record = raw as Record<string, unknown>;
    return { themes: parseViewThemes(record.themes), locale: viewLocaleOf(record.locale) };
  } catch {
    return { themes: {}, locale: null };
  }
};

/**
 * The look of an export: the page's own appearance when it sets one, else the scheme the window last showed, else
 * light; that scheme's saved tokens (or the stand-in set); the design system copy's tokens; the window's locale (or
 * en-US) and the service's time zone.
 */
export const exportLook = async (source: Pick<DataExportSource, 'viewFile'>, page: PageFiles, timeZone: string = serviceZone()): Promise<ExportLook> => {
  const { themes, locale } = await readView(source.viewFile());
  const appearance = page.definition.appearance;
  const scheme: PaletteScheme = appearance === 'light' || appearance === 'dark' ? appearance : (themes.last ?? 'light');
  const css = await readSystemTokensCss(page.dir);
  const system = css === null ? null : systemTokensOfCss(css);
  return { scheme, tokens: resolveChromeTokens(scheme, themes[scheme]).tokens, system: system !== null && system.length > 0 ? system : null, locale: dataCheckLocale(locale).locale, timeZone };
};

/** The story steps a page has (at most `DATA_STORY_STEPS_MAX`), counted from 1. */
export const storySteps = (page: PageFiles): number => Math.min((page.definition.story ?? []).length, DATA_STORY_STEPS_MAX);

/** The views of an export: the dashboard, or every story step in order. */
export const viewsOf = (page: PageFiles, view: 'dashboard' | 'story'): ViewPlanView[] =>
  view === 'dashboard' ? [{ kind: 'dashboard' }] : Array.from({ length: storySteps(page) }, (_, i): ViewPlanView => ({ kind: 'step', step: i + 1 }));

/** A step's own filters that the page declares and can apply to the rows it has (not one that asks the source). */
const stepOwn = (definition: DataJson, written: Readonly<Record<string, FilterValue>>): Record<string, FilterValue> =>
  Object.fromEntries(Object.entries(written).filter(([id]) => (definition.filters ?? []).some((filter) => filter.id === id && filter.asksSource === undefined)));

/** The definition with the values used in place of the defaults, so the header's chips say what the numbers are. */
const saying = (definition: DataJson, used: Readonly<Record<string, FilterValue>>): DataJson => ({
  ...definition,
  ...(definition.filters === undefined ? {} : { filters: definition.filters.map((filter) => (Object.hasOwn(used, filter.id) ? { ...filter, default: used[filter.id] } : filter)) }),
});

/** One view worked out and laid out at `width`: the query the window sends for it, under `filters`. */
export const planView = async (source: Pick<DataExportSource, 'engine'>, page: PageFiles, input: Omit<EngineQuery, 'body'>, view: ViewPlanView, width: number, look: ExportLook, filters: Record<string, FilterValue> = {}): Promise<DrawnView> => {
  const step = view.kind === 'step' ? (page.definition.story ?? [])[view.step - 1] : undefined;
  const used: Record<string, FilterValue> = { ...filters, ...stepOwn(page.definition, step?.filters ?? {}) };
  let results: PartResult[] = [];
  let rejected: { filter: string }[] = [];
  if (view.kind === 'dashboard') ({ results, rejected } = await source.engine().query({ ...input, body: { filters: used, view: 'dashboard' } }));
  else if (step !== undefined) ({ results, rejected } = await source.engine().query({ ...input, body: { filters: used, view: 'story', step: step.id } }));
  // A value the data no longer takes fell back to the default, so the chips do too.
  for (const one of rejected) delete used[one.filter];
  const plan = planDataView({ slug: page.slug, title: page.title, definition: saying(page.definition, used), results, datasets: input.datasets, width, view, locale: look.locale, timeZone: look.timeZone });
  return { plan, results };
};

const htmlOptions = (look: ExportLook) => ({ scheme: look.scheme, tokens: look.tokens, system: look.system, locale: look.locale, timeZone: look.timeZone });

/** One view as a trusted document for the offline browser (PNG and PDF). */
export const viewDocument = (view: DrawnView, look: ExportLook): string => {
  const html = viewPlanHtml(view.plan, view.results, htmlOptions(look));
  assertTrustedDataDocument(html);
  return html;
};

/**
 * The plan cut into pages at row boundaries (the PDF of a dashboard, AD-D19 "the dashboard cut into pages"): rows are
 * kept together while the page's grid stays within `gridMax` CSS px; a row taller than that is a page of its own (the
 * PDF stops it at its page cap and says so). Each page keeps the header, so the title and the "as of" line are on
 * every page; the "parts not shown" sentence only on the last. Pure.
 */
export const cutPlanIntoPages = (plan: ViewPlan, gridMax: number): ViewPlan[] => {
  if (plan.empty !== null || plan.rows.length === 0) return [plan];
  const groups: ViewPlan['rows'][] = [];
  let current: ViewPlan['rows'] = [];
  let top = 0;
  for (const row of plan.rows) {
    if (current.length > 0 && row.y + row.height - top + plan.padding > gridMax) {
      groups.push(current);
      current = [];
    }
    if (current.length === 0) top = row.y - plan.padding;
    current.push(row);
  }
  if (current.length > 0) groups.push(current);
  if (groups.length <= 1) return [plan];
  return groups.map((rows, index) => {
    const first = rows[0];
    const last = rows[rows.length - 1];
    // Both exist: every group holds at least one row.
    const shift = (first?.y ?? plan.padding) - plan.padding;
    const end = (last?.y ?? 0) + (last?.height ?? 0) - shift + plan.padding;
    const ids = new Set(rows.flatMap((row) => row.parts));
    return {
      ...plan,
      rows: rows.map((row) => ({ ...row, y: row.y - shift })),
      parts: plan.parts.filter((part) => ids.has(part.id)).map((part) => ({ ...part, box: { ...part.box, y: part.box.y - shift } })),
      height: end,
      omitted: index === groups.length - 1 ? plan.omitted : { parts: 0, hidden: plan.omitted.hidden },
    };
  });
};

/** The snapshot's line, in the window's locale and the service's zone. */
export const snapshotLine = (at: Date, look: Pick<ExportLook, 'locale' | 'timeZone'>): string => {
  let when: string;
  try {
    when = new Intl.DateTimeFormat(look.locale, { dateStyle: 'long', timeStyle: 'short', timeZone: look.timeZone }).format(at);
  } catch {
    when = at.toISOString().slice(0, 16).replace('T', ' ');
  }
  return `Snapshot from ${when.replace(/[\u202f\u00a0]/g, ' ')}. Numbers don't update.`;
};

/** The sentence when story steps were left out of a snapshot to keep it under its cap. */
export const stepsLeftOutSentence = (left: number, capMb: number): string =>
  `${left} story ${left === 1 ? "step isn't" : "steps aren't"} in this file, because it would be over ${capMb} MB.`;

/**
 * The single-file snapshot (static variant): the views in order, the first always, each later one only while the file
 * stays within `bytesMax`. Answers the document and how many views were left out; the document passes the same trusted
 * check as the check's own pictures (no script, no link, no address).
 */
export const snapshotDocument = (views: readonly DrawnView[], look: ExportLook, extra: { title: string; line: string; bytesMax: number; capMb: number }): { html: string; left: number } => {
  const options = htmlOptions(look);
  // Measure each view in a document of its own (head and style included), so the sum is an upper bound.
  const kept: DrawnView[] = [];
  let bytes = 0;
  for (const view of views) {
    const size = Buffer.byteLength(snapshotHtml([view], options, { title: extra.title, notes: [] }), 'utf8');
    if (kept.length > 0 && bytes + size > extra.bytesMax) break;
    kept.push(view);
    bytes += size;
  }
  const left = views.length - kept.length;
  const notes = [extra.line, ...(left > 0 ? [stepsLeftOutSentence(left, extra.capMb)] : [])];
  const html = snapshotHtml(kept, options, { title: extra.title, notes });
  assertTrustedDataDocument(html);
  return { html, left };
};
