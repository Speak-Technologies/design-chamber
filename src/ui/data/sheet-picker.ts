// Which sheet of a workbook: the radio list the import preview and Replace file… share. Visible sheets come first,
// hidden ones are marked in words, and the picked one says so. Arrows, Home and End move the pick.

import { mountBadge } from '@openchamber/sdk/ui';

import { h } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import { btn } from '../components/kit.ts';
import { firstSheetName, sheetMetaLine, type PreviewSheet } from '../model/data-import-model.ts';

export type SheetPicker = {
  el: HTMLElement;
  paint: (sheets: readonly PreviewSheet[], selected: string | null) => void;
  setDisabled: (disabled: boolean) => void;
  focusPicked: () => void;
};

export const mountSheetPicker = (onPick: (name: string) => void, locale: string): SheetPicker => {
  const list = h('div', { class: 'dc-sys-options', role: 'radiogroup', 'aria-label': 'Which sheet?' });
  const el = h('div', { class: 'dc-pick' }, h('p', { class: 'dc-data-import-caption' }, 'Which sheet?'), list);
  let disabled = false;
  const focusPicked = (): void => list.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  list.addEventListener('keydown', (event) => {
    if (disabled || !['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
    const items = [...list.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    event.preventDefault();
    let next = at;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = (at + 1) % items.length;
    else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = (at - 1 + items.length) % items.length;
    else if (event.key === 'Home') next = 0;
    else next = items.length - 1;
    const name = items[next]?.dataset.sheet;
    if (name === undefined) return;
    onPick(name);
    focusPicked();
  });
  return {
    el,
    focusPicked,
    paint: (sheets, selected) => {
      const hadFocus = list.contains(document.activeElement);
      list.replaceChildren(
        ...sheets.map((sheet) => {
          const on = sheet.name === selected;
          const meta = sheetMetaLine(sheet, locale);
          const badge = h('span');
          if (on) mountBadge(badge, { label: 'Picked', tone: 'success' });
          return h(
            'button',
            { type: 'button', class: 'dc-sys-option', role: 'radio', 'aria-checked': on ? 'true' : 'false', tabindex: on ? '0' : '-1', 'data-sheet': sheet.name, disabled, onClick: () => onPick(sheet.name) },
            h('span', { class: 'dc-data-file-mark', 'aria-hidden': 'true' }, icon('table', 16)),
            h('span', { class: 'dc-data-file-text' }, h('span', { class: 'dc-data-file-name' }, sheet.name), meta === '' ? null : h('span', { class: 'dc-data-file-meta' }, meta)),
            badge,
          );
        }),
      );
      if (hadFocus) focusPicked();
    },
    setDisabled: (next) => {
      disabled = next;
      for (const radio of list.querySelectorAll<HTMLButtonElement>('[role="radio"]')) radio.disabled = next;
    },
  };
};

/** Replace file… on a workbook that lost the stored sheet. `answer` is the picked sheet, or null on Cancel. */
export const askSheet = (options: { sheets: readonly PreviewSheet[]; missing: string; phone: boolean; locale: string }): { el: HTMLElement; answer: Promise<string | null>; cancel: () => void; focus: () => void } => {
  let picked = firstSheetName(options.sheets);
  let done: (sheet: string | null) => void = () => undefined;
  const answer = new Promise<string | null>((resolve) => {
    done = resolve;
  });
  const picker = mountSheetPicker((name) => {
    picked = name;
    picker.paint(options.sheets, picked);
  }, options.locale);
  picker.paint(options.sheets, picked);
  const size = options.phone ? 'default' : 'xs';
  const use = btn({ label: 'Use this sheet', variant: 'default', size, onClick: () => done(picked) });
  const cancel = btn({ label: 'Cancel', variant: 'ghost', size, onClick: () => done(null) });
  const el = h(
    'div',
    { class: 'dc-data-replace-sheet' },
    h('p', { class: 'dc-data-import-caption' }, `The sheet “${options.missing}” isn’t in this file. Pick the one to read now. The old file stays until you do.`),
    picker.el,
    h('div', { class: 'dc-data-source-actions' }, use.el, cancel.el),
  );
  return { el, answer, cancel: () => done(null), focus: picker.focusPicked };
};
