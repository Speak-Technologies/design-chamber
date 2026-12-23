// A part's formulas (documentation/specs/phase-4-data.md "Calculated values with visible formulas"; technical AD-D14):
// each named formula the part draws from, in plain words and as written, and the engine's own reason when it can't be
// worked out (a missing column, a division by zero, the 2,000-part limit). On the full-screen page it hangs from the
// part's ⋯ button (the app's anchored popover); on the rail and the phone it is the bottom card, as the trace card is.
// The text is the agent's and the engine's: it is drawn with textContent, wraps and never makes the card scroll sideways.

import { h } from '../components/dom.ts';
import { openPopover, openSheet } from '../components/kit.ts';
import type { FormulaRow } from '../model/data-filters-model.ts';
import type { DataLayout } from '../model/data-view-model.ts';

export const FORMULA_TITLE = 'Formula';

export type FormulaCard = { close: () => void };

const rowOf = (row: FormulaRow): HTMLElement =>
  h(
    'section',
    { class: 'dc-data-formula', 'data-failed': String(row.reason !== null) },
    h('h3', { class: 'dc-data-formula-name' }, row.label),
    row.explain !== '' ? h('p', { class: 'dc-data-formula-words' }, row.explain) : null,
    row.text !== '' ? h('code', { class: 'dc-data-trace-code dc-data-formula-code' }, row.text) : null,
    row.reason !== null ? h('p', { class: 'dc-data-formula-reason' }, `This can’t be worked out: ${row.reason}.`) : null,
  );

export const openFormulaCard = (options: { host: HTMLElement; anchor: HTMLElement; layout: DataLayout; heading: string; rows: readonly FormulaRow[]; onClosed?: () => void }): FormulaCard => {
  const body = options.rows.length > 0 ? options.rows.map(rowOf) : [h('p', { class: 'dc-data-formula-words' }, 'This part has no named formula. Its number comes straight from the data.')];
  // One formula named like the part would say its name twice.
  const heading = options.rows.length === 1 && options.rows[0]?.label === options.heading ? '' : options.heading;
  if (options.layout === 'page') {
    const pop = openPopover(options.host, options.anchor, { title: FORMULA_TITLE, ...(options.onClosed ? { onClose: options.onClosed } : {}) });
    pop.el.classList.add('dc-data-trace', 'dc-data-formula-card');
    pop.body.append(...(heading === '' ? [] : [h('p', { class: 'dc-data-formula-part' }, heading)]), ...body);
    pop.reposition();
    queueMicrotask(() => pop.el.focus({ preventScroll: true }));
    return { close: () => pop.close() };
  }
  const sheet = openSheet(options.host, {
    title: FORMULA_TITLE,
    variant: 'bottom',
    ...(heading === '' ? {} : { subtitle: heading }),
    onClose: () => {
      options.onClosed?.();
      if (options.anchor.isConnected) options.anchor.focus({ preventScroll: true });
    },
  });
  sheet.el.classList.add('dc-data-trace', 'dc-data-formula-card');
  sheet.body.append(...body);
  return { close: () => sheet.close() };
};
