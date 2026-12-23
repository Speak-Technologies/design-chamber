// The turns that run right now, in `running-turns.json` beside settings.json (documentation/specs/phase-5-watch.md, part
// 5): the service stops after ten idle minutes, also in the middle of a long turn, and the guard must still know that the
// turn runs when it starts again. Session ids and start times only, and never in an item's folder: an agent can write
// there, and a turn it made up would keep its own saves from landing.
//
// A turn read from the file may have been stopped while no service ran, and then no event says so. So only the guard
// counts it (`forGuard`); what the user is told (Work Status, the chat's marks) waits for an event of that chat. A turn
// goes with its next event, or after `ACTIVITY_WORKING_EXPIRY_MS`.

import { open } from 'node:fs/promises';
import path from 'node:path';

import { ACTIVITY_SESSIONS_MAX, ACTIVITY_WORKING_EXPIRY_MS } from '../shared/limits.ts';
import type { ActivityTracker, Logger, SessionActivity } from './context.ts';
import { writeFileAtomic } from './paths.ts';
import { settingsFilePath, type SettingsEnv } from './settings.ts';

export const RUNNING_TURNS_FILE = 'running-turns.json';
const SESSION_ID_MAX = 200;
const FILE_BYTES_MAX = 256 * 1024;
/** A start time this far ahead is a wrong clock or a broken file: it would never expire. */
const AHEAD_MS_MAX = 60_000;

/** Beside settings.json, so the `DC_SETTINGS_PATH` test seam moves both. */
export const runningTurnsPath = (env?: SettingsEnv, homeDir?: string): string => path.join(path.dirname(settingsFilePath(env ?? process.env, process.platform, homeDir)), RUNNING_TURNS_FILE);

type Turn = { sessionId: string; at: number };

/** What the file says, as far as it validates: a turn that is over by its age, or not one, is left out. */
export const parseRunningTurns = (text: string, now: number): Turn[] => {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return [];
  }
  const turns = typeof raw === 'object' && raw !== null ? (raw as { v?: unknown; turns?: unknown }) : {};
  if (turns.v !== 1 || !Array.isArray(turns.turns)) return [];
  return turns.turns.slice(0, ACTIVITY_SESSIONS_MAX).flatMap((value: unknown): Turn[] => {
    if (typeof value !== 'object' || value === null) return [];
    const { sessionId, at } = value as Record<string, unknown>;
    if (typeof sessionId !== 'string' || sessionId === '' || sessionId.length > SESSION_ID_MAX || /[\u0000-\u001f\u007f]/.test(sessionId)) return [];
    if (typeof at !== 'number' || !Number.isFinite(at) || at > now + AHEAD_MS_MAX || now - at > ACTIVITY_WORKING_EXPIRY_MS) return [];
    return [{ sessionId, at }];
  });
};

const readBounded = async (file: string): Promise<string | null> => {
  const handle = await open(file, 'r').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (handle === null) return null;
  try {
    const info = await handle.stat();
    return info.isFile() && info.size <= FILE_BYTES_MAX ? await handle.readFile('utf8') : '';
  } finally {
    await handle.close();
  }
};

export type RunningTurns = {
  /** What events told this service; each one recorded here is kept. */
  activity: ActivityTracker;
  /** The same, and the turns the last service left running. */
  forGuard: Pick<ActivityTracker, 'of' | 'working'>;
  /** Settles once what was recorded is on disk (shutdown and tests). */
  idle(): Promise<void>;
};

/** `inner` with its running turns kept in the file, and the ones the last service left there. Never throws. */
export const keepRunningTurns = async (inner: ActivityTracker, options: { file: string; log: Logger; now?: () => number }): Promise<RunningTurns> => {
  const { file, log } = options;
  const now = options.now ?? Date.now;
  let warned = false;
  const failed = (error: unknown): void => {
    if (warned) return;
    warned = true;
    log.warn('running-turns.not-kept', { code: (error as NodeJS.ErrnoException | null)?.code ?? 'error' });
  };
  /** Turns from the file no event of this service has spoken of yet. */
  const recalled = new Map<string, SessionActivity>();
  const recall = (sessionId: string): SessionActivity | null => {
    const turn = recalled.get(sessionId);
    return turn === undefined || now() - turn.at > ACTIVITY_WORKING_EXPIRY_MS ? null : turn;
  };
  const working = (): readonly SessionActivity[] => [...inner.working(), ...[...recalled.keys()].flatMap((sessionId) => recall(sessionId) ?? [])];
  const textNow = (): string => `${JSON.stringify({ v: 1, turns: working().map(({ sessionId, at }) => ({ sessionId, at })) })}\n`;

  let written = '';
  try {
    written = (await readBounded(file)) ?? textNow();
    for (const { sessionId, at } of parseRunningTurns(written, now())) recalled.set(sessionId, { sessionId, state: 'working', at, directory: null });
  } catch (error) {
    failed(error);
  }

  let busy = false;
  let current: Promise<void> = Promise.resolve();
  const write = async (): Promise<void> => {
    busy = true;
    // One at a time, and the last one writes what is true then.
    for (let text = textNow(); text !== written; text = textNow()) {
      try {
        await writeFileAtomic(file, text);
      } catch (error) {
        failed(error);
        break;
      }
      written = text;
    }
    // Same synchronous step as the last look, so a turn recorded now starts a write of its own.
    busy = false;
  };

  return {
    activity: {
      record(event) {
        inner.record(event);
        recalled.delete(event.sessionId);
        if (!busy) current = write();
      },
      of: (sessionId) => inner.of(sessionId),
      working: () => inner.working(),
    },
    forGuard: { of: (sessionId) => inner.of(sessionId) ?? recall(sessionId), working },
    idle: async () => {
      while (busy) await current;
    },
  };
};
