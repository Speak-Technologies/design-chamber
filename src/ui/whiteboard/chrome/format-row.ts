// The context formatting row (requirement spec "Selection model"; the task: colour, size, font family, align). It shows
// above the toolbar while the selection has something to format, and on a phone sits above the keyboard. The controls
// come from `formatControls`, so the row never offers a change an item would ignore. Each change is one set of
// operations handed to the editor, which makes one undo step of it.

import { h } from '../../components/dom.ts';
import { icon } from '../../components/icons.ts';
import { openMenu, openPopover, type MenuEntry, type PopoverHandle } from '../../components/kit.ts';
import { ALIGN_LABELS, ARROW_LABELS, WEIGHTS, WEIGHT_LABELS, arrowPatch, lineTargets, lineValues, type Arrows, type Weight, FONT_CHOICES, FONT_LABELS, SIZE_MARKS, altOps, formatControls, mediaTarget, formatLabel, formatOps, formatValues, hasFormatControls, selectionActions, selectionLabel, type Align, type FormatControls } from './format-model.ts';
import { focusSwatchGrid, mountSwatchGrid, SWATCH_MIXED } from './swatch-grid.ts';
import { openShapesMenu } from '../tools/shapes-menu.ts';
import { optionButtons, optionKinds, optionsSignature, optionTool, type OptionHooks } from './tool-options.ts';
import { effectiveMode } from './toolbar.ts';
import { BOARD_TOOL_SET, shapeTileKeys, toolDef, type ToolSet } from './toolbar-model.ts';
import type { BoardFont, BoardItem } from '../../../shared/board/schema.ts';
import { BOARD_TITLE_MAX } from '../../../shared/limits.ts';
import type { ChromeActions, ChromeState, ExtraControl, FormatChange, Swatch } from './port.ts';

export type FormatRowHandle = {
  el: HTMLElement;
  update: (state: ChromeState) => void;
  /** The row's buttons in order while it shows, for the keyboard route into a selected item's toolbar. */
  controls: () => HTMLElement[];
  dispose: () => void;
};

const ALIGNS: readonly Align[] = ['left', 'center', 'right'];

/** `coarse`: a touch screen, where the row also has Duplicate and Delete (no Delete key or Ctrl+D there). `set`: the tools whose options it shows. */
export const mountFormatRow = (actions: ChromeActions, popupHost: () => HTMLElement, initial: ChromeState, coarse = false, set: ToolSet = BOARD_TOOL_SET): FormatRowHandle => {
  let state = initial;
  let popover: PopoverHandle | null = null;
  let closeMenu: (() => void) | null = null;
  const el = h('div', { class: 'dc-wb-format', role: 'toolbar', 'aria-label': 'Format selection', hidden: true });

  /** Each control's `data-key`: the row draws again after a change, and focus stays on the same control. */
  const keyOf = (node: Element | null): string | null => (node instanceof HTMLElement && el.contains(node) ? (node.dataset.key ?? null) : null);
  const focusKey = (key: string): void => {
    const next = [...el.querySelectorAll<HTMLElement>('button')].find((button) => button.dataset.key === key);
    next?.focus({ preventScroll: true });
  };
  /** After a popover's pick: its button may have been drawn again, so focus goes to the one there now. */
  const backTo = (key: string): void => {
    const active = el.ownerDocument.activeElement;
    if (active === null || active === el.ownerDocument.body || !active.isConnected) focusKey(key);
    toBoard();
  };

  /** Picked with the mouse or a finger: the board has the keyboard again, so Delete and Ctrl+Z are the item's. By keys, focus stays in the row. */
  let byPointer = false;
  const onPointer = (): void => void (byPointer = true);
  const onKeys = (): void => void (byPointer = false);
  el.ownerDocument.addEventListener('pointerdown', onPointer, true);
  el.ownerDocument.addEventListener('keydown', onKeys, true);
  const toBoard = (): void => {
    if (byPointer) actions.focusBoard();
  };

  const change = (next: FormatChange): void => {
    const ops = formatOps(state.selection.items, next);
    if (ops.length > 0) actions.applyOps(ops, formatLabel(next));
  };

  const swatchesOf = (controls: FormatControls): readonly Swatch[] => (controls.color === 'ink' ? state.palettes.ink : state.palettes.block);

  const colorButton = (controls: FormatControls, current: string | null): HTMLButtonElement => {
    const swatches = swatchesOf(controls);
    const now = swatches.find((swatch) => swatch.name === current);
    const dot = h('span', { class: 'dc-wb-swatch', 'data-empty': now ? 'false' : 'true', 'aria-hidden': 'true' });
    if (now) dot.style.setProperty('--dc-swatch', now.css);
    const button = h('button', { type: 'button', class: 'oc-sdk dc-wb-fmt', 'data-key': 'color', 'aria-label': `Colour: ${now ? now.label : current === null ? 'mixed' : 'custom'}`, title: 'Colour', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' }, dot, icon('chevron', 10));
    button.addEventListener('click', () => {
      if (popover) {
        popover.close();
        popover = null;
        return;
      }
      popover = openPopover(popupHost(), button, { title: 'Colour', onClose: () => (popover = null) });
      // A mixed selection (null here) presses no colour.
      const grid = mountSwatchGrid({
        swatches,
        current: current ?? SWATCH_MIXED,
        label: 'Colours',
        onPick: (name) => {
          if (name !== null) change({ control: 'color', value: name });
          popover?.close();
          backTo('color');
        },
      });
      popover.body.append(grid);
      popover.reposition();
      focusSwatchGrid(grid);
    });
    return button;
  };

  /** `spoken`: the value in words for a screen reader ("Small"), or null when there is none to say (unset or differing). */
  const menuButton = (name: string, shown: string, spoken: string | null, entries: MenuEntry[], onSelect: (id: string) => void, className = ''): HTMLButtonElement => {
    const button = h('button', { type: 'button', class: `oc-sdk dc-wb-fmt ${className}`.trim(), 'data-key': name.toLowerCase(), 'aria-label': spoken === null ? name : `${name}: ${spoken}`, title: name, 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, h('span', { class: 'dc-wb-fmt-text' }, shown), icon('chevron', 10));
    button.addEventListener('click', () => {
      closeMenu?.();
      closeMenu = openMenu(button, entries, (id) => {
        onSelect(id);
        toBoard();
      });
    });
    return button;
  };

  /** Alt text: what a screen reader says for the picture or video. One undo step on Save. */
  const altButton = (item: BoardItem): HTMLButtonElement => {
    const now = typeof item.alt === 'string' ? item.alt : '';
    const button = h('button', { type: 'button', class: 'oc-sdk dc-wb-fmt', 'data-action': 'alt', 'data-key': 'alt', 'aria-label': now === '' ? 'Alt text: none' : `Alt text: ${now}`, title: 'Alt text (F2)', 'aria-keyshortcuts': 'F2', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' }, h('span', { class: 'dc-wb-fmt-text' }, 'Alt text'));
    button.addEventListener('click', () => {
      if (popover) {
        popover.close();
        popover = null;
        return;
      }
      popover = openPopover(popupHost(), button, { title: 'Alt text', onClose: () => (popover = null) });
      const hintId = `dc-wb-alt-hint-${item.id}`;
      const area = h('textarea', { class: 'oc-sdk oc-sdk-input dc-textarea dc-wb-alt-input', rows: 3, maxlength: String(BOARD_TITLE_MAX), 'aria-label': 'Alt text', 'aria-describedby': hintId, placeholder: 'Describe what it shows' });
      area.value = now;
      const save = (): void => {
        const ops = altOps(item, area.value);
        if (ops.length > 0) actions.applyOps(ops, 'Change alt text');
        popover?.close();
        backTo('alt');
      };
      area.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
          event.preventDefault();
          save();
        }
      });
      const saveButton = h('button', { type: 'button', class: 'oc-sdk oc-sdk-btn', 'data-variant': 'default', 'data-size': 'sm', 'data-emphasis': 'primary' }, 'Save');
      saveButton.addEventListener('click', save);
      popover.body.append(h('label', { class: 'dc-wb-alt' }, area, h('span', { id: hintId, class: 'dc-wb-alt-hint' }, 'Screen readers say this. Leave it empty if the picture is only decoration.')));
      popover.foot.append(saveButton);
      popover.reposition();
      area.focus();
      area.select();
    });
    return button;
  };

  /** A button an organising part adds (Link, Arrange): reachable by keys even when it can't act, and says why. */
  const extraButton = (control: ExtraControl): HTMLButtonElement => {
    const button = h('button', { type: 'button', class: 'oc-sdk dc-wb-fmt', 'data-action': control.key, 'data-key': control.key, 'aria-label': control.aria, title: control.disabled ?? control.title ?? control.aria }, control.icon ? icon(control.icon, 16) : null, control.text === '' ? null : h('span', { class: 'dc-wb-fmt-text' }, control.text));
    if (control.popup !== undefined) {
      button.setAttribute('aria-haspopup', control.popup);
      button.setAttribute('aria-expanded', 'false');
    }
    if (control.pressed !== undefined) button.setAttribute('aria-pressed', String(control.pressed));
    if (control.disabled) button.setAttribute('aria-disabled', 'true');
    button.addEventListener('click', () => {
      if (control.disabled) {
        actions.say?.(control.disabled);
        return;
      }
      control.run(button);
    });
    return button;
  };

  /** What the tool-option buttons (brush, route, shape) need: one box at a time, focus back to the button after a pick. */
  const optionHooks = (): OptionHooks => ({
    state,
    actions,
    popup: (anchor, title, build) => {
      if (popover) {
        popover.close();
        popover = null;
        return;
      }
      const key = anchor.dataset.key ?? '';
      popover = openPopover(popupHost(), anchor, { title, onClose: () => (popover = null) });
      const focus = build(popover.body, () => {
        popover?.close();
        backTo(key);
      });
      popover.reposition();
      if (focus !== null) focusSwatchGrid(focus);
    },
    menu: (anchor, entries, onSelect) => {
      closeMenu?.();
      closeMenu = openMenu(anchor, entries, (id) => {
        onSelect(id);
        toBoard();
      });
    },
    shapes: (anchor, current, onPick) => {
      if (popover) {
        popover.close();
        popover = null;
        return;
      }
      const key = anchor.dataset.key ?? '';
      popover = openShapesMenu({
        host: popupHost(),
        anchor,
        current,
        coarse: coarse || state.layout === 'phone',
        keys: shapeTileKeys(set),
        onPick: (choice) => {
          onPick(choice);
          backTo(key);
        },
        onClose: () => (popover = null),
      });
    },
  });

  /** What the row last drew from. Kept, not worked out again: a widget's timer changes its buttons without changing any item. */
  let drawn = '';

  const render = (): void => {
    drawn = signature(state) + extraKey(state);
    const items = state.selection.items;
    const controls = formatControls(items);
    const kinds = effectiveMode(state) === 'edit' ? optionKinds(optionTool(state.tool, set), items, state.connector) : [];
    const touch = selectionActions(items, coarse || state.layout === 'phone');
    const media = mediaTarget(items);
    const extra = effectiveMode(state) === 'edit' && items.length > 0 ? (actions.extraControls?.(items) ?? []) : [];
    const show = effectiveMode(state) === 'edit' && (kinds.length > 0 || (items.length > 0 && (hasFormatControls(controls) || touch.length > 0 || media !== null || extra.length > 0)));
    // Focus on a control stays on it (or the one in its place) when the row draws again.
    const had = keyOf(el.ownerDocument.activeElement);
    el.hidden = !show;
    if (!show) {
      if (had !== null) actions.focusBoard();
      popover?.close(false);
      popover = null;
      el.replaceChildren();
      return;
    }
    el.setAttribute('aria-label', items.length === 0 ? `${toolDef(state.tool, set).label} options` : `Format: ${selectionLabel(items).toLowerCase()}`);
    const values = formatValues(items);
    const nodes: HTMLElement[] = [];
    // A tool's own options (brush, width and colour of the next line; how a connector runs; the shape) come first.
    nodes.push(...optionButtons(kinds, optionHooks()));
    if (controls.color !== null) nodes.push(colorButton(controls, values.color));
    // A connector's own look: arrowheads, thickness, dashes and its label.
    const lines = lineTargets(items);
    const apply = actions.applyStyle;
    if (lines.length > 0 && apply !== undefined) {
      const line = lineValues(items);
      const arrows = line.arrows === null ? null : ARROW_LABELS[line.arrows];
      nodes.push(menuButton('Arrows', arrows ?? 'Arrows', arrows ?? 'mixed', (Object.keys(ARROW_LABELS) as Arrows[]).map((id) => ({ id, label: ARROW_LABELS[id] })), (id) => apply(arrowPatch(id as Arrows, state.selection.items))));
      const weight = line.weight === null ? null : WEIGHT_LABELS[line.weight];
      nodes.push(menuButton('Thickness', weight ?? 'Thickness', weight ?? 'mixed', WEIGHTS.map((id) => ({ id: String(id), label: WEIGHT_LABELS[id] })), (id) => apply({ weight: Number(id) as Weight })));
      const dashed = h('button', { type: 'button', class: 'oc-sdk dc-wb-fmt', 'data-key': 'dashed', 'aria-label': 'Dashed line', title: 'Dashed line', 'aria-pressed': String(line.dashed === true) }, h('span', { class: 'dc-wb-fmt-text' }, 'Dashed'));
      dashed.addEventListener('click', () => apply({ lineStyle: line.dashed === true ? 'solid' : 'dashed' }));
      nodes.push(dashed);
      const only = lines.length === 1 ? lines[0] : undefined;
      if (only !== undefined && actions.editLabel !== undefined) {
        const named = typeof only.label === 'string' && only.label.trim() !== '';
        const label = h('button', { type: 'button', class: 'oc-sdk dc-wb-fmt', 'data-key': 'label', 'aria-label': named ? 'Edit label' : 'Add label', title: 'Label (Enter or double-click)' }, h('span', { class: 'dc-wb-fmt-text' }, 'Label'));
        label.addEventListener('click', () => actions.editLabel?.(only.id));
        nodes.push(label);
      }
    }
    if (controls.size !== null) {
      const sizes = controls.size;
      const shown = values.size === null ? 'Size' : ((Object.hasOwn(SIZE_MARKS, values.size) ? SIZE_MARKS[values.size] : undefined) ?? values.size);
      // Said like Colour: the size, or mixed when the selected items differ.
      const spoken = values.size === null ? 'mixed' : (sizes.find((option) => option.value === values.size)?.label ?? shown);
      nodes.push(menuButton('Size', shown, spoken, sizes.map((option) => ({ id: option.value, label: option.label, hint: SIZE_MARKS[option.value] ?? '' })), (id) => change({ control: 'size', value: id }), 'dc-wb-fmt-size'));
    }
    if (controls.font) {
      const shown = values.font === null ? 'Font' : FONT_LABELS[values.font];
      nodes.push(menuButton('Font', shown, values.font === null ? null : shown, FONT_CHOICES.map((font) => ({ id: font, label: FONT_LABELS[font] })), (id) => change({ control: 'font', value: id as BoardFont }), 'dc-wb-fmt-font'));
    }
    if (controls.align) {
      const group = h('span', { class: 'dc-wb-fmt-group', role: 'group', 'aria-label': 'Alignment' });
      for (const align of ALIGNS) {
        const button = h('button', { type: 'button', class: 'oc-sdk dc-wb-fmt dc-wb-fmt-icon', 'data-key': `align-${align}`, 'aria-label': ALIGN_LABELS[align], title: ALIGN_LABELS[align], 'aria-pressed': String(values.align === align) }, icon(align === 'left' ? 'align-left' : align === 'center' ? 'align-center' : 'align-right', 16));
        button.addEventListener('click', () => {
          change({ control: 'align', value: align });
          toBoard();
        });
        group.append(button);
      }
      nodes.push(group);
    }
    if (media !== null) {
      nodes.push(altButton(media));
      if (actions.replaceMedia !== undefined) {
        const replace = h('button', { type: 'button', class: 'oc-sdk dc-wb-fmt', 'data-action': 'replace', 'data-key': 'replace', 'aria-label': media.type === 'video' ? 'Replace video file' : 'Replace picture file', title: 'Replace file' }, h('span', { class: 'dc-wb-fmt-text' }, 'Replace file'));
        replace.addEventListener('click', () => actions.replaceMedia?.(media.id));
        nodes.push(replace);
      }
      if (actions.cropMedia !== undefined && media.type === 'image') {
        const crop = h('button', { type: 'button', class: 'oc-sdk dc-wb-fmt', 'data-action': 'crop', 'data-key': 'crop', 'aria-label': 'Crop picture', title: 'Crop (double-click or Enter)' }, h('span', { class: 'dc-wb-fmt-text' }, 'Crop'));
        crop.addEventListener('click', () => actions.cropMedia?.(media.id));
        nodes.push(crop);
      }
    }
    // Organising controls (Link, Arrange): a part of the board's own, drawn like the rest of the row.
    for (const control of extra) nodes.push(extraButton(control));
    if (touch.length > 0) {
      const group = h('span', { class: 'dc-wb-fmt-group', role: 'group', 'aria-label': 'Selection' });
      for (const action of touch) {
        const button = h('button', { type: 'button', class: 'oc-sdk dc-wb-fmt dc-wb-fmt-icon', 'data-action': action.id, 'data-key': action.id, 'aria-label': action.aria, title: action.label }, icon(action.id === 'delete' ? 'trash' : 'copy', 16));
        button.addEventListener('click', () => (action.id === 'delete' ? actions.deleteSelection() : actions.duplicateSelection()));
        group.append(button);
      }
      // With nothing to format, the group starts the row: no divider before it.
      if (nodes.length === 0) group.classList.add('dc-wb-fmt-group-first');
      nodes.push(group);
    }
    el.replaceChildren(...nodes);
    if (had !== null) {
      focusKey(had);
      if (keyOf(el.ownerDocument.activeElement) === null) el.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    }
  };

  /** What the organising controls say now, so the row draws again when a link or a lock changes what they offer. */
  const extraKey = (at: ChromeState): string => (effectiveMode(at) === 'edit' && at.selection.items.length > 0 ? JSON.stringify((actions.extraControls?.(at.selection.items) ?? []).map((c) => [c.key, c.text, c.aria, c.disabled ?? null, c.pressed ?? null])) : '');

  const onKeydown = (event: KeyboardEvent): void => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    const focusable = [...el.querySelectorAll<HTMLButtonElement>('button')];
    const at = focusable.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    event.preventDefault();
    focusable[(at + (event.key === 'ArrowRight' ? 1 : -1) + focusable.length) % focusable.length]?.focus();
  };
  el.addEventListener('keydown', onKeydown);

  render();
  return {
    el,
    controls: () => (el.hidden ? [] : [...el.querySelectorAll<HTMLButtonElement>('button')].filter((button) => !button.disabled)),
    update: (next) => {
      // Rebuild only when something the row shows changed: a camera or zoom update must not close an open menu.
      const paletteBefore = paletteKey(state);
      state = next;
      // An open colour list would keep the other rendering's swatches.
      if (paletteKey(next) !== paletteBefore) {
        popover?.close(false);
        popover = null;
      }
      if (signature(next) + extraKey(next) !== drawn) render();
    },
    dispose: () => {
      popover?.close(false);
      closeMenu?.();
      el.removeEventListener('keydown', onKeydown);
      el.ownerDocument.removeEventListener('pointerdown', onPointer, true);
      el.ownerDocument.removeEventListener('keydown', onKeys, true);
    },
  };
};

/** What the row draws from: the selected items' formatting, the palettes and whether editing is on. */
const signature = (state: ChromeState): string =>
  JSON.stringify([effectiveMode(state), state.layout, state.selection.items.map((item) => [item.id, item.type, item.lock, item.color, item.size, item.textSize, item.font, item.align, item.type === 'connector' ? [item.line, item.heads, item.label] : null, item.alt, item.src, item.shape, item.route]), paletteKey(state), optionsSignature(state)]);

/** The swatches' names and colours: a light or dark switch changes the colours, so the row draws again. */
const paletteKey = (state: ChromeState): string => [...state.palettes.block, ...state.palettes.ink].map((swatch) => `${swatch.name}:${swatch.css}`).join(',');
