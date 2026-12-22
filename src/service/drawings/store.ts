// A canvas's drawings, `<design>/drawings.json` (documentation/specs/rail-parity-and-canvas-tools.md, Part T): the
// whiteboard's store (src/service/whiteboard/board-store.ts) with a canvas's rules. Its save keeps every promise a
// board save makes, in this order: strict body, the file's hash against `base`, what a drawing may be
// (`checkDrawingOps`), the changes applied, the caps, a version first, temp file and rename only while the hash still
// holds, the write noted as our own, the hand change recorded, the change event.
//
// What is different here:
//   - no file yet reads as an empty one; the first save creates it, and only while it is still missing;
//   - the versions are the design's own, so Restore, the ZIP and an older build carry the file with the rest;
//   - the hand changes go in `.chamber/drawings-edits.json`, never the design's `edits.json` (its undo records and
//     hand edits would not survive a board ledger's rewrite);
//   - `design.json` and `layout.json` are read for the canvas's walls and never written.

import { checkDrawingOps, createDrawingsHeld, DRAWING_WALL_MESSAGE, DRAWINGS_FILE, emptyDrawings } from '../../shared/drawings.ts';
import type { BoardFile } from '../../shared/board/schema.ts';
import { serializeBoard } from '../../shared/board/serialize.ts';
import { resolveWalls } from '../../shared/walls.ts';
import type { ServiceContext } from '../context.ts';
import { editPastVersionsMessage, GONE_MESSAGE } from '../edits/pipeline.ts';
import { ApiError } from '../http.ts';
import { readLayoutView } from '../layout-file.ts';
import { ensureVersionsService } from '../versions.ts';
import { createBoardStore, type BoardFileRules, type BoardStore, type BoardStoreDeps } from '../whiteboard/board-store.ts';
import { createBoardLedger } from '../whiteboard/ledger.ts';

// ---- the sentences ("board" on a canvas is a screen at a size, so it is not said here) ----

export const DRAWINGS_LINK_MESSAGE = "This canvas's drawings file is a link, so Design Chamber can't use it.";
export const DRAWINGS_TOO_LARGE_MESSAGE = "This canvas's drawings file is bigger than 5 MB, the most it can hold.";
export const DRAWINGS_UNREADABLE_MESSAGE = "This canvas's drawings file can't be read.";
export const DRAWINGS_NEWER_MESSAGE = 'These drawings were saved by a newer Design Chamber, so they are read only here.';
export const DRAWINGS_STALE_MESSAGE = 'The drawings changed since your last save. Your changes are kept and saved on top of them.';
export const DRAWINGS_FULL_MESSAGE = 'This canvas holds as many drawings as it can. Nothing was saved.';
export const DRAWINGS_SAVE_TOO_LARGE_MESSAGE = 'That change would make the drawings file bigger than 5 MB, the most it can hold. Nothing was saved.';
export const DRAWINGS_SAVE_REFUSED_MESSAGE = "Design Chamber couldn't save that change. Nothing was saved.";
export const DRAWINGS_SEQ_REUSED_MESSAGE = 'That save was already made with other changes. Reload the canvas and try again.';
export const DRAWINGS_CHUNK_STALE_MESSAGE = 'The drawings changed while they were being read. Read them again.';

/** The hand changes made to a canvas's drawings; `.chamber` is never versioned, zipped or watched. */
export const DRAWINGS_LEDGER_SEGMENTS: readonly string[] = ['.chamber', 'drawings-edits.json'];

/** Canvases whose drawings are remembered; the one read longest ago goes first. */
const HELD_CANVASES_MAX = 50;

/**
 * What each canvas's file held since the service started, so Undo can put back an agent's sticky or a far-off place
 * the user deleted or moved. In memory only: after a restart such an Undo is refused, and the view says so.
 */
const createHeldByCanvas = () => {
  const held = new Map<string, ReturnType<typeof createDrawingsHeld>>();
  return (slug: string, now: BoardFile): ReturnType<typeof createDrawingsHeld> => {
    const one = held.get(slug) ?? createDrawingsHeld();
    one.note(now);
    held.delete(slug);
    held.set(slug, one);
    for (const old of held.keys()) {
      if (held.size <= HELD_CANVASES_MAX) break;
      held.delete(old);
    }
    return one;
  };
};

const rulesFor = (ctx: ServiceContext, heldOf = createHeldByCanvas()): BoardFileRules => ({
  file: DRAWINGS_FILE,
  empty: serializeBoard(emptyDrawings()),
  ownsFolder: false,
  seen: ({ slug }, now) => void heldOf(slug, now),
  check: async ({ slug }, ops, now) => {
    const { design, designJson, path: dir } = await ctx.store.get(slug);
    // The agent is half way through design.json: which walls there are is not known, so the save is tried again.
    if (designJson === 'invalid') throw new ApiError('stale', DRAWINGS_STALE_MESSAGE);
    const view = await readLayoutView(dir, ctx.log);
    // The pages in the file count too: a wall that was removed keeps its drawings, and they can still change.
    const walls = [...resolveWalls(design, view?.layout ?? null).walls.map((wall) => wall.id), ...now.pages.map((page) => page.id)];
    const checked = checkDrawingOps(ops, walls, heldOf(slug, now));
    if (checked.ok) return;
    // A wall is only gone when both files that list walls could be read. The view drops a drawing on a wall the service
    // calls gone, so in doubt the save is tried again. A canvas with no design.json still has its main wall.
    const unsure = designJson !== 'ok' || view?.state === 'unreadable';
    if (unsure && checked.message === DRAWING_WALL_MESSAGE) throw new ApiError('stale', DRAWINGS_STALE_MESSAGE);
    throw new ApiError('invalid', checked.message);
  },
  fullMessage: DRAWINGS_FULL_MESSAGE,
  pastVersions: editPastVersionsMessage,
  words: {
    // Never shown: a missing file reads as an empty one.
    missing: DRAWINGS_UNREADABLE_MESSAGE,
    link: DRAWINGS_LINK_MESSAGE,
    tooLarge: DRAWINGS_TOO_LARGE_MESSAGE,
    unreadable: DRAWINGS_UNREADABLE_MESSAGE,
    newer: DRAWINGS_NEWER_MESSAGE,
    stale: DRAWINGS_STALE_MESSAGE,
    saveRefused: DRAWINGS_SAVE_REFUSED_MESSAGE,
    saveTooLarge: DRAWINGS_SAVE_TOO_LARGE_MESSAGE,
    seqReused: DRAWINGS_SEQ_REUSED_MESSAGE,
    chunkStale: DRAWINGS_CHUNK_STALE_MESSAGE,
  },
});

/** `extra`: test seams only. */
export const createDrawingsStore = (ctx: ServiceContext, extra: Partial<BoardStoreDeps> = {}): BoardStore =>
  createBoardStore({
    versions: ensureVersionsService(ctx),
    selfWrites: ctx.selfWrites,
    hub: ctx.hub,
    uploads: ctx.uploads,
    log: ctx.log,
    ledger: createBoardLedger({ log: ctx.log, segments: DRAWINGS_LEDGER_SEGMENTS, goneMessage: GONE_MESSAGE }),
    rules: rulesFor(ctx),
    note: (slug, file, before, ops) => ctx.guard?.noteBoard(slug, file, before, ops) ?? Promise.resolve(),
    ...extra,
  });

// ---- one store per composed service ----

const instances = new WeakMap<ServiceContext, BoardStore>();

export const ensureDrawingsStore = (ctx: ServiceContext): BoardStore => {
  const existing = instances.get(ctx);
  if (existing !== undefined) return existing;
  const created = createDrawingsStore(ctx);
  instances.set(ctx, created);
  return created;
};
