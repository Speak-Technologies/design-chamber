// A canvas's drawings as an open board (documentation/specs/rail-parity-and-canvas-tools.md, Part T): the three
// drawings routes, the file to listen for, a draft key of its own and the words, for `openBoardDoc`
// (src/guest/whiteboard/doc.ts), which does the saving, the merging, the drafts and undo exactly as on a whiteboard.
//
// An older service has no such route: the first read is a 404 and the doc's phase is `failed`.

import type { BoardPatchBody } from '../../shared/api.ts';
import { checkDrawingOps, createDrawingsHeld, drawingsForWall, DRAWINGS_FILE, type DrawingsHeld } from '../../shared/drawings.ts';
import { LAYOUT_FILE } from '../../shared/layout-json.ts';
import type { BoardFile } from '../../shared/board/schema.ts';
import { isServiceError, type ServiceClient } from '../service-client.ts';
import { createBoardFileClient, type BoardFileCalls } from '../whiteboard/board-client.ts';
import { openBoardDoc, type ApplyOutcome, type BoardDoc, type BoardDocOptions, type BoardSource } from '../whiteboard/doc.ts';

const LINK = "This canvas's drawings file is a link, so Design Chamber can't use it.";
const UNREADABLE = "This canvas's drawings file can't be read";

const WORDS_AND_SAVE = {
  patch: (service: ServiceClient, slug: string, body: BoardPatchBody) => service.call('POST /designs/:slug/drawings/patch', { params: { slug }, body }),
  words: {
    badAnswer: "Design Chamber got an answer about these drawings it couldn't read. Try again.",
    // The service answers an empty file for a missing one, so this is never the state of a drawings file.
    missing: `${UNREADABLE}.`,
    link: LINK,
    tooLarge: "This canvas's drawings file is bigger than 5 MB, the most it can hold.",
  },
} satisfies Partial<BoardFileCalls>;

const client = createBoardFileClient({
  ...WORDS_AND_SAVE,
  read: (service, slug) => service.call('GET /designs/:slug/drawings', { params: { slug }, query: { fallback: 'last-good' } }),
  chunk: (service, slug, key, n) => service.call('GET /designs/:slug/drawings/chunk', { params: { slug }, query: { key, n: String(n) } }),
});

/** The drawings a canvas had in one of its versions, to look at only; null when it had none. Throws a sentence when they can't be read. */
export const readDrawingsVersion = async (service: ServiceClient, slug: string, version: string): Promise<BoardFile | null> => {
  const read = await createBoardFileClient({
    ...WORDS_AND_SAVE,
    read: (from) => from.call('GET /designs/:slug/drawings', { params: { slug }, query: { version } }),
    chunk: (from, _slug, key, n) => from.call('GET /designs/:slug/drawings/chunk', { params: { slug }, query: { key, n: String(n), version } }),
  }).read(service, slug);
  if (read.state === 'ok') return read.board;
  if (read.state === 'missing') return null;
  throw new Error('The drawings of this version can’t be read, so it shows without them.');
};

/**
 * The drawings as they are in the file, for Find: what the open doc shows can hold changes that are not saved yet, and a
 * Replace is made on the file's own `sha`. `error` is a sentence to show; null when the service has no drawings (an older one).
 */
export const readDrawingsForFind = async (service: ServiceClient, slug: string): Promise<{ sha: string; board: BoardFile } | { error: string } | null> => {
  try {
    const read = await client.read(service, slug);
    if (read.state === 'ok') return { sha: read.sha, board: read.board };
    return { error: read.state === 'invalid' ? `${UNREADABLE}.` : read.message };
  } catch (error) {
    if (!isServiceError(error)) throw error;
    return error.status === 404 ? null : { error: error.message };
  }
};

/** For a change that was allowed when it was made: only the walls can have changed since. */
const ALL_HELD: DrawingsHeld = { item: () => true, place: () => true };

/** One canvas's drawings; not to be shared by two. `walls`: the canvas's walls as they are now, asked at each change. */
export const drawingsSource = (walls: () => readonly { id: string }[]): BoardSource => {
  const held = createDrawingsHeld();
  return {
    ...client,
    read: async (service, slug) => {
      const read = await client.read(service, slug);
      if (read.state === 'ok') held.note(read.board);
      return read;
    },
    file: DRAWINGS_FILE,
    draftKind: 'drawings-draft',
    rulesFrom: ['design.json', LAYOUT_FILE],
    refuses: (ops, now: BoardFile, when) => {
      if (when === 'new') held.note(now);
      // As the service judges it: the walls, and the pages the file has for walls that are gone.
      const checked = checkDrawingOps(ops, [...walls().map((wall) => wall.id), ...now.pages.map((page) => page.id)], when === 'new' ? held : when === 'queued' ? ALL_HELD : undefined);
      // Said about a change on screen or in the queue, where "nothing was saved" would be about the rest too.
      return checked.ok ? null : checked.message.replace(' Nothing was saved.', '');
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
  };
};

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
