// Saved rows (documentation/specs/phase-4-data-technical.md AD-D3, AD-D13, §4 routes 21 and 22): the rows a user
// types into a data page, in `<page>/saved/<dataset>.json`, never in a source file and never changing one. The pure
// half (src/shared/data/saved-ops.ts, shared with the guest fake) reads the ops and holds every value to its column;
// this file reads and writes the file.
//
// The rules, each tested (test/service/data/saved.test.ts):
// - Only a dataset data.json gives `{ "kind": "saved" }` takes saved rows; its columns come from data.json.
// - The file is read bounded, without following a link, through `resolvePlainTarget`; `saved/` must be a real folder.
// - The write is a compare-and-swap on `baseSha` (the file's sha256 the window last saw, '' when there was none):
//   written to a temp file, then renamed over the file only while it still holds those bytes, so a crash never leaves
//   half a file and an agent's write in between is never overwritten ("The agent changed these rows ...").
// - A "Before your edits" version is taken first (`versions.userEdit`), so the rows as they were can be restored.
// - A saved file or data.json a newer build wrote is never written ("Update Design Chamber to change this data
//   page."); a file that can't be read is never written over.
// - The file's own keys and the rows the reader left out are kept as they are.
// - A delete answers an undo id good for `DATA_UNDO_MS`, used once; Undo puts the rows back where they were.
// - `ops: []` reads: the rows and the file's sha, nothing written (the window's way to load the table and to catch up
//   after a 409).

import { randomBytes } from 'node:crypto';

import type { SavedRowsResponse } from '../../shared/api.ts';
import { applySavedOps, parseSavedOps, savedFileText, SAVED_SENTENCES, type SavedApplied } from '../../shared/data/saved-ops.ts';
import { DATA_SAVED_ROW_ID_PATTERN, parseSaved } from '../../shared/data/rows.ts';
import { DATA_SAVED_SCHEMA, type DataId, type Dataset } from '../../shared/data/types.ts';
import { DATA_SAVED_BYTES_MAX, DATA_SAVED_ROWS_MAX, DATA_UNDO_MS } from '../../shared/limits.ts';
import { ApiError } from '../http.ts';
import { replaceFileIfHashUnchanged, resolvePlainTarget, samePath } from '../paths.ts';
import { recordOwnWrite } from '../self-writes.ts';
import { noteSaved, recordDataEdits, type SavedNote } from './edits.ts';
import { ensurePlainFolder, FolderRefusedError, readPlainBytes } from './files.ts';
import { DATA_NEWER_WRITE } from './live.ts';
import { dataJsonText, readPage } from './page.ts';
import { busySentence, DATA_JSON_BROKEN, DATASET_GONE, forgetPage, type SourceDeps } from './sources.ts';

export const SAVED_DIR = 'saved';
export const savedUndoIdPattern = /^su_[0-9a-f]{20}$/;
const SHA_PATTERN = /^([0-9a-f]{64})?$/;
const ID_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A fresh saved row id, `s_` and ten letters or digits. */
export const newSavedRowId = (): string => {
  const bytes = randomBytes(10);
  let id = 's_';
  for (const byte of bytes) id += ID_LETTERS[byte % ID_LETTERS.length] ?? 'A';
  return id;
};

type SavedUndo = { slug: string; root: string; dataset: DataId; removed: SavedApplied['removed']; until: number };
/** Saved-row deletes kept for `DATA_UNDO_MS`. */
export type SavedUndos = Map<string, SavedUndo>;

const sweep = (undos: SavedUndos, now: number): void => {
  for (const [id, undo] of undos) if (undo.until < now) undos.delete(id);
};

/** The file as the routes see it: its text ('' when missing), its root object, its rows list, which of them the reader kept, and its sha. */
type SavedRead = { sha: string; text: string; root: Rec; rows: unknown[]; live: (string | null)[]; response: SavedRowsResponse['rows'] };

const relOf = (datasetId: DataId): string => `${SAVED_DIR}/${datasetId}.json`;

/** The page's saved dataset: data.json must be readable, this build's, and list it as saved. */
const savedDataset = async (slug: string, dir: string, datasetId: DataId, forWrite: boolean): Promise<Dataset> => {
  const page = await readPage(slug, dir);
  if (page.data.kind !== 'ok' && page.data.kind !== 'missing') throw new ApiError('conflict', DATA_JSON_BROKEN);
  if (forWrite && page.parsed.readOnly) throw new ApiError('conflict', DATA_NEWER_WRITE);
  const dataset = page.definition.datasets.find((one) => one.id === datasetId);
  if (dataset === undefined) throw new ApiError('not-found', DATASET_GONE);
  if (dataset.source.kind !== 'saved') throw new ApiError('invalid', SAVED_SENTENCES.notSaved);
  return dataset;
};

/** Reads `saved/<dataset>.json` (none yet is an empty table with sha ''). Refuses a file it must not write over. */
const readSaved = async (dir: string, datasetId: DataId, forWrite: boolean): Promise<SavedRead> => {
  const read = await readPlainBytes(dir, [SAVED_DIR, `${datasetId}.json`], DATA_SAVED_BYTES_MAX);
  if (read.kind === 'missing') return { sha: '', text: '', root: { schema: DATA_SAVED_SCHEMA, dataset: datasetId, rows: [] }, rows: [], live: [], response: [] };
  if (read.kind === 'link') throw new ApiError('invalid', SAVED_SENTENCES.linked);
  if (read.kind === 'too-large') throw new ApiError('conflict', `The saved rows file is larger than ${DATA_SAVED_BYTES_MAX / (1024 * 1024)} MB, so Design Chamber won't change it. Ask the agent to make it smaller.`);
  if (read.kind !== 'ok') throw new ApiError('conflict', SAVED_SENTENCES.unreadable);
  const text = dataJsonText(read.bytes);
  const parsed = parseSaved(text);
  if (!parsed.ok) throw new ApiError('conflict', SAVED_SENTENCES.unreadable);
  if (forWrite && parsed.readOnly) throw new ApiError('conflict', DATA_NEWER_WRITE);
  // parseSaved read it already, so it is a JSON object with a rows list.
  const root = JSON.parse(text) as Rec;
  const rows = Array.isArray(root.rows) ? (root.rows as unknown[]) : [];
  const live: (string | null)[] = rows.map(() => null);
  parsed.file.rows.forEach((row, n) => {
    const at = parsed.at[n];
    if (at !== undefined) live[at] = row.id;
  });
  return { sha: read.sha, text, root, rows, live, response: parsed.file.rows.map((row) => ({ id: row.id, values: row.values })) };
};

/** The answer for the file as it now is. */
const answerOf = (read: SavedRead, undoId: string | null): SavedRowsResponse => ({ sha: read.sha, rows: read.response, undoId });

/** Writes the file while it still holds `sha` ('' = absent); `saved/` must be a real folder. A Windows lock is ridden out briefly. */
const writeSaved = async (deps: SourceDeps, slug: string, dir: string, datasetId: DataId, sha: string, bytes: Buffer): Promise<void> => {
  try {
    await ensurePlainFolder(dir, SAVED_DIR);
  } catch (error) {
    if (error instanceof FolderRefusedError) throw new ApiError('invalid', SAVED_SENTENCES.linked);
    if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') throw new ApiError('not-found', "This data page isn't there any more.");
    throw error;
  }
  const rel = relOf(datasetId);
  let file: string;
  try {
    file = await resolvePlainTarget(dir, [SAVED_DIR, `${datasetId}.json`], { allowAbsent: true });
  } catch (error) {
    if (error instanceof ApiError) throw new ApiError('invalid', SAVED_SENTENCES.linked);
    throw error;
  }
  recordOwnWrite(deps.ctx.selfWrites, slug, rel, bytes);
  for (const pause of [0, 50, 150, 400]) {
    if (pause > 0) await new Promise((resolve) => setTimeout(resolve, pause));
    const outcome = await replaceFileIfHashUnchanged(file, sha === '' ? null : sha, bytes);
    if (outcome === 'replaced') return;
    if (outcome === 'changed') {
      deps.ctx.selfWrites.forget(slug, rel);
      throw new ApiError('stale', SAVED_SENTENCES.stale);
    }
  }
  deps.ctx.selfWrites.forget(slug, rel);
  throw new ApiError('conflict', busySentence(`${datasetId}.json`));
};

/** The file's next bytes, within its cap. */
const bytesOf = (root: Rec, rows: readonly unknown[]): Buffer => {
  const bytes = Buffer.from(savedFileText(root, rows), 'utf8');
  if (bytes.byteLength > DATA_SAVED_BYTES_MAX) throw new ApiError('invalid', SAVED_SENTENCES.tooBig);
  return bytes;
};

const done = (deps: SourceDeps, slug: string, datasetId: DataId): void => forgetPage(deps, { slug }, [relOf(datasetId)]);

/** Route 21: the ops applied to the saved rows, compare-and-swapped on `baseSha`; `ops: []` reads. */
export const patchSaved = async (deps: SourceDeps, undos: SavedUndos, slug: string, dir: string, datasetId: DataId, body: { baseSha: unknown; ops: unknown }): Promise<SavedRowsResponse> => {
  const ops = parseSavedOps(body.ops);
  if (!ops.ok) throw new ApiError(ops.refusal.code, ops.refusal.message);
  if (ops.ops.length === 0) {
    await savedDataset(slug, dir, datasetId, false);
    return answerOf(await readSaved(dir, datasetId, false), null);
  }
  if (typeof body.baseSha !== 'string' || !SHA_PATTERN.test(body.baseSha)) throw new ApiError('bad-request', 'Say which saved rows you saw with "baseSha".');
  const baseSha = body.baseSha;
  let saved: SavedNote | null = null;
  const result = await deps.versions.userEdit(slug, 'user-edit', {
    staleMessage: SAVED_SENTENCES.stale,
    precheck: async () => {
      const dataset = await savedDataset(slug, dir, datasetId, true);
      const read = await readSaved(dir, datasetId, true);
      if (read.sha !== baseSha) throw new ApiError('stale', SAVED_SENTENCES.stale);
      const now = new Date(deps.now()).toISOString();
      const applied = applySavedOps({ dataset, rows: read.rows, live: read.live, ops: ops.ops, now, newId: newSavedRowId });
      if (!applied.ok) throw new ApiError(applied.refusal.code, applied.refusal.message);
      return { read, applied, bytes: bytesOf(read.root, applied.rows), now };
    },
    apply: async ({ read, applied, bytes, now }) => {
      try {
        await writeSaved(deps, slug, dir, datasetId, read.sha, bytes);
      } finally {
        done(deps, slug, datasetId);
      }
      saved = { base: read.sha, before: read.text, bytes };
      const { added, changed, deleted } = applied.counts;
      if (added + changed + deleted > 0) await recordDataEdits(deps.ctx, slug, dir, [{ kind: 'saved-rows', dataset: datasetId, added, changed, deleted }], now);
      let undoId: string | null = null;
      if (applied.removed.length > 0) {
        const at = deps.now();
        sweep(undos, at);
        undoId = `su_${randomBytes(10).toString('hex')}`;
        undos.set(undoId, { slug, root: deps.ctx.settings.root(), dataset: datasetId, removed: applied.removed, until: at + DATA_UNDO_MS });
      }
      return { response: undoId, written: [[relOf(datasetId), bytes]] };
    },
  });
  await noteSaved(deps, slug, relOf(datasetId), saved);
  return answerOf(await readSaved(dir, datasetId, false), result.response);
};

/** Route 22: the rows a delete took, put back where they were, within `DATA_UNDO_MS`, once. */
export const undoSaved = async (deps: SourceDeps, undos: SavedUndos, slug: string, dir: string, datasetId: DataId, body: { undoId: unknown }): Promise<SavedRowsResponse> => {
  if (typeof body.undoId !== 'string' || !savedUndoIdPattern.test(body.undoId)) throw new ApiError('not-found', SAVED_SENTENCES.undoGone);
  const undoId = body.undoId;
  sweep(undos, deps.now());
  const undo = undos.get(undoId);
  if (undo === undefined || undo.slug !== slug || undo.dataset !== datasetId || !samePath(undo.root, deps.ctx.settings.root())) throw new ApiError('not-found', SAVED_SENTENCES.undoGone);
  let saved: SavedNote | null = null;
  try {
    await deps.versions.userEdit(slug, 'user-edit', {
      staleMessage: SAVED_SENTENCES.stale,
      precheck: async () => {
        // Taken once: a second click finds nothing to undo.
        if (!undos.delete(undoId)) throw new ApiError('not-found', SAVED_SENTENCES.undoGone);
        await savedDataset(slug, dir, datasetId, true);
        const read = await readSaved(dir, datasetId, true);
        const ids = new Set(read.rows.flatMap((row) => (isRec(row) && typeof row.id === 'string' ? [row.id] : [])));
        const rows = [...read.rows];
        let back = 0;
        for (const one of [...undo.removed].reverse()) {
          const id = isRec(one.row) ? one.row.id : undefined;
          // A row with that id was written again meanwhile (the agent's): it stays, the old one doesn't come back.
          if (typeof id !== 'string' || !DATA_SAVED_ROW_ID_PATTERN.test(id) || ids.has(id)) continue;
          rows.splice(Math.min(one.index, rows.length), 0, one.row);
          ids.add(id);
          back += 1;
        }
        if (rows.length > DATA_SAVED_ROWS_MAX) throw new ApiError('invalid', SAVED_SENTENCES.undoFull);
        return { read, back, bytes: back === 0 ? null : bytesOf(read.root, rows) };
      },
      apply: async ({ read, back, bytes }) => {
        if (bytes === null) return { response: null, written: [] };
        try {
          await writeSaved(deps, slug, dir, datasetId, read.sha, bytes);
        } finally {
          done(deps, slug, datasetId);
        }
        saved = { base: read.sha, before: read.text, bytes };
        await recordDataEdits(deps.ctx, slug, dir, [{ kind: 'saved-rows', dataset: datasetId, added: back, changed: 0, deleted: 0 }], new Date(deps.now()).toISOString());
        return { response: null, written: [[relOf(datasetId), bytes]] };
      },
    });
  } catch (error) {
    // Taken only when it worked: a refusal or a failed write leaves it to try again within its time.
    if (!(error instanceof ApiError && error.message === SAVED_SENTENCES.undoGone) && !undos.has(undoId) && undo.until >= deps.now()) undos.set(undoId, undo);
    throw error;
  }
  await noteSaved(deps, slug, relOf(datasetId), saved);
  return answerOf(await readSaved(dir, datasetId, false), null);
};
