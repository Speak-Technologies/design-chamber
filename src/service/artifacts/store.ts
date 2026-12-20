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

import type { ArtifactDetail, ArtifactSummary, KnownArtifactSummary, PatchDesignBody, UnknownArtifactSummary } from '../../shared/api.ts';
import {
  ARTIFACT_JSON_FILE,
  ARTIFACT_STATE_FILE,
  artifactTypeOf,
  classifyFolder,
  parseArtifactJson,
  parseArtifactState,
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
import { ARTIFACT_JSON_MAX_BYTES, ARTIFACT_STATE_MAX_BYTES } from '../../shared/limits.ts';
import type { DesignWarning, IsoDate, JsonValue, ThumbState } from '../../shared/types.ts';
import type { ChangeHub, Logger, ServiceContext, SettingsStore, ThumbnailService } from '../context.ts';
import { ApiError } from '../http.ts';
import { assertSlug, isSlug, replaceFileIfUnchanged, resolveInside, resolvePlainTarget, writeFileAtomic } from '../paths.ts';
import { createFolderClassifier, folderFactsOf, folderErrorSentence, isDirectory, plainJsonOf, readPlainBounded } from '../root.ts';
import { DESIGN_JSON_BUSY_MESSAGE, moveToTrash } from '../store.ts';
import { createArtifactRegistry, PRODUCTION_ADAPTERS, unknownItemMessage, unsupportedMessage, UNREADABLE_ITEM_MESSAGE, type ArtifactAdapter, type ArtifactRegistry } from './registry.ts';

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
  /** What the files call for (seeded, adopted, or `diskState` itself). */
  state: ArtifactState;
  facts: ArtifactFacts;
  warnings: DesignWarning[];
  /** artifact.json's modified time, the `updated` fallback. */
  artifactTime: IsoDate;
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
  /** Move a known item to `<root>/.trash/`; answers the new path. Unknown items: 409. */
  trash(slug: string): Promise<string>;
  /** Folders of every new-type item, known or unknown, for "Reveal in folder". */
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
  const chamber = path.join(dir, '.chamber');
  const info = await lstat(chamber).catch(() => null);
  if (info === null) {
    try {
      await mkdir(chamber);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') throw new ApiError('not-found', NOT_AN_ITEM);
      if (code !== 'EEXIST') throw error;
    }
  } else if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new ApiError('invalid', "This item's .chamber is not a folder, so Design Chamber can't save its state. Ask the agent to remove it.");
  }
  const target = await resolvePlainTarget(dir, ARTIFACT_STATE_FILE.split('/'), { allowAbsent: true });
  // Safe: ArtifactState is plain JSON by construction.
  await writeFileAtomic(target, serializeJson(state as unknown as JsonValue), { createDirs: false });
};

/** `.chamber/artifact-state.json` read bounded, never through a link; null when missing or unusable. */
export const readArtifactState = async (dir: string): Promise<ArtifactState | null> => {
  const raw = plainJsonOf(await readPlainBounded(dir, ARTIFACT_STATE_FILE.split('/'), ARTIFACT_STATE_MAX_BYTES));
  return raw === undefined ? null : parseArtifactState(raw);
};

const isoOf = (ms: number): IsoDate => new Date(ms).toISOString();

export const createArtifactStore = (options: ArtifactStoreOptions): ArtifactStore => {
  const { settings, log, hub } = options;
  const registry = options.registry ?? createArtifactRegistry(undefined, PRODUCTION_ADAPTERS);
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
    const diskState = await readArtifactState(dir);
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
    return { as: 'known', read: { slug, dir, type, spec, adapter, parsed: folder.parsed, artifactText, diskState, state, facts: typeFacts, warnings: [...warnings, ...typeFacts.warnings], artifactTime } };
  };

  const thumbOf = (slug: string): { state: ThumbState; key: string | null } => {
    try {
      return options.thumbnails?.peek(slug) ?? { state: 'unavailable', key: null };
    } catch {
      // A missing thumb state is decorative: the list must still answer.
      return { state: 'unavailable', key: null };
    }
  };

  const summaryOf = (read: ItemRead): KnownArtifactSummary => ({
    slug: read.slug,
    type: read.type,
    title: read.parsed.contract.title,
    created: read.state.created,
    updated: read.parsed.contract.updated ?? read.artifactTime,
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

  /** The comments a type's own anchor reader accepts (all of them when the type has none). */
  const commentsOf = (read: ItemRead): TypedComment[] => {
    const parse = read.adapter.parseAnchor;
    if (parse === undefined) return read.state.comments;
    const kept: TypedComment[] = [];
    for (const comment of read.state.comments) {
      const anchor = parse(comment.anchor);
      if (anchor !== null) kept.push({ ...comment, anchor });
    }
    return kept;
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
      if (read.diskState !== null && read.state === read.diskState) return;
      if (read.diskState === null) log.info('artifacts.state-seeded', { slug, message: 'An item the agent made was picked up.' });
      else log.info('artifacts.type-switched', { slug, message: `The agent changed this item to a ${read.spec.name.one} before writing its content.` });
      try {
        await writeArtifactState(read.dir, read.state);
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
      const out: ArtifactSummary[] = [];
      for (const entry of entries) {
        // A Dirent of a link is never isDirectory(): a linked slug is never an item.
        if (!entry.isDirectory() || entry.name.startsWith('.') || !isSlug(entry.name)) continue;
        const slug = entry.name;
        const dir = path.join(root, slug); // the slug is pattern-checked and a real folder: stat and bounded reads only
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
        if (current.diskState === null || JSON.stringify(state) !== JSON.stringify(current.diskState)) await writeArtifactState(current.dir, state);
        if (body.title !== undefined) await renameFile(current, body.title, nowIso);
        return readKnown(slug);
      });
      hub?.emit({ slug, kind: 'design' });
      return summaryOf(read);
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
