// Making an item of a new type (documentation/specs/phase-4-library-and-canvas-technical.md §A.4 Create): one
// function for `POST /artifacts` (made in Design Chamber, no chat) and `POST /chip` (the New dialog and a type's
// slash command). The slug is minted as a design's is, in the one namespace every type shares; then the service
// state, artifact.json and the type's scaffold files are written, each atomically and each after containment.
// Any failure removes the folder this call made, so a half-made item never appears in the library.

import { lstat, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';

import { ARTIFACT_JSON_FILE, ARTIFACT_SCHEMA, artifactTypeOf, type ArtifactState, type ArtifactTypeId } from '../../shared/artifact-types.ts';
import { serializeJson } from '../../shared/design-json.ts';
import { BRIEF_MAX, TITLE_MAX } from '../../shared/limits.ts';
import type { IsoDate } from '../../shared/types.ts';
import type { ChangeHub, Logger, SelfWrites, SettingsStore } from '../context.ts';
import { ApiError } from '../http.ts';
import { isSafeRel } from '../versions-index.ts';
import { resolveInside, resolvePlainTarget, slugify, uniqueSlug, writeFileAtomic } from '../paths.ts';
import { recordOwnWrite } from '../self-writes.ts';
import { folderErrorSentence } from '../root.ts';
import { notShippedMessage, unsupportedMessage, type ArtifactAdapter, type ArtifactRegistry } from './registry.ts';
import { writeArtifactState, type ArtifactStore } from './store.ts';

export type CreateArtifactInput = {
  /** Any well-formed id: one this build does not make is refused before anything is written. */
  type: string;
  title: string;
  brief: string;
  projectDirectory: string | null;
  sessionId: string | null;
  /** Where the request came from: the library (`page`/`rail`, `POST /artifacts`) or the New dialog's chip. */
  from: 'library' | 'chip';
};

/**
 * Top-level names a scaffold may never write (§A.1, §A.9): the four design markers would turn the folder into a
 * design for every build, and artifact.json, `.chamber` and `.versions` are written only by the service.
 */
const RESERVED_TOP = new Set(['design.json', 'index.html', 'screens', '.chamber', '.versions', ARTIFACT_JSON_FILE]);

/** A scaffold path is safe: relative, `/`-separated, no step out, no reserved top-level name (in any letter case). */
export const isScaffoldRel = (rel: string): boolean => isSafeRel(rel) && !RESERVED_TOP.has((rel.split('/')[0] ?? '').toLowerCase());

/** The refusal of a type the request can't make here (§A.4 Create): unknown, not shipped, or create off. */
export const assertCreatable = (registry: ArtifactRegistry, type: string, from: CreateArtifactInput['from']): ArtifactAdapter => {
  const spec = artifactTypeOf(type, registry.types);
  if (spec === undefined || spec.contract !== 'artifact-json') throw new ApiError('bad-request', 'That is not a type Design Chamber can make here.');
  const adapter = registry.adapterOf(spec.id);
  if (!spec.shipped || adapter === undefined) throw new ApiError('conflict', notShippedMessage(spec));
  const create = spec.capabilities.create;
  if (from === 'library' ? !create.page && !create.rail : !create.page) throw new ApiError('conflict', unsupportedMessage(spec));
  return adapter;
};

/** The folder refuses writes, or its drive is full: worth saying in words. Any other failure is a bug, and stays one. */
const FOLDER_REFUSES: ReadonlySet<string> = new Set(['EACCES', 'EPERM', 'EROFS', 'ENOSPC', 'EDQUOT']);
const sayFolderError = (error: unknown, root: string): unknown =>
  FOLDER_REFUSES.has((error as NodeJS.ErrnoException | null)?.code ?? '') ? new ApiError('bad-path', folderErrorSentence(error, root)) : error;

/** Whether anything holds the name: a folder, a file, or a link, even one that points nowhere. */
const isTaken = (target: string): Promise<boolean> =>
  lstat(target).then(
    () => true,
    (error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    },
  );

export type CreateDeps = {
  settings: SettingsStore;
  store: ArtifactStore;
  log: Logger;
  hub?: ChangeHub;
  /** For a library create: the files written are recorded, so the folder watcher does not take them for an agent's. */
  selfWrites?: Pick<SelfWrites, 'record'>;
  now?: () => Date;
};

/** Make the item; answers its slug. Throws 400 / 409 before anything is written, and removes its own folder on any later failure. */
export const createArtifact = async (deps: CreateDeps, input: CreateArtifactInput): Promise<string> => {
  const adapter = assertCreatable(deps.store.registry, input.type, input.from);
  const type: ArtifactTypeId = adapter.spec.id;
  const title = input.title.trim().slice(0, TITLE_MAX);
  if (title.length === 0) throw new ApiError('bad-request', 'The title must not be empty.');
  const brief = input.brief.slice(0, BRIEF_MAX);
  const nowIso: IsoDate = (deps.now ?? ((): Date => new Date()))().toISOString();

  // The scaffold is the adapter's: every path is checked before the folder exists, so a bad one makes nothing.
  const files = adapter.scaffold({ title, brief, now: nowIso });
  for (const file of files) {
    if (!isScaffoldRel(file.rel)) throw new ApiError('internal', `The ${adapter.spec.name.one} scaffold names a file Design Chamber won't write (${file.rel}).`);
  }

  const root = deps.settings.root();
  try {
    await mkdir(root, { recursive: true });
  } catch (error) {
    throw new ApiError('bad-path', folderErrorSentence(error, root));
  }

  // '\0create' can never be a slug, so no item's own lock serialises with creates.
  const slug = await deps.store.withLock('\0create', async () => {
    const minted = await uniqueSlug(slugify(title), (candidate) => isTaken(path.join(root, candidate)));
    const dir = await resolveInside(root, [minted]);
    // Not recursive: a folder a design create made meanwhile is refused here, never shared (§A.4 rule 1).
    try {
      await mkdir(dir);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new ApiError('conflict', 'An item with that name appeared while this one was being made. Try again.');
      throw error;
    }
    try {
      const state: ArtifactState = { version: 1, type, created: nowIso, brief, sessionId: input.sessionId, projectDirectory: input.projectDirectory, comments: [] };
      if (input.from === 'library' && brief.trim() === '') state.byHand = true;
      await writeArtifactState(dir, state);
      const contract = { schema: ARTIFACT_SCHEMA, type, title, updated: nowIso };
      // Recorded before each write, so the watcher can't see a file it has no record of. Not for the chip's creates:
      // the agent is about to write those.
      const own = (rel: string, bytes: Uint8Array): void => {
        if (input.from === 'library' && deps.selfWrites !== undefined) recordOwnWrite(deps.selfWrites, minted, rel, bytes);
      };
      const contractBytes = Buffer.from(serializeJson(contract), 'utf8');
      own(ARTIFACT_JSON_FILE, contractBytes);
      await writeFileAtomic(await resolvePlainTarget(dir, [ARTIFACT_JSON_FILE], { allowAbsent: true }), contractBytes, { createDirs: false });
      for (const file of files) {
        const segments = file.rel.split('/');
        // Each folder on the way is made inside the item and re-resolved, so a link can't carry a write out.
        for (let depth = 1; depth < segments.length; depth += 1) {
          const folder = await resolveInside(dir, segments.slice(0, depth));
          await mkdir(folder).catch((error: unknown) => {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
          });
        }
        own(file.rel, file.bytes);
        await writeFileAtomic(await resolvePlainTarget(dir, segments, { allowAbsent: true }), file.bytes, { createDirs: false });
      }
    } catch (error) {
      // This call made the folder: take it away again so no half-made item shows.
      await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch((cleanup: unknown) => {
        deps.log.warn('artifacts.create-cleanup-failed', { slug: minted, error: cleanup instanceof Error ? cleanup.message : String(cleanup) });
      });
      throw error;
    }
    return minted;
  }).catch((error: unknown): never => {
    throw sayFolderError(error, root);
  });

  // Made in Design Chamber: the user's own write, not the agent starting one (no "Writing" strip).
  deps.hub?.emit({ slug, kind: 'added', ...(input.from === 'library' ? { origin: 'user' as const } : {}) });
  return slug;
};
