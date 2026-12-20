// The page library's "Make something new" row (Phase 4 V1): one tile per type this build can make, in library order,
// then Something else. The row is one tab stop (roving tabindex): the arrow keys move between tiles, Home and End
// jump to the ends, Enter or Space opens. It scrolls sideways at narrow widths, with a fade on the side that has
// more, and never wraps. Hide folds it to its heading line and Show brings it back, remembered per surface
// (`library-make-row:page`). The first-run empty state mounts its own copy with no Hide. A tile whose type starts from
// a file (Data) also takes a dropped file: it lights up while a file is over it and opens its New flow with the file.

import { createScope, h } from '../components/dom.ts';
import { markIcon } from '../components/icons.ts';
import { host } from '../guest.ts';
import type { NewEntry } from '../model/new-model.ts';

export const MAKE_ROW_STORAGE_KEY = 'library-make-row:page';
const MAKE_ROW_TITLE = 'Make something new';

/** The types whose New flow starts from a file, so their tile takes a drop. */
const TAKES_A_FILE: ReadonlySet<string> = new Set(['data']);

export type MakeRowOptions = {
  entries: readonly NewEntry[];
  /** `prefill.file`: a file dropped on the tile. */
  onPick: (id: NewEntry['id'], prefill?: { file: File }) => void;
  /** The library's row: Hide and Show, remembered. The empty state's copy has neither. */
  hideable: boolean;
};

export type MakeRowHandle = {
  el: HTMLElement;
  /** Mark the tile of the type the library is filtered to (none for All types). */
  setCurrent: (id: string | null) => void;
  dispose: () => void;
};

let rowCount = 0;

export const mountMakeRow = (options: MakeRowOptions): MakeRowHandle => {
  const scope = createScope();
  rowCount += 1;
  const headingId = `dc-make-h-${rowCount}`;
  const tilesId = `dc-make-tiles-${rowCount}`;
  let focusIndex = 0;

  const tiles = options.entries.map((entry, index) => {
    const tile = h(
      'button',
      {
        type: 'button',
        class: 'dc-make-tile',
        'data-type': entry.id,
        tabindex: index === 0 ? '0' : '-1',
        'aria-label': entry.disabled ? `${entry.aria}. ${entry.reason ?? ''}` : entry.aria,
        title: `${entry.name}: ${entry.hint}`,
        'aria-disabled': entry.disabled ? 'true' : null,
      },
      h('span', { class: 'dc-type-plate dc-make-plate' }, markIcon(entry.mark, 16)),
      h('span', { class: 'dc-make-text' }, h('span', { class: 'dc-make-name' }, entry.name), h('span', { class: 'dc-make-hint' }, entry.disabled ? entry.reason ?? '' : entry.hint)),
    );
    tile.addEventListener('click', () => {
      focusIndex = index;
      syncTabStops();
      if (!entry.disabled) options.onPick(entry.id);
    });
    tile.addEventListener('focus', () => {
      focusIndex = index;
      syncTabStops();
    });
    if (TAKES_A_FILE.has(entry.id) && !entry.disabled) {
      const carriesFiles = (event: DragEvent): boolean => [...(event.dataTransfer?.types ?? [])].includes('Files');
      tile.addEventListener('dragenter', (event) => {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        tile.dataset.dropOver = 'true';
      });
      tile.addEventListener('dragover', (event) => {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      });
      tile.addEventListener('dragleave', () => delete tile.dataset.dropOver);
      tile.addEventListener('drop', (event) => {
        delete tile.dataset.dropOver;
        const file = event.dataTransfer?.files[0];
        if (!file) return;
        event.preventDefault();
        options.onPick(entry.id, { file });
      });
    }
    return tile;
  });

  const syncTabStops = (): void => {
    tiles.forEach((tile, index) => tile.setAttribute('tabindex', index === focusIndex ? '0' : '-1'));
  };

  const strip = h('div', { class: 'dc-make-tiles', id: tilesId, role: 'toolbar', 'aria-labelledby': headingId, 'aria-orientation': 'horizontal' }, ...tiles);
  strip.addEventListener('keydown', (event) => {
    const last = tiles.length - 1;
    let next: number | null = null;
    if (event.key === 'ArrowRight') next = focusIndex >= last ? 0 : focusIndex + 1;
    else if (event.key === 'ArrowLeft') next = focusIndex <= 0 ? last : focusIndex - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    if (next === null) return;
    event.preventDefault();
    focusIndex = next;
    syncTabStops();
    const tile = tiles[next];
    tile?.focus();
    tile?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });

  // The fades say there is more to one side; none when every tile fits.
  const rail = h('div', { class: 'dc-make-rail', 'data-fade-start': 'false', 'data-fade-end': 'false' }, strip);
  const paintFades = (): void => {
    const room = strip.scrollWidth - strip.clientWidth;
    rail.dataset.fadeStart = String(room > 1 && strip.scrollLeft > 1);
    rail.dataset.fadeEnd = String(room > 1 && strip.scrollLeft < room - 1);
  };
  strip.addEventListener('scroll', paintFades, { passive: true });
  const sizes = new ResizeObserver(paintFades);
  sizes.observe(strip);
  scope.add(() => sizes.disconnect());

  const heading = h('h2', { class: 'dc-make-title', id: headingId }, MAKE_ROW_TITLE);
  const head = h('div', { class: 'dc-make-head' }, heading);
  const fold = h('div', { class: 'dc-make-fold' }, h('div', { class: 'dc-make-clip' }, rail));
  const el = h('section', { class: 'dc-make', 'aria-labelledby': headingId, 'data-folded': 'false' }, head, fold);

  if (options.hideable) {
    const toggle = h('button', { type: 'button', class: 'dc-make-toggle', 'aria-controls': tilesId, 'aria-expanded': 'true' }, 'Hide');
    head.append(toggle);
    const setFolded = (folded: boolean): void => {
      el.dataset.folded = String(folded);
      toggle.textContent = folded ? 'Show' : 'Hide';
      toggle.setAttribute('aria-expanded', String(!folded));
      toggle.setAttribute('aria-label', folded ? 'Show the Make something new tiles' : 'Hide the Make something new tiles');
      // Folded tiles leave the tab order with the row.
      fold.inert = folded;
    };
    setFolded(false);
    toggle.addEventListener('click', () => {
      const folded = el.dataset.folded !== 'true';
      // Eased only from a press: the remembered state arrives without motion, so the page never jumps on load.
      el.dataset.animate = 'true';
      setFolded(folded);
      void host.storage.set(MAKE_ROW_STORAGE_KEY, folded ? 'hidden' : 'shown');
    });
    host.storage.get(MAKE_ROW_STORAGE_KEY).then(
      (stored) => {
        if (stored === 'hidden' && el.dataset.animate !== 'true') setFolded(true);
      },
      // Unreadable: the row stays shown, the default.
      (error: unknown) => console.warn('design chamber: the Make something new setting could not be read', error),
    );
  }
  requestAnimationFrame(paintFades);

  return {
    el,
    setCurrent: (id) => {
      for (const tile of tiles) {
        if (id !== null && tile.dataset.type === id) tile.setAttribute('aria-current', 'true');
        else tile.removeAttribute('aria-current');
      }
    },
    dispose: () => {
      scope.dispose();
      el.remove();
    },
  };
};
