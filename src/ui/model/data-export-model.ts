// The data page's ways out as one menu (WP-D8 UI; documentation/features/data-pages.md "Ways out"): Download CSV, the
// single-file snapshot, a picture and a PDF (of the dashboard, and of each story step when there is a story) and the
// ZIP. The page's Export button and the rail's ⋯ show the same rows, and every row goes through the same job flow a
// design's pictures use (`ui/export/export-jobs.ts`), so the progress, Cancel, the saved file and the retry are the
// export notice's. The service keeps every rule (sizes, limits, one export at a time); this only decides what to offer.
// Pure: no DOM.

import type { ExportJobBody } from '../../shared/api.ts';
import type { FilterValue } from '../../shared/data/types.ts';
import { NOTHING_LAID_OUT_SENTENCE } from '../../shared/data/view-plan.ts';
import type { MenuEntry, MenuNotes } from '../components/kit.ts';
import { NO_BROWSER_REASON } from './export-sheet-model.ts';

/** The menu says this before and at the choice: the ZIP's answer has no notes of its own, and a file is easy to share by mistake. */
export const DATA_EXPORT_SENTENCE = 'This file contains your data.';
/** Exports are written on the computer that runs OpenChamber, so a phone has nowhere to find them (the same words as Show in folder). */
export const DATA_EXPORT_PHONE_REASON = 'Exports save a file on the computer that runs OpenChamber.';
export const DATA_EXPORT_BUSY_LINE = 'An export of this page is already running. It shows at the top of the page.';
/** The menu's top line while data.json can't be read: the service refuses every export of a page like that but the ZIP. */
export const DATA_EXPORT_BROKEN_LINE = 'This page can’t be drawn right now, so only the ZIP can be saved.';
/** The row a phone's ⋯ menu shows in place of every export: off, with its reason. */
export const DATA_EXPORT_OFF_ID = 'data-export-off';

export type DataExportView = 'dashboard' | 'story';

/** What one row of the menu starts. */
export type DataExportChoice = { kind: 'csv'; dataset: string } | { kind: 'html' } | { kind: 'png' | 'pdf'; view: DataExportView } | { kind: 'zip' };

export type DataExportInput = {
  /** The phone: nothing here can be started (the service does not know the device, so this is checked here). */
  phone: boolean;
  /** False when Settings has no browser; null while not known yet (the service says it then). */
  browser: boolean | null;
  /** An export of this page is running (or the ZIP is being written). */
  busy: boolean;
  /** data.json can't be read: there is nothing to draw or list, but the folder can still be zipped. */
  broken: boolean;
  /** There is no data.json yet: the sentence the service refuses an export with, else null. The folder can still be zipped. */
  missing: string | null;
  /** Nothing shows on the page (`dashboardIsEmpty`): there is no snapshot, picture or PDF to make, but a source's rows and the folder are real. */
  empty: boolean;
  /** The page has a story with at least one step. */
  story: boolean;
  datasets: readonly { id: string; title: string }[];
  /** A bar on the page was clicked to filter it: an export can't carry that, and says so. */
  clicked?: boolean;
};

export const DATA_EXPORT_CLICKS_LINE = 'Bars you clicked aren’t included in exports.';

/** The two answers to "which numbers?", asked only when the page is filtered. A CSV and the ZIP hold everything anyway. */
export const DATA_EXPORT_FILTERED_ID = 'data-scope:filtered';
export const DATA_EXPORT_WHOLE_ID = 'data-scope:whole';
export const dataExportScopeEntries = (): MenuEntry[] => [
  { id: DATA_EXPORT_FILTERED_ID, label: 'With the filters I see' },
  { id: DATA_EXPORT_WHOLE_ID, label: 'The whole page' },
];
export const dataExportScopeNotes = (sentence: string, clicked: boolean): MenuNotes => ({ title: sentence, ...(clicked ? { lead: DATA_EXPORT_CLICKS_LINE } : {}) });
/** Whether a choice draws the page, so the filters change what is in the file. */
export const exportTakesFilters = (choice: DataExportChoice): boolean => choice.kind === 'html' || choice.kind === 'png' || choice.kind === 'pdf';

/** The row id for a choice (`data-csv:orders`, `data-png:story`, `data-html`, `data-zip`). */
export const dataExportId = (choice: DataExportChoice): string => {
  switch (choice.kind) {
    case 'csv':
      return `data-csv:${choice.dataset}`;
    case 'png':
    case 'pdf':
      return `data-${choice.kind}:${choice.view}`;
    case 'html':
      return 'data-html';
    case 'zip':
      return 'data-zip';
  }
};

/** The choice a row id stands for, or null when it is not one of ours. */
export const parseDataExportId = (id: string): DataExportChoice | null => {
  if (id === 'data-html') return { kind: 'html' };
  if (id === 'data-zip') return { kind: 'zip' };
  const colon = id.indexOf(':');
  if (colon < 0) return null;
  const head = id.slice(0, colon);
  const rest = id.slice(colon + 1);
  if (head === 'data-csv') return rest === '' ? null : { kind: 'csv', dataset: rest };
  if ((head === 'data-png' || head === 'data-pdf') && (rest === 'dashboard' || rest === 'story')) return { kind: head === 'data-png' ? 'png' : 'pdf', view: rest };
  return null;
};

/** The job a choice starts, with the filters the user chose to carry (none: the whole page); null for the ZIP, which is not a job. */
export const dataExportBody = (choice: DataExportChoice, slug: string, filters: Record<string, FilterValue> = {}): ExportJobBody | null => {
  switch (choice.kind) {
    case 'csv':
      return { kind: 'data-csv', slug, options: { dataset: choice.dataset } };
    case 'html':
      return { kind: 'data-html', slug, ...(Object.keys(filters).length > 0 ? { filters } : {}) };
    case 'png':
      return { kind: 'data-png', slug, options: { view: choice.view, width: 1280, scale: 2, filters } };
    case 'pdf':
      return { kind: 'data-pdf', slug, options: { view: choice.view, filters } };
    case 'zip':
      return null;
  }
};

/** The rows. A phone gets one off row. A running export turns every row off; a page that can't be drawn, or has no data.json yet, every row but the ZIP; a page with nothing on it, the snapshot, the pictures and the PDFs (the menu's top line says why). */
export const dataExportEntries = (input: DataExportInput): MenuEntry[] => {
  if (input.phone) return [{ id: DATA_EXPORT_OFF_ID, label: 'Export', disabled: true, reason: DATA_EXPORT_PHONE_REASON }];
  const off = (choice: DataExportChoice, needsBrowser: boolean): { disabled?: true; reason?: string } => {
    if (input.busy || ((input.broken || input.missing !== null) && choice.kind !== 'zip')) return { disabled: true };
    if (input.empty && choice.kind !== 'csv' && choice.kind !== 'zip') return { disabled: true };
    return needsBrowser && input.browser === false ? { disabled: true, reason: NO_BROWSER_REASON } : {};
  };
  const row = (choice: DataExportChoice, label: string, needsBrowser: boolean, hint?: string): MenuEntry => ({ id: dataExportId(choice), label, ...(hint ? { hint } : {}), ...off(choice, needsBrowser) });
  const many = input.datasets.length > 1;
  const csv = input.datasets.map((dataset) => row({ kind: 'csv', dataset: dataset.id }, many ? `Download CSV: ${dataset.title.trim() === '' ? dataset.id : dataset.title}` : 'Download CSV', false, 'all rows'));
  const entries: MenuEntry[] = [...csv, row({ kind: 'html' }, 'Snapshot (one HTML file)', false)];
  entries.push({ separator: true });
  entries.push(row({ kind: 'png', view: 'dashboard' }, input.story ? 'Picture of the dashboard (PNG)' : 'Picture (PNG)', true));
  if (input.story) entries.push(row({ kind: 'png', view: 'story' }, 'Pictures of the story steps (PNG)', true));
  entries.push(row({ kind: 'pdf', view: 'dashboard' }, input.story ? 'PDF of the dashboard' : 'PDF', true));
  if (input.story) entries.push(row({ kind: 'pdf', view: 'story' }, 'PDF of the story, a page per step', true));
  entries.push({ separator: true });
  entries.push(row({ kind: 'zip' }, 'Export ZIP', false, 'the page’s folder'));
  return entries;
};

/** The menu's own lines: the data sentence at the foot (wherever something can be exported), and at the top why rows are off. */
export const dataExportNotes = (input: DataExportInput): MenuNotes => {
  if (input.phone) return {};
  const lead = input.busy ? DATA_EXPORT_BUSY_LINE : input.broken ? DATA_EXPORT_BROKEN_LINE : (input.missing ?? (input.empty ? NOTHING_LAID_OUT_SENTENCE : input.clicked === true ? DATA_EXPORT_CLICKS_LINE : null));
  return { foot: DATA_EXPORT_SENTENCE, ...(lead !== null ? { lead } : {}) };
};
