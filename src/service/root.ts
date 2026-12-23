// Designs-root resolution and validation (docs/SPEC.md §9.2, §6.5; BRIEF "Storage").
//
// The default root is `<Documents>/Designs` — `~/Documents`, or on Linux the XDG Documents
// folder (user-dirs.ts: translated installs say `~/Dokumente`). A user-chosen root is validated here
// (absolute, not a filesystem root, not inside the extension package, creatable+writable) —
// changing it NEVER moves files; the old root joins `previousRoots` (settings.ts) and keeps
// its designs, which the UI shows as "N designs remain in <old root>".
// Simplified port of design-canvas `service/workspace-root.ts` (no OneDrive probe: the host
// env allowlist has no ONEDRIVE, SPEC F9).

import { lstat, mkdir, open, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ARTIFACT_JSON_FILE, ARTIFACT_TYPES, classifyFolder, type ArtifactTypeSpec, type FolderClass, type FolderFacts } from '../shared/artifact-types.ts';
import { DESIGN_JSON_FILE, ENTRY_FILE, normalizeServiceState } from '../shared/design-json.ts';
import { ARTIFACT_JSON_MAX_BYTES, SETTINGS_PATH_MAX } from '../shared/limits.ts';
import { ApiError } from './http.ts';
import { isInsideOrEqual, isSlug, realUserFolder, resolvePlainTarget, samePath } from './paths.ts';
import { userDir, type UserDirsHost } from './user-dirs.ts';

/** The platform facts the root rules need; everything defaults to this machine. */
export type RootHost = Omit<UserDirsHost, 'homeDir'>;

/** `<Documents>/Designs` (BRIEF default; no ONEDRIVE probe — F9). */
export const defaultDesignsRoot = (homeDir: string = os.homedir(), host: RootHost = {}): string =>
  path.join(userDir('DOCUMENTS', { ...host, homeDir }), 'Designs');

/** A full folder path in this platform's shape, for messages ("for example …"). */
export const exampleDesignsFolder = (platform: NodeJS.Platform = process.platform): string => {
  if (platform === 'win32') return 'C:\\Users\\you\\Designs';
  if (platform === 'darwin') return '/Users/you/Designs';
  return '/home/you/Designs';
};

export const isDirectory = async (target: string): Promise<boolean> => {
  try {
    return (await stat(target)).isDirectory();
  } catch {
    return false;
  }
};

const isFile = async (target: string): Promise<boolean> => {
  try {
    return (await stat(target)).isFile();
  } catch {
    return false;
  }
};

/**
 * A folder is a design (§6.1) when it holds design.json, the service's `.chamber/state.json`,
 * a page `index.html` or a `screens/` folder. Anything else under the root is the
 * user's own folder: never listed, reconciled, snapshotted or written into.
 */
export const isDesignFolder = async (dir: string): Promise<boolean> =>
  (await isFile(path.join(dir, DESIGN_JSON_FILE))) ||
  (await isFile(path.join(dir, '.chamber', 'state.json'))) ||
  (await isFile(path.join(dir, ENTRY_FILE))) ||
  (await isDirectory(path.join(dir, 'screens')));

// ---- bounded reads and the folder class (Phase 4, library and canvas §A.1) ----

export type PlainRead = { kind: 'ok'; text: string } | { kind: 'absent' } | { kind: 'refused' };

/**
 * A regular file's text inside `base`: `absent` when it isn't there, `refused` when it is a link
 * (anywhere on the way), not a file, over `maxBytes` or unreadable. Never follows a link out.
 */
export const readPlainBounded = async (base: string, segments: readonly string[], maxBytes: number): Promise<PlainRead> => {
  let file: string;
  try {
    file = await resolvePlainTarget(base, segments);
  } catch (error) {
    // Not there (an absent leaf or folder on the way); anything else (a link, a folder, a step out) is refused.
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'ENOENT' || code === 'ENOTDIR' ? { kind: 'absent' } : { kind: 'refused' };
  }
  try {
    const handle = await open(file, 'r');
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size > maxBytes) return { kind: 'refused' };
      const buffer = Buffer.alloc(maxBytes + 1);
      let filled = 0;
      while (filled < buffer.length) {
        const { bytesRead } = await handle.read(buffer, filled, buffer.length - filled, filled);
        if (bytesRead === 0) break;
        filled += bytesRead;
      }
      // It grew between the stat and the read: the cap still holds.
      if (filled > maxBytes) return { kind: 'refused' };
      return { kind: 'ok', text: buffer.subarray(0, filled).toString('utf8') };
    } finally {
      await handle.close();
    }
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? { kind: 'absent' } : { kind: 'refused' };
  }
};

/**
 * One of the service's own files beside settings.json (view.json), read like `readPlainBounded` with its folder as the
 * base. The way to that folder is the user's own layout and may pass a link (Fedora Silverblue's /home is a link to
 * /var/home; Windows' TEMP can be an 8.3 short name), so the folder is resolved first; the file itself being a link,
 * a folder or over `maxBytes` is still refused, and a folder that isn't there reads as `absent`.
 */
export const readOwnFileBounded = async (file: string, maxBytes: number): Promise<PlainRead> => {
  let folder: string;
  try {
    folder = await realpath(path.dirname(file));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'ENOENT' || code === 'ENOTDIR' ? { kind: 'absent' } : { kind: 'refused' };
  }
  return readPlainBounded(folder, [path.basename(file)], maxBytes);
};

/** JSON text read with `readPlainBounded`, BOM allowed; `undefined` when absent, refused or not JSON. */
export const plainJsonOf = (read: PlainRead): unknown => {
  if (read.kind !== 'ok') return undefined;
  try {
    return JSON.parse(read.text.charCodeAt(0) === 0xfeff ? read.text.slice(1) : read.text) as unknown;
  } catch {
    return undefined;
  }
};

/** design.json and state.json carry up to 500 comments of 2 000 characters with anchors: a few MB at most. */
export const DESIGN_FILE_READ_MAX_BYTES = 4 * 1024 * 1024;

/**
 * What `classifyFolder` needs from a slug folder, read without following a link and with byte caps.
 * design.json and state.json are read only when the folder has a design marker and only as far as
 * the hardening row needs them: a usable state.json settles it as a design without design.json.
 */
export const folderFactsOf = async (folder: string): Promise<FolderFacts> => {
  // The designs folder may be reached through a link; the slug folder in it may not be one, so its own name is kept.
  const dir = path.join(await realUserFolder(path.dirname(folder)), path.basename(folder));
  const designMarker = await isDesignFolder(dir);
  const artifact = await readPlainBounded(dir, [ARTIFACT_JSON_FILE], ARTIFACT_JSON_MAX_BYTES);
  // A link, a folder or an oversized artifact.json can't be read: the unreadable card (never followed).
  const artifactJson: FolderFacts['artifactJson'] = artifact.kind === 'absent' ? null : artifact.kind === 'ok' ? { text: artifact.text } : { tooLarge: true };
  if (!designMarker) return { designMarker, validState: false, artifactJson };
  const state = plainJsonOf(await readPlainBounded(dir, ['.chamber', 'state.json'], DESIGN_FILE_READ_MAX_BYTES));
  const validState = state !== undefined && normalizeServiceState(state) !== null;
  if (validState) return { designMarker, validState, artifactJson };
  const designJson = plainJsonOf(await readPlainBounded(dir, [DESIGN_JSON_FILE], DESIGN_FILE_READ_MAX_BYTES));
  return { designMarker, validState, artifactJson, ...(designJson !== undefined ? { designJson } : {}) };
};

/** The class of the folder at `dir` (§A.1). `types` is this build's registry; a test passes a copy with a type flipped to shipped. */
export const classifyDir = async (dir: string, slug: string, types: readonly Readonly<ArtifactTypeSpec>[] = ARTIFACT_TYPES): Promise<FolderClass> =>
  classifyFolder(await folderFactsOf(dir), slug, types);

/** A real folder at `dir`, not a link to one (a slug that is a link is never an item). */
export const isRealFolder = async (dir: string): Promise<boolean> => {
  const info = await lstat(dir).catch(() => null);
  return info !== null && info.isDirectory() && !info.isSymbolicLink();
};

/**
 * A cache of folder classes keyed by a stat fingerprint of the files that decide it, so a route that
 * checks the class of a design on every request does not read state.json each time.
 */
export const createFolderClassifier = (types: readonly Readonly<ArtifactTypeSpec>[] = ARTIFACT_TYPES): ((dir: string, slug: string) => Promise<FolderClass>) => {
  const cache = new Map<string, { key: string; value: FolderClass }>();
  const keyOf = async (dir: string): Promise<string> => {
    const parts: string[] = [];
    for (const rel of [DESIGN_JSON_FILE, '.chamber/state.json', ENTRY_FILE, 'screens', ARTIFACT_JSON_FILE]) {
      const info = await lstat(path.join(dir, ...rel.split('/'))).catch(() => null);
      parts.push(info === null ? '-' : `${info.mtimeMs}:${info.size}:${info.isFile() ? 'f' : info.isDirectory() ? 'd' : 'o'}`);
    }
    return parts.join('|');
  };
  return async (dir, slug) => {
    const key = await keyOf(dir);
    const cached = cache.get(dir);
    if (cached !== undefined && cached.key === key) return cached.value;
    const value = await classifyDir(dir, slug, types);
    // A bounded cache: the root holds a few thousand folders at most; past that, start again.
    if (cache.size >= 5000) cache.clear();
    cache.set(dir, { key, value });
    return value;
  };
};

/** How many design folders a root holds; 0 when unreadable/missing. */
export const countDesigns = async (root: string): Promise<number> => {
  try {
    const entries = await readdir(root, { withFileTypes: true });
    let count = 0;
    for (const entry of entries) {
      if (entry.isDirectory() && isSlug(entry.name) && (await isDesignFolder(path.join(root, entry.name)))) count += 1;
    }
    return count;
  } catch {
    return 0;
  }
};

/** Where exports go: the setting, else the user's Downloads when it exists, else `<root>/.exports` (§4.3). */
export const resolveDownloadsDir = async (root: string, setting: string | undefined, homeDir: string = os.homedir(), host: RootHost = {}): Promise<string> => {
  if (typeof setting === 'string' && setting.trim() !== '') return setting;
  const downloads = userDir('DOWNLOAD', { ...host, homeDir });
  return (await isDirectory(downloads)) ? downloads : path.join(root, '.exports');
};

const expandHome = (raw: string, homeDir: string): string => {
  if (raw === '~') return homeDir;
  if (raw.startsWith('~/') || raw.startsWith('~\\')) return path.join(homeDir, raw.slice(2));
  return raw;
};

/** The home folders macOS privacy (TCC) guards per app, by their System Settings name. */
const DARWIN_PROTECTED = ['Documents', 'Downloads', 'Desktop'] as const;

/**
 * The protected home folder `folder` lies in on darwin (`Documents`…), else null: an EPERM
 * there usually means OpenChamber was not allowed into it, not that the user lacks rights.
 */
export const darwinProtectedFolder = (folder: string, homeDir: string): string | null => {
  for (const name of DARWIN_PROTECTED) {
    if (isInsideOrEqual(path.posix.join(homeDir, name), folder, path.posix, 'darwin')) return name;
  }
  return null;
};

export type FolderErrorHost = { platform?: NodeJS.Platform; homeDir?: string };

/**
 * Why a folder cannot be created or written, as a sentence (KI-5): the Node error code picks it;
 * the raw message (with Node syntax and the probe file name) is never shown. On macOS a denied
 * Documents/Downloads/Desktop says where to grant OpenChamber access.
 */
export const folderErrorSentence = (error: unknown, folder: string, host: FolderErrorHost = {}): string => {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  switch (code) {
    case 'ENOENT':
      return `${folder} cannot be created: that drive or one of its parent folders does not exist.`;
    case 'EACCES':
    case 'EPERM': {
      const protectedName = (host.platform ?? process.platform) === 'darwin' ? darwinProtectedFolder(folder, host.homeDir ?? os.homedir()) : null;
      if (protectedName !== null) {
        return `macOS has not let OpenChamber use your ${protectedName} folder, so Design Chamber cannot open ${folder}. In System Settings → Privacy & Security → Files and Folders, turn on "${protectedName} Folder" for OpenChamber, then try again.`;
      }
      return `Design Chamber is not allowed to write to ${folder}. Pick a folder you own, for example in Documents.`;
    }
    case 'ENOTDIR':
    case 'EEXIST':
      return `Part of ${folder} is a file, not a folder. Pick another path.`;
    case 'EROFS':
      return `${folder} is on a read-only drive. Pick a folder on a drive you can write to.`;
    case 'ENOSPC':
    case 'EDQUOT':
      return `The drive holding ${folder} is full. Free some space or pick another drive.`;
    case 'EBUSY':
    case 'ETXTBSY':
      return `${folder} is in use by another program. Close it and try again.`;
    case 'ENAMETOOLONG':
      return 'That folder path is too long.';
    case 'EINVAL':
      return `${folder} is not a valid folder path.`;
    case 'ENODEV':
    case 'ENXIO':
    case 'EIO':
      return `The drive holding ${folder} cannot be reached. Check that it is connected and try again.`;
    default:
      return `Design Chamber cannot create or write to ${folder}. Pick another folder.`;
  }
};

/** The designs folder, made when it is not there yet: a new user's first action may come before any design. */
export const makeRoot = async (root: string): Promise<void> => {
  try {
    await mkdir(root, { recursive: true });
  } catch (error) {
    throw new ApiError('bad-path', folderErrorSentence(error, root));
  }
};

export type RootValidation = { ok: true; root: string } | { ok: false; message: string };

export type ValidateRootOptions = {
  /** The extension package folder — a root inside it is refused (§7 PUT /settings). */
  packageRoot: string;
  homeDir?: string;
  /** Platform, env and file seams for the Documents folder and the message shapes. */
  host?: RootHost;
};

/**
 * Validate a user-chosen designs root. Order: invalid character (NUL or another control
 * character) → not absolute (after `~` expansion; a win32 drive-relative `C:foo` is not
 * absolute) → filesystem root → inside the extension package → not creatable/writable
 * (mkdir -p, then a write+delete probe).
 */
export const validateRootCandidate = async (raw: unknown, options: ValidateRootOptions): Promise<RootValidation> => {
  const homeDir = options.homeDir ?? os.homedir();
  const host = options.host ?? {};
  const platform = host.platform ?? process.platform;
  if (typeof raw !== 'string') return { ok: false, message: 'The designs folder must be a path.' };
  const value = raw.trim();
  // NUL and every other control character: a newline in the root would reach the agent guide and skill text.
  if (/[\u0000-\u001f\u007f]/.test(value)) return { ok: false, message: 'The folder path contains an invalid character.' };
  if (value.length > SETTINGS_PATH_MAX) return { ok: false, message: 'That folder path is too long.' };
  const expanded = expandHome(value, homeDir);
  if (expanded === '' || !path.isAbsolute(expanded)) {
    return { ok: false, message: `Choose a full folder path (for example ${exampleDesignsFolder(platform)}).` };
  }
  const abs = path.resolve(expanded);
  if (path.parse(abs).root === abs) {
    return { ok: false, message: 'A drive or filesystem root cannot hold your designs. Pick a folder inside it.' };
  }
  // Every folder under the root is scanned and may become a design: the user's home (or a
  // folder holding it) and Documents itself (English or the XDG one) hold their own files.
  const documents = userDir('DOCUMENTS', { ...host, homeDir });
  if (isInsideOrEqual(abs, homeDir) || samePath(abs, path.join(homeDir, 'Documents')) || samePath(abs, documents)) {
    const example = platform === 'win32' ? 'Documents\\Designs' : 'Documents/Designs';
    return { ok: false, message: `That folder holds your own files, so it cannot be your designs folder. Pick or create a folder just for designs, for example ${example}.` };
  }
  if (isInsideOrEqual(options.packageRoot, abs)) {
    return { ok: false, message: 'That folder is inside the Design Chamber extension itself. Pick a folder somewhere else.' };
  }
  try {
    await mkdir(abs, { recursive: true });
    const probe = path.join(abs, `.dc-write-probe-${process.pid}-${Math.random().toString(36).slice(2)}`);
    await writeFile(probe, '', 'utf8');
    await rm(probe, { force: true });
  } catch (error) {
    return { ok: false, message: folderErrorSentence(error, abs, { platform, homeDir }) };
  }
  return { ok: true, root: abs };
};

/** Case-insensitive on win32 and darwin, exact elsewhere — for comparing roots across settings reads. */
export const sameRoot = samePath;
