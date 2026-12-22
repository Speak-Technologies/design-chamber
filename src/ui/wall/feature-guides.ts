// Phase 4 feature mount (seam S9): layout guides (WP-C6 UI; documentation/specs/phase-4-c6-ui-contract.md, "Layout guides").
// Columns, a gutter and a margin drawn over one board, kept in layout.json `guides` under the board's id (`<screen>@<viewport>`) so the
// agent can read them. They are a view: nothing in the design changes. The board's ⋯ screen menu turns them on (two steps: ⋯, Show layout
// guides), Layout guides… opens a small card to tune the three numbers with a live preview, Hide takes them away. Every change is one
// `layout` edit (reason `guides`) with one Undo. They show everywhere; they are changed only on the full-screen canvas page.

import { phaseOf } from '../../guest/build-activity.ts';
import { artboardIdOf } from '../../shared/bridge-protocol.ts';
import type { LayoutGuide } from '../../shared/layout-json.ts';
import { createEditNotice } from '../components/edit-notice.ts';
import { currentDevice } from '../components/device.ts';
import { createScope, h, nextId } from '../components/dom.ts';
import { btn, iconBtn } from '../components/kit.ts';
import { store } from '../guest.ts';
import { agentIsWorking } from '../model/edit-text-model.ts';
import {
  bandsOf,
  defaultGuide,
  GUIDE_FIELDS,
  GUIDES_COPY,
  GUIDES_ENTRY,
  guideEntries,
  guideRequest,
  guidesOff,
  fieldLabel,
  rangeOf,
  readGuide,
  sameGuide,
  stepField,
  typedOf,
  type GuideField,
  type TypedGuide,
} from '../model/guides-model.ts';
import { describeError } from '../model/layers-model.ts';
import { HAND_STYLE_NOTICE_MS } from '../model/properties-model.ts';
import { buildActivityFor } from './feature-build-strip.ts';
import { undoSlotFor } from './feature-undo.ts';
import { addScreenMenuExtra } from './screen-menu-extras.ts';
import type { FeatureMount } from './view-context.ts';
import type { Board } from './wall-types.ts';

const LAYER_CLASS = 'dc-guides';

export const mount: FeatureMount = (ctx) => {
  // A page is one frame with no boards to lay out.
  if (ctx.isPage) return () => undefined;
  const { wall, slug } = ctx;
  const phone = currentDevice().form === 'phone';
  let disposed = false;
  let busy = false;
  const scope = createScope();
  const undoSlot = undoSlotFor(wall);

  const refresh = async (): Promise<void> => {
    try {
      await store.refreshOpenDesign();
    } catch {
      // The service's change event refreshes it a moment later.
    }
  };
  const notice = createEditNotice({
    notices: ctx.notices,
    undo: async (editId) => {
      await store.undoEdit(slug, editId);
      await refresh();
    },
    onNoticeUndo: undoSlot.noticeUndo,
    focusWall: () => wall.focus(),
    viewing: () => ctx.viewing() !== null,
    onViewing: ctx.onViewing,
  });
  scope.add(notice.dispose);

  // ---------------------------------------------------------------- what the layout says

  const layoutView = () => ctx.detail().layout ?? null;
  const savedGuides = (): Readonly<Record<string, LayoutGuide>> => layoutView()?.layout?.guides ?? {};
  const editable = (): boolean => !phone && wall.arrange !== null && wall.arrange.editable;
  const off = (): string | null => guidesOff({ viewing: ctx.viewing() !== null, editable: editable(), phone, unreadable: layoutView()?.state === 'unreadable' });
  const titleOf = (id: string): string => ctx.detail().design.screens.find((screen) => screen.id === id)?.title ?? id;
  const boardOf = (screen: string, viewport: string): Board | undefined => wall.boardList().find((board) => board.art.screen?.id === screen && board.art.viewport.id === viewport);
  const agentWorking = (): boolean => {
    const watcher = buildActivityFor(wall);
    return watcher !== undefined && agentIsWorking(phaseOf(watcher.get(), Date.now()));
  };

  // ---------------------------------------------------------------- the overlay

  /** A guide shown while the card is open and the numbers are not saved yet. */
  let preview: { key: string; guide: LayoutGuide } | null = null;

  const paint = (): void => {
    const saved = savedGuides();
    for (const board of wall.boardList()) {
      const screen = board.art.screen;
      const existing = board.overlay.querySelector<HTMLElement>(`:scope > .${LAYER_CLASS}`);
      if (screen === null) {
        existing?.remove();
        continue;
      }
      const key = artboardIdOf(screen.id, board.art.viewport.id);
      const guide = preview !== null && preview.key === key ? preview.guide : (saved[key] ?? null);
      if (guide === null) {
        existing?.remove();
        continue;
      }
      const width = board.art.rect.w;
      const signature = `${width}:${guide.columns},${guide.gutter},${guide.margin}`;
      if (existing !== null && existing.dataset.signature === signature) continue;
      const bands = bandsOf(width, guide);
      const layer = h('div', { class: LAYER_CLASS, 'aria-hidden': 'true', 'data-signature': signature });
      const band = (kind: 'margin' | 'column', x: number, w: number): HTMLElement => {
        const node = h('span', { class: `dc-guide-${kind}` });
        node.style.left = `${x}px`;
        node.style.width = `${w}px`;
        return node;
      };
      layer.append(...bands.margins.map((one) => band('margin', one.x, one.w)), ...bands.columns.map((one) => band('column', one.x, one.w)));
      existing?.remove();
      board.overlay.prepend(layer);
    }
  };
  const offDetail = ctx.onDetail(() => {
    paint();
    // The card closes when the change it was for stopped being allowed (an old version, a layout that can't be read).
    if (card !== null && off() !== null) closeCard();
  });
  const offReady = wall.onFrameReady(paint);
  const offWalls = ctx.walls.onChange(paint);
  scope.add(offDetail);
  scope.add(offReady);
  scope.add(offWalls);
  paint();

  // ---------------------------------------------------------------- the one request

  const send = async (key: string, guide: LayoutGuide | null): Promise<string | null> => {
    const blocked = off();
    if (blocked !== null) return blocked;
    if (busy) return 'Wait for the last change to finish.';
    busy = true;
    try {
      const response = await store.applyEdit(slug, guideRequest(layoutView()?.sha ?? null, key, guide));
      if (response.edit.undoable) undoSlot.edited(response.edit.id);
      if (!disposed) notice.saved({ ...response.edit, label: guide === null ? GUIDES_COPY.removed : GUIDES_COPY.saved }, HAND_STYLE_NOTICE_MS);
      await refresh();
      return null;
    } catch (error) {
      // A refusal because the layout changed means the view is behind: show what is true now.
      void refresh();
      return describeError(error).message;
    } finally {
      busy = false;
    }
  };

  const failNotice = (sentence: string): void => {
    if (!disposed) notice.failed('Couldn’t change the layout guides', sentence);
  };

  // ---------------------------------------------------------------- the card

  type CardView = { close: () => void; el: HTMLElement };
  let card: CardView | null = null;

  const closeCard = (): void => {
    const open = card;
    card = null;
    if (open === null) return;
    open.close();
    preview = null;
    paint();
  };

  const openCard = (screen: string, viewportId: string): void => {
    closeCard();
    const board = boardOf(screen, viewportId);
    if (board === undefined) return;
    const key = artboardIdOf(screen, viewportId);
    const width = board.art.rect.w;
    const current = savedGuides()[key] ?? defaultGuide(width);
    const uid = nextId('dc-guides');
    const forLabel = `${titleOf(screen)}, ${board.art.viewport.label}`;
    const typed: TypedGuide = typedOf(current);
    const inputs = {} as Record<GuideField, HTMLInputElement>;
    const rows: HTMLElement[] = [];
    const say = h('p', { class: 'dc-guides-say', role: 'status', 'aria-live': 'polite', hidden: true });
    const sayText = (text: string | null): void => {
      say.textContent = text ?? '';
      say.hidden = text === null || text === '';
    };

    const apply = btn({ label: GUIDES_COPY.apply, variant: 'default', emphasis: 'primary', onClick: () => void submit() });
    const cancel = btn({ label: GUIDES_COPY.cancel, variant: 'ghost', onClick: () => close() });
    const reset = btn({ label: GUIDES_COPY.reset, variant: 'ghost', onClick: () => void resetNow() });
    const closeButton = iconBtn({ icon: 'close', label: 'Close layout guides', size: 'sm', onClick: () => close() });

    const close = (): void => {
      closeCard();
      wall.focus();
    };

    const sync = (): void => {
      const read = readGuide(typed, width);
      for (const field of GUIDE_FIELDS) {
        const bad = !read.ok && read.field === field;
        inputs[field].setAttribute('aria-invalid', String(bad));
      }
      if (read.ok) {
        preview = { key, guide: read.guide };
        paint();
      }
      const note = read.ok ? GUIDE_FIELDS.map((field) => read.notes[field]).find((one) => one !== undefined) ?? null : read.sentence;
      sayText(note);
      const unchanged = read.ok && sameGuide(read.guide, savedGuides()[key] ?? null);
      apply.set({ disabled: busy || !read.ok || unchanged, title: !read.ok ? read.sentence : unchanged ? 'Nothing changed yet.' : 'Save these layout guides' });
    };

    for (const field of GUIDE_FIELDS) {
      const range = rangeOf(field);
      const id = `${uid}-${field}`;
      const input = h('input', { type: 'text', inputmode: 'numeric', class: 'oc-sdk oc-sdk-input dc-guides-input', id, 'data-guide': field, autocomplete: 'off', spellcheck: 'false', 'aria-describedby': `${uid}-say` });
      input.value = typed[field];
      input.addEventListener('input', () => {
        typed[field] = input.value;
        sync();
      });
      inputs[field] = input;
      const step = (delta: 1 | -1): void => {
        typed[field] = stepField(field, typed[field], delta);
        input.value = typed[field];
        sync();
      };
      const minus = iconBtn({ icon: 'minus', label: `Less ${fieldLabel(field).toLowerCase()}`, size: 'sm', onClick: () => step(-1) });
      const plus = iconBtn({ icon: 'plus', label: `More ${fieldLabel(field).toLowerCase()}`, size: 'sm', onClick: () => step(1) });
      rows.push(
        h(
          'div',
          { class: 'dc-guides-row' },
          h('label', { class: 'dc-guides-label', for: id }, fieldLabel(field), h('span', { class: 'dc-guides-range' }, `${range.min} to ${range.max.toLocaleString('en-US')}`)),
          minus,
          input,
          plus,
        ),
      );
    }
    say.id = `${uid}-say`;

    const resetNow = (): void => {
      const fresh = typedOf(defaultGuide(width));
      for (const field of GUIDE_FIELDS) {
        typed[field] = fresh[field];
        inputs[field].value = fresh[field];
      }
      sync();
      inputs.columns.focus();
    };

    const submit = async (): Promise<void> => {
      if (busy) return;
      const read = readGuide(typed, width);
      if (!read.ok) {
        sayText(read.sentence);
        (read.field === null ? inputs.columns : inputs[read.field]).focus();
        return;
      }
      // A number that was clamped is shown as saved, with the sentence that says so.
      const fixed = typedOf(read.guide);
      for (const field of GUIDE_FIELDS) {
        typed[field] = fixed[field];
        inputs[field].value = fixed[field];
      }
      apply.set({ loading: true, disabled: true });
      cancel.set({ disabled: true });
      const sentence = await send(key, read.guide);
      apply.set({ loading: false });
      cancel.set({ disabled: false });
      if (disposed) return;
      if (sentence === null) {
        close();
        return;
      }
      // Refused: nothing changed, and everything typed is still there.
      sayText(sentence);
      sync();
      sayText(sentence);
    };

    const root = h(
      'section',
      { class: 'dc-guides-card', role: 'group', 'aria-label': GUIDES_COPY.for(forLabel) },
      h('div', { class: 'dc-guides-head' }, h('h3', { class: 'dc-guides-title' }, GUIDES_COPY.title), h('span', { class: 'dc-guides-for' }, forLabel), closeButton),
      h('div', { class: 'dc-guides-fields' }, ...rows),
      say,
      h('p', { class: 'dc-guides-hint' }, GUIDES_COPY.hint),
      ...(agentWorking() ? [h('p', { class: 'dc-guides-hint' }, 'The agent is working on this design. It may write over your change.')] : []),
      h('div', { class: 'dc-guides-foot' }, reset.el, h('span', { class: 'dc-guides-spacer' }), cancel.el, apply.el),
    );
    root.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (event.key === 'Enter' && (event.target instanceof HTMLInputElement)) {
        event.preventDefault();
        void submit();
      }
    });
    ctx.slots.overlay.append(root);
    card = { el: root, close: () => root.remove() };
    sync();
    inputs.columns.focus();
    inputs.columns.select();
  };

  // ---------------------------------------------------------------- the ⋯ screen menu

  const offMenu = addScreenMenuExtra(wall, {
    entries: (press) => {
      // Guides are changed on the full-screen canvas page only (they show on the rail and a phone), so the rail's menu stays short: no entry there.
      if (press.part === 'flow' || press.part === 'row' || press.viewport === undefined || !editable()) return [];
      const current = savedGuides()[artboardIdOf(press.screenId, press.viewport)] ?? null;
      return guideEntries(current, off()).filter((entry) => !('separator' in entry));
    },
    select: (id, press) => {
      const viewport = press.viewport;
      if (viewport === undefined) return;
      const key = artboardIdOf(press.screenId, viewport);
      if (id === GUIDES_ENTRY.settings) {
        // After the menu has closed, so the card takes the keyboard.
        setTimeout(() => {
          if (!disposed) openCard(press.screenId, viewport);
        }, 0);
        return;
      }
      if (id !== GUIDES_ENTRY.show && id !== GUIDES_ENTRY.hide) return;
      const board = boardOf(press.screenId, viewport);
      const guide = id === GUIDES_ENTRY.show ? defaultGuide(board?.art.rect.w ?? 1280) : null;
      void send(key, guide).then((sentence) => {
        if (sentence !== null) failNotice(sentence);
        if (!disposed) wall.focus();
      });
    },
  });

  return () => {
    disposed = true;
    offMenu();
    scope.dispose();
    closeCard();
    for (const board of wall.boardList()) board.overlay.querySelector(`:scope > .${LAYER_CLASS}`)?.remove();
  };
};
