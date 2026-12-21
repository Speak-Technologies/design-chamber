// The board's colour grid, one for every colour picker on it: the format row's Colour (stickies, shapes, text, lines)
// and a table's Cell colour. Each colour is a button named in words ("Green"), pressed when it is the colour now, with
// a check on it (shape, not colour alone); a mixed selection presses none. With `none`, a "No colour" button in words
// comes first. Arrow keys move between the buttons (Up and Down by rows, as the grid is laid out), Home and End go to
// the ends; Enter or Space picks. The swatch colours are content (the palette's rendering), set at runtime.

import { h } from '../../components/dom.ts';
import { icon } from '../../components/icons.ts';
import type { Swatch } from './port.ts';

export type SwatchGridOptions = {
  swatches: readonly Swatch[];
  /** The colour now: a swatch name, null for none, or `mixed` when the selection differs. */
  current: string | null;
  /** The group's name for a screen reader ("Colours"). */
  label: string;
  /** The words of a first button that takes the colour off ("No colour"); none when omitted. */
  none?: string;
  onPick: (name: string | null) => void;
};

export const SWATCH_MIXED = 'mixed';

/** The grid of colour buttons. Focus it with `focusSwatchGrid` once it is in the page. */
export const mountSwatchGrid = (options: SwatchGridOptions): HTMLElement => {
  const { swatches, current } = options;
  const grid = h('div', { class: 'dc-wb-swatches', role: 'group', 'aria-label': options.label });
  if (options.none !== undefined) {
    const pressed = current === null;
    const chip = h('button', { type: 'button', class: 'oc-sdk dc-wb-swatch-btn dc-wb-swatch-none', 'aria-pressed': String(pressed), 'data-colour': '' }, h('span', { class: 'dc-wb-swatch', 'data-empty': 'true', 'aria-hidden': 'true' }), h('span', { class: 'dc-wb-swatch-word' }, options.none));
    if (pressed) chip.append(icon('check', 12));
    chip.addEventListener('click', () => options.onPick(null));
    grid.append(chip);
  }
  for (const swatch of swatches) {
    const pressed = swatch.name === current;
    const chip = h('button', { type: 'button', class: 'oc-sdk dc-wb-swatch-btn', 'aria-label': swatch.label, title: swatch.label, 'aria-pressed': String(pressed), 'data-colour': swatch.name });
    const mark = h('span', { class: 'dc-wb-swatch' });
    mark.style.setProperty('--dc-swatch', swatch.css);
    chip.append(mark);
    if (pressed) chip.append(icon('check', 12));
    chip.addEventListener('click', () => options.onPick(swatch.name));
    grid.append(chip);
  }
  grid.addEventListener('keydown', (event) => {
    const buttons = [...grid.querySelectorAll<HTMLButtonElement>('button')];
    const at = buttons.indexOf(event.target as HTMLButtonElement);
    if (at < 0) return;
    let next: HTMLButtonElement | undefined;
    if (event.key === 'ArrowRight') next = buttons[Math.min(buttons.length - 1, at + 1)];
    else if (event.key === 'ArrowLeft') next = buttons[Math.max(0, at - 1)];
    else if (event.key === 'Home') next = buttons[0];
    else if (event.key === 'End') next = buttons[buttons.length - 1];
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      // The nearest button in the row below or above, as the grid is drawn.
      const from = buttons[at]?.getBoundingClientRect();
      if (from !== undefined) {
        const down = event.key === 'ArrowDown';
        let best: { el: HTMLButtonElement; score: number } | null = null;
        for (const el of buttons) {
          const box = el.getBoundingClientRect();
          const dy = down ? box.top - from.bottom : from.top - box.bottom;
          if (dy < -1) continue;
          const score = dy * 1000 + Math.abs(box.left + box.width / 2 - (from.left + from.width / 2));
          if (best === null || score < best.score) best = { el, score };
        }
        next = best?.el;
      }
    } else return;
    event.preventDefault();
    event.stopPropagation();
    next?.focus();
  });
  return grid;
};

/** Focus the pressed colour, else the first button. */
export const focusSwatchGrid = (grid: HTMLElement): void => {
  (grid.querySelector<HTMLElement>('button[aria-pressed="true"]') ?? grid.querySelector<HTMLElement>('button'))?.focus();
};
