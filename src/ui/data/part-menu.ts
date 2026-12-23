// A part's ⋯ menu (documentation/specs/phase-4-data-technical.md §8, AD-D13, AD-D14) and the hand edits behind it
// (documentation/specs/phase-5-data-plan.md T13): the kit's menu on an icon button in the card's title row. It holds
// Rename (a double-click on a title or a text part does the same), Show as, Hide part, Move up and Move down, Comment,
// Download data (CSV) and Ask the agent, then what the part always offered: Where this number comes from, Formula,
// Show rows and Copy part link (`partMenuEntries`). Every edit goes to route 20 with the `data.json` hash the page was
// read with, so it never writes over a change the user has not seen.

import type { DataEditOp, DataPageResponse } from '../../shared/api.ts';
import type { PlannedPart } from '../../shared/data/view-plan.ts';
import { isServiceError, client } from '../guest.ts';
import { toast } from '../components/actions.ts';
import { errorText, h } from '../components/dom.ts';
import { attachMenu, btn, iconBtn, openMenu, openSheet, type MenuEntry, type SheetHandle } from '../components/kit.ts';
import type { mountUndoNotice } from '../components/folder-actions.ts';
import { canMove, hiddenPartsOf, rawPartOf, SHOW_AS_LABEL, showAsChoices } from '../model/data-parts-model.ts';
import { partName, type DataLayout, type PartMenuId } from '../model/data-view-model.ts';
import { DATA_EXPORT_PHONE_REASON } from '../model/data-export-model.ts';

export type PartMenuHandler = (part: PlannedPart, id: PartMenuId, anchor: HTMLElement) => void;

/** The hand edits a part's menu and its title offer; only the dashboard's cards have them (not Story or Present). */
export type PartEditing = {
  items: (part: PlannedPart) => MenuEntry[];
  /** True when the id was one of `items`. */
  select: (part: PlannedPart, id: string, anchor: HTMLElement) => boolean;
  /** Change a title, or a text part's words, in place. */
  rename: (part: PlannedPart, card: HTMLElement) => void;
};

export const partMenuButton = (part: PlannedPart, entries: readonly { id: PartMenuId; label: string }[], onSelect: PartMenuHandler, editing?: PartEditing): HTMLButtonElement => {
  const button = iconBtn({ icon: 'more', label: `More for ${part.title || 'this part'}`, size: 'sm', onClick: () => undefined });
  button.classList.add('dc-data-part-more');
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  attachMenu(
    button,
    () => {
      const own = editing?.items(part) ?? [];
      const base: MenuEntry[] = entries.map((entry) => ({ id: entry.id, label: entry.label }));
      return own.length > 0 && base.length > 0 ? [...own, { separator: true }, ...base] : [...own, ...base];
    },
    (id) => {
      if (editing?.select(part, id, button)) return;
      const entry = entries.find((e) => e.id === id);
      if (entry) onSelect(part, entry.id, button);
    },
  );
  return button;
};

export type PartEditorOptions = {
  slug: string;
  host: HTMLElement;
  layout: DataLayout;
  page: () => DataPageResponse | null;
  /** The computed result of a part, for which chart types fit its numbers. */
  result: (part: string) => unknown;
  /** Why the page can't be changed here (a newer build's, or a broken data.json), or null. */
  locked: () => string | null;
  onPage: (next: DataPageResponse) => void;
  reload: () => Promise<void>;
  comment: (part: PlannedPart) => void;
  exportCsv: (dataset: string) => void;
  ask: (text: string) => Promise<void>;
  notice: ReturnType<typeof mountUndoNotice>;
  say: (text: string) => void;
};

export type PartEditor = PartEditing & {
  /** The page's menu: one row per hidden part to bring back. */
  hiddenEntries: () => MenuEntry[];
  selectPage: (id: string) => boolean;
  dispose: () => void;
};

const UNHIDE = 'unhide:';

export const createPartEditor = (options: PartEditorOptions): PartEditor => {
  const { slug } = options;
  let asking: SheetHandle | null = null;
  let disposed = false;

  const send = async (ops: DataEditOp[]): Promise<void> => {
    const page = options.page();
    if (page === null) return;
    const next = await client.call('POST /data/:slug/edits', { params: { slug }, body: { baseSha: page.definitionSha, ops } });
    if (!disposed) options.onPage(next);
  };

  /** One choice from a menu: if the agent wrote the page meanwhile, read it again and apply the same choice once more. */
  const apply = async (ops: DataEditOp[]): Promise<boolean> => {
    try {
      try {
        await send(ops);
      } catch (error) {
        if (!isServiceError(error, 'stale')) throw error;
        await options.reload();
        await send(ops);
      }
      return true;
    } catch (error) {
      toast('error', `Couldn’t change the page. ${errorText(error)}`);
      return false;
    }
  };

  const hide = async (part: PlannedPart): Promise<void> => {
    const name = partName(part);
    if (!(await apply([{ op: 'hide', part: part.id, hidden: true }]))) return;
    options.notice.show({
      title: `Hid “${name}”. Bring it back from the page’s ⋯ menu.`,
      undoLabel: 'Undo',
      onUndo: async () => {
        await apply([{ op: 'hide', part: part.id, hidden: false }]);
      },
    });
  };

  const openShowAs = (part: PlannedPart, anchor: HTMLElement): void => {
    const choices = showAsChoices(options.page()?.definition, part.id, options.result(part.id));
    openMenu(
      anchor,
      choices.map((kind) => ({ id: kind, label: SHOW_AS_LABEL[kind] ?? kind })),
      (id) => {
        const kind = choices.find((one) => one === id);
        if (kind !== undefined) void apply([{ op: 'show-as', part: part.id, kind }]);
      },
    );
  };

  const openAsk = (part: PlannedPart): void => {
    asking?.close();
    const name = partName(part);
    const sheet = openSheet(options.host, { title: 'Ask the agent', subtitle: name, variant: options.layout === 'phone' ? 'bottom' : 'dialog', onClose: () => (asking = null) });
    asking = sheet;
    const area = h('textarea', { class: 'oc-sdk oc-sdk-input dc-textarea', rows: 3, 'aria-label': `What should the agent do with ${name}?`, placeholder: 'What should change on this part?' });
    const failure = h('p', { class: 'dc-form-error', role: 'alert', hidden: true });
    const go = btn({ label: 'Ask the agent', variant: 'default', emphasis: 'primary', size: options.layout === 'phone' ? 'default' : 'sm', disabled: true, onClick: () => void submit() });
    const submit = async (): Promise<void> => {
      const words = area.value.trim();
      if (words === '') return;
      go.set({ loading: true });
      failure.hidden = true;
      try {
        await options.ask(`On the part “${name}” (id ${part.id}) of this data page: ${words}`);
        sheet.close();
      } catch (error) {
        go.set({ loading: false });
        failure.textContent = `Couldn’t send that. ${errorText(error)}`;
        failure.hidden = false;
      }
    };
    area.addEventListener('input', () => go.set({ disabled: area.value.trim() === '' }));
    area.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        void submit();
      }
    });
    sheet.body.append(area, failure);
    sheet.foot.append(go.el);
    area.focus();
  };

  const rename = (part: PlannedPart, card: HTMLElement): void => {
    const reason = options.locked();
    if (reason !== null) {
      toast('info', reason);
      return;
    }
    const open = card.querySelector<HTMLElement>('.dc-data-rename-field');
    if (open !== null) {
      open.focus();
      return;
    }
    const raw = rawPartOf(options.page()?.definition, part.id);
    if (raw === null) return;
    const isText = part.kind === 'text';
    const field = isText ? 'text' : 'title';
    const initial = typeof raw[field] === 'string' ? (raw[field] as string) : '';
    const input = isText
      ? h('textarea', { class: 'oc-sdk oc-sdk-input dc-data-rename-field', rows: 3, 'aria-label': 'Text of this part' })
      : h('input', { type: 'text', class: 'oc-sdk oc-sdk-input dc-data-rename-field', 'aria-label': 'Title of this part', maxlength: '120', autocomplete: 'off' });
    input.value = initial;
    const failure = h('p', { class: 'dc-form-error', role: 'alert', hidden: true });
    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let busy = false;
    let closed = false;
    const close = (): void => {
      if (closed) return;
      closed = true;
      form.remove();
      delete card.dataset.renaming;
      if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
    };
    const save = async (): Promise<void> => {
      if (busy || closed) return;
      if (input.value === initial) {
        close();
        return;
      }
      busy = true;
      input.readOnly = true;
      failure.hidden = true;
      try {
        await send([{ op: 'set-text', part: part.id, field, value: input.value }]);
        options.say('Saved.');
        close();
      } catch (error) {
        // What was typed stays in the field. A page the agent wrote meanwhile is read again first, so saving once more
        // is against what is on screen.
        const stale = isServiceError(error, 'stale');
        if (stale) await options.reload();
        failure.textContent = stale ? 'The page changed while you were typing. Save again to keep your words.' : `Couldn’t save. ${errorText(error)}`;
        failure.hidden = false;
        input.readOnly = false;
        input.focus();
      } finally {
        busy = false;
      }
    };
    const form = h(
      'form',
      { class: 'dc-data-rename', 'data-kind': isText ? 'text' : 'title' },
      input,
      h(
        'div',
        { class: 'dc-data-rename-actions' },
        btn({ label: 'Cancel', variant: 'ghost', size: 'xs', onClick: close }).el,
        btn({ label: 'Save', variant: 'default', size: 'xs', onClick: () => void save() }).el,
      ),
      failure,
    );
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void save();
    });
    input.addEventListener('keydown', (event) => {
      if (!(event instanceof KeyboardEvent) || event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (event.key === 'Enter' && (!isText || event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        void save();
      }
    });
    input.addEventListener('blur', (event) => {
      const next = (event as FocusEvent).relatedTarget;
      if (closed || busy || !form.isConnected || !failure.hidden || (next instanceof Node && form.contains(next))) return;
      void save();
    });
    card.dataset.renaming = 'true';
    card.append(form);
    input.focus();
    // A title is usually replaced whole; a paragraph is usually added to.
    if (isText) input.setSelectionRange(input.value.length, input.value.length);
    else input.select();
  };

  const items = (part: PlannedPart): MenuEntry[] => {
    const definition = options.page()?.definition;
    const raw = rawPartOf(definition, part.id);
    if (raw === null || part.kind === 'unknown' || part.state === 'gone') return [];
    const out: MenuEntry[] = [];
    if (options.locked() === null) {
      out.push({ id: 'edit:rename', label: part.kind === 'text' ? 'Edit text' : 'Rename' });
      if (showAsChoices(definition, part.id, options.result(part.id)).length > 0) out.push({ id: 'edit:show-as', label: 'Show as', hint: SHOW_AS_LABEL[raw.kind] ?? undefined });
      out.push({ id: 'edit:hide', label: 'Hide part' });
      out.push({ id: 'edit:up', label: 'Move up', disabled: !canMove(definition, part.id, 'up') });
      out.push({ id: 'edit:down', label: 'Move down', disabled: !canMove(definition, part.id, 'down') });
      out.push({ separator: true });
    }
    out.push({ id: 'edit:comment', label: 'Comment' });
    if (typeof raw.dataset === 'string') {
      out.push({ id: 'edit:csv', label: 'Download data (CSV)', ...(options.layout === 'phone' ? { disabled: true, reason: DATA_EXPORT_PHONE_REASON } : {}) });
    }
    out.push({ id: 'edit:ask', label: 'Ask the agent' });
    return out;
  };

  return {
    items,
    select: (part, id, anchor) => {
      if (!id.startsWith('edit:')) return false;
      if (id === 'edit:rename') {
        const card = anchor.closest<HTMLElement>('.dc-data-part');
        if (card !== null) rename(part, card);
      } else if (id === 'edit:show-as') openShowAs(part, anchor);
      else if (id === 'edit:hide') void hide(part);
      else if (id === 'edit:up' || id === 'edit:down') void apply([{ op: 'move', part: part.id, dir: id === 'edit:up' ? 'up' : 'down' }]);
      else if (id === 'edit:comment') options.comment(part);
      else if (id === 'edit:csv') {
        const dataset = rawPartOf(options.page()?.definition, part.id)?.dataset;
        if (typeof dataset === 'string') options.exportCsv(dataset);
      } else if (id === 'edit:ask') openAsk(part);
      return true;
    },
    rename,
    hiddenEntries: () => (options.locked() === null ? hiddenPartsOf(options.page()?.definition).map((part) => ({ id: `${UNHIDE}${part.id}`, label: `Show “${part.name}”`, hint: 'hidden' })) : []),
    selectPage: (id) => {
      if (!id.startsWith(UNHIDE)) return false;
      void apply([{ op: 'hide', part: id.slice(UNHIDE.length), hidden: false }]);
      return true;
    },
    dispose: () => {
      disposed = true;
      asking?.close();
    },
  };
};
