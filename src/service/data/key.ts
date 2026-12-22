// The data key (documentation/specs/phase-4-data-technical.md AD-D8, §11 item 11, §13): 32 random bytes in
// `<designChamberDataDir>/data-key`, beside settings.json and outside the designs root, that MAC every write of a data
// page's live state (`live.ts`). Created on first need with mode 0600 (on Windows the settings folder under %APPDATA%
// is already the user's own), never logged, never in a bundle, never sent to a guest and never returned by a route.
//
// The file is written whole under a temporary name and published without replacing anything (`moveNoReplace`), so a
// reader never sees half a key and two services starting at once agree on one key. A key file that is a link, not a
// plain file, or not exactly `DATA_KEY_BYTES` long reads as no key: approvals then count as none, never as approved.

import { randomBytes } from 'node:crypto';
import { constants, lstat, mkdir, open, rm } from 'node:fs/promises';
import path from 'node:path';

import { DATA_KEY_BYTES } from '../../shared/limits.ts';
import { moveNoReplace } from '../paths.ts';
import { settingsFilePath, type SettingsEnv } from '../settings.ts';

export const DATA_KEY_FILE = 'data-key';
/** The key's mode on macOS and Linux: the user only. */
export const DATA_KEY_MODE = 0o600;

/** The key file of this computer's Design Chamber: beside settings.json (so `DC_SETTINGS_PATH` moves it too). */
export const dataKeyFilePath = (env: SettingsEnv = process.env, platform: NodeJS.Platform = process.platform, homeDir?: string): string =>
  path.join(path.dirname(settingsFilePath(env, platform, homeDir)), DATA_KEY_FILE);

const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;

/**
 * The key, or null when there is none (or it is not one: a link, a folder, a FIFO, the wrong size). Never throws for
 * a missing or damaged file; an unexpected disk error is thrown. A key readable by others is tightened to 0600.
 */
export const readDataKey = async (file: string): Promise<Buffer | null> => {
  // Windows has no O_NOFOLLOW: the lstat refuses a link there (and everywhere, before the open).
  const info = await lstat(file).catch((error: unknown) => {
    if (codeOf(error) === 'ENOENT' || codeOf(error) === 'ENOTDIR') return null;
    throw error;
  });
  if (info === null || !info.isFile() || info.size !== DATA_KEY_BYTES) return null;
  let handle;
  try {
    handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch (error) {
    // ELOOP: a link swapped in after the lstat; ENOENT: removed meanwhile.
    if (codeOf(error) === 'ELOOP' || codeOf(error) === 'ENOENT' || codeOf(error) === 'EMLINK') return null;
    throw error;
  }
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.size !== DATA_KEY_BYTES) return null;
    if (process.platform !== 'win32' && (opened.mode & 0o077) !== 0) await handle.chmod(DATA_KEY_MODE).catch(() => undefined);
    const key = Buffer.alloc(DATA_KEY_BYTES);
    let filled = 0;
    while (filled < key.length) {
      const { bytesRead } = await handle.read(key, filled, key.length - filled, filled);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    return filled === DATA_KEY_BYTES ? key : null;
  } finally {
    await handle.close();
  }
};

/** Thrown when there is no usable key and none could be made; the routes answer it as their own sentence. */
export class DataKeyError extends Error {}

/**
 * The key, made on first need. A damaged key file (wrong size, a link, a folder) is never replaced: approvals made
 * under it would silently change meaning, so the caller says the settings could not be saved.
 */
export const ensureDataKey = async (file: string): Promise<Buffer> => {
  const existing = await readDataKey(file);
  if (existing !== null) return existing;
  const present = await lstat(file).catch(() => null);
  // Made by another request since the read above.
  const made = present === null ? null : await readDataKey(file);
  if (made !== null) return made;
  if (present !== null) throw new DataKeyError("its key file isn't one Design Chamber made");
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = path.join(path.dirname(file), `.${DATA_KEY_FILE}.${randomBytes(6).toString('hex')}.tmp`);
  const handle = await open(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0), DATA_KEY_MODE);
  try {
    try {
      await handle.writeFile(randomBytes(DATA_KEY_BYTES));
      await handle.sync();
    } finally {
      await handle.close();
    }
    // Published whole and never over another file: a second service that made its key first wins, and both use it.
    const moved = await moveNoReplace(temp, file);
    if (moved === 'busy') throw new DataKeyError('its key file is in use');
  } finally {
    await rm(temp, { force: true }).catch(() => undefined);
  }
  const key = await readDataKey(file);
  if (key === null) throw new DataKeyError("its key file couldn't be read back");
  return key;
};
