// The Board ZIP (documentation/specs/phase-4-whiteboard-technical.md AD-22): one folder, `<slug>/`, that is the same
// board when it is unzipped into the designs folder. It holds `artifact.json` and `board.json` byte for byte, every
// picture and video the board names, each embed's own folder, and a still of each data part (`parts/`), because the data
// page itself is not in it. Never in it: `.chamber/` (the service's state, where
// the comments and the linked chat are), `.versions/`, files the board does not use, a link, or a file that is also
// somewhere outside the board (`files.ts` reads every byte). There is no import in this build, so nothing here reads a ZIP.

import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';

import { isBoardMediaRel } from '../../../shared/board/media-rel.ts';
import type { BoardFile } from '../../../shared/board/schema.ts';
import { ARTIFACT_JSON_MAX_BYTES, BOARD_FILE, BOARD_ZIP_ENTRIES_MAX, BOARD_ZIP_IMPORT_BYTES_MAX } from '../../../shared/limits.ts';
import { ApiError } from '../../http.ts';
import type { ZipSource } from '../../zip.ts';
import { ARTIFACT_FILE, type BoardFiles } from './files.ts';

const MB = 1024 * 1024;
export const BOARD_ZIP_TOO_BIG = `This board's files are over ${BOARD_ZIP_IMPORT_BYTES_MAX / MB} MB together, the most a Board ZIP holds. Clean up its media or make its videos smaller first.`;
export const BOARD_ZIP_TOO_MANY = `This board uses more than ${BOARD_ZIP_ENTRIES_MAX.toLocaleString('en-US')} files, the most a Board ZIP holds.`;
export const BOARD_FILE_LINK = "This board's own files are links, or are shared with something outside its folder, so Design Chamber didn't put them in a ZIP.";
export const BOARD_FILE_GONE = "This board's files can't be read, so there is nothing to put in a ZIP.";

/** Folders looked into under one embed. */
const EMBED_DEPTH_MAX = 4;

const namedRels = (board: BoardFile): { rels: Set<string>; embeds: Set<string>; badNames: number } => {
  const rels = new Set<string>();
  const embeds = new Set<string>();
  const bad = new Set<string>();
  const add = (rel: unknown): void => {
    if (isBoardMediaRel(rel, { allowEmbeds: true })) rels.add(rel);
    else if (typeof rel === 'string' && rel !== '') bad.add(rel);
  };
  for (const page of board.pages) {
    for (const item of page.items) {
      const { src, snapshot } = item as { src?: unknown; snapshot?: unknown };
      if (item.type === 'image' || item.type === 'video') add(src);
      if (item.type !== 'embed') continue;
      if (snapshot !== undefined) add(snapshot);
      add(src);
      if (isBoardMediaRel(src, { allowEmbeds: true }) && src.startsWith('embeds/')) embeds.add(src.split('/').slice(0, 2).join('/'));
    }
  }
  return { rels, embeds, badNames: bad.size };
};

/** The files in one embed's folder; folders that are links are not entered. */
const embedRels = async (dir: string, embed: string): Promise<string[]> => {
  const out: string[] = [];
  const walk = async (rel: string, depth: number): Promise<void> => {
    const info = await lstat(path.join(dir, ...rel.split('/'))).catch(() => null);
    if (info === null || !info.isDirectory() || depth > EMBED_DEPTH_MAX) return;
    for (const entry of await readdir(path.join(dir, ...rel.split('/')), { withFileTypes: true }).catch(() => [])) {
      if (out.length > BOARD_ZIP_ENTRIES_MAX) return;
      const child = `${rel}/${entry.name}`;
      if (!isBoardMediaRel(child, { allowEmbeds: true })) continue;
      if (entry.isDirectory()) await walk(child, depth + 1);
      else if (entry.isFile()) out.push(child);
    }
  };
  // `embeds` itself must be a real folder too: a name under a linked one is not the board's.
  const top = await lstat(path.join(dir, 'embeds')).catch(() => null);
  if (top?.isDirectory() === true) await walk(embed, 0);
  return out;
};

export type BoardZipResult = { sources: ZipSource[]; missing: () => number };

/**
 * The entries of the ZIP, read one at a time as it is written. `onRead` runs before each file (progress, and the stop
 * when the job is cancelled). `missing()` is how many files the board names that are not in the ZIP, once it is written.
 */
export const boardZipSources = async (input: { slug: string; dir: string; files: BoardFiles; board: BoardFile; boardBytes: Buffer; /** Pictures of the data parts, by their place in the ZIP (`parts/<data page>/<part>.svg`). */ stills?: ReadonlyMap<string, Buffer>; onRead: (done: number, total: number) => void }): Promise<BoardZipResult> => {
  const { slug, dir, files } = input;
  const named = namedRels(input.board);
  const rels = new Set(named.rels);
  for (const embed of named.embeds) for (const rel of await embedRels(dir, embed)) rels.add(rel);
  const stills = [...(input.stills ?? [])];
  if (rels.size + stills.length + 2 > BOARD_ZIP_ENTRIES_MAX) throw new ApiError('too-large', BOARD_ZIP_TOO_MANY);
  const artifact = await files.read(ARTIFACT_FILE, ARTIFACT_JSON_MAX_BYTES);
  if (artifact.kind !== 'ok') throw new ApiError('invalid', artifact.kind === 'link' ? BOARD_FILE_LINK : BOARD_FILE_GONE);
  let held = artifact.bytes.length + input.boardBytes.length + stills.reduce((sum, [, bytes]) => sum + bytes.length, 0);
  let missing = named.badNames;
  const sorted = [...rels].sort();
  const entry = (rel: string, read: () => Promise<Buffer | null>): ZipSource => ({ name: `${slug}/${rel}`, label: rel, read });
  const sources = [
    entry(ARTIFACT_FILE, async () => artifact.bytes),
    // The bytes the file list was made from, so the ZIP always agrees with itself.
    entry(BOARD_FILE, async () => input.boardBytes),
    ...stills.map(([rel, bytes]) => entry(rel, async () => bytes)),
    ...sorted.map((rel, index) =>
      entry(rel, async () => {
        input.onRead(index, sorted.length);
        const read = await files.read(rel, Math.max(0, BOARD_ZIP_IMPORT_BYTES_MAX - held));
        if (read.kind === 'too-large') throw new ApiError('too-large', BOARD_ZIP_TOO_BIG);
        if (read.kind !== 'ok') {
          missing += 1;
          return null;
        }
        held += read.bytes.length;
        return read.bytes;
      }),
    ),
  ];
  return { sources, missing: () => missing };
};
