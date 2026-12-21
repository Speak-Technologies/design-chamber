// The words and rules of the Sources panel (documentation/specs/phase-4-data.md "The Sources panel", "States";
// technical §8): the order of the sources, each one's kind, size, age and status chip, which of its actions it offers
// on this device, the panel's head line and its empty state. Pure: no DOM.

import type { DatasetStatus, DatasetView } from '../../shared/api.ts';
import type { SourceKind } from '../../shared/data/types.ts';
import { shownName } from '../../shared/data/read/bytes.ts';
import { stripInvisible } from '../../shared/display-text.ts';
import { curlyApostrophes, plural } from './format.ts';

export const SOURCES_TITLE = 'Sources';

/** A source's title as shown: data.json is the agent's, so its control and bidi marks go; never empty. */
export const sourceTitleOf = (dataset: Pick<DatasetView, 'title' | 'id'>): string => stripInvisible(dataset.title).replace(/\s+/g, ' ').trim() || dataset.id;
/** Words from the page's definition or the service, shown as text without invisible or bidi marks. */
const shownWords = (text: string): string => curlyApostrophes(stripInvisible(text).trim());
/** A page a newer Design Chamber wrote: read here, never written. */
export const SOURCES_READ_ONLY = 'A newer Design Chamber wrote this page, so its sources can’t be changed here. Ask the agent in the chat instead.';
/** Why a page's sources can't be changed here: a newer build wrote it, or its data.json can't be read right now. */
export type SourcesLock = 'newer' | 'broken';
/** The panel's line for a locked page (the service would refuse a change too). */
export const sourcesLockLine = (lock: SourcesLock): string =>
  lock === 'newer' ? SOURCES_READ_ONLY : 'data.json can’t be read right now, so sources can’t be changed until it’s fixed. Ask the agent in the chat.';
export const SOURCES_EMPTY = 'No sources yet. Add a CSV, TSV or JSON file and the agent can build charts from it.';
export const SOURCES_EMPTY_ACTION = 'Add file…';

export const KIND_LABEL: Readonly<Record<SourceKind, string>> = Object.freeze({
  file: 'File',
  web: 'Web address',
  agent: 'Through the agent',
  saved: 'Saved rows',
  calc: 'Calculated',
});

export type ChipTone = 'success' | 'warning' | 'error' | 'info' | 'muted';

/** The status chip: words always, a tone beside them (never colour alone). Fresh says nothing more than its age. */
export const STATUS_CHIP: Readonly<Record<DatasetStatus, { label: string; tone: ChipTone }>> = Object.freeze({
  fresh: { label: 'Fresh', tone: 'success' },
  stale: { label: 'Stale', tone: 'warning' },
  refreshing: { label: 'Refreshing', tone: 'info' },
  failed: { label: 'Couldn’t refresh', tone: 'error' },
  'not-approved': { label: 'Not approved for refresh', tone: 'info' },
  'query-changed': { label: 'Query changed', tone: 'warning' },
  held: { label: 'Rows held back', tone: 'error' },
  declined: { label: 'Declined', tone: 'muted' },
  'never-loaded': { label: 'Not read yet', tone: 'muted' },
  'changed-outside': { label: 'Changed outside', tone: 'warning' },
  unreadable: { label: 'Couldn’t read', tone: 'error' },
});

const RANK: Readonly<Record<DatasetStatus, number>> = Object.freeze({
  failed: 0,
  unreadable: 0,
  held: 0,
  'changed-outside': 1,
  'query-changed': 1,
  stale: 1,
  'not-approved': 1,
  refreshing: 2,
  'never-loaded': 2,
  declined: 2,
  fresh: 2,
});

/** The spec's order: failed and held back first, then stale, then the rest, each group by name. */
export const orderSources = (datasets: readonly DatasetView[]): DatasetView[] =>
  [...datasets].sort((a, b) => (RANK[a.status] ?? 2) - (RANK[b.status] ?? 2) || a.title.localeCompare(b.title, 'en', { sensitivity: 'base' }) || a.id.localeCompare(b.id));

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "just now", "12 min ago", "3 h ago", "2 days ago": short, the same on every computer. Empty for no time. */
export const ageText = (iso: string | null, nowMs: number): string => {
  const then = iso === null ? Number.NaN : Date.parse(iso);
  if (!Number.isFinite(then)) return '';
  const diff = Math.max(0, nowMs - then);
  if (diff < MINUTE) return 'just now';
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)} min ago`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)} h ago`;
  const days = Math.floor(diff / DAY);
  return days === 1 ? 'yesterday' : `${days} days ago`;
};

const grouped = (n: number): string => {
  const whole = Math.trunc(Math.abs(n)).toString();
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
};

/** "50,000 rows × 6 columns"; "6 columns" when the rows are not known yet. */
export const shapeText = (rows: number | null, columns: number): string => {
  const cols = `${grouped(columns)} ${columns === 1 ? 'column' : 'columns'}`;
  return rows === null ? cols : `${grouped(rows)} ${rows === 1 ? 'row' : 'rows'} × ${cols}`;
};

/** "820 B", "14 KB", "1.4 MB", "48 MB": the size a file manager shows (1 KB = 1,000 bytes). */
export const sizeText = (bytes: number | null): string | null => {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return null;
  if (bytes < 1000) return `${Math.round(bytes)} B`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
  const mb = bytes / 1_000_000;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
};

export type SourceActionId = 'replace' | 'reveal' | 'remove';
export type SourceAction = { id: SourceActionId; label: string; disabled: boolean; reason: string | null; destructive: boolean };

export const REVEAL_REASON_PHONE = 'Show in folder works on the computer that runs OpenChamber.';

export type SourceRowView = {
  id: string;
  title: string;
  kind: string;
  /** The file's name for a file source, else the source's own summary. */
  detail: string;
  meta: string;
  chip: { label: string; tone: ChipTone } | null;
  /** The reason a source couldn't be read or refreshed, as a sentence. */
  problem: string | null;
  badValues: string | null;
  usedBy: string | null;
  actions: SourceAction[];
};

/**
 * One source's row. `phone`: what acts on the computer (Show in folder) is left out, as the viewer menu does.
 * Replace file is for files only; every source can be removed (with Undo).
 */
export const sourceRow = (dataset: DatasetView, input: { nowMs: number; phone: boolean; readOnly?: boolean }): SourceRowView => {
  const file = dataset.kind === 'file' ? dataset.source.file : null;
  const age = ageText(dataset.acceptedAt, input.nowMs);
  // A calculated source has no columns of its own until the page works it out: never "0 columns".
  const shape =
    dataset.kind === 'calc' && dataset.columns === 0
      ? dataset.rows === null
        ? 'Worked out from another source'
        : `${grouped(dataset.rows)} ${dataset.rows === 1 ? 'row' : 'rows'}`
      : shapeText(dataset.rows, dataset.columns);
  const meta = [shape, sizeText(dataset.bytes), age === '' ? null : `Read ${age}`].filter((part): part is string => part !== null && part !== '').join(' · ');
  const chip = dataset.status === 'fresh' ? null : (STATUS_CHIP[dataset.status] ?? null);
  const actions: SourceAction[] = [];
  // Read only (a newer Design Chamber wrote the page): nothing that writes, only Show in folder.
  const writes = input.readOnly !== true;
  if (dataset.kind === 'file') {
    if (writes) actions.push({ id: 'replace', label: 'Replace file…', disabled: false, reason: null, destructive: false });
    if (!input.phone) actions.push({ id: 'reveal', label: 'Show in folder', disabled: false, reason: null, destructive: false });
  }
  if (writes) actions.push({ id: 'remove', label: 'Remove source', disabled: false, reason: null, destructive: true });
  const used = dataset.usedBy.length;
  return {
    id: dataset.id,
    title: sourceTitleOf(dataset),
    kind: KIND_LABEL[dataset.kind] ?? 'Source',
    detail: file !== null ? shownName(file.name) : shownWords(dataset.source.summary),
    meta,
    chip,
    problem: dataset.reason === null || dataset.reason === '' ? null : shownWords(dataset.reason),
    badValues: dataset.badValues > 0 ? `${plural(dataset.badValues, 'value')} couldn’t be read and ${dataset.badValues === 1 ? 'shows' : 'show'} as blank.` : null,
    usedBy: used === 0 ? null : `Used by ${plural(used, 'part')}`,
    actions,
  };
};

/** The panel's head line: how many sources, and how many need a look. */
export const sourcesHeadLine = (datasets: readonly DatasetView[]): string => {
  if (datasets.length === 0) return '';
  const trouble = datasets.filter((d) => RANK[d.status] === 0).length;
  const stale = datasets.filter((d) => d.status === 'stale').length;
  const parts = [plural(datasets.length, 'source')];
  if (trouble > 0) parts.push(`${trouble} need${trouble === 1 ? 's' : ''} a look`);
  if (stale > 0) parts.push(`${stale} stale`);
  return parts.join(' · ');
};

/** The Undo notice after Remove source: what went, and what it leaves behind. */
export const removedLine = (dataset: Pick<DatasetView, 'id' | 'title' | 'kind' | 'usedBy'>): string => {
  const title = sourceTitleOf(dataset);
  const what = dataset.kind === 'file' ? `Removed ${title}. Its file went to the trash.` : `Removed ${title}.`;
  const used = dataset.usedBy.length;
  return used === 0 ? what : `${what} ${plural(used, 'part')} used it and now ${used === 1 ? 'says' : 'say'} its data is gone.`;
};

/** After a file is added to an open page: say so, and offer the agent. */
export const addedLine = (name: string): string => `Added ${shownName(name)}. Ask the agent to use it.`;
