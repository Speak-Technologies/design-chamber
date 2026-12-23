// Random turns through the real guard on real files, for the kinds in owned.ts (documentation/specs/phase-5-watch.md, C5).
// The user and the agent save in any order; the agent often from a copy it read a while ago. In between: a save of the
// user's on top of an agent's save nobody has seen, a service that stops and starts, a disk or Versions that refuses, a
// turn past its 30 minutes, a turn that ends with or without its event.
//
// Every value either side writes is a word of its own (`U12w`, `A7w`), so the rules need no list of cases:
//   - a word of the user's, until the user writes over it or takes it out, is in the file or in Versions;
//   - in a turn that runs, one that is not in the file has a line in the list;
//   - what the guard writes over is only ever a value the user had written over before.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { ChangeEmit, SessionActivity } from '../../../src/service/context.ts';
import type { HeldEdit } from '../../../src/service/guard/board-adapter.ts';
import { createGuard, type GuardDeps } from '../../../src/service/guard/guard.ts';
import { replaceFileIfHashUnchanged } from '../../../src/service/paths.ts';
import { GUARD_HELD_MS_MAX, GUARD_PUT_BACKS_MAX } from '../../../src/shared/limits.ts';
import type { ChangeEvent } from '../../../src/shared/types.ts';

export const randomOf = (seed: number) => {
  let state = seed;
  return (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
export type Dice = { below: (count: number) => number; chance: (part: number) => boolean; pick: <T>(list: readonly T[]) => T; word: (who: 'U' | 'A') => string };
export const wordsIn = (text: string): Set<string> => new Set(text.match(/[UA]\d+w/g) ?? []);
const sha = (bytes: string | Buffer): string => createHash('sha256').update(bytes).digest('hex');

export type Kind = {
  file: string;
  start: string;
  /**
   * One change of the user's to the file as it is; null when there is nothing to change. `value` names what was changed,
   * where a file has names: writing it again is the user's last word on it, so an earlier one is owed no line.
   */
  user: (dice: Dice, before: string) => { after: string; edit: (at: number) => HeldEdit | null; value?: string } | null;
  /** A save of the agent's, made from a copy it read. */
  agent: (dice: Dice, copy: string) => string;
  /** Words the user's change took out on purpose are in `before` and not in `after`. Anything else to hold after a put-back. */
  check?: (agents: string, result: string) => void;
};

const CHAT = 'ses_guard_history_01';

export const playTurns = async (kind: Kind, dir: string, seed: number, length: number): Promise<{ putBacks: number; lost: number }> => {
  const random = randomOf(seed);
  let made = 0;
  const dice: Dice = {
    below: (count) => Math.floor(random() * count),
    chance: (part) => random() < part,
    pick: (list) => list[Math.floor(random() * list.length)] as never, // Safe: every caller checks the list is not empty.
    word: (who) => `${who}${(made += 1)}w`,
  };
  const file = path.join(dir, ...kind.file.split('/'));
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, kind.start);
  const story: string[] = [];
  const clock = { now: 1_800_000_000_000 };
  let activity: SessionActivity | null = { sessionId: CHAT, state: 'working', at: clock.now - 1, directory: null };
  let refuseWrites = 0;
  let refuseVersions = 0;
  /** The agent saves once more after the guard has looked and before it writes. */
  let sneak = false;
  const versions: string[] = [];
  const keep = async (instead?: ReadonlyMap<string, Buffer>): Promise<void> => {
    if (refuseVersions > 0) {
      refuseVersions -= 1;
      throw Object.assign(new Error('full'), { code: 'ENOSPC' });
    }
    versions.push(instead?.get(kind.file)?.toString('utf8') ?? (await readFile(file, 'utf8')));
  };
  const deps: GuardDeps = {
    item: async (slug) => ({ slug, dir, as: 'design' }),
    peek: async () => readFile(path.join(dir, '.chamber', 'held.json')).then(() => true, () => false),
    session: async () => CHAT,
    activity: { of: () => activity, working: () => (activity?.state === 'working' ? [activity] : []) },
    versions: () => ({
      snapshot: async (_slug: string, _reason: string, options?: { instead?: ReadonlyMap<string, Buffer> }) => (await keep(options?.instead), null),
      userEdit: async (_slug: string, _reason: string, steps: { precheck(): Promise<unknown>; apply(plan: unknown): Promise<{ response: unknown }> }) => {
        if (sneak) {
          sneak = false;
          await agentSaves();
          story.push('(just before the guard writes)');
        }
        const plan = await steps.precheck();
        await keep();
        return { response: (await steps.apply(plan)).response, version: null };
      },
    }) as unknown as ReturnType<GuardDeps['versions']>, // Safe: the guard passes only these steps and reads only `response`.
    selfWrites: { record: () => undefined, forget: () => undefined },
    hub: { emit: (event: ChangeEmit) => ({ ...event, seq: 1 }) as unknown as ChangeEvent }, // Safe: the guard ignores the answer.
    ledger: async () => undefined,
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
    now: () => clock.now,
    // Only the test's own steps try again.
    retryMs: 3_600_000,
    settleMs: 60_000,
    replaceFile: async (...args) => {
      if (refuseWrites > 0) {
        refuseWrites -= 1;
        throw Object.assign(new Error('full'), { code: 'ENOSPC' });
      }
      return replaceFileIfHashUnchanged(...args);
    },
  };
  let guard = createGuard(deps);
  const now = (): Promise<string> => readFile(file, 'utf8');
  /** The user's words that stand, and every word the user has ever written over. */
  const standing = new Set<string>();
  const replaced = new Set<string>();
  const copies = [kind.start];
  let putBacks = 0;
  const fail = (what: string): never => assert.fail(`seed ${seed}: ${what}\n${story.join('\n')}`);
  const nothingGone = async (): Promise<void> => {
    const text = await now();
    for (const word of standing) if (!text.includes(word) && !versions.some((one) => one.includes(word))) fail(`${word} is in neither the file nor Versions\n--- file\n${text}`);
  };
  /** Words no line is due for: of turns that are over, or written over since. They must still be in the file or Versions. */
  const old = new Set<string>();
  const byValue = new Map<string, string>();
  const user = async (): Promise<void> => {
    const before = await now();
    const change = kind.user(dice, before);
    if (change === null || change.after === before) return;
    await writeFile(file, change.after);
    const [was, is] = [wordsIn(before), wordsIn(change.after)];
    for (const word of was) {
      // One of two copies written over counts too.
      if (before.split(word).length > change.after.split(word).length) replaced.add(word);
      if (!is.has(word)) standing.delete(word);
      else if (replaced.has(word)) old.add(word);
    }
    const earlier = change.value === undefined ? undefined : byValue.get(change.value);
    if (earlier !== undefined) (old.add(earlier), replaced.add(earlier));
    for (const word of is) if (word.startsWith('U') && !was.has(word)) {
      standing.add(word);
      if (change.value !== undefined) byValue.set(change.value, word);
    }
    story.push(`user: ${[...is].filter((word) => !was.has(word))} over ${[...was].filter((word) => !is.has(word))}`);
    await guard.note('it', kind.file, () => change.edit(clock.now), { base: sha(before), sha: sha(change.after), bytes: Buffer.from(change.after) });
    if (dice.chance(0.5)) copies.push(change.after);
  };
  const agentSaves = async (): Promise<string> => {
    const text = kind.agent(dice, dice.chance(0.5) ? await now() : dice.pick(copies));
    await writeFile(file, text);
    story.push(`agent: ${[...wordsIn(text)]}`);
    if (dice.chance(0.5)) copies.push(text);
    return text;
  };
  const settled = async (saved: string): Promise<void> => {
    let agents = saved;
    const refusing = refuseWrites + refuseVersions > 0;
    if (dice.chance(0.1)) {
      sneak = true;
      await guard.settle('it', [kind.file]);
      sneak = false;
      agents = await now();
      // Versions first, then the line that says it is lost.
      const said = (await guard.list('it')).entries.filter((entry) => entry.state === 'lost').map((entry) => entry.what.words).join(' ');
      for (const word of standing) if (wordsIn(said).has(word) && !agents.includes(word) && !versions.some((one) => one.includes(word))) fail(`${word} is said to be lost and Versions doesn't have it`);
    }
    await guard.settle('it', [kind.file]);
    const result = await now();
    const { entries, stopped } = await guard.list('it');
    story.push(`looked: ${[...wordsIn(result)]}${stopped ? ' (stopped)' : ''} lost: ${entries.filter((entry) => entry.state === 'lost').map((entry) => entry.what.words)}`);
    if (result !== agents) {
      putBacks += 1;
      for (const word of wordsIn(agents)) if (!result.includes(word) && !replaced.has(word)) fail(`${word} was taken out of the agent's file\n--- agent\n${agents}\n--- result\n${result}`);
      kind.check?.(agents, result);
    }
    if (refusing || stopped || activity?.state !== 'working') return;
    const lines = entries.filter((entry) => entry.state === 'lost').map((entry) => entry.what.words).join(' ');
    for (const word of standing) if (!result.includes(word) && !lines.includes(word) && !old.has(word)) fail(`${word} is gone and nothing says so\n--- agent\n${agents}\n--- result\n${result}`);
  };
  const nextTurn = async (): Promise<void> => {
    for (const word of standing) old.add(word);
    clock.now += 1_000;
    activity = { sessionId: CHAT, state: 'working', at: clock.now, directory: null };
    await guard.begin('it', clock.now);
    copies.splice(0, copies.length, await now());
    clock.now += 1_000;
  };
  try {
    for (let step = 0; step < length; step += 1) {
      clock.now += 1_000;
      const roll = dice.below(100);
      if (roll < 40) await user();
      else if (roll < 68) await settled(await agentSaves());
      else if (roll < 78) {
        // The user saves on top of a save nobody has looked at.
        await agentSaves();
        await user();
        story.push('(on top of it)');
        if (dice.chance(0.5)) await settled(await now());
      } else if (roll < 84) {
        story.push('the service stops and starts');
        guard.dispose();
        guard = createGuard(deps);
        if (dice.chance(0.4)) await agentSaves();
      } else if (roll < 88) {
        story.push('a disk that refuses');
        if (dice.chance(0.5)) refuseWrites = 1 + dice.below(3);
        else refuseVersions = 1 + dice.below(2);
        await settled(await agentSaves());
        [refuseWrites, refuseVersions] = [0, 0];
        await settled(await now());
      } else if (roll < 91) {
        story.push('31 minutes pass, the turn still runs');
        clock.now += GUARD_HELD_MS_MAX + 60_000;
        for (const word of standing) old.add(word);
        activity = null;
        await settled(await agentSaves());
        activity = { sessionId: CHAT, state: 'working', at: clock.now - 1, directory: null };
      } else if (roll < 97) {
        story.push('the turn ends');
        if (dice.chance(0.5)) await agentSaves();
        activity = { sessionId: CHAT, state: 'done', at: clock.now, directory: null };
        await guard.finish('it');
        versions.push(await now());
        await guard.empty('it');
        await nothingGone();
        await nextTurn();
      } else {
        story.push('the turn ends and nobody says so');
        if (dice.chance(0.5)) await agentSaves();
        await nextTurn();
      }
      // Between an agent's save and the look at it nothing can be said yet; at the next look it must hold.
      if (roll < 40 || (roll >= 68 && roll < 84)) await settled(await now());
      await nothingGone();
    }
    const { entries } = await guard.list('it');
    assert.ok(putBacks <= length && GUARD_PUT_BACKS_MAX > 0);
    return { putBacks, lost: entries.filter((entry) => entry.state === 'lost').length };
  } finally {
    guard.dispose();
  }
};
