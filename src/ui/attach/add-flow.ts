// The attach dialog's add flow (documentation/specs/phase-3-technical.md AD-16): pick a design, pick or drop or
// paste files, an optional note, Add. Add sends each file to the design's references folder, one at a time (the
// same upload and route the References drawer uses), then puts one chip on the composer naming what went in.
//
// Steps from the + menu: + → Design reference → drop → Add (the design is already chosen when this chat has
// one). Every state is drawn: reading the designs, none yet, a failed read with Try again, a design that has gone,
// files that are refused or too many, a service that stops half way (the rest stay in the list and Add tries
// them again), and Stop adding. Design titles and file names are untrusted text and reach the page only through
// `textContent`.

import { mountSearchField } from '@openchamber/sdk/ui';

import type { ReferenceView, ReferencesResponse } from '../../shared/api.ts';
import type { DesignSummary } from '../../shared/types.ts';
import { REFERENCE_NOTE_MAX } from '../../shared/limits.ts';
import { oneLine } from '../../shared/agent/context.ts';
import type { GuestHost } from '../../guest/host.ts';
import { isServiceError, toServiceError, type ServiceClient } from '../../guest/service-client.ts';
import { append, createScope, errorText, h, nextId, replace } from '../components/dom.ts';
import { searchField } from '../components/fields.ts';
import { icon, type IconName } from '../components/icons.ts';
import { banner, bannerWithActions, btn, type BtnHandle } from '../components/kit.ts';
import {
  ATTACH_COPY,
  addView,
  defaultSlug,
  designRows,
  filesPhrase,
  formatBytes,
  noteOf,
  outcomeLine,
  outcomeOf,
  overCapacity,
  pastedName,
  queuedFile,
  reasonUnderName,
  referenceChip,
  referencesStateLine,
  shownName,
  toAdd,
  type Capacity,
  type DesignRow,
  type QueuedFile,
} from '../model/attach-model.ts';
import { placeKey } from '../model/place-model.ts';

/** Files in the list at once; past it the rest wait for a second Add (a drop of a whole folder must not freeze the dialog). */
const QUEUE_MAX = 100;
const STORAGE_WAIT_MS = 1500;
const CONNECTION_CODES: ReadonlySet<string> = new Set(['NO_SERVICE', 'SERVICE_FAILED', 'HOST_TIMEOUT', 'REQUEST_FAILED', 'DISABLED', 'HOST_UNAVAILABLE']);

const kindIcon = (type: string): IconName => (type === 'png' || type === 'jpeg' || type === 'webp' || type === 'gif' || type === 'svg' ? 'image' : 'document');
const iconForName = (name: string): IconName => (/\.(png|jpe?g|webp|gif|svg)$/i.test(name) ? 'image' : 'document');

type DesignsState = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; designs: DesignSummary[] };
type CapacityState = { kind: 'none' } | { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; held: Capacity; folder: string };
type Done = { slug: string; title: string; added: ReferenceView[]; chipError: string | null; stamp: number; folder: string; outcomeFiles: QueuedFile[] };

export type AddFlowOptions = {
  host: GuestHost;
  client: ServiceClient;
  locale: string;
  /** A design to start on (a references chip's "Add more"), ahead of this chat's and the open one. */
  startSlug: string | null;
  close: () => void;
};

export type AddFlow = { dispose: () => void; focusStart: () => void };

export const mountAddFlow = (root: HTMLElement, options: AddFlowOptions): AddFlow => {
  const { host, client, locale } = options;
  const scope = createScope();
  const blobs = new Map<string, File>();

  let designs: DesignsState = { kind: 'loading' };
  let slug: string | null = null;
  let picking = false;
  let query = '';
  let capacity: CapacityState = { kind: 'none' };
  let files: QueuedFile[] = [];
  let running: { at: number; of: number } | null = null;
  let stopping = false;
  let done: Done | null = null;
  let goneNote = false;
  let loadToken = 0;
  let capacityToken = 0;
  let disposed = false;

  // ------------------------------------------------------------ the frame

  const titleId = nextId('at-title');
  const heading = h('h1', { class: 'at-title', id: titleId }, ATTACH_COPY.title);
  const lede = h('p', { class: 'at-lede' }, ATTACH_COPY.intro);
  const body = h('div', { class: 'at-body' });
  const hint = h('p', { class: 'at-hint', role: 'status' });
  const cancel = btn({ label: ATTACH_COPY.cancel, variant: 'outline', size: 'default', onClick: () => requestClose() });
  const add = btn({ label: 'Add', size: 'default', variant: 'default', emphasis: 'primary', onClick: () => void run() });
  const actions = h('div', { class: 'at-foot-actions' }, cancel.el, add.el);
  const foot = h('div', { class: 'at-foot' }, hint, actions);
  const frame = h('div', { class: 'dc-attach', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId }, h('header', { class: 'at-head' }, heading, lede), body, foot);
  root.replaceChildren(frame);

  // ------------------------------------------------------------ design section

  const designSection = h('section', { class: 'at-section', 'aria-label': ATTACH_COPY.designLabel });
  const filesSection = h('section', { class: 'at-section' });
  const noteSection = h('section', { class: 'at-section' });
  append(body, designSection, filesSection, noteSection);

  const designOf = (target: string | null): DesignSummary | null => (designs.kind === 'ready' && target !== null ? (designs.designs.find((one) => one.slug === target) ?? null) : null);
  const titleOf = (design: DesignSummary): string => oneLine(design.title) || design.slug;
  const sessionId = (): string | null => host.session.get()?.id ?? null;

  const rowOf = (row: DesignRow, selected: boolean): HTMLElement => {
    const el = h(
      'button',
      { type: 'button', class: 'at-list-row oc-sdk', role: 'option', 'aria-selected': String(selected), tabindex: selected ? '0' : '-1', 'data-slug': row.slug },
      h('span', { class: 'at-kind' }, icon(designOf(row.slug)?.kind === 'canvas' ? 'canvas' : 'page', 16)),
      h('span', { class: 'at-who' }, h('span', { class: 'at-name' }, row.title), h('span', { class: 'at-sub' }, row.subtitle)),
      row.here ? h('span', { class: 'at-here' }, ATTACH_COPY.thisChat) : null,
    );
    el.addEventListener('click', () => pick(row.slug));
    return el;
  };

  let rowsHost: HTMLElement | null = null;
  let searchEl: HTMLInputElement | null = null;

  const paintRows = (): void => {
    if (!rowsHost || designs.kind !== 'ready') return;
    const rows = designRows(designs.designs, query, host.directory.get(), sessionId());
    if (rows.length === 0) {
      const clear = btn({ label: ATTACH_COPY.clearSearch, variant: 'ghost', size: 'sm', onClick: () => setQuery('') });
      replace(rowsHost, h('div', { class: 'at-none' }, h('span', null, ATTACH_COPY.noMatch(query)), clear.el));
      rowsHost.removeAttribute('role');
      return;
    }
    rowsHost.setAttribute('role', 'listbox');
    replace(rowsHost, ...rows.map((row) => rowOf(row, row.slug === slug)));
    // One stop in the list: the chosen row, or the first.
    const stops = [...rowsHost.querySelectorAll<HTMLElement>('.at-list-row')];
    if (!stops.some((el) => el.tabIndex === 0)) stops[0]?.setAttribute('tabindex', '0');
  };

  const setQuery = (next: string): void => {
    query = next;
    searchHandle?.update({ value: next });
    paintRows();
    searchEl?.focus();
  };

  let searchHandle: ReturnType<typeof mountSearchField> | null = null;

  const moveInList = (event: KeyboardEvent): void => {
    if (!rowsHost) return;
    const rows = [...rowsHost.querySelectorAll<HTMLElement>('.at-list-row')];
    if (rows.length === 0) return;
    const at = rows.indexOf(document.activeElement as HTMLElement); // Safe: an element that is not in `rows` gives -1, which the cases below handle.
    let next: number | null = null;
    if (event.key === 'ArrowDown') next = Math.min(rows.length - 1, at + 1);
    else if (event.key === 'ArrowUp') next = at <= 0 ? -1 : at - 1;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = rows.length - 1;
    if (next === null) return;
    event.preventDefault();
    if (next === -1) {
      searchEl?.focus();
      return;
    }
    for (const row of rows) row.tabIndex = -1;
    const target = rows[next];
    if (target) {
      target.tabIndex = 0;
      target.focus();
    }
  };

  const pick = (target: string): void => {
    slug = target;
    picking = false;
    query = '';
    goneNote = false;
    capacity = { kind: 'loading' };
    paintDesign();
    paintFiles();
    paintFoot();
    void loadCapacity(target);
    filesSection.querySelector<HTMLElement>('[data-role="choose"]')?.focus();
  };

  const designSkeleton = (): HTMLElement => h('div', { class: 'at-skel', role: 'status', 'aria-label': ATTACH_COPY.loadingDesigns }, h('div', { class: 'at-skel-row' }), h('div', { class: 'at-skel-row' }), h('div', { class: 'at-skel-row' }));

  const paintDesign = (): void => {
    const label = h('span', { class: 'at-label' }, ATTACH_COPY.designLabel);
    if (designs.kind === 'loading') {
      replace(designSection, label, designSkeleton());
      return;
    }
    if (designs.kind === 'error') {
      const retry = btn({ label: ATTACH_COPY.tryAgain, variant: 'outline', size: 'sm', onClick: () => void loadDesigns() });
      replace(designSection, label, ...bannerWithRetry('error', 'Couldn’t read your designs', designs.message, retry));
      return;
    }
    if (designs.designs.length === 0) {
      replace(
        designSection,
        label,
        h('div', { class: 'at-empty' }, h('p', { class: 'at-empty-title' }, ATTACH_COPY.noDesignsTitle), h('p', { class: 'at-muted' }, ATTACH_COPY.noDesignsBody)),
      );
      return;
    }
    const chosen = designOf(slug);
    if (chosen !== null && !picking) {
      const change = btn({ label: ATTACH_COPY.change, variant: 'outline', size: 'sm', onClick: () => openPicker() });
      const here = sessionId() !== null && chosen.sessionId === sessionId();
      replace(
        designSection,
        label,
        h(
          'div',
          { class: 'at-chosen' },
          h('span', { class: 'at-kind' }, icon(chosen.kind === 'canvas' ? 'canvas' : 'page', 18)),
          h('span', { class: 'at-who' }, h('span', { class: 'at-name' }, titleOf(chosen)), h('span', { class: 'at-sub' }, usedLine())),
          here ? h('span', { class: 'at-here' }, ATTACH_COPY.thisChat) : null,
          change.el,
        ),
        goneNote ? h('p', { class: 'at-help' }, ATTACH_COPY.designGone) : null,
      );
      return;
    }
    // The picker: a search and the list. The search keeps its place while the list under it changes.
    const searchHost = h('div');
    searchHandle?.dispose();
    searchHandle = searchField(searchHost, { value: query, placeholder: ATTACH_COPY.searchPlaceholder, label: ATTACH_COPY.searchLabel, onChange: (value) => { query = value; paintRows(); } });
    searchEl = searchHost.querySelector('input');
    searchEl?.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        rowsHost?.querySelector<HTMLElement>('.at-list-row[tabindex="0"]')?.focus();
      }
    });
    rowsHost = h('div', { class: 'at-list', 'aria-label': 'Designs' });
    rowsHost.addEventListener('keydown', moveInList);
    replace(designSection, label, goneNote ? h('p', { class: 'at-help' }, ATTACH_COPY.designGone) : null, h('div', { class: 'at-picker' }, searchHost, rowsHost));
    paintRows();
  };

  const openPicker = (): void => {
    picking = true;
    paintDesign();
    searchEl?.focus();
  };

  const usedLine = (): string => {
    if (capacity.kind === 'loading') return 'Reading its references folder…';
    if (capacity.kind === 'error') return 'Its references folder can’t be read';
    if (capacity.kind !== 'ready') return '';
    return referencesStateLine(capacity.held.count, 0);
  };

  const bannerWithRetry = (tone: 'error' | 'warning', title: string, message: string, retry: BtnHandle): HTMLElement[] => {
    const wrap = h('div', { class: 'at-banner' }, ...bannerWithActions(tone, title, [message], [retry.el]));
    return [wrap];
  };

  // ------------------------------------------------------------ files and note

  const fileInput = h('input', { type: 'file', multiple: true, hidden: true, tabindex: '-1', 'aria-hidden': 'true' });
  const dropZone = h('div', { class: 'at-drop', 'data-over': 'false' });
  const fileList = h('ul', { class: 'at-files', 'aria-label': 'Files to add' });
  const filesLabel = h('span', { class: 'at-label' }, ATTACH_COPY.filesLabel);
  const chooseBtn = btn({ label: ATTACH_COPY.choose, variant: 'outline', size: 'default', icon: 'plus', onClick: () => fileInput.click() });
  chooseBtn.el.dataset.role = 'choose';
  append(filesSection, filesLabel, dropZone, fileList, fileInput);

  const noteField = h('textarea', { class: 'oc-sdk-input at-note', id: nextId('at-note'), rows: '3', maxlength: String(REFERENCE_NOTE_MAX), placeholder: ATTACH_COPY.notePlaceholder });
  const noteCount = h('span', { class: 'at-count', 'aria-hidden': 'true' });
  noteField.addEventListener('input', () => {
    const left = REFERENCE_NOTE_MAX - noteField.value.length;
    noteCount.textContent = left <= 100 ? `${noteField.value.length} of ${REFERENCE_NOTE_MAX}` : '';
    noteCount.dataset.near = String(left <= 50);
  });
  append(noteSection, h('label', { class: 'at-label', for: noteField.id }, ATTACH_COPY.noteLabel), noteField, noteCount, h('p', { class: 'at-help' }, ATTACH_COPY.noteHelp));

  const paintDrop = (): void => {
    const busy = running !== null;
    dropZone.dataset.disabled = String(busy);
    chooseBtn.set({ label: files.length > 0 ? ATTACH_COPY.chooseMore : ATTACH_COPY.choose, disabled: busy });
    const compact = files.length > 0;
    replace(
      dropZone,
      compact ? null : h('span', { class: 'at-kind' }, icon('download', 20)),
      compact ? null : h('p', { class: 'at-drop-title' }, ATTACH_COPY.dropTitle),
      h('div', { class: 'at-drop-row' }, compact ? null : h('span', { class: 'at-muted' }, ATTACH_COPY.dropOr), chooseBtn.el),
      h('p', { class: 'at-help' }, ATTACH_COPY.dropHelp),
    );
  };

  const stateMeta = (file: QueuedFile, over: string | undefined): { icon: IconName | null; text: string } => {
    if (file.state === 'adding') return { icon: null, text: 'Adding…' };
    if (file.state === 'added') return { icon: 'check', text: `Added as ${file.added?.name ?? shownName(file.name)}` };
    if (file.state === 'refused') return { icon: 'alert', text: reasonUnderName(file.reason ?? '', file.name) };
    if (file.state === 'failed') return { icon: 'alert', text: `${reasonUnderName(file.reason ?? 'It didn’t go in.', file.name)} Add tries it again.` };
    if (over !== undefined) return { icon: 'alert', text: over };
    return { icon: null, text: formatBytes(file.bytes, locale) };
  };

  const paintFiles = (): void => {
    const hide = designs.kind === 'ready' && designs.designs.length === 0;
    filesSection.hidden = hide || designs.kind === 'loading' || designs.kind === 'error';
    noteSection.hidden = filesSection.hidden;
    paintDrop();
    const over = capacity.kind === 'ready' ? overCapacity(files, capacity.held) : new Map<string, string>();
    fileList.hidden = files.length === 0;
    replace(
      fileList,
      ...files.map((file) => {
        const meta = stateMeta(file, over.get(file.id));
        const remove = h('button', { type: 'button', class: 'at-icon-btn', 'aria-label': ATTACH_COPY.remove(shownName(file.name)), title: 'Remove', disabled: running !== null || file.state === 'adding' }, icon('close', 14));
        remove.addEventListener('click', () => {
          files = files.filter((one) => one.id !== file.id);
          blobs.delete(file.id);
          paintFiles();
          paintFoot();
          if (files.length === 0) chooseBtn.el.focus();
        });
        const kind = file.state === 'adding' ? h('span', { class: 'oc-sdk-spinner-ring at-spinner', 'aria-hidden': 'true' }) : icon(iconForName(file.name), 18);
        return h(
          'li',
          { class: 'at-file', 'data-state': over.has(file.id) && file.state === 'queued' ? 'refused' : file.state },
          h('span', { class: 'at-kind' }, kind),
          h('span', { class: 'at-file-main' }, h('span', { class: 'at-file-name' }, shownName(file.name)), h('span', { class: 'at-file-meta' }, meta.icon ? icon(meta.icon, 14) : null, h('span', null, meta.text))),
          file.state === 'added' ? null : remove,
        );
      }),
    );
  };

  const takeFiles = (list: readonly File[]): void => {
    if (running !== null || done !== null || list.length === 0) return;
    let next = [...files];
    let clipped = false;
    for (const file of list) {
      if (next.some((one) => one.state !== 'added' && one.name === file.name && one.bytes === file.size && blobs.get(one.id)?.lastModified === file.lastModified)) continue;
      if (next.length >= QUEUE_MAX) {
        clipped = true;
        break;
      }
      const id = nextId('f');
      blobs.set(id, file);
      next = [...next, queuedFile(id, file.name, file.size)];
    }
    files = next;
    paintFiles();
    paintFoot(clipped ? `The list holds ${QUEUE_MAX} files at a time. Add these, then choose the rest.` : null);
  };

  fileInput.addEventListener('change', () => {
    takeFiles([...(fileInput.files ?? [])]);
    fileInput.value = '';
  });

  // Drop and paste work anywhere in the dialog, not only on the dashed box.
  const hasFiles = (event: DragEvent): boolean => [...(event.dataTransfer?.types ?? [])].includes('Files');
  scope.listen<DragEvent>(document, 'dragenter', (event) => {
    if (!hasFiles(event) || done !== null) return;
    event.preventDefault();
    dropZone.dataset.over = 'true';
  });
  scope.listen<DragEvent>(document, 'dragover', (event) => {
    if (!hasFiles(event) || done !== null) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = running === null ? 'copy' : 'none';
    dropZone.dataset.over = 'true';
  });
  scope.listen<DragEvent>(document, 'dragleave', (event) => {
    if (event.relatedTarget === null) dropZone.dataset.over = 'false';
  });
  scope.listen<DragEvent>(document, 'drop', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dropZone.dataset.over = 'false';
    takeFiles([...(event.dataTransfer?.files ?? [])]);
  });
  scope.listen<ClipboardEvent>(document, 'paste', (event) => {
    const pictures = [...(event.clipboardData?.files ?? [])].filter((file) => file.type.startsWith('image/'));
    if (pictures.length === 0) return; // Text paste is the note's own.
    event.preventDefault();
    const at = new Date();
    takeFiles(pictures.map((file, index) => {
      const name = pastedName(file.type, new Date(at.getTime() + index * 1000));
      return name === null ? file : new File([file], name, { type: file.type, lastModified: file.lastModified });
    }));
  });

  // ------------------------------------------------------------ the foot

  const paintFoot = (note: string | null = null): void => {
    const view = addView({
      design: slug,
      capacity: capacity.kind === 'ready' ? capacity.held : null,
      files,
      running,
    });
    const chosen = designOf(slug);
    const emptyList = designs.kind === 'ready' && designs.designs.length === 0;
    let text = note ?? view.blocker ?? (chosen ? `${filesPhrase(view.count)} will go in ${titleOf(chosen)}.` : '');
    let tone: 'error' | null = null;
    if (designs.kind === 'error') text = '';
    else if (emptyList) text = 'Make a design first, then add references to it.';
    else if (capacity.kind === 'error' && slug !== null) {
      text = capacity.message;
      tone = 'error';
    }
    if (running !== null) text = stopping ? 'Stopping after this file…' : 'Adding. Keep this window open.';
    hint.textContent = text;
    if (tone) hint.dataset.tone = tone;
    else hint.removeAttribute('data-tone');
    const off = running === null && (view.blocker !== null || capacity.kind === 'error');
    add.set({ label: view.label, disabled: off, loading: running !== null });
    cancel.set({ label: running !== null ? (stopping ? 'Stopping…' : ATTACH_COPY.stop) : ATTACH_COPY.cancel, disabled: stopping });
    if (emptyList) cancel.set({ label: ATTACH_COPY.close });
    add.el.hidden = emptyList;
  };

  // ------------------------------------------------------------ reading

  const loadDesigns = async (): Promise<void> => {
    loadToken += 1;
    const mine = loadToken;
    designs = { kind: 'loading' };
    paintAll();
    try {
      const [answer, place] = await Promise.all([client.call('GET /designs'), readPlace()]);
      if (disposed || mine !== loadToken) return;
      designs = { kind: 'ready', designs: answer.designs };
      if (slug !== null && !answer.designs.some((one) => one.slug === slug)) {
        slug = null;
        goneNote = true;
      }
      if (slug === null) {
        const start = options.startSlug !== null && answer.designs.some((one) => one.slug === options.startSlug) ? options.startSlug : defaultSlug(answer.designs, sessionId(), place);
        if (start !== null) {
          slug = start;
          goneNote = false;
        }
      }
      picking = slug === null;
      paintAll();
      if (slug !== null) void loadCapacity(slug);
    } catch (error) {
      if (disposed || mine !== loadToken) return;
      designs = { kind: 'error', message: errorText(toServiceError(error)) };
      paintAll();
    }
  };

  /** The design open in the rail or the page, from the place each keeps; storage can be slow or missing, so it is waited for briefly. */
  const readPlace = async (): Promise<string | null> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const wait = new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), STORAGE_WAIT_MS);
      });
      const stored = await Promise.race([host.client.storage.get(placeKey('panel')), wait]);
      const slugOf = (value: unknown): string | null => (typeof value === 'object' && value !== null && 'slug' in value && typeof value.slug === 'string' ? value.slug : null);
      return slugOf(stored);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  /** `keep`: after an Add, a read that fails leaves the numbers as they were (plus what just went in) so a retry is still possible. */
  const loadCapacity = async (target: string, keep = false): Promise<void> => {
    capacityToken += 1;
    const mine = capacityToken;
    if (!keep) {
      capacity = { kind: 'loading' };
      paintAll(false);
    }
    try {
      const answer: ReferencesResponse = await client.call('GET /designs/:slug/references', { params: { slug: target } });
      if (disposed || mine !== capacityToken || target !== slug) return;
      capacity = { kind: 'ready', held: { count: answer.references.length + answer.more, bytes: answer.totalBytes }, folder: answer.folder };
    } catch (error) {
      if (disposed || mine !== capacityToken || target !== slug) return;
      if (isServiceError(error, 'not-found')) {
        slug = null;
        picking = true;
        goneNote = true;
        capacity = { kind: 'none' };
        void loadDesigns();
        return;
      }
      if (!keep || capacity.kind !== 'ready') capacity = { kind: 'error', message: `Couldn’t read this design’s references folder. ${errorText(toServiceError(error))}` };
    }
    paintAll(false);
  };

  const paintAll = (withDesign = true): void => {
    if (withDesign) paintDesign();
    else if (!picking) paintDesign();
    paintFiles();
    paintFoot();
  };

  // ------------------------------------------------------------ Add

  const run = async (): Promise<void> => {
    if (running !== null || slug === null || capacity.kind !== 'ready') return;
    const target = slug;
    const design = designOf(target);
    if (design === null) return;
    const over = overCapacity(files, capacity.held);
    const queue = toAdd(files, over);
    if (queue.length === 0) return;
    const note = noteOf(noteField.value);
    const folder = capacity.folder;
    stopping = false;
    // What cannot fit is named now, so the result lists it with the others that did not go in.
    for (const [id, reason] of over) setState(id, { state: 'refused', reason });
    const addedNow: ReferenceView[] = [];
    for (const [index, file] of queue.entries()) {
      if (stopping) break;
      running = { at: index + 1, of: queue.length };
      setState(file.id, { state: 'adding', reason: null });
      paintFiles();
      paintFoot();
      const blob = blobs.get(file.id);
      if (blob === undefined) {
        setState(file.id, { state: 'failed', reason: 'The file is no longer available. Choose it again.' });
        continue;
      }
      try {
        const uploadId = await client.uploadBinary(blob);
        const answer = await client.call('POST /designs/:slug/references', { params: { slug: target }, body: { uploadId, name: file.name, ...(note === '' ? {} : { note }) } });
        if (answer.reference !== null) {
          addedNow.push(answer.reference);
          setState(file.id, { state: 'added', added: answer.reference });
        } else {
          setState(file.id, { state: 'refused', reason: answer.refused?.reason ?? 'Design Chamber couldn’t add this file.' });
        }
      } catch (error) {
        const failure = toServiceError(error);
        if (failure.code === 'too-large') setState(file.id, { state: 'refused', reason: failure.message });
        else {
          // `not-found` is the service's own sentence for a design that has gone or an upload that expired; the read after
          // the loop finds out which (a design that has gone sends the dialog back to the picker).
          setState(file.id, { state: 'failed', reason: failure.message });
          // The service itself is not answering: the rest would only fail the same way, so they wait in the list for Add.
          if (CONNECTION_CODES.has(failure.code)) {
            for (const rest of queue.slice(index + 1)) setState(rest.id, { state: 'failed', reason: 'Not tried, because Design Chamber stopped answering.' });
            break;
          }
        }
      }
    }
    // Stop adding: the file on its way finished, and the ones behind it say they were not tried.
    if (stopping) for (const rest of files) if (rest.state === 'queued' && queue.some((one) => one.id === rest.id)) setState(rest.id, { state: 'failed', reason: 'You stopped before this one.' });
    running = null;
    stopping = false;
    if (capacity.kind === 'ready' && addedNow.length > 0) {
      capacity = { kind: 'ready', folder: capacity.folder, held: { count: capacity.held.count + addedNow.length, bytes: capacity.held.bytes + addedNow.reduce((sum, one) => sum + one.bytes, 0) } };
    }
    await loadCapacity(target, true);
    if (addedNow.length === 0) {
      paintFiles();
      paintFoot(outcomeOf(files).failed + outcomeOf(files).refused.length > 0 ? 'Nothing was added. Each file says why.' : null);
      return;
    }
    await finish(target, design, addedNow, folder);
  };

  const setState = (id: string, patch: Partial<QueuedFile>): void => {
    files = files.map((file) => (file.id === id ? { ...file, ...patch } : file));
  };

  /** The chip, then the way out: the dialog closes on its own when every file went in, and stays to say what did not when some did not. */
  const finish = async (target: string, design: DesignSummary, added: ReferenceView[], folder: string): Promise<void> => {
    const stamp = Date.now();
    const chipError = await putChip(target, design, added, folder, stamp);
    const outcome = outcomeOf(files);
    const clean = outcome.refused.length === 0 && outcome.failed === 0 && chipError === null;
    if (clean) {
      host.client.toast({ kind: 'info', message: `Added ${filesPhrase(added.length)} to ${titleOf(design)}.` }).catch(() => undefined);
      options.close();
      return;
    }
    done = { slug: target, title: titleOf(design), added, chipError, stamp, folder, outcomeFiles: files };
    paintDone();
  };

  const putChip = async (target: string, design: DesignSummary, added: ReferenceView[], folder: string, stamp: number): Promise<string | null> => {
    try {
      await host.client.attach(referenceChip({ slug: target, title: design.title, folder, added, stamp }));
      return null;
    } catch (error) {
      return errorText(error);
    }
  };

  const paintDone = (): void => {
    if (done === null) return;
    const result = done;
    lede.textContent = outcomeLine(outcomeOf(result.outcomeFiles), result.title);
    const rest = result.outcomeFiles.filter((file) => file.state === 'refused' || file.state === 'failed');
    const refs = h(
      'ul',
      { class: 'at-reflist', 'aria-label': 'Added files' },
      ...result.added.map((ref) =>
        h('li', { class: 'at-ref' }, h('span', { class: 'at-kind' }, icon(kindIcon(ref.type), 18)), h('span', { class: 'at-who' }, h('span', { class: 'at-name' }, ref.name), ref.note === '' ? null : h('span', { class: 'at-ref-note' }, ref.note))),
      ),
    );
    const notAdded =
      rest.length === 0
        ? null
        : h(
            'ul',
            { class: 'at-reflist', 'aria-label': 'Files that were not added' },
            ...rest.map((file) => h('li', { class: 'at-ref' }, h('span', { class: 'at-kind' }, icon('alert', 18)), h('span', { class: 'at-who' }, h('span', { class: 'at-name' }, shownName(file.name)), h('span', { class: 'at-ref-note' }, reasonUnderName(file.reason ?? '', file.name))))),
          );
    const chipRetry = btn({
      label: 'Put the chip on my message',
      variant: 'outline',
      size: 'sm',
      onClick: () => {
        const design = designOf(result.slug);
        if (design === null) return;
        chipRetry.set({ loading: true });
        void putChip(result.slug, design, result.added, result.folder, result.stamp + 1).then((problem) => {
          if (problem === null) {
            options.close();
            return;
          }
          result.chipError = problem;
          paintDone();
        });
      },
    });
    replace(
      body,
      h(
        'div',
        { class: 'at-result' },
        result.chipError === null ? null : banner({ tone: 'warning', title: 'The files are in, but the chip isn’t on your message', body: `${result.chipError} The agent will still find the files in the design’s references folder.` }),
        result.chipError === null ? null : chipRetry.el,
        h('span', { class: 'at-label' }, 'Added'),
        refs,
        notAdded ? h('span', { class: 'at-label' }, 'Not added') : null,
        notAdded,
      ),
    );
    const again = btn({ label: ATTACH_COPY.addMore, variant: 'outline', size: 'default', onClick: () => backToEdit() });
    const finishBtn = btn({ label: ATTACH_COPY.done, size: 'default', variant: 'default', emphasis: 'primary', onClick: () => options.close() });
    hint.textContent = '';
    replace(actions, again.el, finishBtn.el);
    finishBtn.el.focus();
  };

  /** Back to the form after a partial result: what went in leaves the list, what did not stays so it can be tried again. */
  const backToEdit = (): void => {
    files = files.filter((file) => file.state !== 'added');
    for (const id of [...blobs.keys()]) if (!files.some((file) => file.id === id)) blobs.delete(id);
    done = null;
    lede.textContent = ATTACH_COPY.intro;
    replace(body, designSection, filesSection, noteSection);
    replace(actions, cancel.el, add.el);
    noteField.value = '';
    noteCount.textContent = '';
    paintAll();
    chooseBtn.el.focus();
  };

  // ------------------------------------------------------------ closing, focus and keys

  const requestClose = (): void => {
    if (running !== null) {
      stopping = true;
      paintFoot();
      return;
    }
    options.close();
  };

  scope.listen<KeyboardEvent>(document, 'keydown', (event) => {
    if (event.key === 'Escape') {
      // Esc in the search first clears the search (the kit's own handler says so by preventing the default).
      if (event.defaultPrevented) return;
      event.preventDefault();
      if (picking && designOf(slug) !== null && done === null) {
        picking = false;
        paintDesign();
        designSection.querySelector<HTMLElement>('.oc-sdk-btn')?.focus();
        return;
      }
      requestClose();
      return;
    }
    if (event.key !== 'Tab') return;
    // The window is one frame, so Tab would leave it for the app behind: keep it going round inside.
    const stops = [...frame.querySelectorAll<HTMLElement>('button, input, textarea, [tabindex="0"]')].filter((el) => !el.hasAttribute('disabled') && !el.hidden && el.tabIndex >= 0 && el.getClientRects().length > 0 && !el.closest('[hidden]'));
    const first = stops[0];
    const last = stops.at(-1);
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });

  paintAll();
  void loadDesigns();

  return {
    dispose: () => {
      disposed = true;
      searchHandle?.dispose();
      scope.dispose();
    },
    focusStart: () => {
      const target = searchEl ?? chooseBtn.el;
      target.focus();
    },
  };
};
