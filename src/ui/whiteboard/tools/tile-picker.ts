// A popover of picture tiles in named groups: the shape menu and the sticker picker (requirement spec "Shape menu",
// "Stickers and emoji"). Each tile is a button with a name for screen readers and a tooltip; one tile is the tab stop
// and the arrow keys move between them as the rows are laid out (Left and Right through reading order, Up and Down by
// column, Home, End, Page Up and Page Down by group), Enter or Space picks. Tiles are 44 px on a touch screen. The
// pictures are SVG built with `createElementNS` and `setAttribute` only; no markup is ever parsed.

import { h } from '../../components/dom.ts';
import { openPopover, type PopoverHandle } from '../../components/kit.ts';
import { moveTile, type TileKey } from '../../model/board/shapes-menu-model.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';

export type PickerTile = {
  id: string;
  /** The tile's name: its aria-label and tooltip ("Rounded rectangle"). */
  label: string;
  /** The key that picks it, shown in the tooltip ("R"). */
  hint?: string;
  /** The one now in use. */
  pressed?: boolean;
  /** Fill the tile's picture. The svg is `side` px square. */
  draw: (svg: SVGSVGElement, side: number) => void;
};

export type PickerGroup = { id: string; label: string; tiles: readonly PickerTile[] };

export type PickerOptions = {
  host: HTMLElement;
  anchor: HTMLElement;
  title: string;
  groups: readonly PickerGroup[];
  /** Show the tile's name under its picture (the sticker picker). */
  captions?: boolean;
  /** A touch screen: 44 px tiles. */
  coarse?: boolean;
  onPick: (id: string) => void;
  onClose?: () => void;
};

/** A new `<svg>` the tiles draw into. */
export const tileSvg = (side: number): SVGSVGElement => {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${side} ${side}`);
  svg.setAttribute('width', String(side));
  svg.setAttribute('height', String(side));
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.classList.add('dc-wb-pick-art');
  return svg;
};

/** A path element with its attributes set one by one. */
export const svgPath = (d: string, attrs: Readonly<Record<string, string>>): SVGPathElement => {
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', d);
  for (const [key, value] of Object.entries(attrs)) path.setAttribute(key, value);
  return path;
};

export const openTilePicker = (options: PickerOptions): PopoverHandle => {
  const popover = openPopover(options.host, options.anchor, { title: options.title, ...(options.onClose ? { onClose: options.onClose } : {}) });
  popover.el.classList.add('dc-wb-pick-pop');
  const side = options.coarse === true ? 40 : 32;
  const buttons: HTMLButtonElement[] = [];
  const sizes: number[] = [];
  const many = options.groups.length > 1;

  for (const group of options.groups) {
    const grid = h('div', { class: 'dc-wb-picks', role: 'group', 'aria-label': group.label });
    for (const tile of group.tiles) {
      const hint = tile.hint === undefined ? '' : ` (${tile.hint})`;
      const button = h('button', { type: 'button', class: 'oc-sdk dc-wb-pick', 'data-tile': tile.id, 'aria-label': tile.label, title: `${tile.label}${hint}`, 'aria-pressed': String(tile.pressed === true), tabindex: '-1' });
      const art = tileSvg(side);
      tile.draw(art, side);
      button.append(art);
      if (options.captions === true) button.append(h('span', { class: 'dc-wb-pick-caption' }, tile.label));
      if (tile.hint !== undefined) button.setAttribute('aria-keyshortcuts', tile.hint);
      button.addEventListener('click', () => {
        // Closed first: it gives the focus back to the button that opened it, and the pick may then move it on (to the board).
        popover.close();
        options.onPick(tile.id);
      });
      buttons.push(button);
      grid.append(button);
    }
    sizes.push(group.tiles.length);
    popover.body.append(many ? h('section', { class: 'dc-wb-pick-group' }, h('h3', { class: 'dc-wb-pick-title' }, group.label), grid) : grid);
  }

  const focusTile = (index: number): void => {
    buttons.forEach((b, i) => (b.tabIndex = i === index ? 0 : -1));
    buttons[index]?.focus();
  };

  /** How many tiles sit on one row, read from where the browser laid them out. */
  const columns = (): number => {
    let best = 1;
    let at = 0;
    for (const size of sizes) {
      const first = buttons[at];
      if (first !== undefined && size > 0) {
        const row = first.offsetTop;
        let n = 0;
        for (let i = at; i < at + size && buttons[i]?.offsetTop === row; i += 1) n += 1;
        best = Math.max(best, n);
      }
      at += size;
    }
    return best;
  };

  const rows = (): number[][] => {
    const cols = columns();
    const out: number[][] = [];
    let at = 0;
    for (const size of sizes) {
      for (let i = 0; i < size; i += cols) out.push(Array.from({ length: Math.min(cols, size - i) }, (_, k) => at + i + k));
      at += size;
    }
    return out;
  };
  const starts = (): number[] => {
    const out: number[] = [];
    let at = 0;
    for (const size of sizes) {
      out.push(at);
      at += size;
    }
    return out;
  };

  popover.body.addEventListener('keydown', (event) => {
    const at = buttons.indexOf(event.target as HTMLButtonElement);
    if (at < 0) return;
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    focusTile(moveTile(rows(), at, event.key as TileKey, starts()));
  });

  popover.reposition();
  // Focus the tile in use, else the first one.
  const now = buttons.findIndex((b) => b.getAttribute('aria-pressed') === 'true');
  focusTile(now >= 0 ? now : 0);
  return popover;
};
