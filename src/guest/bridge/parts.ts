// Embedded data parts in the design frame (documentation/specs/phase-4-data-technical.md AD-D18, §9). Pure: what a
// click on an element with `data-dc-part` sends to the page. Only in Play and Present, only a ref that matches
// `DATA_PART_REF_PATTERN`, and at most one every `PART_OPEN_INTERVAL_MS`. The message carries the ref and nothing
// else; the page checks it again and opens only a data page that exists in the user's folder.

import type { BridgeMode } from '../../shared/bridge-protocol.ts';
import { DATA_PART_REF_PATTERN } from '../../shared/limits.ts';

/** The fastest a frame may ask to open parts; faster clicks (or a design script clicking for the user) are dropped. */
export const PART_OPEN_INTERVAL_MS = 1_000;

/** The ref an embed carries, or null when it is not one (wrong shape, too long, missing). */
export const partRefOf = (value: string | null | undefined): string | null =>
  typeof value === 'string' && DATA_PART_REF_PATTERN.test(value) ? value : null;

/**
 * What a click on an embed does: `send` the ref, `drop` it (Edit mode leaves the click to the wall's pick; a bad ref
 * or a click too soon after the last does nothing), or `none` when the click is not on an embed at all.
 */
export const partClick = (input: { mode: BridgeMode; value: string | null | undefined; onEmbed: boolean; allowed: () => boolean }): { action: 'send'; ref: string } | { action: 'drop' } | { action: 'none' } => {
  if (!input.onEmbed) return { action: 'none' };
  if (input.mode !== 'play' && input.mode !== 'present') return { action: 'none' };
  const ref = partRefOf(input.value);
  if (ref === null) return { action: 'drop' };
  // The interval is spent only on a ref that would be sent.
  return input.allowed() ? { action: 'send', ref } : { action: 'drop' };
};

/** What the bridge's click handler needs of an element (the DOM's own `closest` and `getAttribute`). */
export type ClickElement = { closest(selector: string): unknown; getAttribute(name: string): string | null };

export const LINK_SELECTOR = 'a[href], area[href], [data-dc-goto]';
export const PART_SELECTOR = '[data-dc-part]';

/**
 * Where a click in the frame goes: a link (`a[href]`, `area[href]`, `[data-dc-goto]`) keeps its own behaviour, even
 * around a part picture; an unlinked part picture asks to open its data page; anything else is the design's.
 */
export const routeClick = <E extends ClickElement>(
  origin: E | null,
  mode: BridgeMode,
  allowed: () => boolean,
): { kind: 'link'; target: E } | { kind: 'part'; action: 'send'; ref: string } | { kind: 'part'; action: 'drop' } | { kind: 'none' } => {
  // Safe: `closest` on an element answers an element of the same kind, or null.
  const near = (selector: string): E | null => (origin === null ? null : ((origin.closest(selector) as E | null) ?? null));
  // The link wins: a part the agent wrapped in a link (or a `data-dc-goto`) still navigates. Our picture holds no link,
  // so any link found here is around the part.
  const target = near(LINK_SELECTOR);
  if (target !== null) return { kind: 'link', target };
  const embed = near(PART_SELECTOR);
  const part = partClick({ mode, value: embed?.getAttribute('data-dc-part'), onEmbed: embed !== null, allowed });
  if (part.action === 'send') return { kind: 'part', action: 'send', ref: part.ref };
  if (part.action === 'drop') return { kind: 'part', action: 'drop' };
  return { kind: 'none' };
};
