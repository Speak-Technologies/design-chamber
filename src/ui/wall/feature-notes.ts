// Phase 4 feature mount: notes, stickies, sections and arrows (documentation/features/free-canvas.md "Notes"). The wall
// draws them and changes them (`wall.notes`); every change leaves through the arrange feature's one pipeline (one `layout`
// edit, the notice with Undo, the shared undo slot, the put-back on a failed save). This file puts the entry points on screen:
// the Add button next to Tidy up, and the keys N (note), S (sticky) and Shift+S (section). The rail and a phone show notes and
// have no Add button and no keys.

import { btn, openMenu } from '../components/kit.ts';
import type { NoteKind } from '../model/note-model.ts';
import type { FeatureMount } from './view-context.ts';

export const mount: FeatureMount = (ctx) => {
  const notes = ctx.wall.notes;
  if (ctx.isPage || notes === null || !notes.editable) return () => undefined;
  const { wall } = ctx;

  const add = btn({
    label: 'Add',
    variant: 'outline',
    size: 'xs',
    chevron: true,
    title: 'Add a note, sticky, section or arrow',
    onClick: () => openMenu(add.el, notes.menu(), (id) => notes.run(id)),
  });
  add.el.classList.add('dc-notes-add');
  ctx.slots.statusSlot.append(add.el);
  const paintAdd = (): void => {
    const off = notes.offReason();
    add.set({ disabled: false, title: off === null ? 'Add a note, sticky, section or arrow' : off === 'Not available here.' ? 'Notes can be added on the full-screen page.' : off });
  };
  paintAdd();
  const stopAdd = ctx.onViewing(paintAdd);

  // N, S and Shift+S, only on the wall itself: never in a field, a button or a menu.
  const onKey = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target === null) return;
    const inField = target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement || target.isContentEditable;
    const inControl = target !== wall.el && !target.classList.contains('dc-label') && target.closest('button, select, a, [role="combobox"], [role="listbox"], [role="menu"], .dc-note, .dc-arrow') !== null;
    if (inField || inControl) return;
    const kind: NoteKind | null = event.key === 'n' || event.key === 'N' ? (event.shiftKey ? null : 'note') : event.key === 's' ? 'sticky' : event.key === 'S' ? 'section' : null;
    if (kind === null) return;
    event.preventDefault();
    event.stopPropagation();
    notes.add(kind);
  };
  wall.el.addEventListener('keydown', onKey);

  return () => {
    // A nudge still waiting for its pause goes out now, while the free canvas feature still listens.
    notes.flush();
    wall.el.removeEventListener('keydown', onKey);
    stopAdd();
    add.el.remove();
  };
};
