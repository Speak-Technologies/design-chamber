// A canvas's drawings as an open board (documentation/specs/rail-parity-and-canvas-tools.md, Part T): the three
// drawings routes, the file to listen for, a draft key of its own and the words, for `openBoardDoc`
// (src/guest/whiteboard/doc.ts), which does the saving, the merging, the drafts and undo exactly as on a whiteboard.
//
// An older service has no such route: the first read is a 404 and the doc's phase is `failed`.

import { checkDrawingOps, drawingsForWall, DRAWINGS_FILE } from '../../shared/drawings.ts';
import type { BoardFile } from '../../shared/board/schema.ts';
import type { ServiceClient } from '../service-client.ts';
import { createBoardFileClient } from '../whiteboard/board-client.ts';
import { openBoardDoc, type ApplyOutcome, type BoardDoc, type BoardDocOptions, type BoardSource } from '../whiteboard/doc.ts';

const LINK = "This canvas's drawings file is a link, so Design Chamber can't use it.";
const UNREADABLE = "This canvas's drawings file can't be read";

const client = createBoardFileClient({
  read: (service, slug) => service.call('GET /designs/:slug/drawings', { params: { slug }, query: { fallback: 'last-good' } }),
  chunk: (service, slug, key, n) => service.call('GET /designs/:slug/drawings/chunk', { params: { slug }, query: { key, n: String(n) } }),
  patch: (service, slug, body) => service.call('POST /designs/:slug/drawings/patch', { params: { slug }, body }),
  words: {
    badAnswer: "Design Chamber got an answer about these drawings it couldn't read. Try again.",
    // The service answers an empty file for a missing one, so this is never the state of a drawings file.
    missing: `${UNREADABLE}.`,
    link: LINK,
    tooLarge: "This canvas's drawings file is bigger than 5 MB, the most it can hold.",
  },
});

/** `walls`: the canvas's walls as they are now, asked at each change. */
export const drawingsSource = (walls: () => readonly { id: string }[]): BoardSource => ({
  ...client,
  file: DRAWINGS_FILE,
  draftKind: 'drawings-draft',
  refuses: (ops, now: BoardFile) => {
    // As the service judges it: the walls, and the pages the file has for walls that are gone.
    const checked = checkDrawingOps(ops, [...walls().map((wall) => wall.id), ...now.pages.map((page) => page.id)]);
    return checked.ok ? null : checked.message;
  },
  words: {
    notOpen: "This canvas's drawings aren't open yet.",
    newer: 'These drawings were made by a newer Design Chamber. You can look at them here, but not change them.',
    broken: 'The drawings are read only until their file is fixed. Your unsaved changes are kept.',
    cantRead: UNREADABLE,
    grewTooLarge: 'the file is now bigger than 5 MB, the most it can hold',
    draftPartly: "Some changes that were not saved yet couldn't be put back, because the drawings changed since.",
    draftTooBig: 'Another view of this canvas had more unsaved drawings than could be kept. If it is still open they are saved from there. If it was closed, they were not saved.',
    useMineBlocked: "That change still doesn't fit the drawings as they are now, so it stays listed.",
    afterChange: 'the drawings after they changed',
  },
});

/** Opens a canvas's drawings. `options.source` is set here. */
export const openDrawingsDoc = (service: ServiceClient, slug: string, walls: () => readonly { id: string }[], options: Omit<BoardDocOptions, 'source'> = {}): BoardDoc =>
  openBoardDoc(service, slug, { ...options, source: drawingsSource(walls) });

/**
 * Makes sure a wall has its page before something is drawn on it. Design Chamber's own step, not the user's: undoing
 * the first drawing takes the drawing back and leaves the empty page, so an undo can never take away what someone
 * else drew on that wall meanwhile. It is also why two sides starting the same wall make one page: `rebase` drops a
 * step of ours whose page is there already, where a user's own page with a taken id would get a new id, which is no
 * wall. So a page is added here and nowhere else.
 */
export const ensureWallPage = (doc: BoardDoc, wall: { id: string; name: string }): ApplyOutcome => {
  const { board } = doc.state();
  if (board !== null && drawingsForWall(board, wall.id) !== null) return { ok: true, changed: false };
  return doc.apply([{ op: 'page-add', page: { id: wall.id, title: wall.name, parent: null }, index: board?.pages.length ?? 0 }], '', { system: true });
};
