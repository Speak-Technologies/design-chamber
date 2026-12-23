// A data page's file sources (documentation/specs/phase-4-data-technical.md AD-D3, AD-D4, AD-D22, §4 routes 6 to 10,
// §10, §11): a staged upload judged by its content, read whole against every cap, then moved whole into
// `<slug>/sources/` under a safe name and added to data.json with a compare-and-swap; replace and remove move the old
// file to `<root>/.trash`; a remove can be undone for `DATA_UNDO_MS`.
//
// The rules, each tested:
// - Every path is `resolveInside` then `resolvePlainTarget` from fixed names or checked names; `sources/` must be a real
//   folder (a link or junction is refused before anything moves).
// - A name is cleaned (base name only, NFC, no separators, controls or characters Windows refuses, no leading dot,
//   no trailing dot or space, a device stem renamed), takes the extension its content calls for, and never clashes
//   with a file already there however the case or the Unicode form differs; the move never replaces a file.
// - data.json is written only while it still has the bytes the caller saw (`baseSha`), its unknown keys and the
//   agent's own entries kept as they are, and never when a newer build wrote it.
// - A "Before your edits" version is taken first (`versions.userEdit`), so the files as they were can be restored.
// - A refused upload is removed; nothing half-written is ever visible in the page.

import { createHash, randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, rmdir } from 'node:fs/promises';
import path from 'node:path';

import type { DataPreviewResponse, RemoveDataSourceResponse } from '../../shared/api.ts';
import { checkPageSourcesBytes, shownName, sourceFormat } from '../../shared/data/read/bytes.ts';
import { readSourceFile } from '../../shared/data/read/source.ts';
import type { ByteSource, ColumnHint, ReadTable } from '../../shared/data/read/types.ts';
import { datasetIdFor, datasetTitleFor } from '../../shared/data/source-names.ts';
import { SNIFF_BYTES, refusedWorkbookName, sniffDataFile, type SniffedFormat } from '../../shared/data/sniff.ts';
import { canonicalSource, readApproval } from '../../shared/data/approval.ts';
import { isSourcePath, parseDataJson } from '../../shared/data/data-json.ts';
import { parseReadOptions } from '../../shared/data/read-options.ts';
import type { ColumnType, DataId, ReadOptions, WebSource } from '../../shared/data/types.ts';
import { DATA_COLUMNS_MAX, DATA_DATASETS_MAX, DATA_FILE_BYTES_MAX, DATA_JSON_MAX_BYTES, DATA_LABEL_MAX, DATA_PREVIEW_BYTES, DATA_PREVIEW_ROWS, DATA_UNDO_MS } from '../../shared/limits.ts';
import type { JsonValue } from '../../shared/types.ts';
import type { ServiceContext } from '../context.ts';
import { ApiError } from '../http.ts';
import { moveNoReplace, realUserFolder, replaceFileIfHashUnchanged, resolveInside, resolvePlainTarget, samePath } from '../paths.ts';
import { cleanReferenceName, nameKey, uniqueReferenceName } from '../references/types.ts';
import { recordOwnWrite } from '../self-writes.ts';
import type { StagedFile, StagedUploads } from '../staged-uploads.ts';
import type { VersionsService } from '../versions.ts';
import { ensurePlainFolder, FolderRefusedError, plainFileBytes, plainFileHead, statPlain } from './files.ts';
import type { AllowedLoopback } from '../capture/address-policy.ts';
import { acceptRows } from './accept-rows.ts';
import { CONFIRM_LOCAL, HASH_CHANGED, refusalOf } from './approvals.ts';
import { DATA_NEWER_WRITE, loopbackOf, type LiveDeps } from './live.ts';
import { answerRefusal, readAnswer, type RefreshService } from './refresh.ts';
import { DATA_JSON_FILE, dataJsonText, readPage, sourceFileName, type PageFiles } from './page.ts';
import { readXlsx, typeXlsxTable, type XlsxSheet } from './xlsx/sheet.ts';
import { openFileSource, XlsxRefused } from './xlsx/zip-read.ts';

export const SOURCES_DIR = 'sources';
export const SOURCES_LINKED = "This page's sources folder is a link or not a folder, so Design Chamber won't put files in it. Ask the agent to make it a plain folder.";
export const PAGE_CHANGED_ADD = 'The agent changed this page. Add the file again.';
export const PAGE_CHANGED = 'The agent changed this page while you were working. Try again.';
export const DATA_JSON_BROKEN = "data.json can't be read right now, so Design Chamber won't change it. Ask the agent to fix it, then try again.";
export const UNDO_GONE = 'That can no longer be undone.';
export const DATASET_GONE = "That source isn't on this page any more.";
export const SHEETS_ONLY = 'Only an Excel workbook has sheets.';
export const DATASETS_FULL = `This page already has ${DATA_DATASETS_MAX} sources, the most it can hold. Remove one first.`;
export const undoIdPattern = /^du_[0-9a-f]{20}$/;

export const busySentence = (name: string): string => `${shownName(name)} is open in another app. Close it and try again.`;
const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;
const isRec = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

// ---- names ----

const EXTENSION: Readonly<Record<SniffedFormat, string>> = { csv: 'csv', tsv: 'tsv', json: 'json', xlsx: 'xlsx' };

/** A sheet name from a request body: absent, or 1 to `DATA_LABEL_MAX` characters. */
export const sheetNameOf = (value: unknown): string | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length === 0 || value.length > DATA_LABEL_MAX) throw new ApiError('bad-request', `Give the sheet name, at most ${DATA_LABEL_MAX} characters.`);
  return value;
};

/**
 * Pure: the file name a source is saved under, from the name the user's file had and what its content is. The
 * extension always follows the content (a workbook renamed `.csv` never gets this far; a CSV named `.txt` is saved as
 * `.csv`), so the reader the name picks is the one the content needs. Always a name `isSourcePath` accepts.
 */
export const sourceNameFor = (name: string, format: SniffedFormat): string => {
  const clean = cleanReferenceName(typeof name === 'string' ? name : '');
  const dot = clean.lastIndexOf('.');
  const stem = (dot > 0 ? clean.slice(0, dot) : clean).replace(/[. ]+$/, '');
  const candidate = `${stem === '' ? 'data' : stem}.${EXTENSION[format]}`;
  return isSourcePath(`${SOURCES_DIR}/${candidate}`) ? candidate : `data.${EXTENSION[format]}`;
};

export { datasetIdFor, datasetTitleFor };

// ---- bodies ----

const COLUMN_TYPES: ReadonlySet<string> = new Set<ColumnType>(['number', 'money', 'percent', 'date', 'datetime', 'text', 'yesno']);

/** Read options from a body: only known keys with allowed values. */
export const readOptionsOf = (value: unknown): ReadOptions => {
  if (value === undefined) return {};
  if (!isRec(value)) throw new ApiError('bad-request', 'The read options are not an object.');
  const parsed = parseReadOptions(value);
  if (!parsed.ok) throw new ApiError('bad-request', `The read option "${parsed.key.slice(0, 40)}" isn't one Design Chamber knows.`);
  return parsed.read;
};

/** The column types the user picked in the preview. */
export const columnHintsOf = (value: unknown): ColumnHint[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > DATA_COLUMNS_MAX) throw new ApiError('bad-request', `The columns are a list of at most ${DATA_COLUMNS_MAX}.`);
  return value.map((one) => {
    if (!isRec(one) || typeof one.name !== 'string' || one.name.length === 0 || one.name.length > DATA_LABEL_MAX || typeof one.type !== 'string' || !COLUMN_TYPES.has(one.type)) {
      throw new ApiError('bad-request', 'Each column is { "name", "type" } with a type Design Chamber knows.');
    }
    // Safe: COLUMN_TYPES holds exactly the ColumnType values.
    return { name: one.name, type: one.type as ColumnType };
  });
};

// ---- reading a staged or saved file ----

/** The judged and fully read file. */
export type ReadFile = { format: SniffedFormat; table: ReadTable; sha: string };

/** A byte stream that hashes what passes through it. */
const hashing = (source: AsyncIterable<Uint8Array>, hash: ReturnType<typeof createHash>): ByteSource => ({
  async *[Symbol.asyncIterator]() {
    for await (const chunk of source) {
      hash.update(chunk);
      yield chunk;
    }
  },
});

const yieldNow = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Judges a checked file by its first bytes; the sentence when it isn't a table this build reads. */
export const sniffFile = async (checked: { file: string; ino: number }, size: number, name?: string): Promise<{ ok: true; format: SniffedFormat } | { ok: false; message: string }> => {
  const byName = name === undefined ? null : refusedWorkbookName(name);
  if (byName !== null) return { ok: false, message: byName };
  const head = await plainFileHead(checked, SNIFF_BYTES);
  const sniffed = sniffDataFile(head, size <= SNIFF_BYTES);
  return sniffed.ok ? { ok: true, format: sniffed.format } : { ok: false, message: sniffed.message };
};

type SheetList = NonNullable<DataPreviewResponse['sheets']>;
/** A sheet's declared size counts its header row, so one row comes off. A sheet that is read gets its counts instead. */
const sheetListOf = (sheets: readonly XlsxSheet[]): SheetList => sheets.map(({ name, hidden, rows, columns }) => ({ name, hidden, rows: rows === null ? null : Math.max(0, rows - 1), columns, estimated: true }));
type WorkbookRead = { ok: true; table: ReadTable; sheet: string; sheets: SheetList } | { ok: false; message: string; sheets: SheetList | null };

/** Reads one sheet of a workbook whole, through the service's own reader, typed into the CSV reader's table. */
const readWorkbook = async (checked: { file: string; ino: number }, name: string, read: ReadOptions, columns: readonly ColumnHint[], sheet: string | undefined, localeDateOrder?: 'dmy' | 'mdy'): Promise<WorkbookRead> => {
  let source: Awaited<ReturnType<typeof openFileSource>>;
  try {
    source = await openFileSource(checked);
  } catch (error) {
    if (error instanceof XlsxRefused) return { ok: false, message: error.refusal.message, sheets: null };
    throw error;
  }
  try {
    const result = await readXlsx(source, {
      name,
      read,
      ...(sheet === undefined ? {} : { sheet }),
      ...(localeDateOrder === undefined ? {} : { localeDateOrder }),
      yieldTurn: yieldNow,
    });
    if (!result.ok) return { ok: false, message: result.refusal.message, sheets: result.sheets === undefined ? null : sheetListOf(result.sheets) };
    const sheets = sheetListOf(result.sheets);
    if (result.parsed.refusal !== null) return { ok: false, message: result.parsed.refusal.message, sheets };
    const typed = await typeXlsxTable(result.parsed, columns, yieldNow);
    const readAs = (rows: number, columnCount: number): SheetList => sheets.map((one) => (one.name === result.sheet ? { ...one, rows, columns: columnCount, estimated: false } : one));
    if (!typed.ok) return { ok: false, message: typed.refusal.message, sheets: typed.refusal.code === 'empty' ? readAs(0, 0) : sheets };
    return { ok: true, table: typed.table, sheet: result.sheet, sheets: readAs(typed.table.store.rowCount, typed.table.columns.length) };
  } catch (error) {
    if (error instanceof XlsxRefused) return { ok: false, message: error.refusal.message, sheets: null };
    throw error;
  }
};

const hashPlainFile = async (checked: { file: string; ino: number }): Promise<string> => {
  const hash = createHash('sha256');
  for await (const chunk of plainFileBytes(checked, DATA_FILE_BYTES_MAX)) hash.update(chunk);
  return hash.digest('hex');
};

/**
 * Reads a checked file whole with the shared readers, against every cap (size, rows, columns, cells), hashing it.
 * `name` is the name it will have, so the reader the extension picks is the one its content needs.
 */
export const readWhole = async (checked: { file: string; ino: number }, name: string, size: number, read: ReadOptions, columns: readonly ColumnHint[], sheet?: string): Promise<{ ok: true; table: ReadTable; sha: string; sheet: string | null } | { ok: false; message: string }> => {
  const format = sourceFormat(name);
  if (format.ok && format.format === 'xlsx') {
    const workbook = await readWorkbook(checked, name, read, columns, sheet);
    if (!workbook.ok) return { ok: false, message: workbook.message };
    return { ok: true, table: workbook.table, sha: await hashPlainFile(checked), sheet: workbook.sheet };
  }
  const hash = createHash('sha256');
  const result = await readSourceFile(hashing(plainFileBytes(checked, DATA_FILE_BYTES_MAX), hash), { name, declaredBytes: size, read, columns, yieldBetweenChunks: yieldNow });
  if (!result.ok) return { ok: false, message: result.refusal.message };
  return { ok: true, table: result.table, sha: hash.digest('hex'), sheet: null };
};

// ---- the preview (route 6) ----

const refusedPreview = (message: string, sheets: DataPreviewResponse['sheets'] = null): DataPreviewResponse => ({ refused: message, encoding: 'utf-8', delimiter: null, header: true, headerSure: true, decimal: '.', dateOrder: null, sheets, columns: [], rows: [], duplicateNames: [] });

/**
 * The first `DATA_PREVIEW_BYTES` of a delimited file, cut after its last line break so no half row is read; a JSON
 * file is read whole (it can't be cut).
 */
const previewSource = (checked: { file: string; ino: number }, format: SniffedFormat, size: number): ByteSource => {
  if (format === 'json' || size <= DATA_PREVIEW_BYTES) return plainFileBytes(checked, DATA_FILE_BYTES_MAX);
  return {
    async *[Symbol.asyncIterator]() {
      const head = await plainFileHead(checked, DATA_PREVIEW_BYTES);
      const cut = Math.max(head.lastIndexOf(0x0a), head.lastIndexOf(0x0d));
      yield cut > 0 ? head.subarray(0, cut + 1) : head;
    },
  };
};

/** Route 6: what a staged upload or one of the page's files reads as, its first rows as text. */
export const previewFile = async (checked: { file: string; ino: number }, name: string, size: number, read: ReadOptions, localeDateOrder?: 'dmy' | 'mdy', sheet?: string, columns: readonly ColumnHint[] = []): Promise<DataPreviewResponse> => {
  const sniffed = await sniffFile(checked, size, name);
  if (!sniffed.ok) return refusedPreview(sniffed.message);
  if (sniffed.format === 'xlsx') {
    const named = sourceNameFor(name, sniffed.format);
    const workbook = await readWorkbook(checked, named, read, columns, sheet, localeDateOrder);
    if (!workbook.ok) return refusedPreview(workbook.message, workbook.sheets);
    const table = workbook.table;
    return {
      refused: null,
      encoding: table.encoding,
      delimiter: null,
      header: table.header,
      headerSure: table.headerSure,
      decimal: table.decimal,
      dateOrder: table.dateOrder,
      sheets: workbook.sheets,
      columns: table.columns.map((column) => ({ name: column.name, type: column.type, bad: column.bad })),
      rows: table.preview.slice(0, DATA_PREVIEW_ROWS),
      duplicateNames: table.duplicateNames,
    };
  }
  if (sheet !== undefined) throw new ApiError('invalid', SHEETS_ONLY);
  const named = sourceNameFor(name, sniffed.format);
  const result = await readSourceFile(previewSource(checked, sniffed.format, size), {
    name: named,
    declaredBytes: sniffed.format === 'json' || size <= DATA_PREVIEW_BYTES ? size : DATA_PREVIEW_BYTES,
    read,
    columns,
    yieldBetweenChunks: yieldNow,
    // The order it answers (`dateOrder`) is this one when no date in the file decides it.
    ...(localeDateOrder === undefined ? {} : { localeDateOrder }),
  });
  if (!result.ok) return refusedPreview(result.refusal.message);
  const table = result.table;
  return {
    refused: null,
    encoding: table.encoding,
    delimiter: table.delimiter,
    header: table.header,
    headerSure: table.headerSure,
    decimal: table.decimal,
    dateOrder: table.dateOrder,
    sheets: null,
    columns: table.columns.map((column) => ({ name: column.name, type: column.type, bad: column.bad })),
    rows: table.preview.slice(0, DATA_PREVIEW_ROWS),
    duplicateNames: table.duplicateNames,
  };
};

// ---- writing ----

export type SourceDeps = {
  ctx: ServiceContext;
  staged: StagedUploads;
  versions: VersionsService;
  /** Forgets the page's read tables (the routes pass the engine store's drop of the page's key prefix). */
  forget: (slug: string) => void;
  now: () => number;
};

export type RawDefinition = { raw: Record<string, unknown>; datasets: unknown[] };

/** data.json as the agent wrote it (unknown keys and entries the parser dropped kept), for a write. */
export const rawDefinitionOf = (page: PageFiles): RawDefinition => {
  if (page.data.kind === 'missing') return { raw: { schema: 'design-chamber/data@1', datasets: [], parts: [] }, datasets: [] };
  if (page.data.kind !== 'ok' || page.parsed.definition === null) throw new ApiError('conflict', DATA_JSON_BROKEN);
  if (page.parsed.readOnly) throw new ApiError('conflict', DATA_NEWER_WRITE);
  let raw: unknown;
  try {
    raw = JSON.parse(dataJsonText(page.data.bytes));
  } catch {
    throw new ApiError('conflict', DATA_JSON_BROKEN);
  }
  if (!isRec(raw)) throw new ApiError('conflict', DATA_JSON_BROKEN);
  const datasets = Array.isArray(raw.datasets) ? raw.datasets : [];
  return { raw, datasets };
};

const datasetIdsOf = (datasets: readonly unknown[]): string[] => datasets.flatMap((one) => (isRec(one) && typeof one.id === 'string' ? [one.id] : []));

/** data.json's next bytes, within its cap. */
export const definitionBytes = (raw: Record<string, unknown>): Buffer => {
  // Safe: `raw` came from JSON.parse and only gained plain JSON values.
  const bytes = Buffer.from(`${JSON.stringify(raw as JsonValue, null, 2)}\n`, 'utf8');
  if (bytes.byteLength > DATA_JSON_MAX_BYTES) throw new ApiError('invalid', `data.json would be larger than ${DATA_JSON_MAX_BYTES / (1024 * 1024)} MB with this change, so it wasn't made.`);
  return bytes;
};

/** Writes data.json while it still holds `baseSha` ('' = absent); a Windows lock is ridden out briefly. */
export const writeDefinition = async (deps: Pick<SourceDeps, 'ctx'>, page: PageFiles, bytes: Buffer, staleMessage: string): Promise<void> => {
  const file = await resolvePlainTarget(page.dir, [DATA_JSON_FILE], { allowAbsent: true });
  recordOwnWrite(deps.ctx.selfWrites, page.slug, DATA_JSON_FILE, bytes);
  for (const pause of [0, 50, 150, 400]) {
    if (pause > 0) await new Promise((resolve) => setTimeout(resolve, pause));
    const outcome = await replaceFileIfHashUnchanged(file, page.sha === '' ? null : page.sha, bytes);
    if (outcome === 'replaced') return;
    if (outcome === 'changed') {
      deps.ctx.selfWrites.forget(page.slug, DATA_JSON_FILE);
      throw new ApiError('stale', staleMessage);
    }
  }
  deps.ctx.selfWrites.forget(page.slug, DATA_JSON_FILE);
  throw new ApiError('conflict', busySentence(DATA_JSON_FILE));
};

/** `<dir>/sources/` as a real folder (made when absent); a link or junction is refused. */
const sourcesFolder = async (dir: string): Promise<void> => {
  try {
    await ensurePlainFolder(dir, SOURCES_DIR);
  } catch (error) {
    if (error instanceof FolderRefusedError) throw new ApiError('invalid', SOURCES_LINKED);
    if (codeOf(error) === 'ENOENT') throw new ApiError('not-found', "This data page isn't there any more.");
    throw error;
  }
  // The folder must also resolve inside the page with no link on the way.
  await resolveInside(dir, [SOURCES_DIR]);
};

/** The names in `sources/` when it is a plain folder (none when it is absent, a link or not a folder). */
const sourceNames = async (dir: string): Promise<string[]> => {
  const folder = path.join(dir, SOURCES_DIR);
  const info = await lstat(folder).catch(() => null);
  if (info === null || !info.isDirectory()) return [];
  return readdir(folder).catch(() => [] as string[]);
};

/** The name `moveIntoSources` will most likely give `wanted` (the check before anything moves). */
const plannedName = (wanted: string, taken: readonly string[]): string => uniqueReferenceName(wanted, [...taken]) ?? wanted;

/** Moves `from` into `sources/` under the first free form of `wanted`; answers the name it got. */
const moveIntoSources = async (dir: string, from: string, wanted: string): Promise<string> => {
  await sourcesFolder(dir);
  const taken = await readdir(path.join(dir, SOURCES_DIR)).catch(() => [] as string[]);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const name = uniqueReferenceName(wanted, taken);
    if (name === null || !isSourcePath(`${SOURCES_DIR}/${name}`)) break;
    const target = await resolvePlainTarget(dir, [SOURCES_DIR, name], { allowAbsent: true });
    const outcome = await moveNoReplace(from, target);
    if (outcome === 'moved') return name;
    if (outcome === 'busy') throw new ApiError('conflict', busySentence(wanted));
    taken.push(name);
  }
  throw new ApiError('conflict', "Couldn't find a free name for this file in the sources folder. Try again.");
};

const stampOf = (date: Date): string => {
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
};

/** Moves a page's source file into a new folder under `<root>/.trash`; answers where it went. */
const trashSource = async (deps: SourceDeps, slug: string, file: string, name: string): Promise<{ folder: string; target: string }> => {
  const root = deps.ctx.settings.root();
  const trashRoot = await resolveInside(root, ['.trash']);
  await mkdir(trashRoot, { recursive: true });
  const base = `${slug}-sources-${stampOf(new Date(deps.now()))}`;
  let folderName = base;
  for (let suffix = 2; ; suffix += 1) {
    try {
      await mkdir(path.join(trashRoot, folderName));
      break;
    } catch (error) {
      if (codeOf(error) !== 'EEXIST' || suffix > 99) throw error;
      folderName = `${base}-${suffix}`;
    }
  }
  const folder = await resolveInside(root, ['.trash', folderName]);
  const target = path.join(folder, name);
  const outcome = await moveNoReplace(file, target);
  if (outcome !== 'moved') {
    await rmdir(folder).catch(() => undefined);
    throw new ApiError('conflict', outcome === 'busy' ? busySentence(name) : "Couldn't move the old file to the trash. Try again.");
  }
  return { folder, target };
};

export const forgetPage = (deps: Pick<SourceDeps, 'ctx' | 'forget'>, page: Pick<PageFiles, 'slug'>, files: string[]): void => {
  deps.forget(page.slug);
  deps.ctx.hub.emit({ slug: page.slug, kind: 'files', files, origin: 'user', writer: 'data' });
};

/** Claims a finished upload, judges and reads it whole; the upload is removed on any refusal. */
const takeUpload = async (deps: SourceDeps, uploadId: unknown, name: string, read: ReadOptions, columns: readonly ColumnHint[], sheet?: string, allowSheetIgnored = false) => {
  if (typeof uploadId !== 'string') throw new ApiError('bad-request', 'Name the upload with "uploadId".');
  const claimed = await deps.staged.claim(uploadId, 'data-file');
  try {
    const sniffed = await sniffFile(claimed, claimed.size, name);
    if (!sniffed.ok) throw new ApiError('invalid', sniffed.message);
    if (sniffed.format !== 'xlsx' && sheet !== undefined && !allowSheetIgnored) throw new ApiError('invalid', SHEETS_ONLY);
    const wantedSheet = sniffed.format === 'xlsx' ? sheet : undefined;
    const finalName = sourceNameFor(name, sniffed.format);
    const whole = await readWhole(claimed, finalName, claimed.size, read, columns, wantedSheet);
    if (!whole.ok) throw new ApiError('invalid', whole.message);
    return { claimed, format: sniffed.format, name: finalName, table: whole.table, sha: whole.sha, sheet: whole.sheet };
  } catch (error) {
    await claimed.release();
    throw error;
  }
};

/** Every file source's size, for the page cap. */
const pageSourceSizes = async (page: PageFiles, except: DataId | null): Promise<number[]> => {
  const sizes: number[] = [];
  for (const dataset of page.definition.datasets) {
    if (dataset.id === except || dataset.source.kind !== 'file') continue;
    const found = await statPlain(page.dir, dataset.source.path.split('/'));
    if (found.kind === 'ok') sizes.push(found.size);
  }
  return sizes;
};

/** data.json's datasets with `datasetId`'s file source pointing at `sources/<name>` and its chosen sheet. */
const withSource = (datasets: readonly unknown[], datasetId: DataId, name: string, sheet: string | null): unknown[] =>
  datasets.map((one) => {
    if (!isRec(one) || one.id !== datasetId || !isRec(one.source)) return one;
    const { sheet: _old, ...source } = one.source;
    return { ...one, source: { ...source, path: `${SOURCES_DIR}/${name}`, ...(sheet === null ? {} : { sheet }) } };
  });

/** A new source's columns for data.json, in the types the user picked. */
const newColumns = (table: ReadTable, hints: readonly ColumnHint[]): Record<string, unknown>[] =>
  table.columns.map((column) => {
    const picked = hints.find((hint) => hint.name.toLowerCase() === column.name.toLowerCase());
    const type = picked?.type ?? column.type;
    return { name: column.name, type, ...(type === 'money' && column.currency !== undefined ? { currency: column.currency } : {}) };
  });

/** The dataset entry a new file source writes into data.json. */
const newDatasetEntry = (id: DataId, title: string, name: string, table: ReadTable, read: ReadOptions, hints: readonly ColumnHint[], sheet: string | null): Record<string, unknown> => ({
  id,
  title,
  columns: newColumns(table, hints),
  source: { kind: 'file', path: `${SOURCES_DIR}/${name}`, ...(sheet === null ? {} : { sheet }), ...(Object.keys(read).length > 0 ? { read } : {}) },
});

/**
 * Route 7: the upload into `sources/`, its dataset into data.json. Checked first (`baseSha`, the newer build, the
 * dataset cap, the content, every reader cap, the page cap), then a version, then the move and the write.
 */
export const addSource = async (deps: SourceDeps, slug: string, dir: string, body: { uploadId: unknown; name: unknown; read: unknown; columns: unknown; baseSha: unknown; sheet?: unknown }): Promise<void> => {
  // Whatever happens (a refused body, a version that can't be taken, a failed move), the staged file never outlives
  // the call, so the one data upload slot is free for the next try.
  let release: (() => Promise<void>) | null = null;
  try {
    if (typeof body.baseSha !== 'string' || !/^([0-9a-f]{64})?$/.test(body.baseSha)) throw new ApiError('bad-request', 'Say which data.json you saw with "baseSha".');
    if (typeof body.name !== 'string' || body.name.length === 0 || body.name.length > 255) throw new ApiError('bad-request', "Give the file's name (at most 255 characters).");
    const sheet = sheetNameOf(body.sheet);
    const read = readOptionsOf(body.read);
    const hints = columnHintsOf(body.columns);
    const name = body.name;
    const baseSha = body.baseSha;
    await deps.versions.userEdit(slug, 'user-edit', {
      staleMessage: PAGE_CHANGED_ADD,
      precheck: async () => {
        const page = await readPage(slug, dir);
        if (page.sha !== baseSha) throw new ApiError('stale', PAGE_CHANGED_ADD);
        const raw = rawDefinitionOf(page);
        if (raw.datasets.length >= DATA_DATASETS_MAX) throw new ApiError('invalid', DATASETS_FULL);
        const taken = await takeUpload(deps, body.uploadId, name, read, hints, sheet);
        release = taken.claimed.release;
        const pageCap = checkPageSourcesBytes([...(await pageSourceSizes(page, null)), taken.claimed.size]);
        if (pageCap !== null) throw new ApiError('invalid', pageCap.message);
        // data.json's next bytes are checked against its cap before the file moves or a version is taken.
        const planned = plannedName(taken.name, await sourceNames(dir));
        definitionBytes({ ...raw.raw, datasets: [...raw.datasets, newDatasetEntry(datasetIdFor(planned, datasetIdsOf(raw.datasets)), datasetTitleFor(name), planned, taken.table, read, hints, taken.sheet)] });
        return { page, raw, taken };
      },
      apply: async ({ page, raw, taken }) => {
        const saved = await moveIntoSources(dir, taken.claimed.file, taken.name);
        const id = datasetIdFor(saved, datasetIdsOf(raw.datasets));
        raw.raw.datasets = [...raw.datasets, newDatasetEntry(id, datasetTitleFor(name), saved, taken.table, read, hints, taken.sheet)];
        let bytes: Buffer;
        try {
          bytes = definitionBytes(raw.raw);
        } catch (error) {
          // The name came out longer than planned and data.json would pass its cap: the file goes back to staging
          // (the upload's release removes it), so nothing is left in sources/.
          await moveNoReplace(path.join(dir, SOURCES_DIR, saved), taken.claimed.file).catch(() => undefined);
          throw error;
        }
        // The file stays in sources/ when data.json changed meanwhile (§10): the agent sees it there.
        try {
          await writeDefinition(deps, page, bytes, PAGE_CHANGED_ADD);
        } finally {
          forgetPage(deps, page, [DATA_JSON_FILE, `${SOURCES_DIR}/${saved}`]);
        }
        return { response: { id }, written: [[DATA_JSON_FILE, bytes]] };
      },
    });
  } finally {
    // Claimed: its file is removed if it is still staged. Refused before the claim: the upload is dropped, so its
    // slot is free for the next try.
    if (release !== null) await (release as () => Promise<void>)();
    else if (typeof body.uploadId === 'string') await deps.staged.discard(body.uploadId);
  }
};

/**
 * Route 8: a file source's new bytes. The old file goes to `<root>/.trash`, the new one takes its place (same name
 * when the content is the same kind; otherwise a new name and data.json's path follows it, compare-and-swapped).
 */
export const replaceSource = async (deps: SourceDeps, slug: string, dir: string, datasetId: DataId, body: { uploadId: unknown; sheet?: unknown }): Promise<void> => {
  let release: (() => Promise<void>) | null = null;
  try {
    const chosen = sheetNameOf(body.sheet);
    await deps.versions.userEdit(slug, 'user-edit', {
      staleMessage: PAGE_CHANGED,
      precheck: async () => {
        const page = await readPage(slug, dir);
        const dataset = page.definition.datasets.find((one) => one.id === datasetId);
        if (dataset === undefined) throw new ApiError('not-found', DATASET_GONE);
        if (dataset.source.kind !== 'file') throw new ApiError('invalid', 'Only a file source can be replaced with a file.');
        if (page.parsed.readOnly) throw new ApiError('conflict', DATA_NEWER_WRITE);
        const oldName = sourceFileName(dataset.source.path);
        const read = dataset.source.read ?? {};
        const hints = dataset.columns.map((column): ColumnHint => ({ name: column.name, type: column.type, ...(column.currency !== undefined ? { currency: column.currency } : {}) }));
        const taken = await takeUpload(deps, body.uploadId, oldName, read, hints, chosen ?? dataset.source.sheet, chosen === undefined);
        release = taken.claimed.release;
        const pageCap = checkPageSourcesBytes([...(await pageSourceSizes(page, datasetId)), taken.claimed.size]);
        if (pageCap !== null) throw new ApiError('invalid', pageCap.message);
        // Content of another kind (a JSON file for a CSV source) needs its own extension, or another sheet is chosen, so
        // data.json follows it.
        const sheetChanged = (taken.sheet ?? null) !== (dataset.source.sheet ?? null);
        const raw = nameKey(taken.name) === nameKey(oldName) && !sheetChanged ? null : rawDefinitionOf(page);
        // data.json's next bytes are checked against its cap before either file moves or a version is taken.
        if (raw !== null) definitionBytes({ ...raw.raw, datasets: withSource(raw.datasets, datasetId, plannedName(taken.name, (await sourceNames(dir)).filter((one) => nameKey(one) !== nameKey(oldName))), taken.sheet) });
        return { page, oldName, taken, raw };
      },
      apply: async ({ page, oldName, taken, raw }) => {
        await sourcesFolder(dir);
        const old = await statPlain(dir, [SOURCES_DIR, oldName]);
        if (old.kind === 'link') throw new ApiError('invalid', `${shownName(oldName)} is a link, so Design Chamber won't replace it. Ask the agent to make it a plain file.`);
        const trashed = old.kind === 'ok' ? await trashSource(deps, slug, old.file, oldName) : null;
        let saved: string;
        try {
          saved = await moveIntoSources(dir, taken.claimed.file, raw === null ? oldName : taken.name);
        } catch (error) {
          // The new file couldn't go in: the old one comes back, so the source is never left without its file.
          if (trashed !== null && old.kind === 'ok') {
            await moveNoReplace(trashed.target, old.file).catch(() => undefined);
            await rmdir(trashed.folder).catch(() => undefined);
          }
          throw error;
        }
        const written: [string, Uint8Array][] = [];
        if (raw !== null || saved !== oldName) {
          try {
            const definition = raw ?? rawDefinitionOf(page);
            definition.raw.datasets = withSource(definition.datasets, datasetId, saved, taken.sheet);
            const bytes = definitionBytes(definition.raw);
            await writeDefinition(deps, page, bytes, PAGE_CHANGED);
            written.push([DATA_JSON_FILE, bytes]);
          } catch (error) {
            // data.json can't name the new file (the agent changed it, or it would pass its cap): the new file goes
            // back to staging (the upload's release removes it) and the old one back to its place, as before.
            await moveNoReplace(path.join(dir, SOURCES_DIR, saved), taken.claimed.file).catch(() => undefined);
            if (trashed !== null && old.kind === 'ok') {
              await moveNoReplace(trashed.target, old.file).catch(() => undefined);
              await rmdir(trashed.folder).catch(() => undefined);
            }
            throw error;
          } finally {
            forgetPage(deps, page, [DATA_JSON_FILE, `${SOURCES_DIR}/${saved}`, `${SOURCES_DIR}/${oldName}`]);
          }
        } else {
          forgetPage(deps, page, [`${SOURCES_DIR}/${saved}`]);
        }
        return { response: { saved }, written };
      },
    });
  } finally {
    // Claimed: its file is removed if it is still staged. Refused before the claim: the upload is dropped, so its
    // slot is free for the next try.
    if (release !== null) await (release as () => Promise<void>)();
    else if (typeof body.uploadId === 'string') await deps.staged.discard(body.uploadId);
  }
};

type Undo = { slug: string; root: string; entry: unknown; index: number; trashed: { folder: string; target: string; name: string; rel: string } | null; until: number };

/** Removes kept for `DATA_UNDO_MS`. */
export type SourceUndos = Map<string, Undo>;

const sweepUndos = (undos: SourceUndos, now: number): void => {
  for (const [id, undo] of undos) if (undo.until < now) undos.delete(id);
};

/**
 * Route 9: the dataset leaves data.json (compare-and-swap on `baseSha`) and its file (a file source's, or a saved
 * dataset's rows) goes to `<root>/.trash`. Answers an undo id good for `DATA_UNDO_MS`.
 */
export const removeSource = async (deps: SourceDeps, undos: SourceUndos, slug: string, dir: string, datasetId: DataId, body: { baseSha: unknown }): Promise<RemoveDataSourceResponse> => {
  if (typeof body.baseSha !== 'string' || !/^[0-9a-f]{64}$/.test(body.baseSha)) throw new ApiError('bad-request', 'Say which data.json you saw with "baseSha".');
  const baseSha = body.baseSha;
  const result = await deps.versions.userEdit(slug, 'user-edit', {
    staleMessage: PAGE_CHANGED,
    precheck: async () => {
      const page = await readPage(slug, dir);
      if (page.sha !== baseSha) throw new ApiError('stale', PAGE_CHANGED);
      const raw = rawDefinitionOf(page);
      const index = raw.datasets.findIndex((one) => isRec(one) && one.id === datasetId);
      const dataset = page.definition.datasets.find((one) => one.id === datasetId);
      if (index < 0 || dataset === undefined) throw new ApiError('not-found', DATASET_GONE);
      const rel = dataset.source.kind === 'file' ? dataset.source.path : dataset.source.kind === 'saved' ? `saved/${datasetId}.json` : null;
      const entry = raw.datasets[index];
      // data.json's next bytes, checked against its cap before the file moves or a version is taken.
      const bytes = definitionBytes({ ...raw.raw, datasets: raw.datasets.filter((_one, at) => at !== index) });
      return { page, entry, index, rel, bytes };
    },
    apply: async ({ page, entry, index, rel, bytes }) => {
      let trashed: Undo['trashed'] = null;
      if (rel !== null) {
        const found = await statPlain(dir, rel.split('/'));
        if (found.kind === 'link') throw new ApiError('invalid', `${shownName(sourceFileName(rel))} is a link, so Design Chamber won't move it. Ask the agent to remove it.`);
        if (found.kind === 'ok') trashed = { ...(await trashSource(deps, slug, found.file, sourceFileName(rel))), name: sourceFileName(rel), rel };
      }
      try {
        await writeDefinition(deps, page, bytes, PAGE_CHANGED);
      } catch (error) {
        // data.json changed meanwhile: the file comes back, so nothing is half removed.
        if (trashed !== null) {
          await moveNoReplace(trashed.target, path.join(dir, ...trashed.rel.split('/'))).catch(() => undefined);
          await rmdir(trashed.folder).catch(() => undefined);
        }
        throw error;
      }
      forgetPage(deps, page, [DATA_JSON_FILE, ...(rel === null ? [] : [rel])]);
      const now = deps.now();
      sweepUndos(undos, now);
      const undoId = `du_${randomBytes(10).toString('hex')}`;
      undos.set(undoId, { slug, root: deps.ctx.settings.root(), entry, index, trashed, until: now + DATA_UNDO_MS });
      const written: [string, Uint8Array | null][] = [[DATA_JSON_FILE, bytes]];
      if (rel !== null) written.push([rel, null]);
      return { response: { undoId }, written };
    },
  });
  return result.response;
};

/** Route 10: puts a removed source back, within `DATA_UNDO_MS`, once. */
export const undoRemove = async (deps: SourceDeps, undos: SourceUndos, slug: string, dir: string, body: { undoId: unknown }): Promise<void> => {
  if (typeof body.undoId !== 'string' || !undoIdPattern.test(body.undoId)) throw new ApiError('not-found', UNDO_GONE);
  const undoId = body.undoId;
  sweepUndos(undos, deps.now());
  const undo = undos.get(undoId);
  if (undo === undefined || undo.slug !== slug || !samePath(undo.root, deps.ctx.settings.root())) throw new ApiError('not-found', UNDO_GONE);
  try {
    await undoSteps(deps, undos, undoId, undo, slug, dir);
  } catch (error) {
    // Taken only when it worked: a refusal or a failed write (the file is back in the trash) leaves it to try again
    // within its time. One that can't ever work (its file left the trash) is gone.
    if (!(error instanceof ApiError && error.message === UNDO_GONE) && !undos.has(undoId)) undos.set(undoId, undo);
    throw error;
  }
};

const undoSteps = async (deps: SourceDeps, undos: SourceUndos, undoId: string, undo: Undo, slug: string, dir: string): Promise<void> => {
  await deps.versions.userEdit(slug, 'user-edit', {
    staleMessage: PAGE_CHANGED,
    precheck: async () => {
      // Taken once: a second click finds nothing to undo.
      if (!undos.delete(undoId)) throw new ApiError('not-found', UNDO_GONE);
      const page = await readPage(slug, dir);
      const raw = rawDefinitionOf(page);
      const entry = isRec(undo.entry) ? { ...undo.entry } : null;
      if (entry === null) throw new ApiError('not-found', UNDO_GONE);
      if (datasetIdsOf(raw.datasets).includes(String(entry.id))) throw new ApiError('conflict', 'A source with that name was added meanwhile, so the old one can\'t come back.');
      if (raw.datasets.length >= DATA_DATASETS_MAX) throw new ApiError('invalid', DATASETS_FULL);
      let trashed: string | null = null;
      if (undo.trashed !== null) {
        const root = await realUserFolder(undo.root);
        trashed = await resolvePlainTarget(root, ['.trash', path.basename(undo.trashed.folder), undo.trashed.name]).catch(() => null);
        if (trashed === null || !samePath(trashed, undo.trashed.target)) throw new ApiError('not-found', UNDO_GONE);
      }
      return { page, raw, entry, trashed };
    },
    apply: async ({ page, raw, entry, trashed }) => {
      const written: [string, Uint8Array][] = [];
      /** Where the file went back to, so a failed write can return it to the trash. */
      let restored: string | null = null;
      if (trashed !== null && undo.trashed !== null) {
        if (undo.trashed.rel.startsWith(`${SOURCES_DIR}/`)) {
          const back = await moveIntoSources(dir, trashed, undo.trashed.name);
          restored = path.join(dir, SOURCES_DIR, back);
          if (back !== undo.trashed.name && isRec(entry.source)) entry.source = { ...entry.source, path: `${SOURCES_DIR}/${back}` };
        } else {
          await ensurePlainFolder(dir, 'saved').catch((error: unknown) => {
            throw error instanceof FolderRefusedError ? new ApiError('invalid', "This page's saved folder is a link or not a folder.") : error;
          });
          const target = await resolvePlainTarget(dir, undo.trashed.rel.split('/'), { allowAbsent: true });
          const outcome = await moveNoReplace(trashed, target);
          if (outcome !== 'moved') throw new ApiError('conflict', 'The saved rows were written again meanwhile, so the old ones stay in the trash.');
          restored = target;
        }
      }
      const datasets = [...raw.datasets];
      datasets.splice(Math.min(undo.index, datasets.length), 0, entry);
      raw.raw.datasets = datasets;
      let bytes: Buffer;
      try {
        bytes = definitionBytes(raw.raw);
        await writeDefinition(deps, page, bytes, PAGE_CHANGED);
      } catch (error) {
        // data.json changed meanwhile (or would pass its cap): the file goes back to the trash, so Undo can try again.
        if (restored !== null && trashed !== null) await moveNoReplace(restored, trashed).catch(() => undefined);
        throw error;
      }
      if (undo.trashed !== null) await rmdir(undo.trashed.folder).catch(() => undefined);
      written.push([DATA_JSON_FILE, bytes]);
      forgetPage(deps, page, [DATA_JSON_FILE]);
      return { response: null, written };
    },
  });
};

/** Route 6 for a staged upload. */
export const previewUpload = async (staged: StagedUploads, uploadId: string, read: ReadOptions, name: string, localeDateOrder?: 'dmy' | 'mdy', sheet?: string, columns?: readonly ColumnHint[]): Promise<DataPreviewResponse> => {
  const file: StagedFile = await staged.peek(uploadId, 'data-file');
  return previewFile(file, name, file.size, read, localeDateOrder, sheet, columns);
};

/** Route 6 for a file already in the page. */
export const previewDataset = async (page: PageFiles, datasetId: DataId, read: ReadOptions, localeDateOrder?: 'dmy' | 'mdy', sheet?: string, columns?: readonly ColumnHint[]): Promise<DataPreviewResponse> => {
  const dataset = page.definition.datasets.find((one) => one.id === datasetId);
  if (dataset === undefined) throw new ApiError('not-found', DATASET_GONE);
  if (dataset.source.kind !== 'file') throw new ApiError('invalid', 'Only a file source has a file to preview.');
  const name = sourceFileName(dataset.source.path);
  const found = await statPlain(page.dir, dataset.source.path.split('/'));
  if (found.kind === 'missing') return refusedPreview(`${shownName(name)} isn't in this page's sources folder.`);
  if (found.kind !== 'ok') return refusedPreview(`${shownName(name)} is a link or not a plain file, so Design Chamber won't read it.`);
  return previewFile(found, name, found.size, { ...(dataset.source.read ?? {}), ...read }, localeDateOrder, sheet ?? dataset.source.sheet, columns);
};

// ---- a web address added by hand (phase-5-data-plan.md §4.1) ----

export const PREVIEW_AGAIN = 'That address changed since its preview. Preview it again.';
const PAGE_CHANGED_WEB = 'The agent changed this page. Preview the address again.';
const NOT_AN_ADDRESS = "That address can't be a source. Check it and try again.";
/** Base64 in a multiple of 4 characters, so each piece decodes alone. */
const STAGE_CHARS = 4 * 1024 * 1024;

/** An address the user approved on the sheet: `hash` is of `canonical`, the text they read. */
export type ApprovedWeb = { source: WebSource; hash: string; canonical: string; loopback: AllowedLoopback | null };
/** Each staged answer's page and the address it came from, by upload id. */
export type WebPreviews = Map<string, { slug: string; web: ApprovedWeb }>;

const WEB_KEYS: ReadonlySet<string> = new Set(['url', 'format', 'jsonPath', 'hash', 'allowLoopback']);

/**
 * `web` of routes 6 and 7, checked: a source data.json could hold, for the very text the hash names, that could be
 * approved. What is fetched and saved is read back out of that text.
 */
export const approvedWebOf = (value: unknown): ApprovedWeb => {
  if (!isRec(value) || Object.keys(value).some((key) => !WEB_KEYS.has(key))) throw new ApiError('bad-request', 'A web address is { "url", "format", "jsonPath", "hash" }.');
  const { url, format, jsonPath, hash, allowLoopback } = value;
  if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) throw new ApiError('bad-request', 'Name the address you approved with "hash".');
  if (allowLoopback !== undefined && typeof allowLoopback !== 'boolean') throw new ApiError('bad-request', '"allowLoopback" is true or false.');
  const entry = { id: 'web', title: 'Web', columns: [], source: { kind: 'web', url, format, ...(jsonPath === undefined ? {} : { jsonPath }) } };
  const written = parseDataJson(JSON.stringify({ schema: 'design-chamber/data@1', datasets: [entry], parts: [] })).definition?.datasets[0]?.source;
  if (written?.kind !== 'web') throw new ApiError('invalid', NOT_AN_ADDRESS);
  const { text: canonical, hash: actual } = canonicalSource(written);
  if (actual !== hash) throw new ApiError('conflict', HASH_CHANGED);
  const source = readApproval({ hash, canonical });
  const refused = refusalOf(written, source !== null);
  if (refused !== null || source?.kind !== 'web') throw new ApiError('invalid', refused ?? NOT_AN_ADDRESS);
  const loopback = loopbackOf(source);
  if (loopback !== null && allowLoopback !== true) throw new ApiError('invalid', CONFIRM_LOCAL);
  return { source, hash, canonical, loopback };
};

const webPreviewOf = async (bytes: Uint8Array, source: WebSource, read: ReadOptions, localeDateOrder?: 'dmy' | 'mdy'): Promise<DataPreviewResponse> => {
  const answer = await readAnswer(bytes, source, [], read, localeDateOrder);
  if (!answer.ok) return refusedPreview(answer.message);
  const { table } = answer;
  return {
    refused: null,
    encoding: table.encoding,
    delimiter: table.delimiter,
    header: table.header,
    headerSure: table.headerSure,
    decimal: table.decimal,
    dateOrder: table.dateOrder,
    sheets: null,
    columns: table.columns.map((column) => ({ name: column.name, type: column.type, bad: column.bad })),
    rows: table.preview.slice(0, DATA_PREVIEW_ROWS),
    duplicateNames: table.duplicateNames,
  };
};

const stagedBytes = async (file: StagedFile): Promise<Buffer> => {
  const pieces: Uint8Array[] = [];
  for await (const piece of plainFileBytes(file, DATA_FILE_BYTES_MAX)) pieces.push(piece);
  return Buffer.concat(pieces);
};

export type WebDeps = { staged: StagedUploads; previews: WebPreviews; refresh: Pick<RefreshService, 'fetchAddress'> };

/**
 * Route 6 with `web`: fetches the address once and stages its answer for route 7. An answer that can't be read as the
 * approved format is refused and nothing is kept.
 */
export const previewWeb = async (deps: WebDeps, slug: string, web: ApprovedWeb, read: ReadOptions, localeDateOrder?: 'dmy' | 'mdy'): Promise<DataPreviewResponse> => {
  const answer = await deps.refresh.fetchAddress(web.source, web.loopback);
  if (!answer.ok) return refusedPreview(answer.message);
  const refused = answerRefusal(answer.bytes, web.source.format);
  if (refused !== null) return refusedPreview(refused);
  const preview = await webPreviewOf(answer.bytes, web.source, read, localeDateOrder);
  if (preview.refused !== null) return preview;
  // This page's earlier preview makes room for the new one.
  for (const [id, one] of deps.previews) {
    if (one.slug === slug) await deps.staged.discard(id);
    if (!deps.staged.has(id)) deps.previews.delete(id);
  }
  const text = Buffer.from(answer.bytes).toString('base64');
  const uploadId = await deps.staged.create(text.length, 'data-file');
  try {
    for (let at = 0, index = 0; at < text.length; at += STAGE_CHARS, index += 1) await deps.staged.put(uploadId, index, text.slice(at, at + STAGE_CHARS));
  } catch (error) {
    await deps.staged.discard(uploadId);
    throw error;
  }
  deps.previews.set(uploadId, { slug, web });
  return { ...preview, uploadId };
};

/** Route 6 for an answer already staged: read again with other options, never fetched again. Null for a plain upload. */
export const previewWebAgain = async (deps: Pick<WebDeps, 'staged' | 'previews'>, slug: string, uploadId: string, read: ReadOptions, localeDateOrder?: 'dmy' | 'mdy'): Promise<DataPreviewResponse | null> => {
  const known = deps.previews.get(uploadId);
  if (known === undefined || known.slug !== slug) return null;
  const preview = await webPreviewOf(await stagedBytes(await deps.staged.peek(uploadId, 'data-file')), known.web.source, read, localeDateOrder);
  return { ...preview, uploadId };
};

/**
 * Route 7 with `web`: the source into data.json, then its approval and the staged rows as its first load, in one
 * live.json write. When that fails data.json goes back as it was, so no source is left that nobody approved.
 */
export const addWebSource = async (
  deps: SourceDeps & { previews: WebPreviews; live: LiveDeps; locked: <T>(slug: string, fn: () => Promise<T>) => Promise<T> },
  slug: string,
  dir: string,
  body: { uploadId: unknown; name: unknown; read: unknown; columns: unknown; baseSha: unknown; web: ApprovedWeb },
): Promise<void> => {
  const uploadId = typeof body.uploadId === 'string' ? body.uploadId : null;
  try {
    if (uploadId === null) throw new ApiError('bad-request', 'Name the upload with "uploadId".');
    if (typeof body.baseSha !== 'string' || !/^([0-9a-f]{64})?$/.test(body.baseSha)) throw new ApiError('bad-request', 'Say which data.json you saw with "baseSha".');
    if (typeof body.name !== 'string' || body.name.length === 0 || body.name.length > 255) throw new ApiError('bad-request', "Give the source's name (at most 255 characters).");
    const { name, baseSha, web } = { name: body.name, baseSha: body.baseSha, web: body.web };
    const read = readOptionsOf(body.read);
    const hints = columnHintsOf(body.columns);
    const preview = deps.previews.get(uploadId);
    if (preview === undefined || preview.slug !== slug || preview.web.hash !== web.hash) throw new ApiError('conflict', PREVIEW_AGAIN);
    await deps.versions.userEdit(slug, 'user-edit', {
      staleMessage: PAGE_CHANGED_WEB,
      precheck: async () => {
        const page = await readPage(slug, dir);
        if (page.sha !== baseSha) throw new ApiError('stale', PAGE_CHANGED_WEB);
        const raw = rawDefinitionOf(page);
        if (raw.datasets.length >= DATA_DATASETS_MAX) throw new ApiError('invalid', DATASETS_FULL);
        const answer = await readAnswer(await stagedBytes(await deps.staged.peek(uploadId, 'data-file')), web.source, hints, read);
        if (!answer.ok) throw new ApiError('invalid', answer.message);
        const id = datasetIdFor(name, datasetIdsOf(raw.datasets));
        const { params: _none, ...source } = web.source;
        const bytes = definitionBytes({ ...raw.raw, datasets: [...raw.datasets, { id, title: datasetTitleFor(name), columns: newColumns(answer.table, hints), source }] });
        return { page, id, bytes, table: answer.table };
      },
      apply: async ({ page, id, bytes, table }) => {
        await writeDefinition(deps, page, bytes, PAGE_CHANGED_WEB);
        try {
          await deps.locked(slug, () =>
            acceptRows(deps.live, { slug, dir }, id, table, { by: 'web', hash: web.hash, run: null, startedBy: 'click', verified: null, history: 'click', params: {}, read }, (draft) => {
              const at = new Date(deps.now()).toISOString();
              draft.approvals[id] = { decision: 'approved', hash: web.hash, canonical: web.canonical, at, loopback: web.loopback };
              // Left behind by a removed source of the same name.
              delete draft.held[id];
              delete draft.settings.cacheAgeBySource[id];
              draft.history.unshift({ at, what: 'approved', dataset: id, by: 'click' });
            }),
          );
        } catch (error) {
          const file = await resolvePlainTarget(dir, [DATA_JSON_FILE], { allowAbsent: true });
          const before = page.data.kind === 'ok' ? page.data.bytes : definitionBytes({ schema: 'design-chamber/data@1', datasets: [], parts: [] });
          recordOwnWrite(deps.ctx.selfWrites, slug, DATA_JSON_FILE, before);
          await replaceFileIfHashUnchanged(file, createHash('sha256').update(bytes).digest('hex'), before).catch(() => undefined);
          throw error;
        } finally {
          forgetPage(deps, page, [DATA_JSON_FILE]);
        }
        deps.ctx.hub.emit({ slug, kind: 'data', dataChange: 'rows' });
        return { response: { id }, written: [[DATA_JSON_FILE, bytes]] };
      },
    });
  } finally {
    // Added or refused, the staged answer never outlives the call.
    if (uploadId !== null) {
      deps.previews.delete(uploadId);
      await deps.staged.discard(uploadId);
    }
  }
};
