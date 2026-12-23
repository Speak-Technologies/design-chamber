// The whiteboard content check on files (documentation/specs/phase-4-whiteboard-technical.md AD-12 "Content checks").
// The rules are pure and shared with the guest (src/shared/board/media-sniff.ts); this file gives them a file to read:
// opened without following a link, read by offset in bounded pieces, never whole unless the type needs it (a GIF, an
// SVG: both under their caps). Also the streaming sha256 every media path uses (never a whole-file read).

import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';

import { sniffMedia, type MediaByteSource, type MediaSniff } from '../../../shared/board/media-sniff.ts';

export * from '../../../shared/board/media-sniff.ts';

/** A byte source over an open handle, its size taken from the same handle. */
export const handleSource = (handle: FileHandle, size: number): MediaByteSource => ({
  size,
  read: async (offset, length) => {
    const want = Math.max(0, Math.min(length, size - offset));
    const buffer = Buffer.alloc(want);
    let filled = 0;
    while (filled < want) {
      const { bytesRead } = await handle.read(buffer, filled, want - filled, offset + filled);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    return buffer.subarray(0, filled);
  },
});

/** Opens a file for reading without following a final link (O_NOFOLLOW where the platform has it). */
export const openNoFollow = (file: string): Promise<FileHandle> => open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));

/** What the file at `file` is (it must be a plain file: callers resolve it with `resolvePlainTarget` first). */
export const sniffFile = async (file: string, name: string): Promise<MediaSniff & { size: number }> => {
  const handle = await openNoFollow(file);
  try {
    const info = await handle.stat();
    if (!info.isFile()) return { ok: false, reason: `${name} isn't a file.`, size: 0 };
    return { ...(await sniffMedia(handleSource(handle, info.size), name)), size: info.size };
  } finally {
    await handle.close();
  }
};

/** The sha256 of a file, streamed (a 100 MB video is never held in memory). */
export const sha256OfFile = async (file: string): Promise<string> => {
  const handle = await openNoFollow(file);
  try {
    const hash = createHash('sha256');
    for await (const chunk of handle.createReadStream({ autoClose: false })) hash.update(chunk as Buffer);
    return hash.digest('hex');
  } finally {
    await handle.close();
  }
};
