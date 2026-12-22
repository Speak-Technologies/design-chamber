// Read-only marks on files under the designs root (Whiteboard AD-11): a version that keeps a board's video by a hard
// link marks it read-only, and a restore or a clean-up makes it writable again before it replaces or moves it.
//
// The mode is changed only on a plain file, never through a link: an agent could swap the file for a link between a
// check and the change, and a path-based `chmod` would then change the mode of whatever the link points at, outside
// the designs folder. On POSIX the file is opened with O_NOFOLLOW (a link is refused) and O_NONBLOCK (a FIFO put there
// never blocks the open), checked to be a plain file through the handle, and changed through the same handle, so the
// check and the change are one file. Windows has no O_NOFOLLOW and a handle opened to read can't set attributes, so
// there it is an lstat and then the change; links there need admin rights or developer mode to make.

import { constants } from 'node:fs';
import { chmod, lstat, open } from 'node:fs/promises';

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;

/**
 * Marks `file` read-only (every write bit off) or writable (the owner's write bit on). Answers true when it is now as
 * asked (changed or already so), false when there is no plain file there (absent, a link, a folder, a FIFO).
 */
export const setReadOnly = async (file: string, readOnly: boolean): Promise<boolean> => {
  const next = (mode: number): number => (readOnly ? mode & 0o555 : mode | 0o200);
  if (process.platform === 'win32') {
    const info = await lstat(file).catch(() => null);
    if (info === null || !info.isFile()) return false;
    const mode = info.mode & 0o777;
    if (next(mode) !== mode) await chmod(file, next(mode));
    return true;
  }
  let handle;
  try {
    handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    const code = codeOf(error);
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP' || code === 'EMLINK' || code === 'ENXIO') return false;
    throw error;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) return false;
    const mode = info.mode & 0o777;
    if (next(mode) !== mode) await handle.chmod(next(mode));
    return true;
  } finally {
    await handle.close();
  }
};

/** True when `file` is a plain file without any write bit (one a version shares by a hard link). Never follows a link. */
export const isReadOnly = async (file: string): Promise<boolean> => {
  const info = await lstat(file).catch(() => null);
  return info !== null && info.isFile() && (info.mode & 0o222) === 0;
};
