// A data page's hand edits (documentation/specs/phase-4-data-technical.md AD-D13, §4 route 20) and its hand-edit
// ledger, the list of the user's own changes the next message to the linked chat carries, as a design's does.
//
// Route 20 (`POST /data/:slug/edits`): the ops are read and applied by the shared pure half (src/shared/data/
// edit-ops.ts, which the guest fake uses too) to data.json as the agent wrote it, so its unknown keys are kept. The
// write is a compare-and-swap on `baseSha` after a "Before your edits" version (`versions.userEdit`), never over a
// data.json a newer build wrote. A body that changes nothing writes nothing and takes no version.
//
// The ledger is `<page>/.chamber/edits.json`, the file and layout every item's ledger uses, behind the same per-key
// queue. It holds the three data kinds only (`data-text`, `data-layout`, `saved-rows`). Everything read back is
// untrusted: an entry is kept only when every field validates, ids by `DATA_ID_PATTERN`, quotes cleaned of anything
// invisible, one line and clipped, a layout phrase only when it is one of ours (`DATA_LAYOUT_WHAT_PATTERN`), counts
// only within range. So nothing in the folder can put free text into the next message.
//
// Merging: an entry joins the newest one when both are about the same thing (the words of one part, the saved rows of
// one dataset, the same layout phrase), so a session of typing is one line, not thirty. The joined entry takes a NEW
// seq: a message built before the join clears up to the old seq, and the later changes must survive that clear.

import { createHash, randomBytes } from 'node:crypto';

import { clip, oneLine } from '../../shared/agent/context.ts';
import { applyDataEdits, DATA_LAYOUT_WHAT_PATTERN, parseDataEditOps, type DataLedgerEdit } from '../../shared/data/edit-ops.ts';
import { stripInvisible } from '../../shared/display-text.ts';
import { DATA_ID_PATTERN, EDIT_ID_PATTERN, EDITS_FILE_MAX_BYTES, HAND_EDIT_QUOTE_MAX, HAND_EDITS_LEDGER_MAX } from '../../shared/limits.ts';
import type { HandEdit, IsoDate } from '../../shared/types.ts';
import type { Logger, ServiceContext } from '../context.ts';
import { clearLedger, EDITS_FILE_SEGMENTS, serializeEditsFile, type LedgerFile } from '../edits/file.ts';
import { createQueueFile, type QueueFileStore } from '../edits/queue-file.ts';
import { dataEditOf } from '../guard/data-adapter.ts';
import { savedEditOf } from '../guard/saved-adapter.ts';
import { ApiError } from '../http.ts';
import { DATA_JSON_FILE, readPage } from './page.ts';
import { definitionBytes, forgetPage, PAGE_CHANGED, rawDefinitionOf, writeDefinition, type SourceDeps } from './sources.ts';

// ---- the ledger ----

export type DataLedgerEntry = Extract<HandEdit, { kind: 'data-text' | 'data-layout' | 'saved-rows' }>;
/** What a change adds to the ledger, before its seq, time and id. */
export type DataHandEdit = DataLedgerEdit | { kind: 'saved-rows'; dataset: string; added: number; changed: number; deleted: number };
export type DataLedgerFile = LedgerFile<never>;
export type DataLedgerStore = QueueFileStore<DataLedgerFile>;

export const emptyDataLedger = (): DataLedgerFile => ({ v: 1, seq: 0, ledger: [], dropped: 0, undo: [] });

/** Counts a run of merged saved-row edits can reach; anything larger is not ours. */
const COUNT_MAX = 1_000_000;

const isObj = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isCount = (value: unknown, max: number = COUNT_MAX): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;
const isId = (value: unknown): value is string => typeof value === 'string' && DATA_ID_PATTERN.test(value);
const isIso = (value: unknown): value is IsoDate => typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value));
/** A quote for the agent: one line, nothing invisible, clipped. */
const quote = (value: unknown): string | null => (typeof value === 'string' ? clip(stripInvisible(oneLine(value)), HAND_EDIT_QUOTE_MAX) : null);

/** The data fields of an entry, validated and normalised, or null. */
export const parseDataEdit = (value: unknown): DataHandEdit | null => {
  if (!isObj(value)) return null;
  switch (value.kind) {
    case 'data-text': {
      const before = quote(value.before);
      const after = quote(value.after);
      return isId(value.part) && before !== null && after !== null ? { kind: 'data-text', part: value.part, before, after } : null;
    }
    case 'data-layout':
      return typeof value.what === 'string' && value.what.length <= 80 && DATA_LAYOUT_WHAT_PATTERN.test(value.what) ? { kind: 'data-layout', what: value.what } : null;
    case 'saved-rows': {
      const { dataset, added, changed, deleted } = value;
      if (!isId(dataset) || !isCount(added) || !isCount(changed) || !isCount(deleted)) return null;
      return { kind: 'saved-rows', dataset, added, changed, deleted };
    }
    default:
      return null;
  }
};

/** One ledger entry of a data page, or null: the base fields every entry carries, then the data fields. */
export const parseDataHandEdit = (value: unknown): DataLedgerEntry | null => {
  if (!isObj(value)) return null;
  const { seq, at, editId } = value;
  if (!isCount(seq, Number.MAX_SAFE_INTEGER) || seq < 1 || !isIso(at) || typeof editId !== 'string' || !EDIT_ID_PATTERN.test(editId)) return null;
  const edit = parseDataEdit(value);
  return edit === null ? null : { seq, at, editId, ...edit };
};

/** The file as far as it validates; `damaged` counts what was dropped. A data page keeps no undo records here. */
export const parseDataLedger = (value: unknown): { file: DataLedgerFile; damaged: number } => {
  if (!isObj(value) || value.v !== 1) return { file: emptyDataLedger(), damaged: 1 };
  let damaged = 0;
  const ledger: DataLedgerEntry[] = [];
  for (const entry of Array.isArray(value.ledger) ? value.ledger : []) {
    const one = parseDataHandEdit(entry);
    if (one === null || one.seq <= (ledger.at(-1)?.seq ?? 0)) damaged += 1;
    else ledger.push(one);
  }
  const lastSeq = ledger.at(-1)?.seq ?? 0;
  const seq = isCount(value.seq, Number.MAX_SAFE_INTEGER) ? Math.max(value.seq, lastSeq) : lastSeq;
  const dropped = isCount(value.dropped) ? value.dropped : 0;
  if (!Array.isArray(value.ledger) || !isCount(value.seq, Number.MAX_SAFE_INTEGER) || !isCount(value.dropped)) damaged += 1;
  return { file: { v: 1, seq, ledger: ledger.slice(-HAND_EDITS_LEDGER_MAX), dropped, undo: [] }, damaged };
};

/** The newest entry and the new one as one, when they are about the same thing; else null. */
const joined = (newest: HandEdit | undefined, edit: DataHandEdit): DataHandEdit | null => {
  if (newest === undefined) return null;
  if (newest.kind === 'data-text' && edit.kind === 'data-text' && newest.part === edit.part) return { kind: 'data-text', part: edit.part, before: newest.before, after: edit.after };
  if (newest.kind === 'saved-rows' && edit.kind === 'saved-rows' && newest.dataset === edit.dataset) {
    return { kind: 'saved-rows', dataset: edit.dataset, added: Math.min(COUNT_MAX, newest.added + edit.added), changed: Math.min(COUNT_MAX, newest.changed + edit.changed), deleted: Math.min(COUNT_MAX, newest.deleted + edit.deleted) };
  }
  if (newest.kind === 'data-layout' && edit.kind === 'data-layout' && newest.what === edit.what) return edit;
  return null;
};

/** A change's entries added to the ledger (each validated again, so a bug can't store free text); the oldest over the cap counted in `dropped`. */
export const appendDataEdits = (file: DataLedgerFile, edits: readonly DataHandEdit[], stamp: { at: IsoDate; editId: string }): DataLedgerFile => {
  let current = file;
  for (const edit of edits) {
    const checked = parseDataEdit(edit);
    if (checked === null) continue;
    const newest = current.ledger.at(-1);
    const join = joined(newest, checked);
    const body = join === null ? checked : (parseDataEdit(join) ?? checked);
    const seq = current.seq + 1;
    const ledger: HandEdit[] = [...(join === null ? current.ledger : current.ledger.slice(0, -1)), { seq, at: stamp.at, editId: stamp.editId, ...body }];
    const over = Math.max(0, ledger.length - HAND_EDITS_LEDGER_MAX);
    current = { ...current, seq, ledger: ledger.slice(over), dropped: current.dropped + over };
  }
  return current;
};

/** Remove entries with `seq ≤ upTo` after a message carried them (every ledger's rule). */
export const clearDataLedger = (file: DataLedgerFile, upTo: number): DataLedgerFile => clearLedger(file, upTo);

export const createDataLedger = (deps: { log: Logger }): DataLedgerStore =>
  createQueueFile<DataLedgerFile>({
    log: deps.log,
    segments: EDITS_FILE_SEGMENTS,
    maxBytes: EDITS_FILE_MAX_BYTES,
    empty: emptyDataLedger,
    parse: (value) => parseDataLedger(value),
    serialize: (file) => serializeEditsFile(file),
    goneMessage: "This data page isn't there any more.",
    logPrefix: 'data-ledger',
    keyField: 'slug',
  });

const ledgers = new WeakMap<ServiceContext, DataLedgerStore>();

/** The context's data ledger store (one queue per page folder). */
export const ensureDataLedger = (ctx: ServiceContext): DataLedgerStore => {
  const existing = ledgers.get(ctx);
  if (existing !== undefined) return existing;
  const store = createDataLedger({ log: ctx.log });
  ledgers.set(ctx, store);
  return store;
};

/**
 * Adds a change's entries to the page's ledger. A ledger that can't be written never undoes the change the user made:
 * it is logged (never with the words) and the next message simply doesn't list it.
 */
export const recordDataEdits = async (ctx: ServiceContext, slug: string, dir: string, edits: readonly DataHandEdit[], at: IsoDate): Promise<void> => {
  if (edits.length === 0) return;
  try {
    await ensureDataLedger(ctx).update(slug, dir, (file) => appendDataEdits(file, edits, { at, editId: `e_${randomBytes(10).toString('hex')}` }));
  } catch (error) {
    ctx.log.warn('data.ledger-not-saved', { slug, code: error instanceof ApiError ? error.code : ((error as NodeJS.ErrnoException | null)?.code ?? 'error') });
  }
};

// ---- route 20 ----

const SHA_PATTERN = /^([0-9a-f]{64})?$/;

/** Applies the body to a fresh read of data.json: the plan to write, or nothing to write. */
const planEdits = async (slug: string, dir: string, baseSha: string, ops: ReturnType<typeof parseDataEditOps> & { ok: true }) => {
  const page = await readPage(slug, dir);
  if (page.sha !== baseSha) throw new ApiError('stale', PAGE_CHANGED);
  const raw = rawDefinitionOf(page);
  const applied = applyDataEdits(raw.raw, page.definition, ops.ops);
  if (!applied.ok) throw new ApiError(applied.refusal.code, applied.refusal.message);
  return { page, edits: applied.edits, bytes: applied.edits.length === 0 ? null : definitionBytes(applied.raw) };
};

/** A save, and the file's text before it ('' when there was none). */
export type SavedNote = { base: string; before: string; bytes: Buffer };
/** While the agent's turn runs, what the user just changed is kept (guard/guard.ts). Outside the versions chain. */
export const noteSaved = async (deps: SourceDeps, slug: string, rel: string, saved: SavedNote | null): Promise<void> => {
  if (saved === null) return;
  const { base, before, bytes } = saved;
  const editOf = rel === DATA_JSON_FILE ? dataEditOf : savedEditOf;
  await deps.ctx.guard?.note(slug, rel, () => editOf(`e_${randomBytes(10).toString('hex')}`, Date.now(), before, bytes.toString('utf8')), { base, sha: createHash('sha256').update(bytes).digest('hex'), bytes });
};

/** Route 20: hand edits to data.json, compare-and-swapped on `baseSha`. */
export const editData = async (deps: SourceDeps, slug: string, dir: string, body: { baseSha: unknown; ops: unknown }): Promise<void> => {
  if (typeof body.baseSha !== 'string' || !SHA_PATTERN.test(body.baseSha)) throw new ApiError('bad-request', 'Say which data.json you saw with "baseSha".');
  const ops = parseDataEditOps(body.ops);
  if (!ops.ok) throw new ApiError(ops.refusal.code, ops.refusal.message);
  const baseSha = body.baseSha;
  // A body that changes nothing (no ops, or each already so) writes nothing and takes no version; it still says when
  // the page changed since the caller read it, or when this build can't change it.
  const first = await planEdits(slug, dir, baseSha, ops);
  if (first.bytes === null) return;
  let saved: SavedNote | null = null;
  await deps.versions.userEdit(slug, 'user-edit', {
    staleMessage: PAGE_CHANGED,
    precheck: () => planEdits(slug, dir, baseSha, ops),
    apply: async ({ page, edits, bytes }) => {
      if (bytes === null) return { response: null, written: [] };
      try {
        await writeDefinition(deps, page, bytes, PAGE_CHANGED);
      } finally {
        forgetPage(deps, page, [DATA_JSON_FILE]);
      }
      if (page.data.kind === 'ok') saved = { base: page.sha, before: page.data.bytes.toString('utf8'), bytes };
      await recordDataEdits(deps.ctx, slug, dir, edits, new Date(deps.now()).toISOString());
      return { response: null, written: [[DATA_JSON_FILE, bytes]] };
    },
  });
  await noteSaved(deps, slug, DATA_JSON_FILE, saved);
};
