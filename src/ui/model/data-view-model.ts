// The words and rules of the data page view (documentation/specs/phase-4-data.md "States", technical AD-D14, AD-D16):
// which layout a surface gets, the host tokens the chart palette reads, what the live region says, the header's
// chips, a part's own As of, the one action a part offers in each state and its menu. Pure: no DOM.

import { chartPalette, systemTokensOfCss, type ChartPalette, type PaletteHostTokens } from '../../shared/data/scene/palette.ts';
import { formatValue } from '../../shared/data/scene/format.ts';
import type { DatasetStatus, DatasetView } from '../../shared/api.ts';
import { shownName } from '../../shared/data/formula/parse.ts';
import { couldNotLoad } from '../../shared/data/query/page.ts';
import type { TextNode } from '../../shared/data/types.ts';
import type { PlannedPart, ViewPlan } from '../../shared/data/view-plan.ts';
import { stripInvisible } from '../../shared/display-text.ts';
import type { Device } from './device-model.ts';
import { curlyApostrophes } from './format.ts';

export type DataLayout = 'page' | 'rail' | 'phone';

/** The phone is as the rail (one column, bottom cards), with its own touch sizes; the page has the popover trace. */
export const dataLayoutOf = (surface: 'page' | 'panel', device: Device): DataLayout => (device.form === 'phone' ? 'phone' : surface === 'page' ? 'page' : 'rail');

const PALETTE_KEYS = [
  'background',
  'elevated',
  'foreground',
  'muted',
  'border',
  'primary',
  'info',
  'success',
  'warning',
  'error',
  'successText',
  'errorText',
  'syntaxKeyword',
  'syntaxString',
  'syntaxNumber',
  'syntaxFunction',
  'syntaxType',
  'syntaxVariable',
  'syntaxOperator',
] as const;

export type DataPaletteInput = {
  /** `ready.theme.tokens` from the host, as the SDK sends it. */
  hostTokens: unknown;
  dark: boolean;
  /** `GET /data/:slug` `systemTokensCss`: the text of the page's `system/tokens.css`, when the folder holds a plain copy. */
  systemTokensCss?: unknown;
};

/**
 * The chart colours for one scheme (AD-D16): the page's design system copy first, else the host theme, else the
 * built-in colour-blind-safe set. A field that is not text counts as no copy. Pure and cheap, so a page change or a
 * theme switch just asks again.
 */
export const dataPaletteOf = (input: DataPaletteInput): ChartPalette =>
  chartPalette({ system: typeof input.systemTokensCss === 'string' ? systemTokensOfCss(input.systemTokensCss) : null, host: hostPaletteTokens(input.hostTokens), scheme: input.dark ? 'dark' : 'light' });

/**
 * The host theme's tokens (`ready.theme.tokens`, as the SDK sends them) the chart palette reads (AD-D16). Strings only;
 * the palette parses each colour itself. No background: null, and the palette uses its stand-in ground.
 */
export const hostPaletteTokens = (tokens: unknown): PaletteHostTokens | null => {
  if (typeof tokens !== 'object' || tokens === null) return null;
  const source = tokens as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const key of PALETTE_KEYS) {
    const value = source[key];
    if (typeof value === 'string' && value.length > 0 && value.length <= 200) out[key] = value;
  }
  if (out.background === undefined || out.foreground === undefined || out.muted === undefined) return null;
  // Safe: background, foreground and muted were checked just above; every other key is an optional string.
  return out as PaletteHostTokens;
};

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** What the live region says about the view now (one sentence or two); the empty view says its own message. */
export const viewStatus = (plan: ViewPlan): string => {
  if (plan.empty !== null) return plan.empty.message;
  const parts = plan.parts;
  const loading = parts.filter((p) => p.state === 'loading').length;
  if (loading > 0) return `Loading ${plural(loading, 'part')}.`;
  const failed = parts.filter((p) => p.state === 'error');
  const ready = parts.length - failed.length;
  const head = `${plural(ready, 'part')} ready.`;
  if (failed.length === 0) return head;
  const names = failed.slice(0, 3).map((p) => p.title || 'Untitled');
  const more = failed.length > 3 ? ` and ${failed.length - 3} more` : '';
  return `${head} ${failed.length} couldn’t be drawn: ${names.join(', ')}${more}.`;
};

/** A part's own As of, only when its data is from another time than the page's (the header says the page's). */
export const partAsOf = (part: Pick<PlannedPart, 'asOf'>, header: ViewPlan['header']): string | null => (part.asOf !== null && part.asOf !== header.asOf ? part.asOf : null);

export type PartAction = 'retry' | 'ask' | 'review' | 'reset-filters' | 'show-rows' | 'stop' | 'stop-all';

export const PART_ACTION_LABEL: Record<PartAction, string> = {
  retry: 'Try again',
  ask: 'Ask the agent',
  review: 'Review',
  'reset-filters': 'Reset filters',
  'show-rows': 'Show rows',
  stop: 'Stop',
  'stop-all': 'Stop all',
};

/** The one action a part's state offers (spec "States"); null when it offers none (drawn, loading, gone, newer). */
export const partStateAction = (part: Pick<PlannedPart, 'state'>): PartAction | null => {
  switch (part.state) {
    case 'error':
      return 'retry';
    case 'empty':
      return 'ask';
    case 'no-rows':
      return 'reset-filters';
    case 'too-many':
      return 'show-rows';
    default:
      return null;
  }
};

/** Sources the user can move on from the Sources sheet: never loaded, or waiting for an approval. */
const WAITS_FOR_THE_USER: ReadonlySet<DatasetStatus> = new Set(['never-loaded', 'not-approved', 'query-changed']);

/** Whether the Sources button carries its dot for a source in this status. */
export const sourceNeedsAttention = (status: DatasetStatus): boolean => WAITS_FOR_THE_USER.has(status) || status === 'failed' || status === 'unreadable' || status === 'held';

/**
 * The source being loaded now that a part can't be drawn without: the one its "Couldn't load …" names, or, for a
 * table worked out from another, the one that comes from. A part names at most one dataset of its own, and a number
 * over a formula none, so the message is what says which. data.json is untrusted.
 */
export const loadingSourceOf = <T extends Pick<DatasetView, 'id' | 'title' | 'status'>>(part: Pick<PlannedPart, 'state' | 'message'>, datasets: readonly T[], definition: unknown): T | null => {
  if (part.state !== 'empty' || typeof part.message !== 'string') return null;
  const written = (definition as { datasets?: unknown } | null | undefined)?.datasets;
  const from = (id: string): unknown => (Array.isArray(written) ? (written as ({ id?: unknown; source?: { from?: unknown } } | null)[]).find((one) => one?.id === id)?.source?.from : undefined);
  const named = datasets.find((one) => part.message?.startsWith(couldNotLoad(one.title, '').slice(0, -1)) === true);
  const seen = new Set<string>();
  for (let id: unknown = named?.id; typeof id === 'string' && !seen.has(id); id = from(id)) {
    seen.add(id);
    const at = datasets.find((one) => one.id === id);
    if (at?.status === 'refreshing') return at;
  }
  return null;
};

export const loadingWords = (title: string): string => `Loading ${shownName(title)}…`;

/**
 * A part whose source waits for the user offers the Sources sheet first, so a look costs no chat turn. While the source
 * loads, the only action is Stop, where Sources has it (`stops`: how many sources it would end, 0 for no Stop).
 */
export const partActionFor = (part: Pick<PlannedPart, 'state'>, datasetStatus: DatasetStatus | null, loading: { stops: number } | null = null): PartAction | null => {
  if (part.state === 'empty' && (loading !== null || datasetStatus === 'refreshing')) return loading === null || loading.stops === 0 ? null : loading.stops > 1 ? 'stop-all' : 'stop';
  return part.state === 'empty' && datasetStatus !== null && WAITS_FOR_THE_USER.has(datasetStatus) ? 'review' : partStateAction(part);
};

export type PartMenuId = 'trace' | 'formula' | 'show-rows' | 'copy-link';

const HAS_ROWS = new Set<PlannedPart['kind']>(['number', 'line', 'area', 'bar', 'scatter', 'combo', 'donut', 'table']);

/**
 * The part's ⋯ menu (AD-D14). Trace: a drawn headline number. Formula: a part that draws from a named formula.
 * Show rows: any part drawn from rows, also when it was too much to draw. Copy part link (AD-D18): any part that has a
 * picture to embed, whatever its state, unless it is gone.
 * Nothing while loading, on text and on a part this build can't draw (the menu button is then left out).
 */
export const partMenuEntries = (part: Pick<PlannedPart, 'kind' | 'state'>, facts: { hasValueMark: boolean; hasFormula?: boolean }): { id: PartMenuId; label: string }[] => {
  if (!HAS_ROWS.has(part.kind) || part.state === 'loading') return [];
  const out: { id: PartMenuId; label: string }[] = [];
  if (part.state === 'ok' && part.kind === 'number' && facts.hasValueMark) out.push({ id: 'trace', label: 'Where this number comes from' });
  // The formula in words and as written (the trace card shows it too, for the number it is about).
  if (part.state === 'ok' && facts.hasFormula === true) out.push({ id: 'formula', label: 'Formula' });
  if (part.state === 'ok' || part.state === 'too-many') out.push({ id: 'show-rows', label: 'Show rows' });
  if (part.state !== 'gone') out.push({ id: 'copy-link', label: 'Copy part link' });
  return out;
};

/** What Copy part link puts on the clipboard (AD-D18): `dc-part:<slug>#<part>`; null when the folder's name fits no link. */
export const partLink = (part: Pick<PlannedPart, 'ref'>): string | null => (part.ref === null ? null : `dc-part:${part.ref}`);

export const PART_LINK_COPIED = 'Part link copied. Paste it into a chat to show this part in a design.';
export const PART_LINK_NO_NAME = 'This part has no link, because the data page’s folder name has characters a link can’t hold.';
export const PART_LINK_NO_CLIPBOARD = 'Couldn’t reach the clipboard. The link is in this notification, so copy it from there.';

const RELOAD_KINDS = new Set<string>(['added', 'design', 'files', 'data', 'versions']);

/**
 * What a batch of change events means for the open data page: read it again (the agent wrote it, its rows or state
 * changed, the service restarted, the designs root changed), it is gone, or nothing. Gone wins over a reload.
 */
export const changeAction = (batch: { reset: boolean; events: readonly { slug: string | null; kind: string }[] }, slug: string): 'gone' | 'reload' | null => {
  let action: 'reload' | null = batch.reset ? 'reload' : null;
  for (const event of batch.events) {
    if (event.slug === slug && event.kind === 'removed') return 'gone';
    if ((event.slug === slug && RELOAD_KINDS.has(event.kind)) || (event.slug === null && event.kind === 'root')) action = 'reload';
  }
  return action;
};

// ---------------------------------------------------------------- what the service says about data.json

/** The warnings that mean data.json can't be drawn at all: the page says so instead of drawing an empty page. */
const BLOCKING: ReadonlySet<string> = new Set(['data-not-json', 'data-too-big', 'data-too-deep', 'data-schema', 'data-unreadable', 'data-link']);
/** Said by the page's own empty screen already. */
const SILENT: ReadonlySet<string> = new Set(['data-missing']);
const NOTICES_SHOWN = 3;

export type PageProblems = {
  /** data.json can't be drawn: the service's sentence. */
  blocked: string | null;
  /** The other warnings, plain sentences, a newer build's first; at most three. */
  notices: string[];
  /** How many more there are. */
  more: number;
  /** Written by a newer Design Chamber: what shows is read only. */
  newer: boolean;
};

const words = (text: string): string => curlyApostrophes(stripInvisible(String(text)).replace(/\s+/g, ' ').trim());

/** The page's warnings (`DataPageResponse.warnings`, untrusted) as the page shows them. */
export const pageProblemsOf = (warnings: readonly { code: string; message: string }[] | undefined): PageProblems => {
  const list = Array.isArray(warnings) ? warnings.filter((w) => typeof w?.code === 'string' && typeof w.message === 'string') : [];
  const block = list.find((w) => BLOCKING.has(w.code));
  if (block !== undefined) return { blocked: words(block.message) || 'data.json can’t be read, so this page can’t be shown.', notices: [], more: 0, newer: false };
  const newer = list.some((w) => w.code === 'data-newer');
  const ordered = [...list.filter((w) => w.code === 'data-newer'), ...list.filter((w) => w.code !== 'data-newer' && !SILENT.has(w.code))];
  const seen = new Set<string>();
  const all: string[] = [];
  for (const w of ordered) {
    const text = words(w.message);
    if (text === '' || seen.has(text)) continue;
    seen.add(text);
    all.push(text);
  }
  return { blocked: null, notices: all.slice(0, NOTICES_SHOWN), more: Math.max(0, all.length - NOTICES_SHOWN), newer };
};

// ---------------------------------------------------------------- a text part's name

/** How long a text part's name may run, as the plan cuts it. */
const TEXT_NAME_MAX = 60;

/**
 * A text part's accessible name with its values worked out (the plan only has the agent's text, `{{orders}}` and all):
 * the plan's label with its name swapped for the text as the card shows it. Other kinds, or no nodes yet: the plan's.
 */
export const textPartLabel = (part: Pick<PlannedPart, 'kind' | 'label' | 'text'>, nodes: readonly TextNode[] | null, opts: { locale: string; timeZone: string }): string => {
  if (part.kind !== 'text' || nodes === null || nodes.length === 0) return part.label;
  const shown = nodes
    .map((node) => (node.t === 'break' ? ' ' : node.t === 'value' ? formatValue(node.value, node.format, opts) : node.text))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  const name = Array.from(stripInvisible(shown)).slice(0, TEXT_NAME_MAX).join('').trim();
  if (name === '') return part.label;
  const planned = part.text[0]?.replace(/\s+/g, ' ').trim() ?? '';
  const cut = Array.from(planned).slice(0, TEXT_NAME_MAX).join('').trim();
  // The plan's label starts with its name (`<name>, text.`, `<name>, loading.`, `<name>. <why>`): keep the rest.
  return cut !== '' && part.label.startsWith(cut) ? name + part.label.slice(cut.length) : `${name}, text.`;
};

/** How many characters of a text part's words name it. */
const PART_NAME_MAX = 40;

/**
 * A part's name where it needs one (the rows sheet's title): its title; a text part (which has none) by its first words,
 * the agent's `{{formula}}` marks shown as their names, cut on a word with "…"; else "Text".
 */
export const partName = (part: Pick<PlannedPart, 'kind' | 'title' | 'text'>): string => {
  if (part.title !== '') return part.title;
  const words = stripInvisible(part.text.join(' ')).replace(/\{\{\s*([^}:]+?)(?::[^}]*)?\s*\}\}/g, '$1').replace(/\s+/g, ' ').trim();
  if (words === '') return 'Text';
  const chars = Array.from(words);
  if (chars.length <= PART_NAME_MAX) return words;
  const cut = chars.slice(0, PART_NAME_MAX).join('');
  const space = cut.lastIndexOf(' ');
  return `${(space > PART_NAME_MAX / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, '')}…`;
};
