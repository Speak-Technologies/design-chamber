// The trace card's words (documentation/specs/phase-4-data.md "Number tracing", technical AD-D14): where a number came
// from, from the service's trace answer. Every string in the answer is data (dataset titles, column names, the
// query): it is cleaned of control and direction marks and capped here, and drawn with textContent. Pure.

import type { DataTraceResponse } from '../../shared/api.ts';
import type { SourceKind } from '../../shared/data/types.ts';
import { stripDisplayControls, stripInvisible } from '../../shared/display-text.ts';
import { DATA_LABEL_MAX } from '../../shared/limits.ts';
import { drawnDataKey } from './data-marks-model.ts';

/** Lines of a query or address shown before Show all. */
export const TRACE_SOURCE_LINES = 3;
/** The whole source text kept for Show all. */
const SOURCE_TEXT_MAX = 20_000;
const FILTERS_SHOWN_MAX = 10;

const SOURCE_KIND: Record<SourceKind, string> = {
  file: 'File',
  saved: 'Saved rows',
  calc: 'Worked out from another dataset',
  web: 'Web address',
  agent: 'Through the agent',
};

const clean = (value: unknown, max = DATA_LABEL_MAX): string => {
  if (typeof value !== 'string') return '';
  return stripDisplayControls(value.slice(0, max * 2))
    .replace(/[\t ]+/gu, ' ')
    .trim()
    .slice(0, max);
};

const count = (n: unknown, locale: string): string => {
  const value = typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
  try {
    return new Intl.NumberFormat(locale).format(value);
  } catch {
    return new Intl.NumberFormat('en-US').format(value);
  }
};

export type TraceView = {
  /** The value as shown on the page. */
  shown: string;
  /** The unrounded value, only when it differs from what is shown. */
  exact: string | null;
  dataset: string;
  columns: string;
  /** "1,204 of 18,330 rows after filters: Region is EU" */
  rows: string;
  formula: { explain: string; text: string } | null;
  source: { kind: string; head: string; full: string; more: boolean; age: string | null; mark: string | null };
};

export const traceView = (answer: DataTraceResponse, locale: string): TraceView => {
  const shown = clean(answer.shown) || 'n/a';
  const raw = answer.raw;
  const rawText = typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : typeof raw === 'string' ? clean(raw) : '';
  const digits = (text: string): string => text.replace(/[^0-9.-]/gu, '');
  const exact = rawText !== '' && digits(rawText) !== digits(shown) && rawText !== shown ? rawText : null;
  const used = typeof answer.rowsUsed === 'number' ? answer.rowsUsed : 0;
  const total = typeof answer.rowsTotal === 'number' ? answer.rowsTotal : 0;
  const filters = (Array.isArray(answer.filters) ? answer.filters : []).slice(0, FILTERS_SHOWN_MAX).map((f) => clean(f)).filter(Boolean);
  let rows: string;
  if (filters.length > 0) rows = `${count(used, locale)} of ${count(total, locale)} rows after filters: ${filters.join(', ')}`;
  else if (used === total) rows = `All ${count(total, locale)} ${total === 1 ? 'row' : 'rows'}`;
  else rows = `${count(used, locale)} of ${count(total, locale)} rows`;

  // Lines first: the display clean removes line breaks with the other controls.
  const lines = (typeof answer.source?.text === 'string' ? answer.source.text.slice(0, SOURCE_TEXT_MAX) : '').split(/\r\n|\r|\n/u).map((line) => stripDisplayControls(line));
  const full = lines.join('\n');
  const kind = answer.source?.kind;
  return {
    shown,
    exact,
    dataset: clean(answer.dataset?.title) || clean(answer.dataset?.id) || 'Unnamed dataset',
    columns: (Array.isArray(answer.columns) ? answer.columns : []).map((c) => clean(c)).filter(Boolean).join(', '),
    rows,
    formula: answer.formula ? { explain: clean(answer.formula.explain, 300), text: clean(answer.formula.text, 500) } : null,
    source: {
      kind: typeof kind === 'string' && Object.hasOwn(SOURCE_KIND, kind) ? SOURCE_KIND[kind] : 'Source',
      head: lines.slice(0, TRACE_SOURCE_LINES).join('\n'),
      full,
      more: lines.length > TRACE_SOURCE_LINES,
      age: clean(answer.source?.age) || null,
      mark: clean(answer.source?.mark) || null,
    },
  };
};

/** The trace card's title. */
export const TRACE_TITLE = 'Where this number comes from';
/** How many characters of the group line are shown; past them it ends in "…" (the line wraps). */
const TRACE_WHAT_MAX = 300;

/**
 * Which group the card was opened on, its first line: the service's `group` for a grouped slice ("Other: 5 groups:
 * Plan 2, ..."), else the mark's own label ("March, EU"), cleaned of controls and bidi marks and bounded; null when
 * there is neither.
 */
export const traceWhat = (answer: { group?: unknown }, markLabel: string): string | null => {
  const pick = (value: unknown): string => {
    if (typeof value !== 'string') return '';
    const words = stripInvisible(value.slice(0, TRACE_WHAT_MAX * 4)).replace(/\s+/gu, ' ').trim();
    const chars = Array.from(words);
    return chars.length <= TRACE_WHAT_MAX ? words : `${chars.slice(0, TRACE_WHAT_MAX - 1).join('').trimEnd()}…`;
  };
  return pick(answer.group) || pick(markLabel) || null;
};

/** The card's accessible name: its title, and which group when known. */
export const traceDialogName = (what: string | null): string => (what === null ? TRACE_TITLE : `${TRACE_TITLE}: ${what}`);

/** Said to a screen reader when the number an open trace was about is no longer on the page after it was read again. */
export const TRACE_GONE = 'The number you were looking at changed, so its card closed.';

/** Said when an open trace was loaded again after the agent rewrote its number, and the working is different. */
export const TRACE_UPDATED = 'The number changed. The working is updated.';

/** Said when an open trace couldn't be loaded again after its number changed: the card closes rather than show old working. */
export const TRACE_RELOAD_FAILED = 'The number you were looking at changed, but where it comes from couldn’t be read again, so its card closed.';

/** What a trace says about the number, without the source's age (which changes by itself as time passes). */
const workingOf = (answer: DataTraceResponse): unknown => ({ ...answer, source: { ...answer.source, age: null } });

/** Whether a trace loaded again tells a different story: a new number, rows, filters, formula, source or group. */
export const traceWorkingChanged = (before: DataTraceResponse | null, after: DataTraceResponse): boolean => before === null || drawnDataKey(workingOf(before)) !== drawnDataKey(workingOf(after));
