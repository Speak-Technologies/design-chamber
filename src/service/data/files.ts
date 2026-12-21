// How the data service touches a data page's files (documentation/specs/phase-4-data-technical.md §9, §11 item 9):
// every path is resolved with `resolveInside` and then `resolvePlainTarget` (no link anywhere on the way, the leaf a
// plain file), every read is bounded before a byte is held, and every open refuses a link swapped in after the check
// (`O_NOFOLLOW` where the platform has it, then a check that the open handle is still the file that was checked).
// Nothing here throws for a bad file: each answer says what the file is instead.

import { createHash } from 'node:crypto';
import { constants, lstat, mkdir, open } from 'node:fs/promises';
import path from 'node:path';

import { ApiError } from '../http.ts';
import { resolvePlainTarget } from '../paths.ts';

/** A data page's file read whole, or why it wasn't. */
export type PlainBytes =
  | { kind: 'ok'; bytes: Buffer; sha: string; size: number; mtimeMs: number }
  | { kind: 'missing' }
  | { kind: 'link' }
  | { kind: 'too-large'; size: number }
  | { kind: 'unreadable' };

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;

export const sha256Hex = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex');

/** Opens a file for reading without following a final link (POSIX); Windows relies on the checks around it. */
const openNoFollow = (file: string) => open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));

/**
 * `segments` under `dir`, read whole when it is a plain file of at most `maxBytes`. The size is checked on the open
 * handle before anything is read, and the read stops one byte past the cap (a file that grows meanwhile is still
 * held to it). A FIFO or a device is a `link` (not a file the service reads).
 */
export const readPlainBytes = async (dir: string, segments: readonly string[], maxBytes: number): Promise<PlainBytes> => {
  let file: string;
  try {
    file = await resolvePlainTarget(dir, segments);
  } catch (error) {
    const code = codeOf(error);
    if (code === 'ENOENT' || code === 'ENOTDIR') return { kind: 'missing' };
    return error instanceof ApiError ? { kind: 'link' } : { kind: 'unreadable' };
  }
  try {
    const handle = await openNoFollow(file);
    try {
      const info = await handle.stat();
      if (!info.isFile()) return { kind: 'link' };
      if (info.size > maxBytes) return { kind: 'too-large', size: info.size };
      const buffer = Buffer.alloc(maxBytes + 1 > info.size + 1 ? info.size + 1 : maxBytes + 1);
      let filled = 0;
      while (filled < buffer.length) {
        const { bytesRead } = await handle.read(buffer, filled, buffer.length - filled, filled);
        if (bytesRead === 0) break;
        filled += bytesRead;
      }
      if (filled > info.size) {
        // It grew after the stat: read on to the cap to know which side of it the file is now.
        const rest = Buffer.alloc(maxBytes + 1 - filled);
        let more = 0;
        while (more < rest.length) {
          const { bytesRead } = await handle.read(rest, more, rest.length - more, filled + more);
          if (bytesRead === 0) break;
          more += bytesRead;
        }
        if (filled + more > maxBytes) return { kind: 'too-large', size: filled + more };
        const bytes = Buffer.concat([buffer.subarray(0, filled), rest.subarray(0, more)]);
        return { kind: 'ok', bytes, sha: sha256Hex(bytes), size: bytes.length, mtimeMs: info.mtimeMs };
      }
      const bytes = buffer.subarray(0, filled);
      return { kind: 'ok', bytes, sha: sha256Hex(bytes), size: filled, mtimeMs: info.mtimeMs };
    } finally {
      await handle.close();
    }
  } catch (error) {
    const code = codeOf(error);
    if (code === 'ENOENT') return { kind: 'missing' };
    if (code === 'ELOOP' || code === 'EMLINK') return { kind: 'link' };
    return { kind: 'unreadable' };
  }
};

/** What a plain file is, without reading it: its size, time and inode, or why it can't be read. */
export type PlainStat = { kind: 'ok'; file: string; size: number; mtimeMs: number; ctimeMs: number; ino: number } | { kind: 'missing' } | { kind: 'link' } | { kind: 'unreadable' };

export const statPlain = async (dir: string, segments: readonly string[]): Promise<PlainStat> => {
  let file: string;
  try {
    file = await resolvePlainTarget(dir, segments);
  } catch (error) {
    const code = codeOf(error);
    if (code === 'ENOENT' || code === 'ENOTDIR') return { kind: 'missing' };
    return error instanceof ApiError ? { kind: 'link' } : { kind: 'unreadable' };
  }
  const info = await lstat(file).catch(() => null);
  if (info === null) return { kind: 'missing' };
  if (!info.isFile()) return { kind: 'link' };
  return { kind: 'ok', file, size: info.size, mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs, ino: info.ino };
};

/** Read size of one chunk handed to the readers (AD-D4: 256 KiB, a yield between each). */
export const FILE_CHUNK_BYTES = 256 * 1024;

/** Thrown inside a byte stream when the file at the path is no longer the one that was checked. */
export class FileChangedError extends Error {}

/**
 * The bytes of a checked plain file, a chunk at a time, at most `maxBytes + 1` (the reader then refuses it by its cap).
 * The open refuses a link swapped in after the check, and the handle must still be the checked file (same inode and
 * a plain file), else the stream ends with `FileChangedError` and nothing more is read.
 */
export async function* plainFileBytes(checked: { file: string; ino: number }, maxBytes: number): AsyncGenerator<Uint8Array> {
  const handle = await openNoFollow(checked.file);
  try {
    const info = await handle.stat();
    if (!info.isFile() || (checked.ino !== 0 && info.ino !== checked.ino)) throw new FileChangedError('the file changed while it was opened');
    let position = 0;
    const limit = maxBytes + 1;
    while (position < limit) {
      const buffer = Buffer.alloc(Math.min(FILE_CHUNK_BYTES, limit - position));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
      if (bytesRead === 0) return;
      position += bytesRead;
      yield buffer.subarray(0, bytesRead);
    }
  } finally {
    await handle.close();
  }
}

/** The first `bytes` of a checked plain file (for the content sniff). */
export const plainFileHead = async (checked: { file: string; ino: number }, bytes: number): Promise<Uint8Array> => {
  const parts: Uint8Array[] = [];
  let got = 0;
  for await (const chunk of plainFileBytes(checked, bytes - 1)) {
    parts.push(chunk);
    got += chunk.length;
    if (got >= bytes) break;
  }
  return Buffer.concat(parts).subarray(0, bytes);
};

/** Thrown by `ensurePlainFolder` when the folder is a link, a junction or a file: nothing is written through it. */
export class FolderRefusedError extends Error {}

/**
 * `name` under `dir` as a real folder the service may write in: made when absent (never recursively, so a page the
 * user deleted meanwhile stays deleted), refused when it is a link, a junction or not a folder.
 */
export const ensurePlainFolder = async (dir: string, name: string): Promise<string> => {
  const folder = path.join(dir, name);
  const before = await lstat(folder).catch(() => null);
  if (before === null) {
    await mkdir(folder).catch((error: unknown) => {
      if (codeOf(error) !== 'EEXIST') throw error;
    });
  }
  const after = await lstat(folder).catch(() => null);
  if (after === null || !after.isDirectory() || after.isSymbolicLink()) throw new FolderRefusedError(`${name} is a link or not a folder`);
  return folder;
};
