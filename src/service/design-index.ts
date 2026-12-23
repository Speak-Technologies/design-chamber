// The design index (documentation/specs/phase-1-5-sdk-2-7.md §3.1): the store's design list kept
// in memory and refreshed from the change hub, so the routes the host calls on its own clock
// (mentions within 2 s, session events, Work Status) answer without walking the designs root.
//
// One `store.list()` at creation; afterwards one refresh `refreshMs` after the first content
// event, with every event in that window folded in. Never two lists in flight: an event during a
// list marks the index dirty and one more refresh follows. A list that fails keeps the last good
// one and logs; the next event tries again.
//
// `onRefresh` says when a list has landed, for readers that follow the change hub too (sidebar
// marks): a list slower than their own debounce would otherwise leave them on the old one.

import { DESIGN_INDEX_REFRESH_MS } from '../shared/limits.ts';
import type { ChangeEvent, ChangeKind, DesignSummary } from '../shared/types.ts';
import type { ChangeHub, DesignIndex, DesignStore, Logger } from './context.ts';
import type { HandoffSessions } from './handoff/record.ts';

/** Kinds that can change a summary the index serves; thumbnails, versions, checks, open requests and activity do not. */
const REFRESH_KINDS: ReadonlySet<ChangeKind> = new Set<ChangeKind>(['added', 'removed', 'design', 'comments', 'files', 'root']);

export type DesignIndexDeps = {
  store: Pick<DesignStore, 'list'>;
  hub: Pick<ChangeHub, 'subscribe'>;
  log: Logger;
  /**
   * Phase 3 B16-3: each design's handoff chat (`.chamber/handoff.json`), joined onto the summaries as
   * `handoffSessionId`. Absent: every summary says null.
   */
  handoffSessions?: Pick<HandoffSessions, 'load' | 'get' | 'subscribe'>;
  /** Test seam; defaults to `DESIGN_INDEX_REFRESH_MS`. */
  refreshMs?: number;
  /**
   * Phase 4 §A.4 Versions: items of a new type that take turn snapshots (`versions: 'turn+manual'`), with their
   * chat. Listed with the designs, so a turn of their chat is snapshotted. Absent or failing: none.
   */
  turnItems?: () => Promise<readonly { slug: string; sessionId: string | null }[]>;
};

export type RefreshingDesignIndex = DesignIndex & {
  /** Called after every list that succeeds, with `all()` already the new one. Returns the unsubscribe. */
  onRefresh(listener: () => void): () => void;
};

const timeOf = (iso: string): number => {
  const at = Date.parse(iso);
  return Number.isNaN(at) ? 0 : at;
};

/** Newest `updated` first; the slug breaks ties so the order is stable. */
const newestFirst = (designs: readonly DesignSummary[]): DesignSummary[] =>
  [...designs].sort((a, b) => timeOf(b.updated) - timeOf(a.updated) || a.slug.localeCompare(b.slug));

export const createDesignIndex = ({ store, hub, log, handoffSessions, refreshMs = DESIGN_INDEX_REFRESH_MS, turnItems }: DesignIndexDeps): RefreshingDesignIndex => {
  let listed: readonly DesignSummary[] = [];
  let items: readonly { slug: string; sessionId: string | null }[] = [];
  let designs: readonly DesignSummary[] = [];
  let bySlug = new Map<string, DesignSummary>();
  let loaded = false;
  let disposed = false;
  let inFlight: Promise<void> | null = null;
  let dirty = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const readyWaiters = new Set<() => void>();
  const refreshListeners = new Set<() => void>();

  const schedule = (): void => {
    if (disposed || timer !== null) return;
    timer = setTimeout(() => {
      timer = null;
      refresh();
    }, refreshMs);
  };

  /** The last list with each design's handoff chat joined on (B16-3). */
  const join = (): void => {
    designs = listed.map((design) => ({ ...design, handoffSessionId: handoffSessions?.get(design.slug) ?? null }));
    bySlug = new Map(designs.map((design) => [design.slug, design]));
  };

  const refresh = (): void => {
    if (disposed) return;
    if (inFlight !== null) {
      dirty = true;
      return;
    }
    let listing: Promise<DesignSummary[]>;
    try {
      listing = store.list();
    } catch (error) {
      // A store that throws synchronously is a failed list, not a crash.
      listing = Promise.reject(error);
    }
    inFlight = listing
      .then(async (list) => {
        // Never fails: an unreadable record reads as no handoff.
        await handoffSessions?.load(list.map((design) => design.slug));
        // New-type items are a hint for turn snapshots: a failed list of them keeps the designs.
        // `Promise.resolve().then` turns a synchronous throw into the same caught rejection.
        items = turnItems === undefined ? [] : await Promise.resolve().then(turnItems).catch((error: unknown) => {
          log.warn('design-index.items-failed', { error: error instanceof Error ? error.message : String(error) });
          return items;
        });
        return list;
      })
      .then(
        (list) => {
          listed = newestFirst(list);
          join();
          if (!loaded) {
            loaded = true;
            for (const wake of [...readyWaiters]) wake();
          }
          for (const listener of [...refreshListeners]) {
            try {
              listener();
            } catch (error) {
              log.warn('design-index.listener-failed', { error: error instanceof Error ? error.name : 'unknown' });
            }
          }
        },
        (error: unknown) => {
          log.warn('design-index.refresh-failed', { loaded, error: error instanceof Error ? error.message : String(error) });
        },
      )
      .finally(() => {
        inFlight = null;
        if (dirty) {
          dirty = false;
          schedule();
        }
      });
  };

  const unsubscribe = hub.subscribe((event: ChangeEvent) => {
    if (REFRESH_KINDS.has(event.kind)) schedule();
  });
  // A handoff the service just recorded shows at once, without waiting for a list.
  const unsubscribeHandoff = handoffSessions?.subscribe(() => {
    if (!loaded || disposed) return;
    join();
    for (const listener of [...refreshListeners]) {
      try {
        listener();
      } catch (error) {
        log.warn('design-index.listener-failed', { error: error instanceof Error ? error.name : 'unknown' });
      }
    }
  });
  refresh();

  return {
    all: () => designs,
    get: (slug) => bySlug.get(slug) ?? null,
    bySession: (sessionId) => [
      ...designs.filter((design) => design.sessionId === sessionId).map((design) => design.slug),
      ...items.filter((item) => item.sessionId === sessionId).map((item) => item.slug),
    ],
    ready: (timeoutMs) => {
      if (loaded) return Promise.resolve(true);
      return new Promise<boolean>((resolve) => {
        const wake = (): void => {
          clearTimeout(timeout);
          readyWaiters.delete(wake);
          resolve(true);
        };
        const timeout = setTimeout(() => {
          readyWaiters.delete(wake);
          resolve(false);
        }, Math.max(0, timeoutMs));
        readyWaiters.add(wake);
      });
    },
    onRefresh: (listener) => {
      refreshListeners.add(listener);
      return () => void refreshListeners.delete(listener);
    },
    dispose: async () => {
      disposed = true;
      unsubscribe();
      unsubscribeHandoff?.();
      if (timer !== null) clearTimeout(timer);
      timer = null;
      await inFlight;
    },
  };
};

// ---- embedded data parts (documentation/specs/phase-4-data-technical.md AD-D18) ----

/** Documents (a design and one of its files) the embed map remembers; the oldest note goes first past it. */
export const EMBED_MAP_DOCS_MAX = 4_000;

/**
 * The reverse map data slug → the designs (and their files) that embed its parts, noted each time a document is
 * bundled. Only for the change relay: a design never bundled since the service started has no frame showing it, and
 * the render cache key catches any change for the next one.
 */
export type EmbedMap = {
  /** What `file` of `design` embeds now; an empty list forgets the document. */
  note(design: string, file: string, dataSlugs: readonly string[]): void;
  /** Every document of `design` (removed, or the folder changed type). */
  forget(design: string): void;
  /** The designs that embed parts of `dataSlug`, each with the files that do. */
  embedders(dataSlug: string): { slug: string; files: string[] }[];
  clear(): void;
};

export const createEmbedMap = (max: number = EMBED_MAP_DOCS_MAX): EmbedMap => {
  /** `design \0 file` → data slugs; insertion order is the age of the note. */
  const docs = new Map<string, { design: string; file: string; slugs: ReadonlySet<string> }>();
  const keyOf = (design: string, file: string): string => `${design}\u0000${file}`;
  return {
    note(design, file, dataSlugs) {
      const key = keyOf(design, file);
      docs.delete(key);
      if (dataSlugs.length === 0) return;
      docs.set(key, { design, file, slugs: new Set(dataSlugs) });
      for (const oldest of docs.keys()) {
        if (docs.size <= max) break;
        docs.delete(oldest);
      }
    },
    forget(design) {
      for (const [key, doc] of docs) if (doc.design === design) docs.delete(key);
    },
    embedders(dataSlug) {
      const out = new Map<string, string[]>();
      for (const doc of docs.values()) {
        if (!doc.slugs.has(dataSlug)) continue;
        const files = out.get(doc.design) ?? [];
        files.push(doc.file);
        out.set(doc.design, files);
      }
      return [...out].map(([slug, files]) => ({ slug, files }));
    },
    clear: () => docs.clear(),
  };
};

/** Change kinds on a data page that can change a part's picture. */
const EMBED_SOURCE_KINDS: ReadonlySet<ChangeKind> = new Set<ChangeKind>(['files', 'added', 'removed', 'design', 'data']);

/**
 * A change to a data page reaches the designs that embed it as a `files` change for the files that embed it, so their
 * frames load again and the render cache draws the new picture. The relayed event is the user's (`origin: 'user'`), so
 * no one counts it as the agent writing. One level only: an event for a design (one the index knows, or one this
 * relay is emitting) is never relayed, so two designs naming each other can't loop.
 */
export const relayEmbedChanges = (deps: { hub: Pick<ChangeHub, 'subscribe' | 'emit'>; map: EmbedMap; isDesign(slug: string): boolean }): (() => void) => {
  let relaying = false;
  return deps.hub.subscribe((event) => {
    if (event.kind === 'root') {
      deps.map.clear();
      return;
    }
    if (relaying || event.slug === null || !EMBED_SOURCE_KINDS.has(event.kind)) return;
    const slug = event.slug;
    // A removed design embeds nothing any more (a removed data page still reaches its embedders below).
    if (event.kind === 'removed') deps.map.forget(slug);
    const embedders = deps.map.embedders(slug).filter((one) => one.slug !== slug);
    if (embedders.length === 0) return;
    // A listener must never throw into the hub: an index that can't answer (not ready, a placeholder) relays nothing.
    let design: boolean;
    try {
      design = deps.isDesign(slug);
    } catch {
      return;
    }
    if (design) return;
    relaying = true;
    try {
      for (const one of embedders) deps.hub.emit({ slug: one.slug, kind: 'files', files: one.files, origin: 'user' });
    } finally {
      relaying = false;
    }
  });
};
