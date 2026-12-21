// Sources read for Find and Show links (Phase 4 WP-C6 UI): many screens at once, each kept until its file changes. A read is keyed by the
// file's stamp in the design's own answer (`files.screens[id]`: size and time), so a file the agent or an edit wrote is read again and a
// quiet one never is; a wall of 120 screens is read once, a few at a time. Read only: nothing here writes.

import type { DesignDetailResponse } from '../../shared/api.ts';
import { store } from '../guest.ts';
import { describeError } from '../model/layers-model.ts';

/** Sources read at once. */
export const READ_CONCURRENCY = 6;

/** The answer for a screen whose file the agent has not written yet: not a failure, there is just nothing to read. */
export const NOT_WRITTEN = 'Not written yet.';

export type SourceRead = { ok: true; sha: string; text: string } | { ok: false; error: string };

export type SourceReads = {
  /** One screen (a page's entry is `null`). Never rejects: a failure is an answer with its sentence. */
  read: (screen: string | null) => Promise<SourceRead>;
  /** Many screens, in order, a few at a time. `stale` says the caller no longer wants the answer: the rest are not started. */
  readAll: (screens: readonly (string | null)[], stale?: () => boolean) => Promise<SourceRead[]>;
  clear: () => void;
};

const stampOf = (status: { exists: boolean; size: number; mtime: string | null } | undefined): string | null => (status === undefined || !status.exists ? null : `${status.size}:${status.mtime ?? ''}`);

export const createSourceReads = (slug: string, detail: () => DesignDetailResponse): SourceReads => {
  const kept = new Map<string, { stamp: string; sha: string; text: string }>();
  /** Bumped by `clear`: a read that began before it must not put its (older) text back in the cache when it ends. */
  let generation = 0;

  const read = async (screen: string | null): Promise<SourceRead> => {
    const files = detail().files;
    const stamp = stampOf(screen === null ? files.entry : files.screens[screen]);
    if (stamp === null) return { ok: false, error: NOT_WRITTEN };
    const key = screen ?? '';
    const have = kept.get(key);
    if (have !== undefined && have.stamp === stamp) return { ok: true, sha: have.sha, text: have.text };
    const began = generation;
    try {
      const source = await store.loadSource(slug, screen);
      if (began === generation) kept.set(key, { stamp, sha: source.sha256, text: source.text });
      return { ok: true, sha: source.sha256, text: source.text };
    } catch (error) {
      return { ok: false, error: describeError(error).message };
    }
  };

  return {
    read,
    readAll: async (screens, stale = () => false) => {
      const out: SourceRead[] = new Array<SourceRead>(screens.length);
      let next = 0;
      const worker = async (): Promise<void> => {
        for (;;) {
          const at = next;
          next += 1;
          if (at >= screens.length || stale()) return;
          out[at] = await read(screens[at] ?? null);
        }
      };
      await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, screens.length) }, worker));
      return out;
    },
    clear: () => {
      generation += 1;
      kept.clear();
    },
  };
};
