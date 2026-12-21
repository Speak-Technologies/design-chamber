// The asset groups of a design system, in the Assets section of the page (Phase 4 S1 and S5, contract
// `documentation/specs/phase-4-s-e-ui-contract.md`). Each group is a labelled section of tiles: a picture (its own
// picture when the board drew it), a video with a play mark, a PDF with its page count. A tile is one button that opens
// its menu (use as cover, move earlier or later, move to another group), so nothing is drag only and a keyboard reaches
// every tile with one Tab stop per group and the arrow keys. A group's menu renames, resizes its tiles, moves it up or
// down, adds files to it and deletes it (its files go to Other: nothing is ever removed). Every change is the whole
// list of groups sent through the page's one save (one version, Undo), so a stale stamp or a refusal comes back as the
// service's own sentence and the user's draft stays where it was typed. Files go up one at a time with a bar and a Cancel.
//
// Names (groups and files) are text, drawn through `textContent` after `shownName`, and read `dir="auto"` so a right to
// left name sits right in a left to right panel.

import type { AssetGroupInput } from '../../shared/api.ts';
import type { SystemAssetGroup, SystemAssetItem } from '../../shared/types.ts';
import { h, nextId } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import { btn, iconBtn, openMenu, type MenuEntry } from '../components/kit.ts';
import {
  ACCEPT,
  ASSETS_EMPTY,
  ASSETS_EMPTY_LOCKED,
  GROUP_EMPTY_LOCKED,
  ASSET_GROUPS_FULL,
  COVER_NOTE,
  FIXED_GROUP,
  GROUP_EMPTY,
  LOGOS_GROUP_ID,
  NEW_GROUP_LABEL,
  OTHER_EMPTY,
  OTHER_GROUP_ID,
  TILE_WORDS,
  TYPES_LINE,
  VIDEO_NOT_PLAYED,
  addGroup,
  canAddGroup,
  coverBlock,
  deleteConsequence,
  deleteGroup,
  groupCountText,
  inputsOf,
  itemLabel,
  itemMeta,
  itemName,
  moveGroup,
  moveItem,
  moveItemWithin,
  pickProblem,
  progressText,
  renameGroup,
  savedSentence,
  setTile,
  shownName,
  totalBytes,
  totalFiles,
  useAsCover,
  videosOnBoard,
  type Change,
} from '../model/asset-groups-model.ts';
import { ASK_ABOUT_LABEL, groupSubject } from '../model/ask-about-model.ts';
import type { PictureView } from './system-pictures.ts';
import { startMediaUpload, type UploadJob } from './media-upload.ts';

/** What the page lends the view: the one save, a way to read the system again, and the pictures. */
/** Files that land between two reads of the system while a long batch is added. */
const BATCH_RELOAD_EVERY = 10;

export type AssetGroupsHost = {
  /** The system the files go to. */
  id: string;
  /** Save the whole list of groups; null when it went through, else why not (`stale`: the system changed elsewhere). */
  save: (groups: AssetGroupInput[], saved: string) => Promise<{ sentence: string; stale: boolean } | null>;
  /** A file landed: read the system and the board again. */
  added: () => Promise<void>;
  /** The system changed elsewhere: read it again. */
  reload: () => void;
  pictures: () => PictureView;
  retryPictures: () => void;
  /** Phase 4 S3: put "About mark.svg in Acme:" in the ask bar. */
  ask: (subject: string) => void;
};

export type AssetGroupsInput = {
  groups: readonly SystemAssetGroup[];
  /** The file the cover shows (`cover.logo`), or null. */
  cover: string | null;
  /** Why groups can't be changed right now, or null. A system's own read-only reason, or an old version on show. */
  locked: string | null;
  locale: string;
};

export type AssetGroupsView = { el: HTMLElement; update: (input: AssetGroupsInput) => void; dispose: () => void };

type Editor = { mode: 'new' } | { mode: 'rename'; id: string };
type Upload = {
  key: string;
  file: File;
  group: string | null;
  state: 'queued' | 'sending' | 'failed';
  fraction: number;
  sentence: string;
  retry: boolean;
  stale: boolean;
  job: UploadJob | null;
};

const TILE_PX: Readonly<Record<string, number>> = { s: 72, m: 104, l: 148 };

export const mountAssetGroups = (host: AssetGroupsHost): AssetGroupsView => {
  const fileInput = h('input', { type: 'file', multiple: true, accept: ACCEPT, hidden: true, 'aria-hidden': 'true', tabindex: '-1' });
  // The announcements live outside what is painted again, so a screen reader hears each one.
  const live = h('p', { class: 'dc-ag-live', role: 'status', 'aria-live': 'polite' });
  const body = h('div', { class: 'dc-ag-body' });
  const el = h('div', { class: 'dc-ag' }, fileInput, live, body);
  let state: AssetGroupsInput = { groups: [], cover: null, locked: null, locale: 'en' };
  let saving = false;
  let editor: Editor | null = null;
  let draft = '';
  let problem: string | null = null;
  let notice: { sentence: string; stale: boolean } | null = null;
  let uploads: Upload[] = [];
  let pumping = false;
  let pickInto: string | null = null;
  let pendingFocus: string | null = null;
  let observer: IntersectionObserver | null = null;
  let disposed = false;
  /** Files that just landed, to mark their tiles for a moment. */
  const fresh = new Set<string>();
  let freshTimer: ReturnType<typeof setTimeout> | null = null;

  const current = (): AssetGroupInput[] => inputsOf(state.groups);
  const nameOf = (id: string): string => shownName(state.groups.find((group) => group.id === id)?.name ?? '');
  const say = (text: string): void => void (live.textContent = text);
  const held = (): { files: number; bytes: number } => ({ files: totalFiles(state.groups), bytes: totalBytes(state.groups) });

  // ------------------------------------------------------------ changes
  /** Send one change. A refused change shows its sentence and leaves the list as it was. */
  const apply = async (change: Change, saved: string, focus: string | null): Promise<boolean> => {
    if (saving) return false;
    if (!change.ok) {
      notice = { sentence: change.sentence, stale: false };
      paint();
      return false;
    }
    saving = true;
    notice = null;
    paint();
    const failure = await host.save(change.groups, saved);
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
      pendingFocus = 'ag:input';
      paint();
      return;
    }
    const name = change.groups.find((group) => (open.mode === 'new' ? 'id' in change && group.id === change.id : group.id === open.id))?.name ?? draft.trim();
    saving = true;
    problem = null;
    paint();
    const failure = await host.save(change.groups, savedSentence(open.mode === 'new' ? 'add' : 'rename', shownName(name)));
    saving = false;
    if (disposed) return;
    if (failure !== null) {
      // The text stays in the box; the sentence says what happened.
      problem = failure.sentence;
      notice = failure.stale ? failure : null;
      pendingFocus = 'ag:input';
      paint();
      return;
    }
    closeEditor(open.mode === 'new' ? 'ag:new' : `ag:menu:${open.id}`);
    say(savedSentence(open.mode === 'new' ? 'add' : 'rename', shownName(name)));
  };

  const editorRow = (): HTMLElement => {
    const open = editor as Editor;
    const id = nextId('dc-ag-name');
    const input = h('input', {
      class: 'oc-sdk-input dc-ag-input',
      id,
      type: 'text',
      value: draft,
      dir: 'auto',
      autocomplete: 'off',
      spellcheck: 'false',
      'aria-label': open.mode === 'new' ? 'Name of the new group' : `New name for ${nameOf(open.id)}`,
      'aria-invalid': problem === null ? null : 'true',
      'aria-describedby': problem === null ? null : `${id}-problem`,
      'data-focus-key': 'ag:input',
      placeholder: 'Group name',
    });
    input.addEventListener('input', () => {
      draft = input.value;
      if (problem !== null) {
        problem = null;
        input.removeAttribute('aria-invalid');
        row.querySelector('.dc-ag-problem')?.remove();
      }
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void submitEditor();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeEditor(open.mode === 'new' ? 'ag:new' : `ag:menu:${open.id}`);
      }
    });
    const go = btn({ label: open.mode === 'new' ? 'Create' : 'Rename', variant: 'default', size: 'sm', emphasis: 'primary', loading: saving, onClick: () => void submitEditor() });
    const cancel = btn({ label: 'Cancel', variant: 'ghost', size: 'sm', disabled: saving, onClick: () => closeEditor(open.mode === 'new' ? 'ag:new' : `ag:menu:${open.id}`) });
    const row = h(
      'div',
      { class: 'dc-ag-editor', 'data-mode': open.mode },
      h('div', { class: 'dc-ag-editor-row' }, input, go.el, cancel.el),
      problem === null ? null : h('p', { class: 'dc-ag-problem', id: `${id}-problem`, role: 'alert' }, problem),
    );
    return row;
  };

  // ------------------------------------------------------------ uploads
  const startNext = async (): Promise<void> => {
    if (pumping) return;
    pumping = true;
    let sinceReload = 0;
    for (;;) {
      const next = uploads.find((upload) => upload.state === 'queued');
      if (next === undefined || disposed) break;
      next.state = 'sending';
      next.fraction = 0;
      paint();
      const job = startMediaUpload(host.id, next.file, next.group, (fraction) => {
        next.fraction = fraction;
        paintUploadBars();
      });
      next.job = job;
      const outcome = await job.done;
      next.job = null;
      if (disposed) break;
      if (outcome.ok) {
        uploads = uploads.filter((upload) => upload !== next);
        fresh.add(outcome.file);
        if (freshTimer !== null) clearTimeout(freshTimer);
        freshTimer = setTimeout(() => {
          fresh.clear();
          paint();
        }, 2400);
        const target = outcome.group === null ? 'Other' : nameOf(outcome.group);
        say(`Added ${shownName(next.file.name)} to ${target}.`);
        // One read of the system when the batch is done, and one every 10 files on the way so the pictures appear as they land.
        sinceReload += 1;
        if (sinceReload >= BATCH_RELOAD_EVERY || !uploads.some((upload) => upload.state === 'queued')) {
          sinceReload = 0;
          await host.added().catch(() => undefined);
        }
      } else if (outcome.cancelled) {
        uploads = uploads.filter((upload) => upload !== next);
        say(`Cancelled ${shownName(next.file.name)}. Nothing was added.`);
        paint();
      } else {
        next.state = 'failed';
        next.sentence = outcome.sentence;
        next.retry = outcome.retry;
        next.stale = outcome.stale;
        paint();
      }
    }
    // The last upload of a batch was cancelled or failed: the ones that landed before it still need their read.
    if (sinceReload > 0 && !disposed) await host.added().catch(() => undefined);
    pumping = false;
    paint();
  };

  const addFiles = (files: readonly File[], group: string | null): void => {
    if (state.locked !== null || files.length === 0) return;
    // Counts the queue too, so a long drop can't take the system past its limits one file at a time.
    const waiting = uploads.filter((upload) => upload.state !== 'failed');
    let fileCount = held().files + waiting.length;
    let bytes = held().bytes + waiting.reduce((sum, upload) => sum + upload.file.size, 0);
    for (const file of files) {
      const refused = pickProblem(file, { files: fileCount, bytes });
      const key = nextId('dc-ag-up');
      if (refused !== null) uploads.push({ key, file, group, state: 'failed', fraction: 0, sentence: refused, retry: false, stale: false, job: null });
      else {
        uploads.push({ key, file, group, state: 'queued', fraction: 0, sentence: '', retry: false, stale: false, job: null });
        fileCount += 1;
        bytes += file.size;
      }
    }
    paint();
    void startNext();
  };

  const chooseInto = (group: string | null): void => {
    pickInto = group;
    fileInput.click();
  };
  fileInput.addEventListener('change', () => {
    const picked = [...(fileInput.files ?? [])];
    fileInput.value = '';
    addFiles(picked, pickInto);
  });

  const uploadRow = (upload: Upload): HTMLElement => {
    const where = upload.group === null ? 'Other' : nameOf(upload.group);
    const name = shownName(upload.file.name);
    const row = h('li', { class: 'dc-ag-up', 'data-state': upload.state, 'data-key': upload.key });
    const head = h('div', { class: 'dc-ag-up-head' }, h('span', { class: 'dc-ag-up-name', dir: 'auto', title: name }, name), h('span', { class: 'dc-muted dc-ag-up-where' }, `to ${where}`));
    row.append(head);
    if (upload.state === 'failed') {
      const actions = h('div', { class: 'dc-ag-up-actions' });
      if (upload.retry)
        actions.append(
          btn({
            label: 'Try again',
            variant: 'outline',
            size: 'xs',
            onClick: () => {
              upload.state = 'queued';
              upload.sentence = '';
              paint();
              void startNext();
            },
          }).el,
        );
      actions.append(
        btn({
          label: 'Dismiss',
          variant: 'ghost',
          size: 'xs',
          onClick: () => {
            uploads = uploads.filter((one) => one !== upload);
            pendingFocus = 'ag:new';
            paint();
          },
        }).el,
      );
      row.append(h('p', { class: 'dc-ag-problem', role: 'alert' }, upload.sentence), actions);
      if (upload.stale) row.append(btn({ label: 'Reload and try again', variant: 'outline', size: 'xs', onClick: () => host.reload() }).el);
      return row;
    }
    const bar = h('div', { class: 'dc-ag-bar-track', role: 'progressbar', 'aria-label': `Adding ${name}`, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(upload.fraction * 100) }, h('span', { class: 'dc-ag-bar-fill' }));
    bar.style.setProperty('--dc-fraction', String(upload.fraction));
    const cancel = btn({
      label: 'Cancel',
      variant: 'ghost',
      size: 'xs',
      onClick: () => {
        if (upload.job !== null) {
          upload.job.cancel();
          cancel.set({ loading: true, disabled: true });
        } else {
          uploads = uploads.filter((one) => one !== upload);
          paint();
        }
      },
    });
    cancel.el.setAttribute('aria-label', `Cancel adding ${name}`);
    row.append(h('div', { class: 'dc-ag-up-line' }, bar, h('span', { class: 'dc-muted dc-ag-up-pct' }, upload.state === 'queued' ? 'Waiting' : progressText(upload.fraction)), cancel.el));
    return row;
  };

  /** A new bar width every piece, without drawing the whole view again. */
  const paintUploadBars = (): void => {
    for (const upload of uploads) {
      const row = el.querySelector<HTMLElement>(`.dc-ag-up[data-key="${upload.key}"]`);
      if (row === null) continue;
      row.querySelector<HTMLElement>('.dc-ag-bar-track')?.style.setProperty('--dc-fraction', String(upload.fraction));
      row.querySelector('.dc-ag-bar-track')?.setAttribute('aria-valuenow', String(Math.round(upload.fraction * 100)));
      const pct = row.querySelector('.dc-ag-up-pct');
      if (pct !== null) pct.textContent = progressText(upload.fraction);
    }
  };

  // ------------------------------------------------------------ menus
  const groupMenu = (group: SystemAssetGroup, all: readonly SystemAssetGroup[]): MenuEntry[] => {
    const fixed = group.id === LOGOS_GROUP_ID;
    const savedList = all.filter((one) => one.id !== OTHER_GROUP_ID);
    const at = savedList.findIndex((one) => one.id === group.id);
    return [
      { id: 'ask', label: ASK_ABOUT_LABEL },
      { separator: true },
      { id: 'add', label: 'Add files…' },
      { id: 'rename', label: 'Rename', ...(fixed ? { disabled: true, reason: FIXED_GROUP(shownName(group.name)) } : {}) },
      { separator: true },
      ...(['s', 'm', 'l'] as const).map((tile) => ({ id: `tile:${tile}`, label: `${TILE_WORDS[tile]} tiles`, ...(group.tile === tile ? { hint: 'Current' } : {}) })),
      { separator: true },
      { id: 'up', label: 'Move up', ...(at <= 0 ? { disabled: true } : {}) },
      { id: 'down', label: 'Move down', ...(at < 0 || at >= savedList.length - 1 ? { disabled: true } : {}) },
      { separator: true },
      { id: 'delete', label: 'Delete group', destructive: true, ...(fixed ? { disabled: true, reason: FIXED_GROUP(shownName(group.name)) } : {}) },
    ];
  };

  const runGroupAction = (group: SystemAssetGroup, choice: string): void => {
    const list = current();
    const name = shownName(group.name);
    if (choice === 'ask') host.ask(groupSubject(group.name));
    else if (choice === 'add') chooseInto(group.id === OTHER_GROUP_ID ? null : group.id);
    else if (choice === 'rename') {
      editor = { mode: 'rename', id: group.id };
      draft = name;
      problem = null;
      pendingFocus = 'ag:input';
      paint();
    } else if (choice.startsWith('tile:')) {
      const tile = choice.slice(5) as 's' | 'm' | 'l';
      void apply(setTile(list, group.id, tile), savedSentence('tile', name, TILE_WORDS[tile]), `ag:menu:${group.id}`);
    } else if (choice === 'up' || choice === 'down') void apply(moveGroup(list, group.id, choice === 'up' ? -1 : 1), savedSentence('move-group', name), `ag:menu:${group.id}`);
    else if (choice === 'delete') void apply(deleteGroup(list, group.id), savedSentence('delete', name, deleteConsequence(group.items.length)), 'ag:new');
  };

  const tileMenu = (item: SystemAssetItem, group: SystemAssetGroup): MenuEntry[] => {
    const entries: MenuEntry[] = [{ id: 'ask', label: ASK_ABOUT_LABEL }, { separator: true }];
    const isCover = state.cover === item.file;
    if (item.kind === 'picture') {
      const blocked = coverBlock(current());
      entries.push(isCover ? { id: 'cover', label: 'Use as cover', disabled: true, reason: 'It’s the cover now.' } : blocked === null ? { id: 'cover', label: 'Use as cover' } : { id: 'cover', label: 'Use as cover', disabled: true, reason: blocked });
    }
    const savedGroup = group.id !== OTHER_GROUP_ID;
    if (savedGroup) {
      const at = group.items.findIndex((one) => one.file === item.file);
      entries.push({ id: 'earlier', label: 'Move earlier', ...(at <= 0 ? { disabled: true } : {}) }, { id: 'later', label: 'Move later', ...(at < 0 || at >= group.items.length - 1 ? { disabled: true } : {}) });
    }
    if (entries.length > 2) entries.push({ separator: true });
    for (const target of state.groups) {
      if (target.id === group.id || target.id === OTHER_GROUP_ID) continue;
      entries.push({ id: `move:${target.id}`, label: `Move to ${shownName(target.name)}` });
    }
    if (savedGroup) entries.push({ id: `move:${OTHER_GROUP_ID}`, label: 'Move to Other' });
    return entries;
  };

  const runTileAction = (item: SystemAssetItem, choice: string): void => {
    const list = current();
    const focus = `ag:tile:${item.file}`;
    const name = itemName(item.file);
    if (choice === 'ask') host.ask(name);
    else if (choice === 'cover') void apply(useAsCover(list, item.file), savedSentence('cover', name), focus);
    else if (choice === 'earlier' || choice === 'later') void apply(moveItemWithin(list, item.file, choice === 'earlier' ? -1 : 1), savedSentence('order', name), focus);
    else if (choice.startsWith('move:')) {
      const to = choice.slice(5);
      void apply(moveItem(list, item.file, to), savedSentence('move-item', name, to === OTHER_GROUP_ID ? 'Other' : nameOf(to)), focus);
    }
  };

  // ------------------------------------------------------------ pieces
  const observe = (): IntersectionObserver | null => {
    if (typeof IntersectionObserver !== 'function') return null;
    observer?.disconnect();
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting || !(entry.target instanceof HTMLElement)) continue;
          observer?.unobserve(entry.target);
          const src = entry.target.dataset.src;
          if (src !== undefined && entry.target.childElementCount === 1) {
            const picture = h('img', { class: 'dc-ag-picture', alt: '', draggable: 'false', decoding: 'async', src });
            picture.addEventListener('error', () => picture.remove());
            entry.target.append(picture);
            entry.target.dataset.state = 'ready';
          }
        }
      },
      { rootMargin: '240px 0px' },
    );
    return observer;
  };

  const thumbOf = (item: SystemAssetItem, pictures: PictureView, watch: IntersectionObserver | null): HTMLElement => {
    const box = h('span', { class: 'dc-ag-thumb', 'data-kind': item.kind, 'aria-hidden': 'true' });
    if (item.kind === 'picture') {
      box.append(icon('image', 22));
      const src = pictures.pictures.get(item.file.slice(item.file.lastIndexOf('/') + 1));
      if (src !== undefined) {
        box.dataset.src = src;
        box.dataset.state = 'pending';
        if (watch === null) {
          box.append(h('img', { class: 'dc-ag-picture', alt: '', draggable: 'false', src }));
          box.dataset.state = 'ready';
        } else watch.observe(box);
      } else box.dataset.state = pictures.state === 'loading' || pictures.state === 'idle' ? 'loading' : 'none';
    } else if (item.kind === 'video') box.append(icon('play', 24));
    else {
      box.append(icon('document', 22), h('span', { class: 'dc-ag-pdf' }, 'PDF'));
    }
    return box;
  };

  const tileOf = (item: SystemAssetItem, group: SystemAssetGroup, onBoard: ReadonlySet<string>, pictures: PictureView, watch: IntersectionObserver | null, rove: boolean): HTMLElement => {
    const isCover = state.cover === item.file;
    const notPlayed = item.kind === 'video' && !onBoard.has(item.file);
    const extra = [isCover ? 'Cover' : null, notPlayed ? 'Not played here' : null, fresh.has(item.file) ? 'Just added' : null].filter((part): part is string => part !== null);
    const li = h('li', { class: 'dc-ag-tile', 'data-ask-about': itemName(item.file), 'data-kind': item.kind, 'data-cover': isCover ? 'true' : null, 'data-off': notPlayed ? 'true' : null, 'data-new': fresh.has(item.file) ? 'true' : null });
    const body = [
      thumbOf(item, pictures, watch),
      h('span', { class: 'dc-ag-name', dir: 'auto', title: itemName(item.file) }, itemName(item.file)),
      h('span', { class: 'dc-ag-meta dc-muted' }, itemMeta(item, state.locale)),
      isCover ? h('span', { class: 'dc-ag-mark', 'data-kind': 'cover' }, 'Cover') : null,
      notPlayed ? h('span', { class: 'dc-ag-mark', 'data-kind': 'off', title: VIDEO_NOT_PLAYED }, 'Not played here') : null,
    ];
    if (state.locked !== null) {
      li.setAttribute('aria-label', itemLabel(item, state.locale, extra).replace(/\. Actions$/, ''));
      li.setAttribute('role', 'group');
      li.dataset.static = 'true';
      li.append(...body.filter((part): part is HTMLElement => part !== null));
      return li;
    }
    const button = h('button', { type: 'button', class: 'dc-ag-tile-main', 'aria-haspopup': 'menu', 'aria-label': itemLabel(item, state.locale, extra), 'data-focus-key': `ag:tile:${item.file}`, tabindex: rove ? '0' : '-1' }, ...body, h('span', { class: 'dc-ag-more', 'aria-hidden': 'true' }, icon('more', 14)));
    const open = (): void => {
      if (saving) return;
      openMenu(button, tileMenu(item, group), (choice) => runTileAction(item, choice));
    };
    button.addEventListener('click', open);
    button.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      open();
    });
    button.addEventListener('keydown', (event) => {
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        event.preventDefault();
        open();
        return;
      }
      moveFocus(button, event);
    });
    li.append(button);
    return li;
  };

  /** Arrow keys move between the tiles of one group, so a group is one Tab stop. */
  const moveFocus = (from: HTMLElement, event: KeyboardEvent): void => {
    const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
    if (!keys.includes(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
    const list = from.closest('.dc-ag-tiles');
    if (list === null) return;
    const tiles = [...list.querySelectorAll<HTMLElement>('.dc-ag-tile-main')];
    const at = tiles.indexOf(from);
    if (at < 0) return;
    const top = tiles[0]?.getBoundingClientRect().top ?? 0;
    const columns = Math.max(1, tiles.filter((tile) => Math.abs(tile.getBoundingClientRect().top - top) < 4).length);
    const rtl = getComputedStyle(from).direction === 'rtl';
    const step = event.key === 'ArrowRight' ? (rtl ? -1 : 1) : event.key === 'ArrowLeft' ? (rtl ? 1 : -1) : event.key === 'ArrowDown' ? columns : event.key === 'ArrowUp' ? -columns : 0;
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? tiles.length - 1 : Math.min(tiles.length - 1, Math.max(0, at + step));
    event.preventDefault();
    const next = tiles[target];
    if (next === undefined || next === from) return;
    for (const tile of tiles) tile.tabIndex = tile === next ? 0 : -1;
    next.focus();
  };

  const groupSection = (group: SystemAssetGroup, onBoard: ReadonlySet<string>, pictures: PictureView, watch: IntersectionObserver | null): HTMLElement => {
    const name = shownName(group.name);
    const isOther = group.id === OTHER_GROUP_ID;
    const section = h('section', { class: 'dc-ag-group', 'data-ask-about': isOther ? null : groupSubject(group.name), 'data-group': group.id, 'data-tile': group.tile, 'data-drop': 'idle', 'aria-label': name });
    const renaming = editor !== null && editor.mode === 'rename' && editor.id === group.id;
    const title = renaming ? editorRow() : h('h4', { class: 'dc-ag-title', dir: 'auto', title: name }, name);
    const count = h('span', { class: 'dc-muted dc-ag-count' }, groupCountText(group));
    const head = h('div', { class: 'dc-ag-head' }, title, renaming ? null : count);
    if (state.locked === null && !renaming) {
      const add = iconBtn({ icon: 'plus', label: `Add files to ${name}`, size: 'sm', onClick: () => chooseInto(isOther ? null : group.id) });
      add.dataset.focusKey = `ag:add:${group.id}`;
      head.append(add);
      if (!isOther) {
        const more = iconBtn({
          icon: 'more',
          label: `Actions for the group ${name}`,
          size: 'sm',
          onClick: () => {
            if (!saving) openMenu(more, groupMenu(group, state.groups), (choice) => runGroupAction(group, choice));
          },
        });
        more.dataset.focusKey = `ag:menu:${group.id}`;
        head.append(more);
      }
    }
    section.append(head);
    const offBoard = group.items.some((item) => item.kind === 'video' && !onBoard.has(item.file));
    if (offBoard) section.append(h('p', { class: 'dc-ag-note dc-muted' }, VIDEO_NOT_PLAYED));
    if (group.items.length === 0) section.append(h('p', { class: 'dc-ag-empty dc-muted' }, isOther ? OTHER_EMPTY : state.locked === null ? GROUP_EMPTY : GROUP_EMPTY_LOCKED));
    else {
      const list = h('ul', { class: 'dc-ag-tiles', role: 'list', 'aria-label': `${name}, ${groupCountText(group)}` });
      list.style.setProperty('--dc-tile', `${TILE_PX[group.tile] ?? TILE_PX.m}px`);
      group.items.forEach((item, at) => list.append(tileOf(item, group, onBoard, pictures, watch, at === 0)));
      section.append(list);
    }
    if (state.locked === null) wireDrop(section, isOther ? null : group.id);
    return section;
  };

  const hasFiles = (event: DragEvent): boolean => [...(event.dataTransfer?.types ?? [])].includes('Files');
  const wireDrop = (zone: HTMLElement, group: string | null): void => {
    for (const type of ['dragenter', 'dragover'] as const) {
      zone.addEventListener(type, (event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
        zone.dataset.drop = 'over';
      });
    }
    zone.addEventListener('dragleave', (event) => {
      if (!(event.relatedTarget instanceof Node) || !zone.contains(event.relatedTarget)) zone.dataset.drop = 'idle';
    });
    zone.addEventListener('drop', (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      zone.dataset.drop = 'idle';
      addFiles([...(event.dataTransfer?.files ?? [])], group);
    });
  };

  // ------------------------------------------------------------ painting
  function paint(): void {
    if (disposed) return;
    const scroller = el.closest<HTMLElement>('.dc-syspg-scroll');
    const scrollTop = scroller?.scrollTop ?? 0;
    const focused = pendingFocus ?? (document.activeElement instanceof HTMLElement && el.contains(document.activeElement) ? (document.activeElement.dataset.focusKey ?? null) : null);
    pendingFocus = null;
    const caret = document.activeElement instanceof HTMLInputElement && el.contains(document.activeElement) ? document.activeElement.selectionStart : null;
    const pictures = host.pictures();
    const watch = observe();
    const onBoard = videosOnBoard(state.groups);
    const locked = state.locked;
    const list = current();
    const full = !canAddGroup(list);
    const hasAny = state.groups.length > 0;
    el.dataset.state = hasAny ? 'ready' : uploads.length > 0 ? 'ready' : 'empty';
    el.dataset.locked = locked === null ? 'false' : 'true';
    el.setAttribute('aria-busy', saving ? 'true' : 'false');

    const parts: Array<HTMLElement | null> = [];
    if (locked !== null && locked !== '') parts.push(h('p', { class: 'dc-ag-lock dc-muted', 'data-testid': 'groups-locked' }, icon('lock', 12), locked));

    if (locked === null) {
      const add = btn({ label: NEW_GROUP_LABEL, variant: 'outline', size: 'xs', icon: 'plus', disabled: full || saving || editor !== null, onClick: () => {
        editor = { mode: 'new' };
        draft = '';
        problem = null;
        pendingFocus = 'ag:input';
        paint();
      } });
      add.el.dataset.focusKey = 'ag:new';
      const pick = btn({ label: 'Add files', variant: 'outline', size: 'xs', icon: 'image', onClick: () => chooseInto(null) });
      pick.el.dataset.focusKey = 'ag:pick';
      parts.push(h('div', { class: 'dc-ag-bar' }, add.el, pick.el, saving ? h('span', { class: 'dc-muted dc-ag-saving' }, 'Saving…') : null));
      if (full) parts.push(h('p', { class: 'dc-ag-note dc-muted', 'data-testid': 'groups-full' }, ASSET_GROUPS_FULL));
      if (editor?.mode === 'new') parts.push(editorRow());
    }
    if (notice !== null) {
      const alert = h('div', { class: 'dc-ag-alert', role: 'alert' }, h('p', null, notice.sentence));
      if (notice.stale) alert.append(btn({ label: 'Reload and try again', variant: 'outline', size: 'xs', onClick: () => { notice = null; host.reload(); } }).el);
      alert.append(btn({ label: 'Dismiss', variant: 'ghost', size: 'xs', onClick: () => { notice = null; paint(); } }).el);
      parts.push(alert);
    }
    if (uploads.length > 0) parts.push(h('ul', { class: 'dc-ag-uploads', 'aria-label': 'Files being added' }, ...uploads.map(uploadRow)));

    if (!hasAny && uploads.length === 0) {
      const empty = h('div', { class: 'dc-ag-emptystate', 'data-drop': 'idle' }, icon('image', 28), h('p', { class: 'dc-ag-emptytext' }, locked === null ? ASSETS_EMPTY : ASSETS_EMPTY_LOCKED), locked === null ? h('p', { class: 'dc-muted dc-ag-types' }, TYPES_LINE) : null);
      if (locked === null) wireDrop(empty, null);
      parts.push(empty);
    } else if (hasAny) {
      if (pictures.state === 'error' && state.groups.some((group) => group.items.some((item) => item.kind === 'picture'))) {
        parts.push(h('div', { class: 'dc-ag-note dc-ag-pictures-error', role: 'status' }, h('span', null, 'The pictures didn’t load.'), btn({ label: 'Try again', variant: 'outline', size: 'xs', onClick: () => host.retryPictures() }).el));
      }
      if (state.cover !== null || state.groups.some((group) => group.id === LOGOS_GROUP_ID)) parts.push(h('p', { class: 'dc-ag-note dc-muted dc-ag-covernote' }, COVER_NOTE));
      parts.push(h('div', { class: 'dc-ag-list' }, ...state.groups.map((group) => groupSection(group, onBoard, pictures, watch))));
    }
    body.replaceChildren(...parts.filter((part): part is HTMLElement => part !== null));
    if (scroller !== null) scroller.scrollTop = scrollTop;
    if (focused !== null) {
      // What had the keyboard is gone (a deleted group's ⋯, a moved tile): the next best thing, never the page behind.
      const target =
        el.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(focused)}"]`) ??
        (focused.startsWith('ag:tile:') ? el.querySelector<HTMLElement>('.dc-ag-tile-main') : null) ??
        el.querySelector<HTMLElement>('[data-focus-key="ag:new"]:not(:disabled)') ??
        el.querySelector<HTMLElement>('.dc-ag-tile-main, .dc-ag-more-btn');
      if (target !== null) {
        if (target.classList.contains('dc-ag-tile-main')) for (const tile of target.closest('.dc-ag-tiles')?.querySelectorAll<HTMLElement>('.dc-ag-tile-main') ?? []) tile.tabIndex = tile === target ? 0 : -1;
        target.focus({ preventScroll: true });
        if (target instanceof HTMLInputElement && caret !== null) target.setSelectionRange(caret, caret);
        else if (target instanceof HTMLInputElement) target.setSelectionRange(target.value.length, target.value.length);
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
      observer?.disconnect();
      if (freshTimer !== null) clearTimeout(freshTimer);
      for (const upload of uploads) upload.job?.cancel();
      el.remove();
    },
  };
};
