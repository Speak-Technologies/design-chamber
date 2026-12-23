// The user's own board templates (documentation/specs/phase-4-whiteboard-technical.md §5 rows 15 to 17, AD-22):
// one file each, `<root>/.chamber/board-templates/<id>.json`, at most `BOARD_TEMPLATES_MAX` of them.
//
// - A template arrives as the board's own clipboard text through a text upload and is validated by the board file's
//   rules (`parseFragment`) before a byte is written. Media is never kept: a picture, a video or an agent embed becomes a
//   plain box holding its alt text, so a template names no file of the board it came from, nor the board itself.
// - The id is made here and is the file's name; the only name read back is one of that shape. Nothing the request
//   says (the title included) reaches a path.
// - `.chamber`, `board-templates` and each file must be real: a link the agent put there is neither read, written
//   through nor deleted. Reads are bounded; a file that isn't a template any more is left out of the list.
// - Written to a temp file and renamed. Saves and deletes take turns, so two saves at once can't pass the cap.

import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, unlink } from 'node:fs/promises';
import path from 'node:path';

import type { BoardTemplatesResponse, BoardTemplateView } from '../../shared/api.ts';
import { BOARD_FRAGMENT_SCHEMA, parseFragment, type BoardFragment } from '../../shared/board/parse.ts';
import type { BoardItem } from '../../shared/board/schema.ts';
import { countFragmentItems } from '../../shared/board/templates/index.ts';
import { isIsoDate } from '../../shared/design-json.ts';
import { stripDisplayControls } from '../../shared/display-text.ts';
import { BOARD_TEMPLATE_BYTES_MAX, BOARD_TEMPLATES_MAX, BOARD_TITLE_MAX, UPLOAD_ID_PATTERN } from '../../shared/limits.ts';
import type { Logger, ServiceContext, UploadStore } from '../context.ts';
import { ApiError } from '../http.ts';
import { chamberFolderOf, CHAMBER_REFUSED, ensureChamberFolder, realUserFolder, resolveInside, resolvePlainTarget, writeFileAtomic } from '../paths.ts';
import { readPlainBounded } from '../root.ts';

export const BOARD_TEMPLATE_SCHEMA = 'design-chamber/board-template@1';
export const BOARD_TEMPLATE_ID_PATTERN = /^bt_[A-Za-z0-9_-]{16}$/;
const FOLDER = ['.chamber', 'board-templates'] as const;
/** The file is the fragment plus its title and date. */
const FILE_BYTES_MAX = BOARD_TEMPLATE_BYTES_MAX + 4 * 1024;
/** Names looked at in the folder: far past the cap, so a folder filled by something else still ends. */
const ENTRIES_MAX = 1_000;

export const TEMPLATES_FULL_MESSAGE = `You have ${BOARD_TEMPLATES_MAX} templates, the most Design Chamber keeps. Delete one first.`;
export const TEMPLATE_GONE_MESSAGE = "That template isn't there any more.";
export const TEMPLATE_TOO_BIG_MESSAGE = `That is too big for a template. A template can be up to ${BOARD_TEMPLATE_BYTES_MAX / 1024} KB.`;
export const TEMPLATE_EMPTY_MESSAGE = 'There is nothing in that section to save as a template.';
export const TEMPLATE_TITLE_MESSAGE = `Give the template a name of up to ${BOARD_TITLE_MAX} characters.`;
export const TEMPLATES_FOLDER_MESSAGE = "The templates folder is a link or not a normal folder, so Design Chamber can't keep templates in it.";
const BAD_BODY = 'That template request is not valid.';

type Obj = Record<string, unknown>;
const isObject = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);

const cleanTitle = (value: unknown): string | null => {
  if (typeof value !== 'string' || value.length > BOARD_TITLE_MAX * 4) return null;
  const title = stripDisplayControls(value.replace(/\s+/g, ' ')).trim();
  return title === '' || title.length > BOARD_TITLE_MAX ? null : title;
};

const MEDIA_LABEL: Readonly<Record<string, string>> = { image: 'Picture', video: 'Video', embed: 'Embed' };
/** What a stand-in box keeps of the item it stands for. */
const PLACE_KEYS = ['x', 'y', 'w', 'h', 'rotation', 'in', 'lock'] as const;

/** A picture, video or embed as a plain box with its alt text; every other item as it is. */
const withoutMedia = (item: BoardItem): BoardItem => {
  const label = Object.hasOwn(MEDIA_LABEL, item.type) ? MEDIA_LABEL[item.type] : undefined;
  if (label === undefined) return item;
  const alt = (item as { alt?: unknown }).alt;
  const text = typeof alt === 'string' ? stripDisplayControls(alt.replace(/\s+/g, ' ')).trim() : '';
  const box: Obj = { id: item.id, type: 'shape', shape: 'rect', color: 'gray', text: text === '' ? label : text };
  for (const key of PLACE_KEYS) if (item[key] !== undefined) box[key] = item[key];
  // Safe: a shape item built from the item's own checked place and plain text.
  return box as BoardItem;
};

/** The fragment as a template keeps it: no media, no media list, no name of the board it came from. */
export const templateFragment = (fragment: BoardFragment): BoardFragment => ({
  schema: BOARD_FRAGMENT_SCHEMA,
  items: fragment.items.map(withoutMedia),
  topics: fragment.topics,
  assets: [],
  source: null,
});

type Stored = { view: BoardTemplateView; fragment: string };

/** A template file's text, or null when it isn't one (every field checked: the agent can write in the folder). */
const readStored = (id: string, text: string): Stored | null => {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(value) || value.schema !== BOARD_TEMPLATE_SCHEMA) return null;
  const title = cleanTitle(value.title);
  if (title === null || !isIsoDate(value.created) || !isObject(value.fragment)) return null;
  const fragment = JSON.stringify(value.fragment);
  const parsed = parseFragment(fragment);
  if (!parsed.ok) return null;
  return { view: { id, title, items: countFragmentItems(parsed.fragment.items), created: value.created }, fragment };
};

export type BoardTemplates = {
  list(id: string | null): Promise<BoardTemplatesResponse>;
  create(body: unknown): Promise<BoardTemplateView>;
  remove(id: string | undefined): Promise<void>;
};

export type BoardTemplatesDeps = { root: () => string; uploads: Pick<UploadStore, 'take'>; log: Logger; now?: () => Date };

export const createBoardTemplates = (deps: BoardTemplatesDeps): BoardTemplates => {
  const { uploads, log } = deps;
  const now = deps.now ?? (() => new Date());
  /** Views by file name for the size and time they were read at, so the list does not parse every file each time. */
  const known = new Map<string, { key: string; view: BoardTemplateView }>();
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const next = turn.then(run, run);
    turn = next.catch(() => undefined);
    return next;
  };

  /** The folder when it is real; null when there is none yet. A link or a file in its place is refused. */
  const folderOf = async (root: string): Promise<string | null> => {
    const chamber = await chamberFolderOf(root);
    if (chamber === 'absent') return null;
    if (chamber === 'refused') throw new ApiError('invalid', TEMPLATES_FOLDER_MESSAGE);
    const info = await lstat(path.join(root, ...FOLDER)).catch(() => null);
    if (info === null) return null;
    if (!info.isDirectory() || info.isSymbolicLink()) throw new ApiError('invalid', TEMPLATES_FOLDER_MESSAGE);
    return resolveInside(root, FOLDER);
  };

  const ensureFolder = async (root: string): Promise<void> => {
    try {
      await ensureChamberFolder(root);
    } catch (error) {
      throw error instanceof Error && error.message === CHAMBER_REFUSED ? new ApiError('invalid', TEMPLATES_FOLDER_MESSAGE) : error;
    }
    if ((await folderOf(root)) !== null) return;
    await mkdir(await resolveInside(root, FOLDER)).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    });
    await folderOf(root); // refuses a link put there meanwhile
  };

  /** The template ids whose files are in the folder. */
  const idsIn = async (root: string): Promise<string[]> => {
    const folder = await folderOf(root);
    if (folder === null) return [];
    const names = await readdir(folder, { withFileTypes: true });
    return names
      .slice(0, ENTRIES_MAX)
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json') && BOARD_TEMPLATE_ID_PATTERN.test(entry.name.slice(0, -5)))
      .map((entry) => entry.name.slice(0, -5));
  };

  const read = async (root: string, id: string): Promise<Stored | null> => {
    const file = await readPlainBounded(await realUserFolder(root), [...FOLDER, `${id}.json`], FILE_BYTES_MAX);
    const stored = file.kind === 'ok' ? readStored(id, file.text) : null;
    if (stored === null && file.kind !== 'absent') log.warn('board.template-unreadable', { id });
    return stored;
  };

  const viewOf = async (root: string, id: string): Promise<BoardTemplateView | null> => {
    const info = await lstat(path.join(root, ...FOLDER, `${id}.json`)).catch(() => null);
    if (info === null) return null;
    const slot = `${root}\0${id}`;
    const key = `${info.size}|${info.mtimeMs}|${info.ino}`;
    const cached = known.get(slot);
    if (cached?.key === key) return cached.view;
    const stored = await read(root, id);
    if (stored === null) return null;
    known.set(slot, { key, view: stored.view });
    return stored.view;
  };

  return {
    async list(id) {
      const root = deps.root();
      if (id !== null) {
        if (!BOARD_TEMPLATE_ID_PATTERN.test(id)) throw new ApiError('bad-request', 'That is not a template id.');
        if ((await folderOf(root)) === null) throw new ApiError('not-found', TEMPLATE_GONE_MESSAGE);
        const stored = await read(root, id);
        if (stored === null) throw new ApiError('not-found', TEMPLATE_GONE_MESSAGE);
        return { templates: [stored.view], fragment: stored.fragment };
      }
      const views: BoardTemplateView[] = [];
      for (const one of await idsIn(root)) {
        const view = await viewOf(root, one);
        if (view !== null) views.push(view);
      }
      return { templates: views.sort((a, b) => (a.created < b.created ? 1 : a.created > b.created ? -1 : a.id < b.id ? -1 : 1)) };
    },

    create: (body) =>
      inTurn(async () => {
        if (!isObject(body) || Object.keys(body).some((key) => key !== 'title' && key !== 'uploadId')) throw new ApiError('bad-request', BAD_BODY);
        const { uploadId } = body;
        if (typeof uploadId !== 'string' || !UPLOAD_ID_PATTERN.test(uploadId)) throw new ApiError('bad-request', BAD_BODY);
        const title = cleanTitle(body.title);
        if (title === null) throw new ApiError('bad-request', TEMPLATE_TITLE_MESSAGE);
        const root = deps.root();
        // Taken first, so a refusal below never leaves an upload holding a slot.
        const text = uploads.take(uploadId);
        if ((await idsIn(root)).length >= BOARD_TEMPLATES_MAX) throw new ApiError('conflict', TEMPLATES_FULL_MESSAGE);
        const parsed = parseFragment(text);
        if (!parsed.ok) throw new ApiError('invalid', parsed.message);
        const fragment = templateFragment(parsed.fragment);
        if (fragment.items.length === 0 && fragment.topics.length === 0) throw new ApiError('invalid', TEMPLATE_EMPTY_MESSAGE);
        if (Buffer.byteLength(JSON.stringify(fragment), 'utf8') > BOARD_TEMPLATE_BYTES_MAX) throw new ApiError('too-large', TEMPLATE_TOO_BIG_MESSAGE);
        const id = `bt_${randomBytes(12).toString('base64url')}`;
        const created = now().toISOString();
        await ensureFolder(root);
        const file = await resolvePlainTarget(await realUserFolder(root), [...FOLDER, `${id}.json`], { allowAbsent: true });
        await writeFileAtomic(file, `${JSON.stringify({ schema: BOARD_TEMPLATE_SCHEMA, title, created, fragment })}\n`, { createDirs: false });
        return { id, title, items: countFragmentItems(fragment.items), created };
      }),

    remove: (id) =>
      inTurn(async () => {
        if (id === undefined || !BOARD_TEMPLATE_ID_PATTERN.test(id)) throw new ApiError('bad-request', 'That is not a template id.');
        const root = deps.root();
        if ((await folderOf(root)) === null) throw new ApiError('not-found', TEMPLATE_GONE_MESSAGE);
        try {
          await unlink(await resolvePlainTarget(await realUserFolder(root), [...FOLDER, `${id}.json`]));
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new ApiError('not-found', TEMPLATE_GONE_MESSAGE);
          throw error;
        }
        known.delete(`${root}\0${id}`);
      }),
  };
};

const instances = new WeakMap<ServiceContext, BoardTemplates>();

/** One template shelf per service context, so its saves and deletes take turns. */
export const ensureBoardTemplates = (ctx: ServiceContext): BoardTemplates => {
  let made = instances.get(ctx);
  if (made === undefined) {
    made = createBoardTemplates({ root: () => ctx.settings.root(), uploads: ctx.uploads, log: ctx.log });
    instances.set(ctx, made);
  }
  return made;
};
