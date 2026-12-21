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
