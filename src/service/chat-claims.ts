// Links a design made in an ordinary chat to that chat (issue #69). Such a chat carries no chip, so
// `session-links.ts` never sees it, and the user's first comment used to open a new chat.
//
// The evidence is a check. `dc check` and the `design_check` tool know which chat runs them and leave
// a claim, `<root>/.chamber/chat-claims/<hash>.json` (`leaveChatClaim`, in the CLI's process). The
// service settles claims when a check report lands (the hub's `checks` or `added` event, so the link
// is there while the chat is still working) and on every turn event. It links only when all of this holds:
//
//   - it is a page, a canvas or an item of a type this build ships (a whiteboard, a data page), and the link
//     is written by the store of its type; for any other item the claim is dropped, nothing written there;
//   - the design has no chat (`linkIfUnlinked`, under its lock): a link is never replaced;
//   - the design folder was made during the chat's current run, so checking an old design claims
//     nothing. The folder's birth time decides, because the agent writes `created` in design.json
//     and may write any time there; `created` is used only where the disk keeps no birth time;
//   - the chat is the top one: a subagent's check links the chat that started it, and waits while
//     that chat is not known;
//   - the chat is not a handoff or a design system build (our chip on it, or the handoff record);
//   - Design Chamber did not copy the design from a file itself (`importedFrom`);
//   - the agent's design.json (or artifact.json) is there, readable and adopted; until then the claim waits.
//
// A run starts at `turn-started`. OpenChamber sends no `turn-finished` while a subagent works, and
// the subagent's result starts another turn, so a turn that starts with no end before it and with a
// subagent seen since carries the run on. Turns are kept in memory: after a service restart the run
// in progress has no known start, so its claims wait for the next one or expire.
//
// A claim is untrusted input: file name, size, shape and age are checked, the slug goes through the
// store's containment, and only plain files with our own names are ever removed. Builds from before
// this one ignore the folder. Logs carry the slug and the first 8 characters of a session id only.

import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, stat, unlink } from 'node:fs/promises';
import path from 'node:path';

import { chipMarkerOf } from '../shared/agent/chip.ts';
import { CHAT_CLAIM_BYTES_MAX, CHAT_CLAIMS_MAX, CHAT_CLAIMS_SEGMENTS, isChatSessionId, parseChatClaim, type ChatClaim } from '../shared/chat-claim.ts';
import { ACTIVITY_SESSIONS_MAX, SLUG_PATTERN } from '../shared/limits.ts';
import { CHIP_PROVIDER_ID } from '../shared/types.ts';
import { isGoneOrNotADesign } from './artifacts/registry.ts';
import type { ArtifactStore } from './artifacts/store.ts';
import type { ChangeHub, DesignIndex, DesignRecord, DesignStore, Logger, SettingsStore } from './context.ts';
import { ApiError } from './http.ts';
import { resolveInside, samePath, writeFileAtomic } from './paths.ts';
import type { TurnEvent } from './turn-events.ts';

const CLAIM_FILE = /^[0-9a-f]{32}\.json$/;
/** Subagents of subagents: no real chat nests deeper, and a loop in the parents ends here. */
const PARENTS_MAX = 16;
/** Chips that make a chat a coding or a system build chat (`HANDOFF_CHIP_PREFIX`, `buildSystemBuildChip`). */
const BARRED_CHIPS = [`guest:${CHIP_PROVIDER_ID}:handoff:`, `guest:${CHIP_PROVIDER_ID}:system-build:`] as const;

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;

// ---- the files ----

/** The claims folder when every step to it is a real folder under the root (never a link), else null. */
const claimsDir = async (root: string): Promise<string | null> => {
  const dir = path.join(await resolveInside(root, []), ...CHAT_CLAIMS_SEGMENTS);
  // There first, then resolved: a missing step resolves as contained, so a link made between the two
  // would be followed the other way round.
  const info = await lstat(dir).catch(() => null);
  if (info === null || !info.isDirectory()) return null;
  return samePath(await resolveInside(root, CHAT_CLAIMS_SEGMENTS), dir) ? dir : null;
};

/** Our claim files, by name; a link, a folder or a foreign name is not listed. */
const claimNames = async (dir: string): Promise<string[]> =>
  (await readdir(dir, { withFileTypes: true })).filter((entry) => entry.isFile() && CLAIM_FILE.test(entry.name)).map((entry) => entry.name);

/** Remove one claim file; one that is already gone is fine. */
const removeClaim = async (file: string): Promise<void> => {
  await unlink(file).catch((error: unknown) => {
    if (codeOf(error) !== 'ENOENT') throw error;
  });
};

/**
 * Leave a claim: `sessionId` checked `slug`. Writing it twice leaves one file. Returns false, writing
 * nothing, for an id or a slug of the wrong shape and for a claims folder that is a link. A disk
 * error throws; the caller must not fail its check over it.
 */
export const leaveChatClaim = async (root: string, claim: { slug: string; sessionId: string | undefined }, now: number): Promise<boolean> => {
  const { slug, sessionId } = claim;
  if (!isChatSessionId(sessionId) || !SLUG_PATTERN.test(slug)) return false;
  const realRoot = await resolveInside(root, []);
  for (let depth = 1; depth <= CHAT_CLAIMS_SEGMENTS.length; depth += 1) {
    const segments = CHAT_CLAIMS_SEGMENTS.slice(0, depth);
    // Contained before each step is made: a link on the way resolves to somewhere else and stops here.
    const lexical = path.join(realRoot, ...segments);
    if (!samePath(await resolveInside(root, segments), lexical)) return false;
    await mkdir(lexical).catch((error: unknown) => {
      if (codeOf(error) !== 'EEXIST') throw error;
    });
  }
  const dir = await claimsDir(root);
  if (dir === null) return false;

  const name = `${createHash('sha256').update(`${sessionId}\0${slug}`).digest('hex').slice(0, 32)}.json`;
  const others = (await claimNames(dir)).filter((other) => other !== name);
  if (others.length >= CHAT_CLAIMS_MAX) {
    const aged = await Promise.all(others.map(async (other) => ({ other, at: (await stat(path.join(dir, other)).catch(() => null))?.mtimeMs ?? 0 })));
    aged.sort((a, b) => a.at - b.at);
    for (const { other } of aged.slice(0, others.length - CHAT_CLAIMS_MAX + 1)) await removeClaim(path.join(dir, other));
  }
  const content: ChatClaim = { v: 1, slug, sessionId, at: now };
  await writeFileAtomic(path.join(dir, name), `${JSON.stringify(content)}\n`, { createDirs: false });
  return true;
};

type Waiting = { file: string; claim: ChatClaim };

/** The claims waiting, oldest first. A damaged, oversized or expired one is removed. */
const readClaims = async (root: string, now: number): Promise<Waiting[]> => {
  const dir = await claimsDir(root);
  if (dir === null) return [];
  const waiting: Waiting[] = [];
  for (const name of (await claimNames(dir)).slice(0, CHAT_CLAIMS_MAX * 2)) {
    const file = path.join(dir, name);
    const info = await lstat(file).catch(() => null);
    if (info === null || !info.isFile()) continue;
    let claim: ChatClaim | null = null;
    if (info.size <= CHAT_CLAIM_BYTES_MAX) {
      const text = await readFile(file, 'utf8').catch(() => null);
      if (text === null) continue; // held by another program for a moment: the next event reads it
      try {
        claim = parseChatClaim(JSON.parse(text), now);
      } catch {
        claim = null;
      }
    }
    if (claim === null) await removeClaim(file);
    else waiting.push({ file, claim });
  }
  return waiting.sort((a, b) => a.claim.at - b.claim.at);
};

// ---- the runs ----

/** What a turn event tells this module. */
export type ClaimEvent = Pick<TurnEvent, 'type' | 'at' | 'session'> & { linked: readonly unknown[] };

type Run = {
  parentId: string | null;
  /** When the current run began; null when its `turn-started` was never seen. */
  start: number | null;
  ended: boolean;
  /** The newest event. */
  at: number;
  /** A handoff or build chip was seen on it; it stays barred. */
  barred: boolean;
};

const carriesBarredChip = (linked: readonly unknown[]): boolean =>
  linked.some((item) => {
    const id = typeof item === 'object' && item !== null ? (item as { id?: unknown }).id : undefined;
    return typeof id === 'string' && BARRED_CHIPS.some((prefix) => id.startsWith(prefix));
  });

export type ChatClaimsDeps = {
  settings: Pick<SettingsStore, 'root'>;
  store: Pick<DesignStore, 'get' | 'linkIfUnlinked'>;
  /** Whiteboards and data pages: what a folder is, and their own link write. */
  items: Pick<ArtifactStore, 'locate' | 'summary' | 'linkIfUnlinked'>;
  /** Each design's handoff chat. */
  index: Pick<DesignIndex, 'all'>;
  hub: Pick<ChangeHub, 'subscribe'>;
  log: Logger;
  now?: () => number;
  /** When a design's folder was made (test seam). */
  bornAt?: (record: Made) => Promise<number>;
};

/** A design or an item, as far as when it was made. */
type Made = Pick<DesignRecord, 'slug' | 'path'> & { state: { created: string } };

export type ChatClaims = {
  /** Queue an accepted turn event; never throws, never waits. */
  take(event: ClaimEvent): void;
  /** Settles once the queue is empty (tests and shutdown). */
  idle(): Promise<void>;
  dispose(): void;
};

/**
 * When the design's folder was made. Some disks keep no birth time: Node then answers 0 or repeats
 * the change time, which moves with every new file, so `created` is all there is.
 */
export const folderBornAt = async (record: Omit<Made, 'slug'>): Promise<number> => {
  const info = await stat(record.path);
  return info.birthtimeMs > 0 && info.birthtimeMs !== info.ctimeMs ? info.birthtimeMs : Date.parse(record.state.created);
};

export const createChatClaims = ({ settings, store, items, index, hub, log, now = Date.now, bornAt = folderBornAt }: ChatClaimsDeps): ChatClaims => {
  const runs = new Map<string, Run>();
  let queue: Promise<void> = Promise.resolve();
  let disposed = false;

  /** The chat at the top of a session's parents, or null while one of them is unknown. */
  const topOf = (sessionId: string): { id: string; run: Run } | null => {
    let id = sessionId;
    for (let depth = 0; depth < PARENTS_MAX; depth += 1) {
      const run = runs.get(id);
      if (run === undefined) return null;
      if (run.parentId === null) return { id, run };
      id = run.parentId;
    }
    return null;
  };

  const subagentSince = (sessionId: string, start: number): boolean => {
    for (const [id, run] of runs) if (id !== sessionId && run.at >= start && topOf(id)?.id === sessionId) return true;
    return false;
  };

  const record = ({ type, at, session, linked }: ClaimEvent): void => {
    const before = runs.get(session.id);
    let start = before?.start ?? null;
    if (type === 'turn-started') {
      const carriesOn = before !== undefined && !before.ended && start !== null && subagentSince(session.id, start);
      if (!carriesOn) start = at;
    }
    // Re-inserted, so the first key is the session heard from least recently.
    runs.delete(session.id);
    runs.set(session.id, { parentId: session.parentId, start, ended: type !== 'turn-started', at, barred: before?.barred === true || carriesBarredChip(linked) });
    while (runs.size > ACTIVITY_SESSIONS_MAX) {
      const oldest = runs.keys().next();
      if (oldest.done) break;
      runs.delete(oldest.value);
    }
  };

  /** True when the claim is done with (linked, or never going to be); false to look again later. */
  const settleOne = async ({ slug, sessionId }: ChatClaim): Promise<boolean> => {
    const top = topOf(sessionId);
    if (top === null) return false;
    if (top.run.barred || index.all().some((design) => design.handoffSessionId === top.id)) return true;
    if (top.run.start === null) return false;
    let isItem = false;
    try {
      const { folder, dir } = await items.locate(slug);
      isItem = folder.as === 'artifact';
      if (folder.as === 'none') return true;
      // A half-written artifact.json may be readable at the next look; a newer type never is.
      if (folder.as === 'unknown') return folder.reason !== 'unreadable';
      let made: Made;
      if (folder.as === 'design') {
        const design = await store.get(slug);
        if (design.state.sessionId !== null || design.state.importedFrom !== undefined) return true;
        // Until the agent's design.json is adopted the state is guessed from the files, and a link ends that
        // phase (P4): its kind, screens, brief and project would be overwritten by the guess. Wait for it.
        if (design.state.provisional === true || design.designJson !== 'ok') return false;
        made = design;
      } else {
        // Its readable artifact.json is all an item's state takes from the files, and it is there.
        const item = await items.summary(slug);
        if (item.type === 'unknown' || item.sessionId !== null) return true;
        made = { slug, path: dir, state: { created: item.created } };
      }
      // An unreadable time compares as false: not proven, so not linked.
      if (!((await bornAt(made)) >= top.run.start)) return true;
      const marker = chipMarkerOf(made.state.created);
      if (marker === null) return true;
      const outcome = await (folder.as === 'design' ? store : items).linkIfUnlinked(slug, top.id, marker);
      if (outcome === 'linked') log.info('chat-claims.linked', { slug, sessionPrefix: top.id.slice(0, 8), subagent: top.id !== sessionId });
      // `other-design`: the agent's file was taken in between, with another created time. Look again.
      return outcome !== 'other-design';
    } catch (error) {
      // Gone, or of another type by now: nothing was written.
      if (isGoneOrNotADesign(error)) return true;
      if (error instanceof ApiError && (error.code === 'bad-slug' || error.code === 'bad-path')) return true;
      // An item's store refuses only for good: a newer type by now, or a saved state this build can't read. A
      // design's may be busy for a moment, so that is looked at again.
      if (isItem && error instanceof ApiError && error.code === 'conflict') return true;
      throw error;
    }
  };

  const settle = async (): Promise<void> => {
    for (const { file, claim } of await readClaims(settings.root(), now())) {
      if (disposed) return;
      try {
        if (await settleOne(claim)) await removeClaim(file);
      } catch (error) {
        // One design failing must not stop the others; the next event tries again until the claim expires.
        log.warn('chat-claims.failed', { slug: claim.slug, error: errorText(error) });
      }
    }
  };

  const enqueue = (work: () => Promise<void>): void => {
    queue = queue.then(async () => {
      if (disposed) return;
      try {
        await work();
      } catch (error) {
        // No designs folder yet: nothing to claim.
        if (error instanceof ApiError && error.code === 'bad-path') return;
        log.warn('chat-claims.settle-failed', { error: errorText(error) });
      }
    });
  };

  // `added` too: a design made and checked within one watcher batch arrives as `added` alone.
  const unsubscribe = hub.subscribe((event) => {
    if ((event.kind === 'checks' || event.kind === 'added') && event.slug !== null) enqueue(settle);
  });

  return {
    take(event) {
      if (disposed) return;
      enqueue(async () => {
        // A new turn moves the run's start: what the last run claimed is settled first.
        if (event.type === 'turn-started') {
          try {
            await settle();
          } finally {
            record(event);
          }
          return;
        }
        record(event);
        await settle();
      });
    },
    idle: () => queue,
    dispose() {
      disposed = true;
      unsubscribe();
    },
  };
};
