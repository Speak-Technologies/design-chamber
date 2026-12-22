// The dialogs of sizes (Phase 4 WP-C4): the Add size and Change size picker, and the one-field dialog Save as a size and
// Rename size share. A page opens them as a dialog, the rail as a full sheet and a phone as a bottom sheet (`variant`). They only
// draw and report: each `submit` answers with the refusal sentence, or null when the change went through. A refusal stays under
// the field it is about and everything typed or picked stays, so the user can fix it and press again. All the rules (the groups,
// the bounds, the sentences) are in `model/size-presets.ts`.

import type { SizeAction } from '../../shared/api.ts';
import type { PaperOrientation, Viewport, ViewportKind } from '../../shared/types.ts';
import { h, nextId } from '../components/dom.ts';
import { btn, openSheet, type SheetHandle, type SheetVariant } from '../components/kit.ts';
import { changeChoices, customChange, customViewport, presetGroups, type PresetChoice, type PresetGroup } from '../model/size-presets.ts';

const CUSTOM = 'custom';

export type PickerOptions = {
  host: HTMLElement;
  variant: SheetVariant;
  mode: 'add' | 'change';
  screenTitle: string;
  /** The size being changed (change mode). */
  current: Viewport | null;
  /** The sizes the screen shows now, and every size the design has (add mode). */
  shown: readonly Viewport[];
  designSizes: readonly Viewport[];
  capped: boolean;
  /** Send the action. Resolves to the refusal sentence, or null when it went through (the dialog closes). */
  submit: (action: SizeAction) => Promise<string | null>;
  onClose: () => void;
};

const KINDS: { id: ViewportKind; label: string }[] = [
  { id: 'fixed', label: 'Screen' },
  { id: 'responsive', label: 'Responsive' },
  { id: 'print', label: 'Print' },
];

/** The Add size / Change size picker: presets in groups, a custom size, one primary button that says what is missing until a size is chosen. */
export const openSizePicker = (options: PickerOptions): SheetHandle => {
  const adding = options.mode === 'add';
  const sheet = openSheet(options.host, {
    title: adding ? `Add a size to ${options.screenTitle}` : `Change the size of ${options.screenTitle}`,
    subtitle: adding ? undefined : options.current === null ? undefined : `Now ${options.current.label}, ${options.current.width} × ${options.current.height}`,
    variant: options.variant,
    onClose: options.onClose,
  });
  const uid = nextId('dc-size');
  let orientation: PaperOrientation = options.current?.orientation ?? 'portrait';
  let picked: string | null = null;
  let busy = false;
  let kind: ViewportKind = options.current?.kind ?? 'fixed';

  const problem = h('p', { class: 'dc-form-error dc-size-problem', role: 'alert', hidden: true, id: `${uid}-problem` });
  const groupsHost = h('div', { class: 'dc-size-groups' });

  // ---- custom fields (kept across a repaint of the groups)
  const field = (label: string, input: HTMLInputElement, hint?: string): HTMLElement =>
    h('label', { class: 'dc-size-field' }, h('span', { class: 'oc-sdk-field-label' }, label), input, hint ? h('span', { class: 'dc-size-hint' }, hint) : null);
  const text = (name: string, mode: 'text' | 'numeric', max: number): HTMLInputElement => {
    const input = h('input', { class: 'dc-wall-input dc-size-input', type: 'text', inputmode: mode, maxlength: String(max), spellcheck: 'false', autocomplete: 'off', 'aria-label': name, 'aria-describedby': `${uid}-problem` });
    input.addEventListener('input', () => {
      say(null);
      sync();
    });
    return input;
  };
  const nameInput = text('Name of the size', 'text', 80);
  const widthInput = text('Width in pixels', 'numeric', 6);
  const heightInput = text('Height in pixels', 'numeric', 6);
  if (options.current !== null) {
    widthInput.value = String(options.current.width);
    heightInput.value = String(options.current.height);
  }
  const kindRow = h('div', { class: 'dc-size-kinds', role: 'radiogroup', 'aria-label': 'Kind of size' });
  const paintKinds = (): void => {
    kindRow.replaceChildren(
      ...KINDS.map((one) => {
        const radio = h('input', { type: 'radio', class: 'dc-wall-radio', name: `${uid}-kind`, value: one.id, checked: one.id === kind });
        radio.addEventListener('change', () => {
          if (radio.checked) kind = one.id;
          say(null);
          sync();
        });
        return h('label', { class: 'dc-size-kind' }, radio, h('span', null, one.label));
      }),
    );
  };
  paintKinds();
  const customBox = h('div', { class: 'dc-size-custom', hidden: true }, adding ? field('Name', nameInput) : null, adding ? kindRow : null, h('div', { class: 'dc-size-pair' }, field('Width', widthInput, 'px'), field('Height', heightInput, 'px')));

  const say = (sentence: string | null, target: HTMLInputElement | null = null): void => {
    problem.textContent = sentence ?? '';
    problem.hidden = sentence === null;
    for (const input of [nameInput, widthInput, heightInput]) {
      if (sentence !== null && input === target) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    }
  };

  const groups = (): PresetGroup[] =>
    adding
      ? presetGroups({ shown: options.shown, orientation, capped: options.capped, designSizes: options.designSizes })
      : changeChoices(options.current ?? { id: '', label: '', width: 0, height: 0 }, { orientation });

  const choiceRow = (one: PresetChoice): HTMLElement => {
    const radio = h('input', { type: 'radio', class: 'dc-wall-radio', name: `${uid}-size`, value: one.id, checked: picked === one.id, disabled: one.off !== null });
    // An off choice stays on the page with its reason, reachable by keyboard focus on the row (a disabled radio is skipped by Tab, so the reason is also text).
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      picked = one.id;
      say(null);
      sync();
    });
    const row = h(
      'label',
      { class: 'dc-size-choice', 'data-off': one.off === null ? 'false' : 'true', title: one.off },
      radio,
      h('span', { class: 'dc-size-choice-text' }, h('span', { class: 'dc-size-choice-label' }, one.label), h('span', { class: 'dc-size-choice-detail' }, one.detail), one.off === null ? null : h('span', { class: 'dc-size-choice-off' }, one.off)),
    );
    return row;
  };

  const orientationRow = (): HTMLElement => {
    const row = h('div', { class: 'dc-size-orientation', role: 'radiogroup', 'aria-label': 'Paper orientation' });
    for (const value of ['portrait', 'landscape'] as const) {
      const radio = h('input', { type: 'radio', class: 'dc-wall-radio', name: `${uid}-orientation`, value, checked: orientation === value });
      radio.addEventListener('change', () => {
        if (!radio.checked) return;
        orientation = value;
        // The paper being picked turns with the page; keep it picked.
        paintGroups();
        sync();
      });
      row.append(h('label', { class: 'dc-size-kind' }, radio, h('span', null, value === 'portrait' ? 'Portrait' : 'Landscape')));
    }
    return row;
  };

  const paintGroups = (): void => {
    const blocks = groups().map((group) => {
      const titleId = `${uid}-${group.id}`;
      const rows = h('div', { class: 'dc-size-rows', role: 'group', 'aria-labelledby': titleId }, ...group.choices.map(choiceRow));
      return h(
        'section',
        { class: 'dc-size-group' },
        h('h3', { class: 'dc-size-group-title', id: titleId }, group.title),
        group.id === 'print' ? orientationRow() : null,
        rows,
        group.id === 'print' ? h('p', { class: 'dc-size-note' }, 'Margins come from the design’s own print styles.') : null,
      );
    });
    const custom = h('label', { class: 'dc-size-choice dc-size-choice-custom' }, customRadio, h('span', { class: 'dc-size-choice-text' }, h('span', { class: 'dc-size-choice-label' }, 'Custom size'), h('span', { class: 'dc-size-choice-detail' }, 'Type a width and a height')));
    groupsHost.replaceChildren(...blocks, h('section', { class: 'dc-size-group' }, h('h3', { class: 'dc-size-group-title' }, 'Your own'), custom, customBox));
  };

  const customRadio = h('input', { type: 'radio', class: 'dc-wall-radio', name: `${uid}-size`, value: CUSTOM, checked: false });
  customRadio.addEventListener('change', () => {
    if (!customRadio.checked) return;
    picked = CUSTOM;
    say(null);
    sync();
    (adding ? nameInput : widthInput).focus();
  });

  const cancel = btn({ label: 'Cancel', variant: 'ghost', onClick: () => sheet.close() });
  const confirm = btn({ label: adding ? 'Add size' : 'Change size', variant: 'default', emphasis: 'primary', onClick: () => void submit() });

  /** The pick, or why nothing can be sent yet (said in the button's title so a disabled button says what is missing). */
  const chosen = (): PresetChoice | null => groups().flatMap((group) => group.choices).find((one) => one.id === picked) ?? null;

  const sync = (): void => {
    customBox.hidden = picked !== CUSTOM;
    const missing = picked === null ? 'Choose a size first.' : null;
    confirm.set({ disabled: busy || missing !== null, title: missing ?? (adding ? 'Add this size to the screen' : 'Change the screen to this size') });
  };

  const submit = async (): Promise<void> => {
    if (busy) return;
    let action: SizeAction | null = null;
    if (picked === CUSTOM) {
      if (adding) {
        const result = customViewport({ label: nameInput.value, width: widthInput.value, height: heightInput.value, kind });
        if (!result.ok) {
          say(result.problem, result.field === 'label' ? nameInput : result.field === 'width' ? widthInput : heightInput);
          (result.field === 'label' ? nameInput : result.field === 'width' ? widthInput : heightInput).focus();
          return;
        }
        action = { kind: 'add', viewport: result.viewport };
      } else if (options.current !== null) {
        const result = customChange(options.current, widthInput.value, heightInput.value);
        if (!result.ok) {
          say(result.problem, result.field === 'width' ? widthInput : heightInput);
          (result.field === 'width' ? widthInput : heightInput).focus();
          return;
        }
        action = { kind: 'change', viewport: options.current.id, width: result.width, height: result.height };
      }
    } else {
      const one = chosen();
      if (one === null) return;
      if (one.off !== null) {
        say(one.off);
        return;
      }
      action = adding ? { kind: 'add', viewport: one.viewport } : options.current === null ? null : { kind: 'change', viewport: options.current.id, width: one.width, height: one.height };
    }
    if (action === null) return;
    busy = true;
    say(null);
    confirm.set({ loading: true });
    cancel.set({ disabled: true });
    const sentence = await options.submit(action);
    busy = false;
    if (sentence === null) {
      sheet.close();
      return;
    }
    // Refused: nothing changed, and everything typed or picked is still there.
    confirm.set({ loading: false });
    cancel.set({ disabled: false });
    say(sentence, picked === CUSTOM ? (adding ? nameInput : widthInput) : null);
    sync();
  };

  for (const input of [nameInput, widthInput, heightInput]) {
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void submit();
      }
    });
  }

  paintGroups();
  sheet.body.append(groupsHost, problem);
  sheet.foot.append(cancel.el, confirm.el);
  sync();
  return sheet;
};

export type NameDialogOptions = {
  host: HTMLElement;
  variant: SheetVariant;
  title: string;
  label: string;
  initial: string;
  /** One line under the field (what the name is for), or null. */
  note: string | null;
  confirm: string;
  /** What is wrong with the typed name, or null; the service checks again. */
  validate: (typed: string) => string | null;
  submit: (typed: string) => Promise<string | null>;
  onClose: () => void;
};

/** One field and one verb: Save as a size, Rename size. A refusal stays under the field and the typed name stays. */
export const openNameDialog = (options: NameDialogOptions): SheetHandle => {
  const sheet = openSheet(options.host, { title: options.title, variant: options.variant, onClose: options.onClose });
  const uid = nextId('dc-size-name');
  const input = h('input', { class: 'dc-wall-input dc-wall-dialog-input', type: 'text', maxlength: '80', spellcheck: 'false', autocomplete: 'off', 'aria-label': options.label, 'aria-describedby': `${uid}-problem` });
  input.value = options.initial;
  const problem = h('p', { class: 'dc-form-error', role: 'alert', hidden: true, id: `${uid}-problem` });
  sheet.body.append(h('label', { class: 'dc-wall-dialog-label' }, h('span', { class: 'oc-sdk-field-label' }, options.label), input));
  if (options.note !== null) sheet.body.append(h('p', { class: 'dc-size-note' }, options.note));
  sheet.body.append(problem);
  const cancel = btn({ label: 'Cancel', variant: 'ghost', onClick: () => sheet.close() });
  const confirm = btn({ label: options.confirm, variant: 'default', emphasis: 'primary', onClick: () => void submit() });
  sheet.foot.append(cancel.el, confirm.el);
  const say = (sentence: string | null): void => {
    problem.textContent = sentence ?? '';
    problem.hidden = sentence === null;
    if (sentence === null) input.removeAttribute('aria-invalid');
    else input.setAttribute('aria-invalid', 'true');
  };
  let busy = false;
  const submit = async (): Promise<void> => {
    if (busy) return;
    const wrong = options.validate(input.value);
    if (wrong !== null) {
      say(wrong);
      input.focus();
      return;
    }
    say(null);
    busy = true;
    confirm.set({ loading: true });
    cancel.set({ disabled: true });
    input.disabled = true;
    const sentence = await options.submit(input.value);
    busy = false;
    if (sentence === null) {
      sheet.close();
      return;
    }
    confirm.set({ loading: false });
    cancel.set({ disabled: false });
    input.disabled = false;
    say(sentence);
    input.focus();
  };
  input.addEventListener('input', () => say(null));
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void submit();
    }
  });
  queueMicrotask(() => {
    input.focus();
    input.select();
  });
  return sheet;
};
