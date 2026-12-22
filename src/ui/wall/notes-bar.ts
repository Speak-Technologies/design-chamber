// The toolbar of a selected note, sticky, section or arrow on the free canvas (documentation/features/free-canvas.md "Notes").
// It sits above the selection like the boards' toolbar (`toolbarSpot`), with the same look (`.dc-arrange-bar`), and offers the
// handful of things a note can change: its text, its size or colour, an arrow from it, Lock, Remove. An arrow gets its label,
// its shape and Remove; a link card gets Open, an arrow from it, Lock and Remove. Nothing here saves: each button hands the change to the notes layer.

import type { NoteSize, StickyColor } from '../../shared/types.ts';
import type { PlacedArrow, PlacedNote } from '../../shared/wall-place.ts';
import { h } from '../components/dom.ts';
import { btn, openMenu, type MenuEntry } from '../components/kit.ts';
import { scrollRow } from '../components/scroll-row.ts';
import { toolbarSpot, type Rect } from '../model/arrange-model.ts';
import { COLOR_LABEL, NOTE_SIZES, NOTE_LABEL, SIZE_LABEL, STICKY_COLORS } from '../model/note-model.ts';
import { yieldCorner } from './corner-yield.ts';

export type NotesBarActions = {
  edit: () => void;
  size: (size: NoteSize) => void;
  color: (color: StickyColor) => void;
  shape: (shape: 'straight' | 'elbow') => void;
  arrow: () => void;
  lock: () => void;
  remove: () => void;
};

export type NotesBarTarget = { type: 'note'; note: PlacedNote; locked: boolean; /** A link card whose design can be opened. */ openable: boolean } | { type: 'arrow'; arrow: PlacedArrow; locked: false };

export type NotesBar = {
  /** Show the bar for a selection whose box on the surface (px) is `rect`. */
  show: (target: NotesBarTarget, rect: Rect) => void;
  hide: () => void;
  dispose: () => void;
};

export const mountNotesBar = (host: HTMLElement, surfaceSize: () => { width: number; height: number }, actions: NotesBarActions): NotesBar => {
  const title = h('span', { class: 'dc-notes-title', 'aria-live': 'polite' });
  let current: NotesBarTarget | null = null;

  const edit = btn({ label: 'Edit', variant: 'ghost', size: 'xs', onClick: () => actions.edit() });
  const size = btn({
    label: 'Size',
    variant: 'ghost',
    size: 'xs',
    chevron: true,
    onClick: () =>
      openMenu(
        size.el,
        NOTE_SIZES.map((one) => ({ id: one, label: SIZE_LABEL[one] })),
        (id) => {
          const chosen = NOTE_SIZES.find((one) => one === id);
          if (chosen !== undefined) actions.size(chosen);
        },
      ),
  });
  const colour = btn({
    label: 'Colour',
    variant: 'ghost',
    size: 'xs',
    chevron: true,
    onClick: () =>
      openMenu(
        colour.el,
        STICKY_COLORS.map((one): MenuEntry => ({ id: one, label: COLOR_LABEL[one] })),
        (id) => {
          const chosen = STICKY_COLORS.find((one) => one === id);
          if (chosen !== undefined) actions.color(chosen);
        },
      ),
  });
  const shape = btn({
    label: 'Right angles',
    variant: 'ghost',
    size: 'xs',
    onClick: () => {
      if (current?.type === 'arrow') actions.shape(current.arrow.shape === 'straight' ? 'elbow' : 'straight');
    },
  });
  const arrow = btn({ label: 'Arrow', variant: 'ghost', size: 'xs', title: 'Draw an arrow from this', onClick: () => actions.arrow() });
  const lock = btn({ label: 'Lock', variant: 'ghost', size: 'xs', icon: 'lock', onClick: () => actions.lock() });
  const remove = btn({ label: 'Remove', variant: 'ghost', size: 'xs', onClick: () => actions.remove() });

  const row = scrollRow(title, edit.el, size.el, colour.el, shape.el, arrow.el, lock.el, remove.el);
  const bar = h('div', { class: 'dc-arrange-bar dc-notes-bar', role: 'toolbar', 'aria-label': 'Selected note', hidden: true }, row.el);
  host.append(bar);
  // The bar floats inside the wall: a press on it is the bar's, never a pan or a comment.
  for (const type of ['pointerdown', 'dblclick', 'wheel'] as const) bar.addEventListener(type, (event) => event.stopPropagation());

  const show = (target: NotesBarTarget, rect: Rect): void => {
    current = target;
    bar.hidden = false;
    const isArrow = target.type === 'arrow';
    const kind = target.type === 'note' ? target.note.kind : 'arrow';
    const agent = target.type === 'note' && target.note.source === 'agent' && !target.note.edited;
    title.textContent = kind === 'arrow' ? 'Arrow' : kind === 'link' ? 'Link card' : `${agent ? 'Agent ' : ''}${NOTE_LABEL[kind]}`;
    bar.setAttribute('aria-label', kind === 'arrow' ? 'Selected arrow' : `Selected ${kind === 'link' ? 'link card' : NOTE_LABEL[kind]}`);
    edit.el.hidden = target.type === 'note' && kind === 'link' && !target.openable;
    edit.set({ label: isArrow ? 'Label' : kind === 'link' ? 'Open' : 'Edit' });
    size.el.hidden = kind !== 'note';
    colour.el.hidden = kind !== 'sticky';
    shape.el.hidden = !isArrow;
    if (target.type === 'arrow') shape.set({ label: target.arrow.shape === 'straight' ? 'Right angles' : 'Straight line' });
    arrow.el.hidden = isArrow;
    lock.el.hidden = isArrow;
    if (target.type === 'note') {
      const name = target.note.kind === 'link' ? 'card' : NOTE_LABEL[target.note.kind];
      lock.set({ label: target.locked ? 'Unlock' : 'Lock', title: `${target.locked ? 'Unlock' : 'Lock'} this ${name} (Ctrl or ⌘+Shift+L)` });
    }
    const area = surfaceSize();
    const spot = toolbarSpot(rect, { w: bar.offsetWidth, h: bar.offsetHeight }, { w: area.width, h: area.height });
    bar.style.transform = `translate(${Math.round(spot.x)}px, ${Math.round(spot.y)}px)`;
    bar.dataset.side = spot.side;
    row.mark();
    yieldCorner(bar);
  };

  return {
    show,
    hide: () => {
      current = null;
      bar.hidden = true;
      yieldCorner(bar);
    },
    dispose: () => bar.remove(),
  };
};
