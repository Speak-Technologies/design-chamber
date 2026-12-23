// How every board export reads the board's files (documentation/specs/phase-4-whiteboard-technical.md AD-22): the live
// folder or a saved version, one small interface. The names come from board.json, which the agent writes, so each is
// untrusted:
//
// - only `board.json`, `artifact.json` and names the media routes accept (`isBoardMediaRel`: `assets/...`,
//   `embeds/...`, no step out, no hidden or device name) are ever read, through `resolvePlainTarget`, and opened
//   without following a link;
// - the size is checked on the open handle before a byte is read, and the read stops one byte past the cap;
// - a hard link to a file outside the board is refused. A hard link looks like any other file, so the count is
//   checked: Design Chamber itself links a large picture or video with its stored version (`.versions/objects/`), and
//   those names, all inside the board, are the only ones allowed to share the file.
//
// Nothing here writes, throws for a bad file, or logs a name.

import { createHash } from 'node:crypto';
import { lstat, readdir, type FileHandle } from 'node:fs/promises';
import path from 'node:path';

import { isBoardMediaRel } from '../../../shared/board/media-rel.ts';
import { BOARD_FILE, SHA256_PATTERN } from '../../../shared/limits.ts';
import type { FileSource } from '../../bundle.ts';
import { ApiError } from '../../http.ts';
import { resolvePlainTarget } from '../../paths.ts';
import { PREVIEW_READ_MAX, PREVIEW_SEGMENTS } from '../media/previews.ts';
import { isWebp, openNoFollow } from '../media/sniff.ts';

export const ARTIFACT_FILE = 'artifact.json';

export type FileRead = { kind: 'ok'; bytes: Buffer } | { kind: 'absent' | 'link' | 'too-large' };

export type BoardFiles = {
  /** A file's bytes, at most `maxBytes`. */
  read(rel: string, maxBytes: number): Promise<FileRead>;
  /** The sha256 of a file (streamed, never held whole), or null when it can't be read. */
  sha(rel: string): Promise<string | null>;
  /** A cached WebP of a file by its sha (`<sha>-2048.webp`, `<sha>-poster.webp`); null when there is none. */
  preview(sha: string, kind: '2048' | 'poster'): Promise<Buffer | null>;
};

const mayRead = (rel: string): boolean => rel === BOARD_FILE || rel === ARTIFACT_FILE || isBoardMediaRel(rel, { allowEmbeds: true });

const shaOfHandle = async (handle: FileHandle): Promise<string> => {
  const hash = createHash('sha256');
  for await (const chunk of handle.createReadStream({ autoClose: false, start: 0 })) hash.update(chunk as Buffer);
  return hash.digest('hex');
};

/** Folders and entries looked at when counting the names that share one file. */
const LINK_SCAN_MAX = 5_000;

type Identity = { ino: bigint; dev: bigint; nlink: bigint };
const sameFile = (a: Identity, b: Identity): boolean => a.ino === b.ino && a.dev === b.dev;

/** How many names under the board's `assets/` and `embeds/` are this file (links to folders are never entered). */
const namesInside = async (dir: string, file: Identity): Promise<bigint> => {
  let left = LINK_SCAN_MAX;
  let found = 0n;
  const walk = async (folder: string): Promise<void> => {
    for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
      if ((left -= 1) < 0) return;
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) {
        const info = await lstat(full, { bigint: true }).catch(() => null);
        if (info !== null && sameFile(info, file)) found += 1n;
      }
    }
  };
  for (const name of ['assets', 'embeds']) {
    const top = path.join(dir, name);
    const info = await lstat(top).catch(() => null);
    if (info?.isDirectory() === true) await walk(top);
  }
  return found;
};

/** Whether every name of a file with several is the board's own: its stored version, and its `assets/` and `embeds/`. */
const onlyOwnLinks = async (dir: string, handle: FileHandle, file: Identity): Promise<boolean> => {
  if (file.nlink <= 1n) return true;
  const sha = await shaOfHandle(handle);
  const object = await resolvePlainTarget(dir, ['.versions', 'objects', sha.slice(0, 2), sha]).catch(() => null);
  const stored = object === null ? null : await lstat(object, { bigint: true }).catch(() => null);
  if (stored === null || !sameFile(stored, file)) return false;
  return file.nlink === 1n + (await namesInside(dir, file));
};

/** An open handle on a plain file of the board, or why there is none. The caller closes it. */
const openInside = async (dir: string, segments: readonly string[], options: { links: 'own' | 'none' }): Promise<{ handle: FileHandle; size: number } | 'absent' | 'link'> => {
  let handle: FileHandle;
  try {
    handle = await openNoFollow(await resolvePlainTarget(dir, segments));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return !(error instanceof ApiError) && (code === 'ENOENT' || code === 'ENOTDIR') ? 'absent' : 'link';
  }
  try {
    const info = await handle.stat({ bigint: true });
    const own = info.isFile() && (options.links === 'none' ? info.nlink <= 1n : await onlyOwnLinks(dir, handle, info));
    if (own) return { handle, size: Number(info.size) };
  } catch {
    // Unreadable: left out like a link.
  }
  await handle.close();
  return 'link';
};

const readHandle = async (opened: { handle: FileHandle; size: number }, maxBytes: number): Promise<FileRead> => {
  // `!(size <= max)` also refuses a cap that is not a number.
  if (!(opened.size <= maxBytes)) return { kind: 'too-large' };
  const buffer = Buffer.alloc(opened.size + 1);
  let filled = 0;
  while (filled < buffer.length) {
    const { bytesRead } = await opened.handle.read(buffer, filled, buffer.length - filled, filled);
    if (bytesRead === 0) break;
    filled += bytesRead;
  }
  // It grew while it was read: taken as it was when it was opened, never past the size that was checked.
  return { kind: 'ok', bytes: buffer.subarray(0, Math.min(filled, opened.size)) };
};

const readInside = async (dir: string, segments: readonly string[], maxBytes: number, links: 'own' | 'none'): Promise<FileRead> => {
  const opened = await openInside(dir, segments, { links });
  if (typeof opened === 'string') return { kind: opened };
  try {
    return await readHandle(opened, maxBytes);
  } catch {
    return { kind: 'absent' };
  } finally {
    await opened.handle.close();
  }
};

/** Previews live beside the board as it is now and are named by content, so a saved version uses the same ones. */
const previewIn = (dir: string): BoardFiles['preview'] => async (sha, kind) => {
  if (!SHA256_PATTERN.test(sha)) return null;
  const read = await readInside(dir, [...PREVIEW_SEGMENTS, `${sha}-${kind}.webp`], PREVIEW_READ_MAX, 'none');
  return read.kind === 'ok' && isWebp(read.bytes) ? read.bytes : null;
};

/** The board folder as it is now. */
export const liveBoardFiles = (dir: string): BoardFiles => ({
  read: async (rel, maxBytes) => (mayRead(rel) ? readInside(dir, rel.split('/'), maxBytes, 'own') : { kind: 'link' }),
  sha: async (rel) => {
    if (!mayRead(rel)) return null;
    const opened = await openInside(dir, rel.split('/'), { links: 'own' });
    if (typeof opened === 'string') return null;
    try {
      return await shaOfHandle(opened.handle);
    } catch {
      return null;
    } finally {
      await opened.handle.close();
    }
  },
  preview: previewIn(dir),
});

/** A saved version of the board: its stored objects, which only Design Chamber names (by their sha256). */
export const versionBoardFiles = (dir: string, source: FileSource, files: Readonly<Record<string, string>>): BoardFiles => ({
  read: async (rel, maxBytes) => {
    if (!mayRead(rel)) return { kind: 'link' };
    try {
      const info = await source.stat?.(rel);
      if (info === null || info === undefined) return { kind: 'absent' };
      if (!(info.size <= maxBytes)) return { kind: 'too-large' };
      const read = await source.read(rel);
      return read === null ? { kind: 'absent' } : { kind: 'ok', bytes: read.bytes };
    } catch {
      return { kind: 'absent' };
    }
  },
  sha: async (rel) => (mayRead(rel) && Object.hasOwn(files, rel) ? (files[rel] ?? null) : null),
  preview: previewIn(dir),
});
