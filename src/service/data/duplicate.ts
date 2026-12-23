// Route 23, Duplicate (documentation/specs/phase-4-data-technical.md AD-D8, phase-5-data-plan.md T19). The copy is built in
// a dot folder of the designs root, which the library and the watcher skip, and published whole with `moveNoReplace`.
//
// Copied: the page's plain files, the loaded rows, the cache ages and the history. Left out: `incoming/`, versions,
// comments, the linked and refresh chats, held rows, dot files and links.
//
// `.chamber` is never copied as it is. live.json is signed afresh for the new name, from only what verified for the old
// one, so nothing the agent wrote there is carried. Approvals go along only when the user ticked "Keep approvals".

import { randomBytes } from 'node:crypto';
import { lstat, mkdir, open, rm } from 'node:fs/promises';
import path from 'node:path';

import { ARTIFACT_JSON_FILE, parseArtifactJson, type ArtifactState } from '../../shared/artifact-types.ts';
import { serializeJson } from '../../shared/design-json.ts';
import { ARTIFACT_JSON_MAX_BYTES, TITLE_MAX } from '../../shared/limits.ts';
import type { JsonValue } from '../../shared/types.ts';
import { readArtifactState, writeArtifactState, type ArtifactStore, type KnownItem } from '../artifacts/store.ts';
import { ApiError } from '../http.ts';
import { isAtomicTempName, moveNoReplace, resolveInside, slugify, uniqueSlug, writeFileAtomic } from '../paths.ts';
import { listTracked } from '../versions.ts';
import { ROWS_FILE_BYTES_MAX, rowsSegments, rowsTarget } from './accept-rows.ts';
import { plainFileBytes, readPlainBytes, statPlain } from './files.ts';
import { DATA_NEWER_WRITE, readPageLive, updateLive, type LiveDeps } from './live.ts';

/** A page holds far fewer; past this something else is in the folder. */
const COPY_FILES_MAX = 2000;
/** The largest file a page keeps is its loaded rows. */
const COPY_FILE_BYTES_MAX = ROWS_FILE_BYTES_MAX;
const COPY_TOTAL_BYTES_MAX = 1024 * 1024 * 1024;

const TOO_MUCH = 'This data page holds too much to copy. Ask the agent to tidy its folder.';
const UNREADABLE = "A file in this data page can't be read right now, so nothing was copied. Try again in a moment.";

/** Top-level names that stay behind, in any letter case. */
const LEFT_OUT: ReadonlySet<string> = new Set(['incoming']);

const isCopied = (rel: string): boolean => {
  const name = rel.slice(rel.lastIndexOf('/') + 1);
  // Dot names cover `.chamber`, `.versions` and lock files.
  return !name.startsWith('.') && !isAtomicTempName(name) && !LEFT_OUT.has(rel.toLowerCase());
};

/** Copies one plain file of the page, never through a link. Answers its size; a link that appeared meanwhile is 0. */
const copyFile = async (from: string, segments: readonly string[], to: string): Promise<number> => {
  const found = await statPlain(from, segments);
  if (found.kind === 'missing' || found.kind === 'link') return 0;
  if (found.kind !== 'ok') throw new ApiError('invalid', UNREADABLE);
  if (found.size > COPY_FILE_BYTES_MAX) throw new ApiError('invalid', TOO_MUCH);
  const out = await open(to, 'wx');
  let size = 0;
  try {
    for await (const chunk of plainFileBytes(found, COPY_FILE_BYTES_MAX)) {
      size += chunk.length;
      if (size > COPY_FILE_BYTES_MAX) throw new ApiError('invalid', TOO_MUCH);
      await out.writeFile(chunk);
    }
  } finally {
    await out.close();
  }
  return size;
};

/** The page's own files into `staging`, its folders made one by one. */
const copyFiles = async (from: string, staging: string): Promise<void> => {
  const files = await listTracked(from, isCopied, () => {
    throw new ApiError('invalid', UNREADABLE);
  });
  if (files.length > COPY_FILES_MAX) throw new ApiError('invalid', TOO_MUCH);
  let total = 0;
  for (const rel of files) {
    const segments = rel.split('/');
    await mkdir(path.join(staging, ...segments.slice(0, -1)), { recursive: true });
    total += await copyFile(from, segments, path.join(staging, ...segments));
    if (total > COPY_TOTAL_BYTES_MAX) throw new ApiError('invalid', TOO_MUCH);
  }
};

/** artifact.json with the copy's title and time; every other key stays. */
const retitle = async (from: string, staging: string, slug: string, title: string, now: string): Promise<void> => {
  const read = await readPlainBytes(from, [ARTIFACT_JSON_FILE], ARTIFACT_JSON_MAX_BYTES);
  const parsed = read.kind === 'ok' ? parseArtifactJson(read.bytes.toString('utf8'), slug) : null;
  if (read.kind !== 'ok' || parsed === null || !parsed.ok) throw new ApiError('invalid', UNREADABLE);
  // Safe: it just parsed as an artifact contract, so it is a JSON object.
  const raw = JSON.parse(read.bytes.toString('utf8').replace(/^\uFEFF/, '')) as Record<string, JsonValue>;
  await writeFileAtomic(path.join(staging, ARTIFACT_JSON_FILE), serializeJson({ ...raw, title, updated: now }), { createDirs: false });
};

export type DuplicateDeps = LiveDeps & { root: string; store: Pick<ArtifactStore, 'withLock'> };

/**
 * Makes the copy and answers its slug; the caller holds the source page's lock, has checked it is a data page, and
 * tells the windows. Nothing is left behind when it fails.
 */
export const duplicatePage = async (deps: DuplicateDeps, item: KnownItem, input: { title: string; keepApprovals: boolean }): Promise<string> => {
  const title = input.title.trim().slice(0, TITLE_MAX);
  const source = await readPageLive(item.dir, item.slug, deps.keyFile);
  if (source.state === 'newer') throw new ApiError('conflict', DATA_NEWER_WRITE);
  const { live } = source;
  const state = await readArtifactState(item.dir);
  const now = new Date(deps.now()).toISOString();
  const staging = await resolveInside(deps.root, [`.duplicating-${randomBytes(8).toString('hex')}`]);
  await mkdir(staging);
  try {
    await copyFiles(item.dir, staging);
    // The same lock a create takes, so two new items never mint one name.
    return await deps.store.withLock('\0create', async () => {
      const slug = await uniqueSlug(slugify(title), (candidate) =>
        lstat(path.join(deps.root, candidate)).then(
          () => true,
          (error: unknown) => {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
            throw error;
          },
        ),
      );
      await retitle(item.dir, staging, slug, title, now);
      const copied: ArtifactState = { version: 1, type: item.type, created: now, brief: state?.brief ?? '', sessionId: null, projectDirectory: state?.projectDirectory ?? null, comments: [] };
      await writeArtifactState(staging, copied);
      for (const id of Object.keys(live.rows)) {
        const found = await statPlain(item.dir, rowsSegments(id));
        if (found.kind === 'ok') await copyFile(item.dir, rowsSegments(id), await rowsTarget(staging, id));
      }
      // Signed here, before the copy has its name: the signature is over the name, the file moves with the folder.
      await updateLive(deps, slug, staging, 'copy', (draft) => {
        draft.settings = { ...live.settings, refreshOnOpen: input.keepApprovals && live.settings.refreshOnOpen };
        draft.rows = live.rows;
        draft.history = live.history;
        draft.noticeShown = live.noticeShown;
        if (input.keepApprovals) draft.approvals = live.approvals;
        return source.state === 'ok';
      });
      const moved = await moveNoReplace(staging, await resolveInside(deps.root, [slug]));
      if (moved !== 'moved') throw new ApiError('conflict', moved === 'exists' ? 'An item with that name appeared while this one was being made. Try again.' : 'Another program is using the Designs folder. Try again.');
      return slug;
    });
  } finally {
    // Gone already once it was moved.
    await rm(staging, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
  }
};
