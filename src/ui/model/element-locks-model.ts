// Locking a part of a canvas screen (WP-C5b UI; AD-H5): the layout's `locks.elements` list, which this UI writes with the part's
// `:nth-of-type` path as the anchor's selector (the path the Layers panel and the frame's own report of a selection both give),
// and reads back the same way. A lock is the user's guard against their own slips, not a security boundary: the service never
// checks it, so every hand edit the page starts asks `lockOf` first. Pure.

import type { LayoutPatchOp } from '../../shared/api.ts';
import { ELEMENT_LOCKS_MAX } from '../../shared/limits.ts';
import type { CommentAnchor } from '../../shared/types.ts';

export type ElementLock = { screen: string; anchor: CommentAnchor };

export const LOCK_COPY = {
  lock: 'Lock',
  unlock: 'Unlock',
  locked: 'Locked',
  sentence: 'This part is locked. Unlock it to change it.',
  pageNote: 'Locking works on a canvas screen. A page can’t lock parts.',
  full: `Only ${ELEMENT_LOCKS_MAX} parts can be locked in one design. Unlock one first.`,
  nothing: 'Pick a part first.',
} as const;

/** Is the part at `selector` on `screen` locked? */
export const lockOf = (locks: readonly ElementLock[] | undefined, screen: string | null, selector: string | null): boolean =>
  screen !== null && selector !== null && (locks ?? []).some((lock) => lock.screen === screen && lock.anchor.selector === selector);

/** The anchor stored for a lock: the path as its selector, the part's tag and words for the agent's list, its box when known. */
export const lockAnchorOf = (part: { selector: string; tag: string; text: string }, rect: { x: number; y: number; w: number; h: number } | null): CommentAnchor => ({
  selector: part.selector,
  text: part.text.slice(0, 200),
  html: `<${part.tag}>`,
  rect: rect ?? { x: 0, y: 0, w: 1, h: 1 },
  point: { x: 0.5, y: 0.5 },
});

export type LockPlan = { ok: true; patch: LayoutPatchOp[]; locked: boolean } | { ok: false; sentence: string };

/** The one layout patch that locks or unlocks a part (`lock`), keeping every other lock. Nothing to change: the patch is empty and ok. */
export const lockPlan = (locks: readonly ElementLock[] | undefined, screen: string | null, anchor: CommentAnchor, lock: boolean): LockPlan => {
  if (screen === null) return { ok: false, sentence: LOCK_COPY.pageNote };
  const current = locks ?? [];
  const has = lockOf(current, screen, anchor.selector);
  if (lock === has) return { ok: true, patch: [], locked: has };
  const next = lock
    ? [...current, { screen, anchor }]
    : current.filter((entry) => !(entry.screen === screen && entry.anchor.selector === anchor.selector));
  if (next.length > ELEMENT_LOCKS_MAX) return { ok: false, sentence: LOCK_COPY.full };
  const patch: LayoutPatchOp[] = next.length === 0 ? [{ remove: ['locks', 'elements'] }] : [{ set: ['locks', 'elements'], value: next.map((entry) => ({ screen: entry.screen, anchor: { ...entry.anchor } })) }];
  return { ok: true, patch, locked: lock };
};
