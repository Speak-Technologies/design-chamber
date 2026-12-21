// Show rows (documentation/specs/phase-4-data.md "Number tracing", technical AD-D14): a read-only table of the rows
// behind a number or a part, in a sheet (beside the page, full height on the rail and the phone). Virtualised: only
// the rows in view and a few either side are in the DOM, and pages of rows are asked for as they come into view, so a
// 50,000-row dataset scrolls as smoothly as a short one. The header row stays at the top while the rows scroll.
// Every value is drawn with textContent; the column names and cells are data.

import type { DataRowsResponse } from '../../shared/api.ts';
import type { ColumnType, RowValue } from '../../shared/data/types.ts';
import { formatValue } from '../../shared/data/scene/format.ts';
import { DATA_TABLE_PAGE_ROWS } from '../../shared/limits.ts';
import { stripDisplayControls } from '../../shared/display-text.ts';
import { createScope, errorText, h } from '../components/dom.ts';
import { btn, loadingRow, openSheet } from '../components/kit.ts';
import { columnOrder, pagesNeeded, rowsCaption, rowsWindow, ROW_HEIGHT } from '../model/data-rows-model.ts';
import type { DataLayout } from '../model/data-view-model.ts';

export type RowsSource = {
  /** One page of rows from `offset` (at most `limit`). */
  load: (offset: number, limit: number) => Promise<DataRowsResponse>;
  /** Rows shown at most (a trace's first 500); null shows them all. */
  cap: number | null;
};

export type RowsSheetOptions = {
  title: string;
  subtitle?: string;
  layout: DataLayout;
  locale: string;
  timeZone: string;
  source: RowsSource;
  /** The columns the part reads, of the ones the rows have: shown first, so they are in view without scrolling. */
  usedColumns?: (names: readonly string[]) => readonly string[];
  onClose?: () => void;
};

/** Each column's least width; the columns share whatever room is left. */
const COLUMN_WIDTH: Record<ColumnType, number> = { number: 96, money: 112, percent: 88, date: 112, datetime: 160, text: 140, yesno: 72 };
const COLUMNS_MAX = 200;

const cellText = (value: RowValue | undefined, type: ColumnType, locale: string, timeZone: string): string => (value === undefined || value === null ? '' : formatValue(value, { type }, { locale, timeZone }));

export const openRowsSheet = (host: HTMLElement, options: RowsSheetOptions): { close: () => void } => {
  const scope = createScope();
  let closed = false;
  const sheet = openSheet(host, {
    title: options.title,
    variant: options.layout === 'page' ? 'side' : 'full',
    ...(options.subtitle ? { subtitle: options.subtitle } : {}),
    onClose: () => {
      closed = true;
      scope.dispose();
      options.onClose?.();
    },
  });
  sheet.el.classList.add('dc-data-rows-sheet');
  const caption = h('p', { class: 'dc-data-rows-caption', role: 'status' });
  const stage = h('div', { class: 'dc-data-rows-stage' });
  sheet.body.classList.add('dc-data-rows-body');
  sheet.body.append(caption, stage);

  let columns: { name: string; type: ColumnType }[] = [];
  /** Where each shown column is in a row's values: the used columns first. */
  let order: number[] = [];
  let total = 0;
  const pages = new Map<number, RowValue[][]>();
  const asked = new Set<number>();
  let failedPage: number | null = null;

  // The table, built once the first page says what the columns are.
  const scroller = h('div', { class: 'dc-data-rows', role: 'table', tabindex: '0', 'aria-label': options.title, style: `--dc-data-row-h: ${ROW_HEIGHT}px` });
  const head = h('div', { class: 'dc-data-rows-head', role: 'row', 'aria-rowindex': '1' });
  const spacer = h('div', { class: 'dc-data-rows-space', role: 'rowgroup' });
  scroller.append(head, spacer);
  const drawnRows = new Map<number, HTMLElement>();
  let frame = 0;

  const widthOf = (c: { type: ColumnType }): number => COLUMN_WIDTH[c.type] ?? 140;
  const template = (): string => columns.map((c) => `minmax(${widthOf(c)}px, 1fr)`).join(' ');

  const rowAt = (index: number): HTMLElement => {
    const page = pages.get(Math.floor(index / DATA_TABLE_PAGE_ROWS));
    const values = page?.[index % DATA_TABLE_PAGE_ROWS];
    const row = h('div', { class: 'dc-data-rows-row', role: 'row', 'aria-rowindex': String(index + 2), style: `transform: translateY(${index * ROW_HEIGHT}px)` });
    if (values === undefined) {
      row.dataset.state = 'loading';
      row.setAttribute('aria-busy', 'true');
      row.append(...columns.map(() => h('span', { class: 'dc-data-rows-cell', role: 'cell' }, h('span', { class: 'dc-skel dc-data-rows-skel' }))));
    } else {
      row.append(...columns.map((c, i) => h('span', { class: 'dc-data-rows-cell', role: 'cell', 'data-type': c.type }, cellText(values[order[i] ?? i], c.type, options.locale, options.timeZone))));
    }
    return row;
  };

  const paint = (): void => {
    frame = 0;
    if (closed) return;
    const win = rowsWindow({ scrollTop: scroller.scrollTop, height: scroller.clientHeight - ROW_HEIGHT, total });
    for (const [index, row] of drawnRows) {
      const page = pages.has(Math.floor(index / DATA_TABLE_PAGE_ROWS));
      if (index < win.first || index >= win.last || (row.dataset.state === 'loading' && page)) {
        row.remove();
        drawnRows.delete(index);
      }
    }
    const fresh: HTMLElement[] = [];
    for (let index = win.first; index < win.last; index += 1) {
      if (drawnRows.has(index)) continue;
      const row = rowAt(index);
      drawnRows.set(index, row);
      fresh.push(row);
    }
    if (fresh.length > 0) spacer.append(...fresh);
    for (const page of pagesNeeded(win, DATA_TABLE_PAGE_ROWS, new Set([...pages.keys(), ...asked]))) void loadPage(page);
  };
  const schedule = (): void => {
    if (frame === 0) frame = requestAnimationFrame(paint);
  };
  scope.add(() => cancelAnimationFrame(frame));
  scope.listen(scroller, 'scroll', schedule, { passive: true });

  const showError = (error: unknown, page: number): void => {
    failedPage = page;
    const retry = btn({
      label: 'Try again',
      variant: 'outline',
      size: 'sm',
      onClick: () => {
        failedPage = null;
        if (columns.length === 0) start();
        else {
          stage.querySelector('.dc-data-rows-error')?.remove();
          void loadPage(page);
        }
      },
    });
    const box = h('div', { class: 'dc-data-rows-error', role: 'alert' }, h('p', null, `Couldn’t load these rows. ${errorText(error)}`), retry.el);
    if (columns.length === 0) stage.replaceChildren(box);
    else stage.prepend(box);
  };

  const loadPage = async (page: number): Promise<void> => {
    if (asked.has(page) || pages.has(page) || failedPage === page) return;
    asked.add(page);
    const offset = page * DATA_TABLE_PAGE_ROWS;
    const limit = Math.min(DATA_TABLE_PAGE_ROWS, Math.max(0, total - offset));
    try {
      const answer = await options.source.load(offset, limit);
      if (closed) return;
      pages.set(page, Array.isArray(answer.rows) ? answer.rows.slice(0, DATA_TABLE_PAGE_ROWS) : []);
      schedule();
    } catch (error) {
      if (!closed) showError(error, page);
    } finally {
      asked.delete(page);
    }
  };

  const start = (): void => {
    stage.replaceChildren(loadingRow('Loading rows…'));
    caption.textContent = '';
    options.source.load(0, DATA_TABLE_PAGE_ROWS).then(
      (answer) => {
        if (closed) return;
        const raw = (Array.isArray(answer.columns) ? answer.columns : []).slice(0, COLUMNS_MAX);
        order = columnOrder(raw.map((c) => String(c.name ?? '')), options.usedColumns?.(raw.map((c) => String(c.name ?? ''))) ?? []);
        columns = order.map((i) => raw[i]).map((c) => ({ name: stripDisplayControls(String(c?.name ?? '')).slice(0, 120), type: c !== undefined && c.type in COLUMN_WIDTH ? c.type : 'text' }));
        const all = typeof answer.total === 'number' && Number.isFinite(answer.total) ? Math.max(0, Math.floor(answer.total)) : 0;
        total = options.source.cap === null ? all : Math.min(all, options.source.cap);
        caption.textContent = rowsCaption(all, options.source.cap, options.locale);
        if (total === 0) {
          stage.replaceChildren(h('div', { class: 'dc-data-rows-empty' }, h('p', null, 'No rows here. The filters on this page may leave none.')));
          return;
        }
        pages.set(0, Array.isArray(answer.rows) ? answer.rows.slice(0, DATA_TABLE_PAGE_ROWS) : []);
        scroller.setAttribute('aria-rowcount', String(total + 1));
        scroller.style.setProperty('--dc-data-rows-cols', template());
        scroller.style.setProperty('--dc-data-rows-w', `${columns.reduce((sum, c) => sum + widthOf(c), 0)}px`);
        head.replaceChildren(...columns.map((c) => h('span', { class: 'dc-data-rows-cell', role: 'columnheader', 'data-type': c.type, title: c.name }, c.name)));
        spacer.style.height = `${total * ROW_HEIGHT}px`;
        stage.replaceChildren(scroller);
        paint();
      },
      (error: unknown) => {
        if (!closed) showError(error, 0);
      },
    );
  };
  start();

  return {
    close: () => sheet.close(),
  };
};
