// Component groups in the Components section of the page (Phase 4 S4, contract `documentation/specs/phase-4-s-f-ui-contract.md`).
// The components stay the rich rows the section always had (the page builds them); this view lays them under group headings
// (Other last, which holds the ones no group lists), and manages the groups: New group, rename, move up or down, delete, and
// move a component to another group from its menu. Nothing is drag only. Every change is the whole list of groups sent
// through the page's one save (one version, Undo), so a stale stamp or a refusal comes back as the service's own sentence and
// the text the user typed stays in its box. In the rail and on a phone the page draws no section detail at all: the Components
// row says "12 components, 3 groups" and the rail's hint says where to change them.

import type { ComponentGroupInput } from '../../shared/api.ts';
import type { SystemComponentGroup } from '../../shared/types.ts';
import { h, nextId } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import { btn, iconBtn, openMenu, type MenuEntry } from '../components/kit.ts';
import { entryKeyOf } from '../../shared/system-board.ts';
import { ASK_ABOUT_LABEL, groupSubject } from '../model/ask-about-model.ts';
import {
  COMPONENT_GROUPS_FULL,
  FIXED_OTHER,
  GROUPS_INTRO,
  GROUPS_INTRO_LOCKED,
  GROUP_EMPTY,
  GROUP_EMPTY_LOCKED,
  NEW_COMPONENT_GROUP,
  OTHER_EMPTY,
  OTHER_GROUP_ID,
  addGroup,
  canAddGroup,
  deleteConsequence,
  deleteGroup,
  groupCountText,
  inputsOf,
  moveComponent,
  moveGroup,
  preCheck,
  renameGroup,
  savedSentence,
  savedGroups,
  shownName,
  type Change,
} from '../model/component-groups-model.ts';

export type ComponentGroupsHost = {
  /** Save the whole list of groups; null when it went through, else why not (`stale`: the system changed elsewhere). */
  save: (groups: ComponentGroupInput[], saved: string) => Promise<{ sentence: string; stale: boolean } | null>;
  /** The system changed elsewhere: read it again. */
  reload: () => void;
  /** Put "About the Actions group in Acme:" in the ask bar. */
  /** Ask about this: `entry` is the component's board entry key, so the chip names it for the agent. */
  ask: (subject: string, entry?: string) => void;
};

export type ComponentGroupsInput = {
  /** The service's groups: written ones in order, then Other. Empty: the system has none. */
  groups: readonly SystemComponentGroup[];
  /** Every component the system lists, in list order, with the name the user reads. */
  components: ReadonlyArray<{ id: string; name: string }>;
  /** The page's own row for a component (value fields and all), built fresh on each draw. */
  rowOf: (id: string) => HTMLElement | null;
  /** Why groups can't be changed right now (a repo's system, an old version, unsaved values), or null. */
  locked: string | null;
};

export type ComponentGroupsView = { el: HTMLElement; update: (input: ComponentGroupsInput) => void; dispose: () => void };

type Editor = { mode: 'new' } | { mode: 'rename'; id: string };

export const mountComponentGroups = (host: ComponentGroupsHost): ComponentGroupsView => {
  const live = h('p', { class: 'dc-cg-live', role: 'status', 'aria-live': 'polite' });
  const body = h('div', { class: 'dc-cg-body' });
  const el = h('div', { class: 'dc-cg' }, live, body);
  let state: ComponentGroupsInput = { groups: [], components: [], rowOf: () => null, locked: null };
  let saving = false;
  let editor: Editor | null = null;
  let draft = '';
  let problem: string | null = null;
  let notice: { sentence: string; stale: boolean } | null = null;
  let pendingFocus: string | null = null;
  let disposed = false;

  const current = (): ComponentGroupInput[] => inputsOf(state.groups);
  const nameOf = (id: string): string => shownName(state.groups.find((group) => group.id === id)?.name ?? '');
  const say = (text: string): void => void (live.textContent = text);

  // ------------------------------------------------------------ changes
  /** Send one change. A refused change shows its sentence and leaves the list as it was. */
  const apply = async (change: Change, saved: string, focus: string | null): Promise<boolean> => {
    if (saving || state.locked !== null) return false;
    const checked = change.ok ? preCheck(change.groups, state.components.map((one) => one.id)) : change;
    if (!checked.ok) {
      notice = { sentence: checked.sentence, stale: checked.stale === true };
      paint();
      return false;
    }
    saving = true;
    notice = null;
    paint();
    const failure = await host.save(checked.groups, saved);
    saving = false;
    if (disposed) return failure === null;
    if (failure !== null) {
      notice = failure;
      paint();
      return false;
    }
    pendingFocus = focus;
    say(saved);
    paint();
    return true;
  };

  // ------------------------------------------------------------ the name editor (a new group, a rename)
  const closeEditor = (focus: string | null): void => {
    editor = null;
    draft = '';
    problem = null;
    pendingFocus = focus;
    paint();
  };

  const submitEditor = async (): Promise<void> => {
    if (editor === null || saving) return;
    const open = editor;
    const change = open.mode === 'new' ? addGroup(current(), draft) : renameGroup(current(), open.id, draft);
    if (!change.ok) {
      problem = change.sentence;
      pendingFocus = 'cg:input';
      paint();
      return;
    }
    const id = open.mode === 'new' && 'id' in change ? change.id : open.mode === 'rename' ? open.id : undefined;
    const name = change.groups.find((group) => group.id === id)?.name ?? draft.trim();
    const sentence = savedSentence(open.mode === 'new' ? 'add' : 'rename', shownName(name));
    const checked = preCheck(change.groups, state.components.map((one) => one.id));
    if (!checked.ok) {
      problem = checked.sentence;
      pendingFocus = 'cg:input';
      paint();
      return;
    }
    saving = true;
    problem = null;
    paint();
    const failure = await host.save(checked.groups, sentence);
    saving = false;
    if (disposed) return;
    if (failure !== null) {
      // The text stays in the box; the sentence says what happened.
      // A refusal reads next to the box; a changed system reads once, with its way out.
      problem = failure.stale ? null : failure.sentence;
      notice = failure.stale ? failure : null;
      pendingFocus = 'cg:input';
      paint();
      return;
    }
    closeEditor(open.mode === 'new' ? 'cg:new' : `cg:menu:${open.id}`);
    say(sentence);
  };

  const editorRow = (): HTMLElement => {
    const open = editor as Editor;
    const id = nextId('dc-cg-name');
    const input = h('input', {
      class: 'oc-sdk-input dc-cg-input',
      id,
      type: 'text',
      value: draft,
      dir: 'auto',
      autocomplete: 'off',
      spellcheck: 'false',
      'aria-label': open.mode === 'new' ? 'Name of the new component group' : `New name for ${nameOf(open.id)}`,
      'aria-invalid': problem === null ? null : 'true',
      'aria-describedby': problem === null ? null : `${id}-problem`,
      'data-focus-key': 'cg:input',
      placeholder: 'Group name',
    });
    input.addEventListener('input', () => {
      draft = input.value;
      if (problem !== null) {
        problem = null;
        input.removeAttribute('aria-invalid');
        row.querySelector('.dc-cg-problem')?.remove();
      }
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void submitEditor();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeEditor(open.mode === 'new' ? 'cg:new' : `cg:menu:${open.id}`);
      }
    });
    const go = btn({ label: open.mode === 'new' ? 'Create' : 'Rename', variant: 'default', size: 'sm', emphasis: 'primary', loading: saving, onClick: () => void submitEditor() });
    const cancel = btn({ label: 'Cancel', variant: 'ghost', size: 'sm', disabled: saving, onClick: () => closeEditor(open.mode === 'new' ? 'cg:new' : `cg:menu:${open.id}`) });
    const row = h(
      'div',
      { class: 'dc-cg-editor', 'data-mode': open.mode },
      h('div', { class: 'dc-cg-editor-row' }, input, go.el, cancel.el),
      problem === null ? null : h('p', { class: 'dc-cg-problem', id: `${id}-problem`, role: 'alert' }, problem),
    );
    return row;
  };

  // ------------------------------------------------------------ menus
  const groupMenu = (group: SystemComponentGroup): MenuEntry[] => {
    const list = savedGroups(state.groups);
    const at = list.findIndex((one) => one.id === group.id);
    return [
      { id: 'ask', label: ASK_ABOUT_LABEL },
      { separator: true },
      { id: 'rename', label: 'Rename' },
      { id: 'up', label: 'Move up', ...(at <= 0 ? { disabled: true } : {}) },
      { id: 'down', label: 'Move down', ...(at < 0 || at >= list.length - 1 ? { disabled: true } : {}) },
      { separator: true },
      { id: 'delete', label: 'Delete group', destructive: true },
    ];
  };

  const runGroupAction = (group: SystemComponentGroup, choice: string): void => {
    const list = current();
    const name = shownName(group.name);
    if (choice === 'ask') host.ask(groupSubject(group.name));
    else if (choice === 'rename') {
      editor = { mode: 'rename', id: group.id };
      draft = name;
      problem = null;
      pendingFocus = 'cg:input';
      paint();
    } else if (choice === 'up' || choice === 'down') void apply(moveGroup(list, group.id, choice === 'up' ? -1 : 1), savedSentence('move-group', name), `cg:menu:${group.id}`);
    else if (choice === 'delete') void apply(deleteGroup(list, group.id), savedSentence('delete', name, deleteConsequence(group.components.length)), 'cg:new');
  };

  const componentEntry = (id: string): string | undefined => {
    try {
      return entryKeyOf('component', id);
    } catch {
      return undefined;
    }
  };

  const componentMenu = (id: string, inGroup: string | null): MenuEntry[] => {
    const entries: MenuEntry[] = [{ id: 'ask', label: ASK_ABOUT_LABEL }];
    // An old version or a repo's system: the page says why, and nothing here may save to the current system.
    if (state.locked !== null) return entries;
    const targets = savedGroups(state.groups).filter((group) => group.id !== inGroup);
    if (targets.length > 0 || (inGroup !== null && inGroup !== OTHER_GROUP_ID)) entries.push({ separator: true });
    for (const target of targets) entries.push({ id: `move:${target.id}`, label: `Move to ${shownName(target.name)}` });
    if (inGroup !== null && inGroup !== OTHER_GROUP_ID) entries.push({ id: `move:${OTHER_GROUP_ID}`, label: 'Move to Other' });
    void id;
    return entries;
  };

  const runComponentAction = (id: string, name: string, choice: string): void => {
    const focus = `cg:more:${id}`;
    if (choice === 'ask') host.ask(name, componentEntry(id));
    else if (choice.startsWith('move:') && state.locked === null) {
      const to = choice.slice(5);
      void apply(moveComponent(current(), id, to), savedSentence('move-component', shownName(name), to === OTHER_GROUP_ID ? 'Other' : nameOf(to)), focus);
    }
  };

  // ------------------------------------------------------------ pieces
  /** The page's row for a component, with its ⋯ (ask, move to a group) and the Alt+Enter hook. */
  const componentRow = (id: string, inGroup: string | null): HTMLElement | null => {
    const row = state.rowOf(id);
    if (row === null) return null;
    const name = state.components.find((one) => one.id === id)?.name ?? id;
    row.dataset.askAbout = shownName(name);
    const head = row.querySelector('.dc-sp-entry-head');
    // The page's own row has the ⋯ for Ask about this: this one has that and the moves.
    head?.querySelector('.dc-sp-more')?.remove();
    if (head !== null) {
      const more = iconBtn({
        icon: 'more',
        label: `Actions for ${shownName(name)}`,
        size: 'sm',
        onClick: () => {
          if (!saving) openMenu(more, componentMenu(id, inGroup), (choice) => runComponentAction(id, name, choice));
        },
      });
      more.classList.add('dc-cg-more');
      more.dataset.focusKey = `cg:more:${id}`;
      head.append(more);
    }
    return row;
  };

  const groupSection = (group: SystemComponentGroup): HTMLElement => {
    const name = shownName(group.name);
    const isOther = group.virtual || group.id === OTHER_GROUP_ID;
    const section = h('section', { class: 'dc-cg-group', 'data-group': group.id, 'aria-label': name, 'data-ask-about': isOther ? null : groupSubject(group.name) });
    const renaming = editor !== null && editor.mode === 'rename' && editor.id === group.id;
    const title = renaming ? editorRow() : h('h4', { class: 'dc-cg-title', dir: 'auto', title: name }, name);
    const head = h('div', { class: 'dc-cg-head' }, title, renaming ? null : h('span', { class: 'dc-muted dc-cg-count' }, groupCountText(group)));
    if (state.locked === null && !renaming && !isOther) {
      const more = iconBtn({
        icon: 'more',
        label: `Actions for the group ${name}`,
        size: 'sm',
        onClick: () => {
          if (!saving) openMenu(more, groupMenu(group), (choice) => runGroupAction(group, choice));
        },
      });
      more.dataset.focusKey = `cg:menu:${group.id}`;
      head.append(more);
    }
    section.append(head);
    const rows = group.components.map((id) => componentRow(id, group.id)).filter((row): row is HTMLElement => row !== null);
    if (rows.length === 0) section.append(h('p', { class: 'dc-cg-empty dc-muted' }, isOther ? OTHER_EMPTY : state.locked === null ? GROUP_EMPTY : GROUP_EMPTY_LOCKED));
    else section.append(h('ul', { class: 'dc-sp-entries dc-cg-rows' }, ...rows));
    return section;
  };

  // ------------------------------------------------------------ painting
  function paint(): void {
    if (disposed) return;
    const scroller = el.closest<HTMLElement>('.dc-syspg-scroll');
    const scrollTop = scroller?.scrollTop ?? 0;
    const focused = pendingFocus ?? (document.activeElement instanceof HTMLElement && el.contains(document.activeElement) ? (document.activeElement.dataset.focusKey ?? null) : null);
    pendingFocus = null;
    const caret = document.activeElement instanceof HTMLInputElement && el.contains(document.activeElement) ? document.activeElement.selectionStart : null;
    const locked = state.locked;
    const list = current();
    const hasGroups = state.groups.length > 0;
    el.dataset.locked = locked === null ? 'false' : 'true';
    el.dataset.state = hasGroups ? 'grouped' : 'plain';
    el.setAttribute('aria-busy', saving ? 'true' : 'false');

    const parts: Array<HTMLElement | null> = [];
    if (locked !== null && locked !== '') parts.push(h('p', { class: 'dc-cg-lock dc-muted', 'data-testid': 'component-groups-locked' }, icon('lock', 12), locked));
    if (locked === null) {
      const full = !canAddGroup(list);
      const add = btn({
        label: NEW_COMPONENT_GROUP,
        variant: 'outline',
        size: 'xs',
        icon: 'plus',
        disabled: full || saving || editor !== null || state.components.length === 0,
        onClick: () => {
          editor = { mode: 'new' };
          draft = '';
          problem = null;
          pendingFocus = 'cg:input';
          paint();
        },
      });
      add.el.dataset.focusKey = 'cg:new';
      parts.push(h('div', { class: 'dc-cg-bar' }, add.el, saving ? h('span', { class: 'dc-muted dc-cg-saving' }, 'Saving…') : null, !hasGroups ? h('span', { class: 'dc-muted dc-cg-intro' }, GROUPS_INTRO) : null));
      if (full) parts.push(h('p', { class: 'dc-cg-note dc-muted', 'data-testid': 'component-groups-full' }, COMPONENT_GROUPS_FULL));
      if (editor?.mode === 'new') parts.push(editorRow());
    } else if (hasGroups) parts.push(h('p', { class: 'dc-cg-note dc-muted' }, GROUPS_INTRO_LOCKED));
    if (notice !== null) {
      const alert = h('div', { class: 'dc-cg-alert', role: 'alert' }, h('p', null, notice.sentence));
      if (notice.stale) {
        alert.append(
          btn({
            label: 'Reload and try again',
            variant: 'outline',
            size: 'xs',
            onClick: () => {
              notice = null;
              host.reload();
            },
          }).el,
        );
      }
      alert.append(
        btn({
          label: 'Dismiss',
          variant: 'ghost',
          size: 'xs',
          onClick: () => {
            notice = null;
            paint();
          },
        }).el,
      );
      parts.push(alert);
    }
    if (!hasGroups) {
      const rows = state.components.map((one) => componentRow(one.id, null)).filter((row): row is HTMLElement => row !== null);
      parts.push(h('ul', { class: 'dc-sp-entries' }, ...rows));
    } else parts.push(h('div', { class: 'dc-cg-list' }, ...state.groups.map(groupSection)));
    body.replaceChildren(...parts.filter((part): part is HTMLElement => part !== null));
    if (scroller !== null) scroller.scrollTop = scrollTop;
    if (focused !== null) {
      const target = el.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(focused)}"]`);
      if (target !== null) {
        target.focus({ preventScroll: true });
        if (target instanceof HTMLInputElement) target.setSelectionRange(caret ?? target.value.length, caret ?? target.value.length);
      }
    }
  }

  return {
    el,
    update: (input) => {
      state = input;
      // A group the editor was about to rename is gone: close it rather than rename a ghost.
      if (editor?.mode === 'rename' && !input.groups.some((group) => group.id === (editor as { id: string }).id)) editor = null;
      paint();
    },
    dispose: () => {
      disposed = true;
      el.remove();
    },
  };
};

export { FIXED_OTHER };
