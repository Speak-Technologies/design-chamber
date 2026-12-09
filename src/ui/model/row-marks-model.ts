// View-model of row groups (documentation/specs/row-marks-technical.md §3.3): how a row's header and its member labels read,
// the muted line a paused row leaves on its member's direction row, and why Duplicate is off on a full row. A row is screens the
// agent set side by side at one size: titles only, no numbers, no chevrons, no Keep. No DOM, so the rules are tested without
// one. The service decides the cap again at every write (`src/service/edits/ops-screens.ts`); the menu's reason only saves a try.

import { rowMarkGroups } from '../../shared/design-json.ts';
import { ROW_SCREENS_MAX } from '../../shared/limits.ts';
import { ROW_CAP_MESSAGE } from '../../shared/screen-ops.ts';
import type { Screen } from '../../shared/types.ts';

export { ROW_CAP_MESSAGE };

/** "Home · 3 screens". */
export const rowGroupTitle = (name: string, count: number): string => `${name} · ${count} ${count === 1 ? 'screen' : 'screens'}`;

export type RowMemberLabel = { name: string; detail: string; full: string };

/** A member's label: its title alone on screen, and where it sits in the row for a tooltip and a screen reader. `index` is 0-based. */
export const rowMemberLabel = (index: number, count: number, rowName: string, screen: Pick<Screen, 'title'>): RowMemberLabel => ({
  name: screen.title,
  detail: '',
  full: `${screen.title}, screen ${index + 1} of ${count} in row ${rowName}`,
});

/** What the row's header ⋯ and a member's ⋯ are called for a screen reader. */
export const rowMenuLabel = (name: string): string => `Actions for the ${name} row`;
export const memberMenuLabel = (label: RowMemberLabel): string => `Actions for ${label.full}`;

/** The muted line under a paused member's direction header. */
export const rowPausedLine = (name: string): string => `Part of the ${name} row, shown as rows until you keep a direction.`;

/**
 * Why Duplicate is off for this screen because its row is full, or null. Counted from the marks, as the service does, so a
 * paused row's members (ordinary rows for now) say it too: their copy would join the row.
 */
export const rowCapReason = (screens: readonly Screen[], screenId: string): string | null => {
  const mark = screens.find((screen) => screen.id === screenId)?.row;
  if (mark === undefined) return null;
  const group = rowMarkGroups(screens).find((entry) => entry.key === mark.key);
  return group !== undefined && group.members.length >= ROW_SCREENS_MAX ? ROW_CAP_MESSAGE : null;
};
