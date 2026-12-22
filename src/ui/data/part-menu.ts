// A part's ⋯ menu (documentation/specs/phase-4-data-technical.md §8, AD-D14): the kit's menu on an icon button in the
// card's title row. It holds Where this number comes from (a drawn headline number), Show rows and Copy part link; the
// entries come from `partMenuEntries`, so a part with nothing to offer has no button at all.

import type { PlannedPart } from '../../shared/data/view-plan.ts';
import { attachMenu, iconBtn } from '../components/kit.ts';
import type { PartMenuId } from '../model/data-view-model.ts';

export type PartMenuHandler = (part: PlannedPart, id: PartMenuId, anchor: HTMLElement) => void;

export const partMenuButton = (part: PlannedPart, entries: readonly { id: PartMenuId; label: string }[], onSelect: PartMenuHandler): HTMLButtonElement => {
  const button = iconBtn({ icon: 'more', label: `More for ${part.title || 'this part'}`, size: 'sm', onClick: () => undefined });
  button.classList.add('dc-data-part-more');
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  attachMenu(
    button,
    () => entries.map((entry) => ({ id: entry.id, label: entry.label })),
    (id) => {
      const entry = entries.find((e) => e.id === id);
      if (entry) onSelect(part, entry.id, button);
    },
  );
  return button;
};
