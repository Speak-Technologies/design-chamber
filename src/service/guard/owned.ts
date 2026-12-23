// What the text and data adapters share (documentation/specs/phase-5-watch.md, part 5). Both hold one edit per value of
// the user's, and with the first of them the whole file as the user last saved it, until Versions has it. It is kept in
// `.chamber` too, so a service that stopped mid-turn can still put it in Versions. The rule the guard follows for these
// adapters: that file goes to Versions BEFORE the guard writes over anything, or says anything is lost.
//
// Where the agent changed the same value as the user, the agent's file is left as it is and the user's value is listed.

import { createHash } from 'node:crypto';

import type { JsonObject } from '../../shared/types.ts';
import type { GuardAdapter, GuardApply, HeldEdit } from './board-adapter.ts';

/** A file as the user saved it. */
export type OwnedFile = { sha: string; text: string };
export type Owned = HeldEdit & { files?: OwnedFile[] };

/**
 * `held`: the edits with what this copy of the file taught about where their values stand. `met`: keys that are in it.
 * `unsure`: one of them stands somewhere else than it did, so Versions gets the user's file too.
 */
export type OwnedApply = GuardApply & { met: string[]; held: HeldEdit[]; unread?: true; unsure?: true };

export type OwnedAdapter<Edit extends Owned> = Omit<GuardAdapter<Edit>, 'apply'> & {
  apply: (theirs: string, held: readonly Edit[]) => OwnedApply;
  /** The user's saves Versions doesn't have yet, oldest first. */
  owed: (held: readonly Edit[]) => OwnedFile[];
  paid: (held: readonly Edit[]) => Edit[];
};

export const ownedSha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

export const owed = (held: readonly Owned[]): OwnedFile[] => held.flatMap((edit) => edit.files ?? []);

const bare = <Edit extends Owned>(edit: Edit): Edit => {
  const { files: _files, ...rest } = edit;
  return rest as Edit; // Safe: `files` is optional.
};
/** The edits with these files on the first of them. */
export const withFiles = <Edit extends Owned>(held: readonly Edit[], files: readonly OwnedFile[]): Edit[] =>
  held.map((edit, n) => (n === 0 && files.length > 0 ? { ...bare(edit), files: [...files] } : bare(edit)));

/** After a save made on `base`: it takes the place of the one it was made on. */
export const addFile = (files: readonly OwnedFile[], base: string, next: OwnedFile): OwnedFile[] => [...files.filter((one) => one.sha !== base && one.sha !== next.sha), next];

/** The files as one text for `held.json`'s neighbour; the newest that fit. */
export const filesBlob = (edit: Owned, maxBytes: number): string | null => {
  const files = edit.files ?? [];
  for (let n = 0; n < files.length; n += 1) {
    const text = JSON.stringify(files.slice(n).map((one) => one.text));
    if (Buffer.byteLength(text) <= 2 * maxBytes) return text;
  }
  return null;
};
/** Null: not ours. The sha is made again, never believed. */
export const readFiles = (blob: string | null): OwnedFile[] | null => {
  if (blob === null) return [];
  try {
    const texts: unknown = JSON.parse(blob);
    return Array.isArray(texts) && texts.every((one) => typeof one === 'string') ? texts.map((text: string) => ({ sha: ownedSha(text), text })) : null;
  } catch {
    return null;
  }
};

export const isObj = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
export const asJson = (value: unknown): JsonObject => value as JsonObject; // Safe: every caller passes a value made of JSON only.

/** What differs between two texts, for the hand-edit list: "Use the agent's" changes one stretch. */
export const changedWords = (before: string, after: string): [was: string, now: string] => {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let end = 0;
  while (end < before.length - start && end < after.length - start && before.at(-1 - end) === after.at(-1 - end)) end += 1;
  return [before.slice(start, before.length - end), after.slice(start, after.length - end)];
};
