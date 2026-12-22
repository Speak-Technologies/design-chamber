// A data page's version on show (documentation/specs/phase-4-data-technical.md AD-D17): the files the version holds,
// answered in the shapes the live page's readers give (`files.ts`), so `page.ts` reads either the same way. Read only,
// and only out of the version's own store: a stored copy whose bytes are no longer the ones its name says is unreadable.
// Rows of live sources are not in a version (`.chamber/` is never versioned), so those are today's.

import type { VersionEntry } from '../../shared/types.ts';
import type { FileSource } from '../bundle.ts';
import { foldsCase } from '../paths.ts';
import { FILE_CHUNK_BYTES, sha256Hex, type PlainBytes } from './files.ts';

export type VersionFiles = {
  id: string;
  read(segments: readonly string[], maxBytes: number): Promise<PlainBytes>;
  /** A source file, not read yet. `sha` is its content, so its table can be kept by it. */
  file(segments: readonly string[], maxBytes: number): Promise<{ kind: 'ok'; sha: string; size: number; mtimeMs: number; open: () => AsyncIterable<Uint8Array> } | { kind: 'missing' } | { kind: 'unreadable' }>;
};

export const versionFilesOf = (tree: { entry: VersionEntry; source: FileSource }): VersionFiles => {
  const { entry, source } = tree;
  // When a file was written isn't kept: the version's own time is when it held these bytes.
  const mtimeMs = Date.parse(entry.created);
  const names = Object.keys(entry.files);
  const relOf = (segments: readonly string[]): string | undefined => {
    const rel = segments.join('/');
    // A disk that ignores letter case finds the file under any spelling, as the live page does.
    return names.includes(rel) || !foldsCase() ? names.find((name) => name === rel) : names.find((name) => name.toLowerCase() === rel.toLowerCase());
  };

  const file: VersionFiles['file'] = async (segments, maxBytes) => {
    const rel = relOf(segments);
    const sha = rel === undefined ? undefined : entry.files[rel];
    if (rel === undefined || sha === undefined) return { kind: 'missing' };
    const info = await source.stat?.(rel).catch(() => null);
    if (info === null || info === undefined || info.size > maxBytes) return { kind: 'unreadable' };
    const open = async function* (): AsyncGenerator<Uint8Array> {
      const read = await source.read(rel);
      if (read === null || sha256Hex(read.bytes) !== sha) throw new Error("the version's copy is damaged");
      for (let at = 0; at < read.bytes.length; at += FILE_CHUNK_BYTES) yield read.bytes.subarray(at, at + FILE_CHUNK_BYTES);
    };
    return { kind: 'ok', sha, size: info.size, mtimeMs, open };
  };

  return {
    id: entry.id,
    file,
    async read(segments, maxBytes) {
      const found = await file(segments, maxBytes);
      if (found.kind !== 'ok') return found;
      try {
        const chunks: Uint8Array[] = [];
        for await (const chunk of found.open()) chunks.push(chunk);
        const bytes = Buffer.concat(chunks);
        return { kind: 'ok', bytes, sha: found.sha, size: bytes.length, mtimeMs };
      } catch {
        return { kind: 'unreadable' };
      }
    },
  };
};
