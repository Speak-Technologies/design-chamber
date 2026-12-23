// Putting files on the board (requirement spec "Pictures and video", "Tables"; technical AD-18 "Drops"): Insert,
// Picture or video (the file picker), files dragged onto the board, and files or spreadsheet cells pasted into it.
//
// - Pictures and videos go to the media layer to upload: a drop lands under the pointer, a pick or a paste in the middle
//   of the view; several files together land in rows around that point.
// - A CSV or TSV file, and tab-separated text on the clipboard, make a table there instead (the first row a header
//   when the file has one that is all text over numbers). A `.mmd` or `.md` file goes to the diagram import
//   (diagram-paste.ts).
// - Replace file opens the picker for one picture or video; the new file takes its place.
// - A board that can’t change says so and adds nothing. The drop target shows while files are over the board.

import { looksLikeTsv, parseCsv, parseTsv, type TableGrid } from '../../../shared/board/table/tsv.ts';
import { BOARD_TABLE_CELL_CHARS_MAX, BOARD_TABLE_CELLS_MAX } from '../../../shared/limits.ts';
import type { UploadFile } from '../../../guest/whiteboard/media-cache.ts';
import { h } from '../../components/dom.ts';
import { fileRole, looksLikeHeader, READ_ONLY_DROP } from '../../model/board/media/insert-plan.ts';
import type { Point } from '../../model/board/geometry.ts';
import type { MediaLayer } from '../media-layer.ts';
import type { BoardView } from '../render/board-view-types.ts';
import type { TableController } from './table.ts';

/** Bytes of a CSV read at most (a full table is far smaller; the parser cuts at the caps and says so). */
const CSV_READ_BYTES = BOARD_TABLE_CELLS_MAX * BOARD_TABLE_CELL_CHARS_MAX * 2;

export type InsertDeps = {
  view: BoardView;
  media: MediaLayer;
  table: TableController;
  /** `.mmd` and `.md` files, at the point they came to. */
  diagrams: (files: readonly File[], at: Point) => void;
  readOnly: () => boolean;
  say: (text: string, tone: 'info' | 'warning', key?: string) => void;
  /** Files are coming to the board (dropped, picked or pasted): what was said about earlier ones goes. */
  newFiles?: () => void;
  /** Where files may be dropped: an element holding the view and what floats over it. Absent: the view. */
  dropZone?: HTMLElement;
};

export type InsertTool = {
  /** Insert, Picture or video: opens the file picker (call it inside the click or key press). */
  pick: () => void;
  /** Replace file on a picture or video: opens the picker for one file of its kind. */
  pickReplacement: (id: string) => void;
  /** A paste event’s files (pictures, videos, CSV): true when it took them. */
  pasteFiles: (files: readonly File[]) => boolean;
  /** Pasted text: any words into the table being edited, else spreadsheet cells make a new table. True when it took it. */
  pasteCells: (text: string) => boolean;
  /** Cells already read (a spreadsheet's HTML table): into the table being edited, else a new table. */
  pasteGrid: (grid: TableGrid) => void;
  /** Where the pointer last was over the board (board units), or null. */
  pointer: () => Point | null;
  dispose: () => void;
};

/** A CSV’s delimiter: `;` when its first line has more of them than commas (European spreadsheets). */
const csvDelimiter = (text: string): ',' | ';' => {
  const line = text.slice(0, text.indexOf('\n') === -1 ? text.length : text.indexOf('\n'));
  return (line.match(/;/g)?.length ?? 0) > (line.match(/,/g)?.length ?? 0) ? ';' : ',';
};

export const createInsertTool = (deps: InsertDeps): InsertTool => {
  const { view, media, table } = deps;
  let disposed = false;
  let last: Point | null = null;
  let replacing: string | null = null;
  /** Where the next picked files land (the middle of the view when the picker opened). */
  let pickAt: Point | null = null;

  const middle = (): Point => {
    const rect = view.element.getBoundingClientRect();
    return view.toWorld({ x: rect.width / 2, y: rect.height / 2 });
  };

  const input = h('input', { type: 'file', class: 'dc-wb-file-input', multiple: '', accept: 'image/*,video/*,.csv,.tsv,text/csv,text/tab-separated-values', tabindex: '-1', 'aria-hidden': 'true' }) as HTMLInputElement;
  view.element.append(input);

  const refuse = (): boolean => {
    if (!deps.readOnly()) return false;
    deps.say(READ_ONLY_DROP, 'warning', 'drop-read-only');
    return true;
  };

  const tableFile = async (file: File, at: Point): Promise<void> => {
    try {
      const text = await file.slice(0, CSV_READ_BYTES).text();
      const tsv = file.name.toLowerCase().endsWith('.tsv') || file.type === 'text/tab-separated-values';
      const grid = tsv ? parseTsv(text) : parseCsv(text, csvDelimiter(text));
      if (file.size > CSV_READ_BYTES) grid.cut = true;
      if (grid.rows.length === 0 || (grid.rows[0]?.length ?? 0) === 0) {
        deps.say(`${file.name} has no cells to make a table from.`, 'warning', `drop-table-${file.name}`);
        return;
      }
      if (!disposed) table.place(at, grid, looksLikeHeader(grid));
    } catch {
      deps.say(`${file.name} couldn’t be read. Try again.`, 'warning', `drop-table-${file.name}`);
    }
  };

  /** Files to the board at `at`: tables made from CSV files, the rest uploaded together. */
  const take = (files: readonly File[], at: Point): void => {
    if (files.length === 0) return;
    deps.newFiles?.();
    if (refuse()) return;
    const uploads: UploadFile[] = [];
    const diagrams: File[] = [];
    let offset = 0;
    for (const file of files) {
      const role = fileRole(file.name, file.type);
      if (role === 'diagram') diagrams.push(file);
      else if (role === 'table') {
        void tableFile(file, { x: at.x + offset, y: at.y + offset });
        offset += 40;
      } else uploads.push(file);
    }
    if (uploads.length > 0) media.insert(uploads, at);
    if (diagrams.length > 0) deps.diagrams(diagrams, at);
  };

  input.addEventListener('change', () => {
    const files = [...(input.files ?? [])];
    input.value = '';
    const target = replacing;
    replacing = null;
    if (files.length === 0) return;
    if (target !== null) {
      const file = files[0];
      if (file !== undefined && !refuse()) media.replace(target, file);
      return;
    }
    take(files, pickAt ?? middle());
    pickAt = null;
  });

  // ---- dropping files ----
  const hasFiles = (event: DragEvent): boolean => [...(event.dataTransfer?.types ?? [])].includes('Files');
  let depth = 0;
  const hint = (on: boolean): void => {
    view.element.dataset.drop = String(on);
  };
  const onEnter = (event: DragEvent): void => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    depth += 1;
    hint(!deps.readOnly());
  };
  const onOver = (event: DragEvent): void => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer !== null) event.dataTransfer.dropEffect = deps.readOnly() ? 'none' : 'copy';
  };
  const onLeave = (event: DragEvent): void => {
    if (!hasFiles(event)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) hint(false);
  };
  const onDrop = (event: DragEvent): void => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    depth = 0;
    hint(false);
    const rect = view.element.getBoundingClientRect();
    const at = view.toWorld({ x: event.clientX - rect.left, y: event.clientY - rect.top });
    take([...(event.dataTransfer?.files ?? [])], at);
  };
  const onMove = (event: PointerEvent): void => {
    const rect = view.element.getBoundingClientRect();
    last = view.toWorld({ x: event.clientX - rect.left, y: event.clientY - rect.top });
  };
  const onOut = (): void => {
    last = null;
  };
  const dropZone = deps.dropZone ?? view.element;
  dropZone.addEventListener('dragenter', onEnter);
  dropZone.addEventListener('dragover', onOver);
  dropZone.addEventListener('dragleave', onLeave);
  dropZone.addEventListener('drop', onDrop);
  view.element.addEventListener('pointermove', onMove);
  view.element.addEventListener('pointerleave', onOut);

  return {
    pick: () => {
      if (refuse()) return;
      replacing = null;
      pickAt = middle();
      input.accept = 'image/*,video/*,.csv,.tsv,text/csv,text/tab-separated-values';
      input.multiple = true;
      input.click();
    },
    pickReplacement: (id) => {
      const item = view.item(id);
      if (item === undefined || (item.type !== 'image' && item.type !== 'video') || refuse()) return;
      replacing = id;
      input.accept = item.type === 'video' ? 'video/*' : 'image/*';
      input.multiple = false;
      input.click();
    },
    pasteFiles: (files) => {
      if (files.length === 0) return false;
      take(files, last ?? middle());
      return true;
    },
    pasteGrid: (grid) => {
      if (refuse()) return;
      if (table.paste(grid)) return;
      table.place(last ?? middle(), grid, looksLikeHeader(grid));
    },
    pasteCells: (text) => {
      // In a table's cells any words go into the cells, as in a spreadsheet (the cell keeps its colour); elsewhere
      // only tab-separated cells make a table, and other words land as a sticky.
      const cells = looksLikeTsv(text);
      const inCells = table.active() !== null;
      if (!cells && !inCells) return false;
      if (refuse()) return true;
      const grid = parseTsv(text);
      if (table.paste(grid)) return true;
      if (!cells) return false;
      table.place(last ?? middle(), grid, looksLikeHeader(grid));
      return true;
    },
    pointer: () => last,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      dropZone.removeEventListener('dragenter', onEnter);
      dropZone.removeEventListener('dragover', onOver);
      dropZone.removeEventListener('dragleave', onLeave);
      dropZone.removeEventListener('drop', onDrop);
      view.element.removeEventListener('pointermove', onMove);
      view.element.removeEventListener('pointerleave', onOut);
      input.remove();
    },
  };
};
