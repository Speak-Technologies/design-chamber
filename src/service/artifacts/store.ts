// The artifact store (documentation/specs/phase-4-library-and-canvas-technical.md §A.4, §A.5): everything the
// service knows about item folders of a new type, the ones that hold `artifact.json` and none of the four design
// markers. Pages and canvases stay in the design store (`store.ts`); systems stay in the systems store.
//
// Every slug folder is classified first (`classifyFolder`, §A.1):
//   - a type this build ships: listed, read, renamed, trashed, and its service state kept in
//     `.chamber/artifact-state.json` (never `.chamber/state.json`, never mirrored into artifact.json);
//   - an unknown type, an unreadable artifact.json, or a design.json naming another kind: listed as the unknown
//     card and never written. Every mutation answers 409 before any read beyond the classification.
//
// Take-over, as for designs (§6.3 P1, P2, P4): a folder the agent made on its own gets a provisional state seeded
// from its files on the first event (P1); while it is provisional or still pending, with no comments, the agent may
// switch its type (P2, §A.4 rule 4); a rename or link claims it for the user (P4). Afterwards the state's type is the
// truth and a different artifact.json type is ignored with the warning `type-changed`.
//
// artifact.json is the agent's file: the service writes it only for a user's rename, by compare-and-swap, with the
// agent's unknown keys and key order kept, and never over text it can't parse. Every path goes through
// `resolveInside` / `resolvePlainTarget`; per-slug locks serialise read-modify-write cycles.

import { lstat, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';

import { chipMarkerOf } from '../../shared/agent/chip.ts';
import type { ArtifactDetail, ArtifactSummary, CreateTypedCommentBody, KnownArtifactSummary, PatchCommentBody, PatchDesignBody, UnknownArtifactSummary } from '../../shared/api.ts';
import {
  ARTIFACT_JSON_FILE,
  ARTIFACT_STATE_FILE,
  artifactTypeOf,
  classifyFolder,
  parseArtifactJson,
  parseArtifactState,
  parseTypedComment,
  type ArtifactFacts,
  type ArtifactState,
  type ArtifactTypeId,
  type ArtifactTypeSpec,
  type FolderClass,
  type ParsedArtifactJson,
  type TypedComment,
} from '../../shared/artifact-types.ts';
import { serializeJson } from '../../shared/design-json.ts';
import { stripDisplayControls } from '../../shared/display-text.ts';
import { ARTIFACT_JSON_MAX_BYTES, ARTIFACT_STATE_MAX_BYTES, COMMENTS_MAX } from '../../shared/limits.ts';
import type { DesignWarning, IsoDate, JsonObject, JsonValue, ThumbState } from '../../shared/types.ts';
import type { ChangeHub, DesignStore, LinkIfUnlinkedOutcome, Logger, ServiceContext, SettingsStore, ThumbnailService } from '../context.ts';
import { ApiError } from '../http.ts';
import { assertSlug, isSlug, realUserFolder, replaceFileIfUnchanged, resolveInside, resolvePlainTarget, writeFileAtomic } from '../paths.ts';
import { createFolderClassifier, folderFactsOf, folderErrorSentence, isDirectory, plainJsonOf, readPlainBounded } from '../root.ts';
import { DESIGN_JSON_BUSY_MESSAGE, mintCommentId, moveToTrash } from '../store.ts';
import { createArtifactRegistry, productionAdapters, unknownItemMessage, unsupportedMessage, UNREADABLE_ITEM_MESSAGE, type ArtifactAdapter, type ArtifactRegistry } from './registry.ts';

/** A type's summary read may take this long before the card shows what it has (never a hung list). */
export const SUMMARY_BUDGET_MS = 5000;
/** artifact.json rename attempts, as design.json's (`store.ts` MIRROR_ATTEMPTS), with a growing pause. */
const RENAME_ATTEMPTS = 5;
const RENAME_RETRY_MS = 25;

const NOT_AN_ITEM = 'That item does not exist.';

/** A known item read from disk: the contract, the state on disk and the state the files call for. */
export type ItemRead = {
  slug: string;
  dir: string;
  type: ArtifactTypeId;
  spec: Readonly<ArtifactTypeSpec>;
  adapter: ArtifactAdapter;
  parsed: Extract<ParsedArtifactJson, { ok: true }>;
  /** artifact.json's exact text, the base of a rename's compare-and-swap. */
  artifactText: string;
  /** `.chamber/artifact-state.json` as read; null when missing or unusable. */
  diskState: ArtifactState | null;
  /** The file's own JSON object behind `diskState` (every key and comment, the ones this build can't read included); null with it. */
  stateRaw: JsonObject | null;
  /** The state file is there but this build can't read it (too large, a link, not JSON, another version): never written over. */
  stateUnusable: boolean;
  /** What the files call for (seeded, adopted, or `diskState` itself). */
  state: ArtifactState;
  facts: ArtifactFacts;
  warnings: DesignWarning[];
  /** artifact.json's modified time, the `updated` fallback. */
  artifactTime: IsoDate;
  /** When the type's content file last changed; null for none (or a link). */
  contentTime: IsoDate | null;
};

/** Where a slug is and what it is. Designs are the design store's; this store only says so. */
export type Located = { slug: string; dir: string; folder: FolderClass };

export type KnownItem = { as: 'artifact'; slug: string; dir: string; type: ArtifactTypeId; spec: Readonly<ArtifactTypeSpec>; adapter: ArtifactAdapter };

export type ArtifactStore = {
  readonly registry: ArtifactRegistry;
  /** The contained folder of a slug and its class. Throws `bad-slug`, or `not-found` when no folder is there. */
  locate(slug: string): Promise<Located>;
  /**
   * §A.4 Unknown type: a page or canvas (`as: 'design'`) or a known item; an unknown or unreadable item answers 409
   * with its sentence, and a folder that is no item 404, before any read beyond the classification.
   */
  assertKnownType(slug: string): Promise<{ as: 'design'; slug: string; dir: string } | KnownItem>;
  list(): Promise<ArtifactSummary[]>;
  summary(slug: string): Promise<ArtifactSummary>;
  detail(slug: string): Promise<ArtifactDetail>;
  /** Seed or adopt the state the files call for (P1, P2, rule 4). Unknown items and designs: nothing is written. */
  reconcile(slug: string): Promise<void>;
  /** Rename (artifact.json, compare-and-swap) and link or unlink a chat or project (state). Claims a provisional item (P4). */
  patch(slug: string, patch: PatchDesignBody): Promise<KnownArtifactSummary>;
  /**
   * Link a known item to a chat, as `DesignStore.linkIfUnlinked` does a design: under its lock, only while it has no
   * chat and its created time gives `marker`. Only the state file is written. An unknown item, a type with no linked
   * chat and a state file this build can't read answer 409 with nothing written.
   */
  linkIfUnlinked(slug: string, sessionId: string, marker: string): Promise<LinkIfUnlinkedOutcome>;
  /** Move a known item to `<root>/.trash/`; answers the new path. Unknown items: 409. */
  trash(slug: string): Promise<string>;
  /**
   * Typed comments (§A.4 `comments: 'type-anchor'`, whiteboard AD-20), kept in `.chamber/artifact-state.json` and
   * followed by a `comments` event. A type that takes none answers 409 with its sentence; an unknown item 409 before
   * any read. `anchor` is re-judged by the type's stored-anchor reader. Every write changes only the comment it is
   * for: the file's other entries (the ones this build can't read included) and its unknown keys are written back as
   * they were read. A state file this build can't read at all is never written over (409), and a write that would
   * take the file past `ARTIFACT_STATE_MAX_BYTES` is refused (409) with nothing written.
   */
  addComment(slug: string, input: CreateTypedCommentBody): Promise<TypedComment>;
  updateComment(slug: string, id: string, patch: PatchCommentBody): Promise<TypedComment>;
  deleteComment(slug: string, id: string): Promise<void>;
  /** Marks these comments sent (ids it doesn't hold are skipped); nothing is written when none matched. */
  markSent(slug: string, ids: readonly string[], version: number | null): Promise<TypedComment[]>;
  /** Folders of every new-type item, known or unknown, for "Show in folder". */
  itemDirs(): Promise<string[]>;
  /** The per-slug lock (create uses `\0create`). */
  withLock<T>(slug: string, fn: () => Promise<T>): Promise<T>;
  /** Stop listening to the hub. */
  dispose(): void;
};

export type ArtifactStoreOptions = {
  settings: SettingsStore;
  log: Logger;
  registry?: ArtifactRegistry;
  hub?: ChangeHub;
  thumbnails?: Pick<ThumbnailService, 'peek'>;
  /** Test seam. */
  now?: () => Date;
};

/** The provisional state of a folder the agent made on its own (P1). */
const seedState = (type: string, created: IsoDate): ArtifactState => ({
  version: 1,
  type,
  created,
  brief: '',
  sessionId: null,
  projectDirectory: null,
  provisional: true,
  comments: [],
});

/** The state without the provisional flag (P4). */
const finalOf = (state: ArtifactState): ArtifactState => {
  if (state.provisional !== true) return state;
  const next: ArtifactState = { ...state };
  delete next.provisional;
  return next;
};

/**
 * Write `.chamber/artifact-state.json` atomically. `.chamber` is made (never recursively: a folder the user
 * deleted meanwhile stays deleted) and must be a real folder, the state a plain file (never a link).
 */
export const writeArtifactState = async (dir: string, state: ArtifactState): Promise<void> => {
  // Safe: ArtifactState is plain JSON by construction.
  await writeStateText(dir, serializeJson(state as unknown as JsonValue));
};

/** `.chamber` is a real folder or not there yet; a link or a file is refused before anything is read or written through it. */
const assertChamberFolder = async (dir: string): Promise<'absent' | 'folder'> => {
  const info = await lstat(path.join(dir, '.chamber')).catch(() => null);
  if (info === null) return 'absent';
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new ApiError('invalid', "This item's .chamber is not a folder, so Design Chamber can't save its state. Ask the agent to remove it.");
  }
  return 'folder';
};

const writeStateText = async (dir: string, text: string): Promise<void> => {
  const chamber = path.join(dir, '.chamber');
  if ((await assertChamberFolder(dir)) === 'absent') {
    try {
      await mkdir(chamber);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') throw new ApiError('not-found', NOT_AN_ITEM);
      if (code !== 'EEXIST') throw error;
    }
  }
  const target = await resolvePlainTarget(dir, ARTIFACT_STATE_FILE.split('/'), { allowAbsent: true });
  await writeFileAtomic(target, text, { createDirs: false });
};

/** The state file as it is on disk: not there, readable (with its own JSON object), or there and not readable by this build. */
type StateFile = { kind: 'absent' } | { kind: 'ok'; raw: JsonObject; state: ArtifactState } | { kind: 'unusable' };

/** `.chamber/artifact-state.json` read bounded, never through a link. Too large, a link, not JSON or another version: `unusable`. */
const readStateFile = async (dir: string): Promise<StateFile> => {
  const read = await readPlainBounded(dir, ARTIFACT_STATE_FILE.split('/'), ARTIFACT_STATE_MAX_BYTES);
  if (read.kind === 'absent') return { kind: 'absent' };
  const raw = plainJsonOf(read);
  const state = raw === undefined ? null : parseArtifactState(raw);
  // Safe: parseArtifactState only accepts a JSON object, and JSON.parse output holds only JSON values.
  return state === null ? { kind: 'unusable' } : { kind: 'ok', raw: raw as JsonObject, state };
};

/** `.chamber/artifact-state.json` read bounded, never through a link; null when missing or unusable. */
export const readArtifactState = async (dir: string): Promise<ArtifactState | null> => {
  const file = await readStateFile(dir);
  return file.kind === 'ok' ? file.state : null;
};

/**
 * The object a state write saves: the file's own JSON with only the keys this change touched replaced, so a key or
 * a comment this build doesn't know is written back as it was read. `comments` is the next raw comment list, or
 * null to leave the file's as they are. With no state file yet, it is `next` itself.
 */
const stateObjectOf = (read: Pick<ItemRead, 'diskState' | 'stateRaw'>, next: ArtifactState, comments: JsonValue[] | null): JsonObject => {
  // Safe: ArtifactState is plain JSON by construction.
  const now = next as unknown as JsonObject;
  if (read.stateRaw === null || read.diskState === null) return comments === null ? now : { ...now, comments };
  const was = read.diskState as unknown as JsonObject;
  const out: JsonObject = { ...read.stateRaw };
  for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) {
    if (key === 'comments') continue;
    const value = now[key];
    if (value === undefined) delete out[key];
    else if (JSON.stringify(value) !== JSON.stringify(was[key])) out[key] = value;
  }
  if (comments !== null) out.comments = comments;
  return out;
};

/**
 * The file's comment entries after a change to the comments this build reads. An entry `before` doesn't hold (one
 * this build can't read, a repeated id, one past the count it reads) stays where it is, untouched; a changed
 * comment keeps its entry's other keys; new comments go last.
 */
const rawCommentsOf = (raw: JsonObject | null, before: readonly TypedComment[], after: readonly TypedComment[]): JsonValue[] => {
  const managed = new Map(before.map((comment) => [comment.id, comment]));
  const next = new Map(after.map((comment) => [comment.id, comment]));
  const out: JsonValue[] = [];
  const handled = new Set<string>();
  for (const entry of raw !== null && Array.isArray(raw.comments) ? raw.comments : []) {
    const id = parseTypedComment(entry)?.id;
    if (id === undefined || !managed.has(id) || handled.has(id)) {
      out.push(entry);
      continue;
    }
    handled.add(id);
    const comment = next.get(id);
    if (comment === undefined) continue;
    // Safe: parseTypedComment answered, so the entry is a JSON object; a TypedComment is plain JSON.
    out.push(comment === managed.get(id) ? entry : { ...(entry as JsonObject), ...(comment as unknown as JsonObject) });
  }
  // Safe: a TypedComment is plain JSON.
  for (const comment of after) if (!managed.has(comment.id)) out.push(comment as unknown as JsonObject);
  return out;
};

/**
 * The new-comment anchor reader of a known item, or 409 with the type's sentence when it takes no comments here
 * (§A.4: `comments: 'type-anchor'`, and an adapter that reads both a stored anchor and a request's).
 */
export const commentAnchorInput = (item: Pick<KnownItem, 'spec' | 'adapter'>): ((raw: unknown) => JsonObject | null) => {
  const { parseAnchor, parseAnchorInput } = item.adapter;
  if (item.spec.capabilities.comments !== 'type-anchor' || parseAnchor === undefined || parseAnchorInput === undefined) throw new ApiError('conflict', unsupportedMessage(item.spec));
  return parseAnchorInput;
};

/** The comments a type's stored-anchor reader accepts, each with the reader's copy of its anchor (all of them when the type has no reader). */
export const typedCommentsOf = (adapter: Pick<ArtifactAdapter, 'parseAnchor'>, comments: readonly TypedComment[]): TypedComment[] => {
  const parse = adapter.parseAnchor;
  if (parse === undefined) return [...comments];
  const kept: TypedComment[] = [];
  for (const comment of comments) {
    const anchor = parse(comment.anchor);
    if (anchor !== null) kept.push({ ...comment, anchor });
  }
  return kept;
};

const NO_COMMENT = 'That comment does not exist.';

const isoOf = (ms: number): IsoDate => new Date(ms).toISOString();

export const createArtifactStore = (options: ArtifactStoreOptions): ArtifactStore => {
  const { settings, log, hub } = options;
  const registry = options.registry ?? createArtifactRegistry(undefined, productionAdapters());
  const types = registry.types;
  const now = options.now ?? ((): Date => new Date());
  const classify = createFolderClassifier(types);
  const locks = new Map<string, Promise<unknown>>();

  const withLock = async <T>(slug: string, fn: () => Promise<T>): Promise<T> => {
    const prev = locks.get(slug) ?? Promise.resolve();
    // Assigned synchronously by the Promise constructor below, before the first await.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chain = prev.catch(() => undefined).then(() => gate);
    locks.set(slug, chain);
    await prev.catch(() => undefined);
    try {
      return await fn();
    } finally {
      release();
      if (locks.get(slug) === chain) locks.delete(slug);
    }
  };

  const locate = async (slug: string): Promise<Located> => {
    assertSlug(slug);
    const root = settings.root();
    if (!(await isDirectory(root))) throw new ApiError('not-found', NOT_AN_ITEM);
    const dir = await resolveInside(root, [slug]);
    if (!(await isDirectory(dir))) throw new ApiError('not-found', NOT_AN_ITEM);
    return { slug, dir, folder: await classify(dir, slug) };
  };

  const specOf = (type: ArtifactTypeId): Readonly<ArtifactTypeSpec> => {
    const spec = artifactTypeOf(type, types);
    // Unreachable: a classified artifact always names a spec of this registry.
    if (spec === undefined) throw new ApiError('internal', `Design Chamber has no entry for the type "${type}".`);
    return spec;
  };

  const adapterOf = (type: ArtifactTypeId): ArtifactAdapter => {
    const adapter = registry.adapterOf(type);
    // Unreachable: the registry refuses a shipped artifact-json type without an adapter at start-up.
    if (adapter === undefined) throw new ApiError('internal', `Design Chamber has no service part for the type "${type}".`);
    return adapter;
  };

  const knownOrThrow = (located: Located): KnownItem => {
    const { folder } = located;
    if (folder.as === 'artifact') return { as: 'artifact', slug: located.slug, dir: located.dir, type: folder.type, spec: specOf(folder.type), adapter: adapterOf(folder.type) };
    if (folder.as === 'unknown') throw new ApiError('conflict', unknownItemMessage(folder.reason));
    // A page or canvas is the design store's, and a folder with neither contract is no item.
    throw new ApiError('not-found', NOT_AN_ITEM);
  };

  const summarize = async (adapter: ArtifactAdapter, dir: string, state: ArtifactState, slug: string): Promise<ArtifactFacts> => {
    try {
      return await adapter.summarize(dir, state, AbortSignal.timeout(SUMMARY_BUDGET_MS));
    } catch (error) {
      // `summarize` must never throw; if it does, the card still shows, with what went wrong.
      log.warn('artifacts.summarize-failed', { slug, error: error instanceof Error ? error.message : String(error) });
      return { pending: false, counts: [], warnings: [{ code: 'summary-failed', message: "Design Chamber couldn't read this item's files just now." }] };
    }
  };

  const unknownSummary = async (slug: string, dir: string, folder: Extract<FolderClass, { as: 'unknown' }>): Promise<UnknownArtifactSummary> => {
    const info = await lstat(dir).catch(() => null);
    return { slug, type: 'unknown', declared: folder.declared, title: folder.title, reason: folder.reason, updated: isoOf(info?.mtimeMs ?? 0) };
  };

  /**
   * A known item read fresh from disk (not the class cache: the rename's compare-and-swap needs the exact text).
   * Answers the unknown card instead when the folder is not (or no longer) a known item.
   */
  const readItem = async (located: Located): Promise<{ as: 'known'; read: ItemRead } | { as: 'unknown'; summary: UnknownArtifactSummary }> => {
    const { slug, dir } = located;
    const facts = await folderFactsOf(dir);
    const folder = classifyFolder(facts, slug, types);
    if (folder.as === 'unknown') return { as: 'unknown', summary: await unknownSummary(slug, dir, folder) };
    if (folder.as !== 'artifact' || facts.artifactJson === null || !('text' in facts.artifactJson)) throw new ApiError('not-found', NOT_AN_ITEM);
    const artifactText = facts.artifactJson.text;
    const artifactTime = isoOf((await lstat(path.join(dir, ARTIFACT_JSON_FILE)).catch(() => null))?.mtimeMs ?? now().getTime());
    const stateFile = await readStateFile(dir);
    const diskState = stateFile.kind === 'ok' ? stateFile.state : null;
    const stateRaw = stateFile.kind === 'ok' ? stateFile.raw : null;
    const stateUnusable = stateFile.kind === 'unusable';
    const warnings: DesignWarning[] = [...folder.parsed.warnings];

    let type: ArtifactTypeId = folder.type;
    // A seeded state dates from artifact.json, so the card's created time is stable until the state is written.
    let state: ArtifactState = diskState ?? seedState(folder.type, artifactTime);
    if (diskState !== null && diskState.type !== folder.type) {
      const kept = artifactTypeOf(diskState.type, types);
      const keptAdapter = kept !== undefined && kept.contract === 'artifact-json' ? registry.adapterOf(kept.id) : undefined;
      if (kept === undefined || keptAdapter === undefined) {
        // The state names a type this build can't open (nor judge): the unknown card, never written.
        // The title is shown on a card, as every unknown card's is: display controls removed.
        const title = stripDisplayControls(folder.parsed.contract.title).trim();
        return { as: 'unknown', summary: { slug, type: 'unknown', declared: diskState.type, title: title === '' ? null : title, reason: 'newer', updated: artifactTime } };
      }
      // Rule 4: the item is still its state's type, so that type says whether it has content yet. While it is
      // pending and nobody commented, the agent may switch the type in artifact.json.
      const pending = (await summarize(keptAdapter, dir, diskState, slug)).pending;
      if (pending && diskState.comments.length === 0) {
        state = { ...diskState, type: folder.type };
      } else {
        type = kept.id;
        state = diskState;
        warnings.push({
          code: 'type-changed',
          field: 'type',
          message: `artifact.json says "${folder.type}", but this item is a ${kept.name.one} and stays one. Ask the agent to put "type": "${kept.id}" back.`,
        });
      }
    }
    const spec = specOf(type);
    const adapter = adapterOf(type);
    const typeFacts = await summarize(adapter, dir, state, slug);
    const content = adapter.contentFile === undefined ? null : await lstat(path.join(dir, adapter.contentFile)).catch(() => null);
    const contentTime = content?.isFile() ? isoOf(content.mtimeMs) : null;
    return { as: 'known', read: { slug, dir, type, spec, adapter, parsed: folder.parsed, artifactText, diskState, stateRaw, stateUnusable, state, facts: typeFacts, warnings: [...warnings, ...typeFacts.warnings], artifactTime, contentTime } };
  };

  const thumbOf = (slug: string): { state: ThumbState; key: string | null } => {
    try {
      return options.thumbnails?.peek(slug) ?? { state: 'unavailable', key: null };
    } catch {
      // A missing thumb state is decorative: the list must still answer.
      return { state: 'unavailable', key: null };
    }
  };

  /** The agent edits the content file and rarely touches artifact.json, so the later of the two is the last update. */
  const updatedOf = ({ parsed, artifactTime, contentTime }: ItemRead): IsoDate => {
    const named = parsed.contract.updated ?? artifactTime;
    return contentTime !== null && Date.parse(contentTime) > Date.parse(named) ? contentTime : named;
  };

  const summaryOf = (read: ItemRead): KnownArtifactSummary => ({
    slug: read.slug,
    type: read.type,
    title: read.parsed.contract.title,
    created: read.state.created,
    updated: updatedOf(read),
    pending: read.facts.pending,
    sessionId: read.state.sessionId,
    projectDirectory: read.state.projectDirectory,
    openComments: read.state.comments.filter((comment) => comment.status === 'open').length,
    thumb: thumbOf(read.slug),
    facts: read.facts,
    warnings: read.warnings,
  });

  /** A known item for a mutation, or the 409 / 404 it answers instead. */
  const readKnown = async (slug: string): Promise<ItemRead> => {
    const located = await locate(slug);
    knownOrThrow(located);
    const item = await readItem(located);
    if (item.as === 'unknown') throw new ApiError('conflict', unknownItemMessage(item.summary.reason));
    return item.read;
  };

  /**
   * Save an item's state, the one way every state write goes. A state file this build can't read is never written
   * over (the comments and chat link in it would be lost): 409. The bytes stay within the read cap, or the next
   * read would find nothing: spread out as usual when that fits, packed when only that fits, else 409, nothing written.
   */
  const assertStateUsable = async (read: ItemRead): Promise<void> => {
    if (!read.stateUnusable) return;
    await assertChamberFolder(read.dir);
    throw new ApiError('conflict', `Design Chamber can’t read this ${read.spec.name.one.toLowerCase()}’s saved comments and chat link, so it left them as they are. A newer Design Chamber may have saved them.`);
  };

  const saveState = async (read: ItemRead, next: ArtifactState, comments: JsonValue[] | null = null): Promise<void> => {
    await assertStateUsable(read);
    const name = read.spec.name.one.toLowerCase();
    const value = stateObjectOf(read, next, comments);
    let text = serializeJson(value);
    if (Buffer.byteLength(text) > ARTIFACT_STATE_MAX_BYTES) text = `${JSON.stringify(value)}\n`;
    if (Buffer.byteLength(text) > ARTIFACT_STATE_MAX_BYTES) throw new ApiError('conflict', `This ${name}’s comments are too long to save. Shorten or delete some.`);
    await writeStateText(read.dir, text);
  };

  /** The comments a type's own anchor reader accepts (all of them when the type has none). */
  const commentsOf = (read: ItemRead): TypedComment[] => typedCommentsOf(read.adapter, read.state.comments);

  /**
   * One typed-comment change under the item's lock: a fresh read (an unknown item is 409 here, before anything is
   * written), the type's comments check, then the state written atomically when `change` answers new comments:
   * only the entries `change` touched, the rest of the file as it was read (`rawCommentsOf`, `saveState`).
   * The `comments` event follows the write.
   */
  const changeComments = async <T>(slug: string, change: (comments: readonly TypedComment[], read: ItemRead) => { comments: TypedComment[] | null; answer: T }): Promise<T> => {
    const outcome = await withLock(slug, async () => {
      const read = await readKnown(slug);
      commentAnchorInput(read);
      // Before the change looks for its comment: with an unreadable state the answer is the reason, never "no such comment".
      await assertStateUsable(read);
      const next = change(read.state.comments, read);
      if (next.comments !== null) await saveState(read, read.state, rawCommentsOf(read.stateRaw, read.state.comments, next.comments));
      return next;
    });
    if (outcome.comments !== null) hub?.emit({ slug, kind: 'comments' });
    return outcome.answer;
  };

  const indexOrThrow = (comments: readonly TypedComment[], id: string): number => {
    const index = comments.findIndex((comment) => comment.id === id);
    if (index === -1) throw new ApiError('not-found', NO_COMMENT);
    return index;
  };

  /**
   * The user's rename: artifact.json is replaced only while it still holds the text the attempt was made from,
   * with the agent's keys and their order kept and only `title` and `updated` set. Text that no longer parses is
   * never written over.
   */
  const renameFile = async (read: ItemRead, title: string, updated: IsoDate): Promise<void> => {
    let text: string = read.artifactText;
    for (let tries = 0; tries < RENAME_ATTEMPTS; tries += 1) {
      const parsed = parseArtifactJson(text, read.slug);
      if (!parsed.ok) throw new ApiError('conflict', UNREADABLE_ITEM_MESSAGE);
      // `raw` is the agent's own object (JSON.parse output), so every unknown key travels unchanged.
      const next = serializeJson({ ...parsed.raw, title, updated });
      const file = await resolvePlainTarget(read.dir, [ARTIFACT_JSON_FILE]);
      if (await replaceFileIfUnchanged(file, text, next)) return;
      await new Promise((resolve) => setTimeout(resolve, RENAME_RETRY_MS * (tries + 1)));
      const again = await readPlainBounded(read.dir, [ARTIFACT_JSON_FILE], ARTIFACT_JSON_MAX_BYTES);
      if (again.kind === 'absent') throw new ApiError('not-found', NOT_AN_ITEM);
      if (again.kind !== 'ok') throw new ApiError('conflict', UNREADABLE_ITEM_MESSAGE);
      text = again.text;
    }
    log.warn('artifacts.rename-busy', { slug: read.slug, message: 'artifact.json kept changing or stayed locked; the rename was refused.' });
    throw new ApiError('conflict', DESIGN_JSON_BUSY_MESSAGE);
  };

  const reconcile = async (slug: string): Promise<void> => {
    if (!isSlug(slug)) return;
    await withLock(slug, async () => {
      let read: ItemRead;
      try {
        const located = await locate(slug);
        if (located.folder.as !== 'artifact') return; // a design, an unknown item or no item: never written here
        const item = await readItem(located);
        if (item.as === 'unknown') return;
        read = item.read;
      } catch (error) {
        // The folder vanished mid-event: nothing to adopt.
        if (error instanceof ApiError && error.code === 'not-found') return;
        throw error;
      }
      if (read.stateUnusable || (read.diskState !== null && read.state === read.diskState)) return; // an unreadable state is left alone
      if (read.diskState === null) log.info('artifacts.state-seeded', { slug, message: 'An item the agent made was picked up.' });
      else log.info('artifacts.type-switched', { slug, message: `The agent changed this item to a ${read.spec.name.one} before writing its content.` });
      try {
        await saveState(read, read.state);
      } catch (error) {
        if (error instanceof ApiError && error.code === 'not-found') return;
        throw error;
      }
    });
  };

  const unsubscribe =
    hub?.subscribe((event) => {
      const slug = event.slug;
      if (slug === null || (event.kind !== 'added' && event.kind !== 'design' && event.kind !== 'files')) return;
      reconcile(slug).catch((error: unknown) => {
        log.warn('artifacts.reconcile-failed', { slug, error: error instanceof Error ? error.message : String(error) });
      });
    }) ?? ((): void => undefined);

  return {
    registry,
    locate,
    withLock,

    async assertKnownType(slug) {
      const located = await locate(slug);
      if (located.folder.as === 'design') return { as: 'design', slug, dir: located.dir };
      const known = knownOrThrow(located);
      // Rule 4: the state's type is truth. Only when artifact.json names another type is the item read in full.
      const disk = await readArtifactState(located.dir);
      if (disk === null || disk.type === known.type) return known;
      const item = await readItem(located);
      if (item.as === 'unknown') throw new ApiError('conflict', unknownItemMessage(item.summary.reason));
      return { ...known, type: item.read.type, spec: item.read.spec, adapter: item.read.adapter };
    },

    async list() {
      const root = settings.root();
      const entries = await readdir(root, { withFileTypes: true }).catch((error: unknown) => {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'EPERM' || code === 'EACCES') throw new ApiError('bad-path', folderErrorSentence(error, root));
        return null;
      });
      if (entries === null) return [];
      // As `locate` answers it: an item's state and facts are not read through a folder that may be a link.
      const real = await realUserFolder(root);
      const out: ArtifactSummary[] = [];
      for (const entry of entries) {
        // A Dirent of a link is never isDirectory(): a linked slug is never an item.
        if (!entry.isDirectory() || entry.name.startsWith('.') || !isSlug(entry.name)) continue;
        const slug = entry.name;
        const dir = path.join(real, slug); // the slug is pattern-checked and a real folder: stat and bounded reads only
        try {
          const folder = await classify(dir, slug);
          if (folder.as === 'unknown') out.push(await unknownSummary(slug, dir, folder));
          else if (folder.as === 'artifact') {
            const item = await readItem({ slug, dir, folder });
            out.push(item.as === 'known' ? summaryOf(item.read) : item.summary);
          }
        } catch (error) {
          // One broken folder must not blank the whole list.
          log.warn('artifacts.list-entry-failed', { slug, error: error instanceof Error ? error.message : String(error) });
        }
      }
      return out.sort((a, b) => (a.updated === b.updated ? a.slug.localeCompare(b.slug) : b.updated.localeCompare(a.updated)));
    },

    async summary(slug) {
      const located = await locate(slug);
      if (located.folder.as === 'unknown') return unknownSummary(slug, located.dir, located.folder);
      knownOrThrow(located);
      const item = await readItem(located);
      return item.as === 'known' ? summaryOf(item.read) : item.summary;
    },

    async detail(slug) {
      const read = await readKnown(slug);
      return { slug, path: read.dir, summary: summaryOf(read), contract: read.parsed.contract, comments: commentsOf(read) };
    },

    reconcile,

    async patch(slug, body) {
      const nowIso = now().toISOString();
      const read = await withLock(slug, async () => {
        const current = await readKnown(slug);
        if (body.title !== undefined && !current.spec.capabilities.rename) throw new ApiError('conflict', unsupportedMessage(current.spec));
        if (body.sessionId !== undefined && !current.spec.capabilities.linkedChat) throw new ApiError('conflict', unsupportedMessage(current.spec));
        let state = finalOf(current.state);
        if (body.sessionId !== undefined) state = { ...state, sessionId: body.sessionId };
        if (body.projectDirectory !== undefined) state = { ...state, projectDirectory: body.projectDirectory };
        // State first (the service's truth), then the agent's file, as for designs.
        if (current.diskState === null || JSON.stringify(state) !== JSON.stringify(current.diskState)) await saveState(current, state);
        if (body.title !== undefined) await renameFile(current, body.title, nowIso);
        return readKnown(slug);
      });
      hub?.emit({ slug, kind: 'design' });
      return summaryOf(read);
    },

    async linkIfUnlinked(slug, sessionId, marker) {
      const outcome = await withLock(slug, async (): Promise<LinkIfUnlinkedOutcome> => {
        const known = knownOrThrow(await locate(slug));
        // A chip or claim comes back on every turn: a linked item costs no read of its content.
        const saved = await readArtifactState(known.dir);
        if (saved !== null && saved.sessionId !== null) return 'has-chat';
        const read = await readKnown(slug);
        if (!read.spec.capabilities.linkedChat) throw new ApiError('conflict', unsupportedMessage(read.spec));
        await assertStateUsable(read);
        if (read.state.sessionId !== null) return 'has-chat';
        if (chipMarkerOf(read.state.created) !== marker) return 'other-design';
        await saveState(read, { ...finalOf(read.state), sessionId });
        return 'linked';
      });
      if (outcome === 'linked') hub?.emit({ slug, kind: 'design' });
      return outcome;
    },

    async trash(slug) {
      const trashedTo = await withLock(slug, async () => {
        const located = await locate(slug);
        const known = knownOrThrow(located);
        if (!known.spec.capabilities.trash) throw new ApiError('conflict', unsupportedMessage(known.spec));
        return moveToTrash(settings.root(), slug, located.dir, now());
      });
      hub?.emit({ slug, kind: 'removed' });
      return trashedTo;
    },

    async addComment(slug, input) {
      const created = now().toISOString();
      return changeComments(slug, (comments, read) => {
        // The anchor was judged by the request reader; the stored reader's copy is what the file keeps.
        const anchor = read.adapter.parseAnchor?.(input.anchor) ?? null;
        if (anchor === null) throw new ApiError('bad-request', `That is not a place on this ${read.spec.name.one.toLowerCase()} a comment can go.`);
        if (comments.length >= COMMENTS_MAX) {
          throw new ApiError('conflict', `This ${read.spec.name.one.toLowerCase()} already carries ${COMMENTS_MAX} comments. Resolve or delete some before adding more.`);
        }
        const comment: TypedComment = { id: mintCommentId(new Set(comments.map((entry) => entry.id))), anchor, body: input.body, status: 'open', created, sentAt: null, sentVersion: null };
        return { comments: [...comments, comment], answer: comment };
      });
    },

    async updateComment(slug, id, patch) {
      return changeComments(slug, (comments) => {
        const index = indexOrThrow(comments, id);
        const current = comments[index] as TypedComment; // Safe: indexOrThrow answered a valid index.
        const updated: TypedComment = {
          ...current,
          ...(patch.body !== undefined ? { body: patch.body } : {}),
          ...(patch.status !== undefined ? { status: patch.status } : {}),
        };
        return { comments: comments.map((comment, position) => (position === index ? updated : comment)), answer: updated };
      });
    },

    async deleteComment(slug, id) {
      await changeComments(slug, (comments) => {
        indexOrThrow(comments, id);
        return { comments: comments.filter((comment) => comment.id !== id), answer: undefined };
      });
    },

    async markSent(slug, ids, version) {
      const sentAt = now().toISOString();
      return changeComments(slug, (comments) => {
        const wanted = new Set(ids);
        const found: TypedComment[] = [];
        const next = comments.map((comment) => {
          if (!wanted.has(comment.id)) return comment;
          const sent: TypedComment = { ...comment, status: 'sent', sentAt, sentVersion: version };
          found.push(sent);
          return sent;
        });
        return { comments: found.length > 0 ? next : null, answer: found };
      });
    },

    async itemDirs() {
      const root = settings.root();
      const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
      const dirs: string[] = [];
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith('.') || !isSlug(entry.name)) continue;
        const dir = path.join(root, entry.name);
        const folder = await classify(dir, entry.name).catch(() => null);
        // The contained realpath, as the design store's `dir` answers it, so the two compare alike.
        if (folder !== null && (folder.as === 'artifact' || folder.as === 'unknown')) dirs.push(await resolveInside(root, [entry.name]));
      }
      return dirs;
    },

    dispose: unsubscribe,
  };
};

/**
 * `linkIfUnlinked` for any library item, each through the store of its own type: a page or canvas through the design
 * store, a known item through the artifact store. An unknown item answers 409 and is never written.
 */
export const linkEither = (designs: Pick<DesignStore, 'linkIfUnlinked'>, items: Pick<ArtifactStore, 'locate' | 'linkIfUnlinked'>): Pick<DesignStore, 'linkIfUnlinked'> => ({
  async linkIfUnlinked(slug, sessionId, marker) {
    const { folder } = await items.locate(slug);
    return (folder.as === 'design' ? designs : items).linkIfUnlinked(slug, sessionId, marker);
  },
});

// ---- one store per composed service ----

const registries = new WeakMap<ServiceContext, ArtifactRegistry>();
const instances = new WeakMap<ServiceContext, ArtifactStore>();

/** Test seam: the registry a context's store uses (a copy with a type flipped to shipped and a fake adapter). Before first use only. */
export const configureArtifactRegistry = (ctx: ServiceContext, registry: ArtifactRegistry): void => {
  if (instances.has(ctx)) throw new Error('configureArtifactRegistry must run before the artifact store is first used.');
  registries.set(ctx, registry);
};

/** The one artifact store of a composed service; created on first use and disposed with the service. */
export const ensureArtifactStore = (ctx: ServiceContext): ArtifactStore => {
  const existing = instances.get(ctx);
  if (existing !== undefined) return existing;
  const registry = registries.get(ctx);
  const created = createArtifactStore({
    settings: ctx.settings,
    log: ctx.log,
    hub: ctx.hub,
    thumbnails: { peek: (slug) => ctx.thumbnails.peek(slug) },
    ...(registry !== undefined ? { registry } : {}),
  });
  instances.set(ctx, created);
  ctx.onDispose(() => created.dispose());
  return created;
};
