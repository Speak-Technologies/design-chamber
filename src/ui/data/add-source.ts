// Add a source (documentation/specs/phase-5-data-plan.md T10, §4.1): a file, a public web address, or through the
// agent. One dialog (a bottom sheet on the rail and the phone) that goes: choose, type the address and see exactly what
// will be fetched, approve it, check how the answer reads, add it.
//
// What the sheet shows, what is hashed and what is sent are one value (`checkAddress`), so the person approves what runs.
// The service judges the address again and fetches it once; nothing is in the page until Add. Closing frees the answer.

import { mountCheckbox, mountSelect, mountSwitch } from '@openchamber/sdk/ui';

import type { ApprovedWebAddress, DataPageResponse, DataPreviewResponse } from '../../shared/api.ts';
import { DATA_SOURCE_KINDS_SHIPPED, type ColumnType, type ReadOptions } from '../../shared/data/types.ts';
import { createScope, errorText, h, type Scope } from '../components/dom.ts';
import { textField } from '../components/fields.ts';
import { icon, type IconName } from '../components/icons.ts';
import { btn, openSheet, type SheetHandle } from '../components/kit.ts';
import { client, flows, host, store } from '../guest.ts';
import { checkAddress, formatOfAddress, inlinePieces, nameOfAddress, previewCaption, previewWarnings, queryRows, readOfPreview, UNREAD_HINT, WEB_FORMATS, type AddressForm } from '../model/data-approval-model.ts';
import { DATE_ORDER_OPTIONS, DECIMAL_OPTIONS, PREVIEW_COLUMNS_SHOWN, TYPE_OPTIONS } from '../model/data-import-model.ts';
import { curlyApostrophes } from '../model/format.ts';
import type { DataLayout } from '../model/data-view-model.ts';
import { approvedText, approveNote, ARM_MS, createReadGate, ignoreHeldEnter, pieceText } from './approval-sheet.ts';
import { freeUpload } from './data-upload.ts';

/** Which live kinds the sheet offers. They follow what this build ships; the visual harness turns them on early. */
export const liveKinds = { web: DATA_SOURCE_KINDS_SHIPPED.includes('web'), agent: DATA_SOURCE_KINDS_SHIPPED.includes('agent') };
/** With no live kind there is nothing to choose: the panel's button stays Add file…. */
export const offersLive = (): boolean => liveKinds.web || liveKinds.agent;

export const ADD_SOURCE_LABEL = 'Add source…';
const AGENT_START = 'Add a live source to this data page, using a tool or connector you already have. Ask me which data I want first.';
const NAME_MAX = 120;

export type AddSourceOptions = {
  host: HTMLElement;
  slug: string;
  layout: DataLayout;
  /** The page's definition hash now (the add is refused when the page changed since). */
  baseSha: () => string;
  /** A file: the view's own file picker and import preview. */
  onAddFile: () => void;
  onAdded: (page: DataPageResponse, name: string) => void;
};

export const openAddSource = (options: AddSourceOptions): { close: () => void } => {
  const { slug } = options;
  const size = options.layout === 'phone' ? 'default' : 'sm';
  const form: AddressForm = { address: '', format: 'csv', jsonPath: '', localOk: false };
  /** The person picked the format, so the address no longer does. */
  let formatPicked = false;
  /** The answer waiting in the service, and the address it was fetched for. */
  let staged: { uploadId: string; web: ApprovedWebAddress } | null = null;
  let closed = false;
  let step: Scope = createScope();

  const free = (): void => {
    if (staged !== null) void freeUpload(staged.uploadId);
    staged = null;
  };
  const sheet: SheetHandle = openSheet(options.host, {
    title: 'Add a source',
    variant: 'dialog',
    onClose: () => {
      closed = true;
      step.dispose();
      free();
    },
  });
  sheet.el.classList.add('dc-data-import-sheet', 'dc-source-sheet');
  sheet.el.dataset.compact = String(options.layout !== 'page');
  sheet.el.dataset.layout = options.layout;
  sheet.foot.classList.add('dc-approve-foot');

  /** A new step: the old one's controls go, and focus starts in the new one. */
  const enter = (title: string): Scope => {
    step.dispose();
    step = createScope();
    sheet.setTitle(title);
    sheet.body.scrollTop = 0;
    return step;
  };

  // ---------------------------------------------------------------- choose
  const askAgent = async (): Promise<void> => {
    const item = store.getState().designs.data?.artifacts?.find((entry) => entry.slug === slug);
    const link = item === undefined || item.type === 'unknown' ? undefined : { sessionId: item.sessionId, projectDirectory: item.projectDirectory };
    try {
      await flows.ask(slug, { text: AGENT_START, link });
    } catch (error) {
      void host.toast({ kind: 'error', message: `Couldn’t open the chat. ${errorText(error)}` });
    }
  };
  const choice = (glyph: IconName, title: string, text: string, tag: string, live: boolean, onClick: () => void): HTMLElement => {
    const el = h(
      'button',
      { type: 'button', class: 'oc-sdk dc-source-choice' },
      h('span', { class: 'dc-source-choice-mark', 'aria-hidden': 'true' }, icon(glyph, 16)),
      h('span', { class: 'dc-source-choice-text' }, h('span', { class: 'dc-source-choice-title' }, title), h('span', { class: 'dc-source-choice-sub' }, text)),
      h('span', { class: 'dc-data-chip', 'data-tone': live ? 'info' : 'muted' }, tag),
    );
    el.addEventListener('click', onClick);
    return el;
  };
  const chooseStep = (): void => {
    enter('Add a source');
    sheet.body.replaceChildren(
      choice('document', 'A file', 'CSV, TSV, JSON or XLSX', 'Stays on your computer', false, () => {
        sheet.close();
        options.onAddFile();
      }),
      ...(liveKinds.web ? [choice('link', 'A public web address', 'An address that answers CSV, TSV or JSON without signing in', 'Live', true, () => addressStep(null))] : []),
      ...(liveKinds.agent
        ? [choice('sparkle', 'Through your agent', 'A database, tool or connector your agent already has', 'Live', true, () => {
            sheet.close();
            void askAgent();
          })]
        : []),
      h('p', { class: 'dc-approve-caution' }, 'Design Chamber never asks for, stores or sees a password or key.'),
    );
    sheet.foot.replaceChildren();
  };

  // ---------------------------------------------------------------- the address, and exactly what will be fetched
  const addressStep = (problem: string | null): void => {
    const scope = enter('Add a web address');
    let busy = false;
    let left = false;
    const addressHost = h('div', { class: 'dc-source-address' });
    const formatHost = h('div', { class: 'dc-source-format' });
    const pathHost = h('div', { class: 'dc-source-path' });
    const localHost = h('div', { class: 'dc-approve-local', hidden: true });
    const readout = h('div', { class: 'dc-approve-block', hidden: true });
    const failure = h('p', { class: 'dc-form-error', role: 'alert', hidden: problem === null }, problem);
    const address = scope.own(
      textField(addressHost, {
        label: 'Address',
        value: form.address,
        placeholder: 'https://example.com/orders.csv',
        helper: 'It has to open without signing in.',
        onChange: (next) => {
          form.address = next;
          form.localOk = false;
          left = false;
          if (!formatPicked) {
            form.format = formatOfAddress(next) ?? form.format;
            format.update({ value: form.format });
          }
          failure.hidden = true;
          paint();
        },
      }),
    );
    const format = scope.own(
      mountSelect(formatHost, {
        label: 'Format',
        value: form.format,
        options: WEB_FORMATS.map(({ id, label }) => ({ id, label })),
        onChange: (id) => {
          formatPicked = true;
          form.format = WEB_FORMATS.find((one) => one.id === id)?.id ?? 'csv';
          format.update({ value: form.format });
          paint();
        },
      }),
    );
    const path = scope.own(
      textField(pathHost, {
        label: 'Where the rows are',
        value: form.jsonPath,
        placeholder: 'data.items',
        helper: 'Only when the rows sit inside something else in the JSON.',
        onChange: (next) => {
          form.jsonPath = next;
          paint();
        },
      }),
    );
    const local = scope.own(
      mountCheckbox(localHost, {
        label: '',
        description: 'It reaches a program running on this computer, not a public site.',
        checked: form.localOk,
        onChange: (next) => {
          form.localOk = next;
          paint();
        },
      }),
    );
    const back = btn({ label: 'Back', variant: 'ghost', size, onClick: () => chooseStep() });
    const go = btn({ label: 'Approve and preview', variant: 'default', emphasis: 'primary', size, onClick: () => void fetchIt() });
    ignoreHeldEnter(go);
    // The approval sheet's rule: nothing is fetched before the end of what would be fetched was on screen.
    const gate = createReadGate({
      root: sheet.body,
      phone: options.layout === 'phone',
      onChange: () => paint(),
      onLeft: () => toGo(),
    });
    scope.add(() => gate.dispose());
    /** The keyboard goes to the button, and the press that follows has to be a new one. */
    const toGo = (): void => {
      gate.arm();
      go.el.focus({ preventScroll: true });
    };

    let drawn = '';
    const paint = (): void => {
      const check = checkAddress(form);
      const refused = check.state === 'refused' ? check : null;
      // A half-typed address isn't wrong yet: it is said once the field is left. A key in it is said at once.
      const early = refused !== null && /\bkey\b/.test(refused.message);
      address.update({ error: refused?.field === 'address' && (left || early) ? refused.message : undefined, disabled: busy });
      path.update({ error: refused?.field === 'jsonPath' ? refused.message : undefined, disabled: busy });
      format.update({ disabled: busy });
      pathHost.hidden = form.format !== 'json';
      const ready = check.state === 'ready' ? check : null;
      localHost.hidden = ready === null || ready.local === null;
      if (ready !== null && ready.local !== null) local.update({ label: `Allow ${ready.local} on this computer`, checked: form.localOk, disabled: busy });
      const key = ready === null ? '' : `${ready.web.hash}`;
      if (key !== drawn) {
        drawn = key;
        readout.hidden = ready === null;
        if (ready !== null) {
          readout.replaceChildren(
            h('p', { class: 'dc-approve-runs' }, h('span', { class: 'dc-approve-label' }, 'Address on'), pieceText(inlinePieces(ready.host))),
            approvedText(queryRows(ready.web.url), 'The address that will be fetched'),
            ...(ready.web.jsonPath === undefined ? [] : [h('p', { class: 'dc-approve-runs' }, h('span', { class: 'dc-approve-label' }, 'Rows at'), pieceText(inlinePieces(ready.web.jsonPath)))]),
            h('p', { class: 'dc-approve-caution' }, 'You approve exactly this address. Design Chamber fetches it from your computer, without signing in, now and when you refresh.'),
            gate.watch(key),
          );
        }
      }
      const missing = check.state === 'empty' ? 'Type an address first' : check.state === 'refused' ? check.message : check.needsLocal ? 'Tick the box to allow an address on this computer' : '';
      const unread = missing === '' && !gate.read.has(key);
      gate.say(unread && !busy ? UNREAD_HINT : '');
      go.set({ disabled: missing !== '', loading: busy, title: unread ? UNREAD_HINT : missing });
      // Off for now, not disabled: a disabled button would drop the keyboard.
      if (missing === '' && (unread || !gate.armed())) go.el.setAttribute('aria-disabled', 'true');
      else go.el.removeAttribute('aria-disabled');
      back.set({ disabled: busy });
    };

    const fetchIt = async (): Promise<void> => {
      const check = checkAddress(form);
      if (busy || check.state !== 'ready' || check.needsLocal || check.web.hash !== drawn || !gate.read.has(drawn) || !gate.armed()) return;
      busy = true;
      failure.hidden = true;
      paint();
      free();
      try {
        const preview = await client.call('POST /data/:slug/sources/preview', { params: { slug }, body: { web: check.web } });
        if (closed) {
          if (preview.uploadId !== undefined) void freeUpload(preview.uploadId);
          return;
        }
        if (preview.refused === null && preview.uploadId !== undefined) {
          staged = { uploadId: preview.uploadId, web: check.web };
          previewStep(check.web, check.host, preview);
          return;
        }
        failure.textContent = curlyApostrophes(preview.refused ?? 'The answer couldn’t be kept. Try again.');
      } catch (error) {
        if (closed) return;
        failure.textContent = errorText(error);
      }
      failure.hidden = false;
      busy = false;
      paint();
      addressHost.querySelector('input')?.focus({ preventScroll: true });
    };

    addressHost.addEventListener('focusout', () => {
      left = true;
      paint();
    });
    addressHost.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      if (event.repeat) return;
      left = true;
      paint();
      // Enter moves on: to Go to the end while the end is out of view, else to the button. Approving is its own press.
      if (go.el.disabled || gate.focusToEnd()) return;
      toGo();
      paint();
    });
    paint();
    sheet.body.replaceChildren(h('div', { class: 'dc-source-fields' }, addressHost, formatHost), pathHost, readout, localHost, failure);
    sheet.foot.replaceChildren(gate.row, back.el, go.el);
    addressHost.querySelector('input')?.focus({ preventScroll: true });
  };

  // ---------------------------------------------------------------- how the answer reads, then Add
  const previewStep = (web: ApprovedWebAddress, webHost: string, first: DataPreviewResponse): void => {
    const scope = enter('Check how it reads');
    let preview = first;
    let busy: 'read' | 'add' | null = null;
    let name = nameOfAddress(web.url);
    let readSeq = 0;
    const picked = new Map<string, ColumnType>();
    const nameHost = h('div', { class: 'dc-source-name' });
    const nameField = scope.own(
      textField(nameHost, {
        label: 'Name',
        value: name,
        onChange: (next) => {
          name = next;
          paint();
        },
      }),
    );
    const headerHost = h('div', { class: 'dc-data-import-control dc-data-import-switch' });
    const header = scope.own(mountSwitch(headerHost, { label: 'First row is the column names', checked: preview.header, onChange: (next) => void readAgain({ header: next }) }));
    const decimalHost = h('div', { class: 'dc-data-import-control' });
    const decimal = scope.own(mountSelect(decimalHost, { label: 'Decimal mark', value: preview.decimal, options: DECIMAL_OPTIONS.map(({ id, label }) => ({ id, label })), onChange: (id) => void readAgain({ decimal: id === ',' ? ',' : '.' }) }));
    const dateHost = h('div', { class: 'dc-data-import-control' });
    const dates = scope.own(mountSelect(dateHost, { label: 'Dates', value: preview.dateOrder, options: DATE_ORDER_OPTIONS.map(({ id, label }) => ({ id, label })), onChange: (id) => void readAgain({ dateOrder: DATE_ORDER_OPTIONS.find((one) => one.id === id)?.id ?? 'mdy' }) }));
    const warnings = h('ul', { class: 'dc-data-import-warnings', 'aria-label': 'Things to check' });
    const caption = h('p', { class: 'dc-data-import-caption', role: 'status' });
    const table = h('table', { class: 'dc-data-import-table' });
    const failure = h('p', { class: 'dc-form-error', role: 'alert', hidden: true });
    const back = btn({
      label: 'Back',
      variant: 'ghost',
      size,
      onClick: () => {
        free();
        addressStep(null);
      },
    });
    // Add comes up where Approve and preview was, so a press too soon was meant for that one. It keeps its look meanwhile.
    const shownAt = performance.now();
    const addIt = btn({
      label: 'Add',
      variant: 'default',
      emphasis: 'primary',
      size,
      onClick: () => {
        if (performance.now() - shownAt >= ARM_MS) void add();
      },
    });
    ignoreHeldEnter(addIt);
    let types: Scope = createScope();
    scope.add(() => types.dispose());

    const paint = (): void => {
      const missing = name.trim() === '' ? 'Give it a name first' : [...name.trim()].length > NAME_MAX ? `Keep the name under ${NAME_MAX} characters` : '';
      nameField.update({ error: missing === '' ? undefined : `${missing}.`, disabled: busy === 'add' });
      addIt.set({ disabled: missing !== '' || busy === 'read', loading: busy === 'add', title: missing });
      back.set({ disabled: busy === 'add' });
      for (const control of [decimal, dates]) control.update({ disabled: busy !== null });
      header.update({ disabled: busy !== null });
      sheet.body.setAttribute('aria-busy', String(busy !== null));
    };
    const paintTable = (): void => {
      types.dispose();
      types = createScope();
      const columns = preview.columns.slice(0, PREVIEW_COLUMNS_SHOWN);
      const more = preview.columns.length - columns.length;
      const heads = columns.map((column) => {
        const holder = h('div', { class: 'dc-data-import-type' });
        const select = types.own(
          mountSelect(holder, {
            label: `Type of ${column.name}`,
            value: picked.get(column.name) ?? column.type,
            options: TYPE_OPTIONS.map(({ id, label }) => ({ id, label })),
            onChange: (id) => {
              const type = TYPE_OPTIONS.find((one) => one.id === id)?.id ?? 'text';
              picked.set(column.name, type);
              select.update({ value: type });
            },
          }),
        );
        return h('th', { scope: 'col' }, h('span', { class: 'dc-data-import-name', title: column.name }, column.name), holder);
      });
      table.replaceChildren(
        h('thead', null, h('tr', null, ...heads, more > 0 ? h('th', { scope: 'col', class: 'dc-data-import-more' }, `+${more} more`) : null)),
        h('tbody', null, ...preview.rows.map((row) => h('tr', null, ...columns.map((_, at) => h('td', { title: (row[at] ?? '').length > 24 ? row[at] : null }, row[at] ?? '')), more > 0 ? h('td') : null))),
      );
      caption.textContent = previewCaption(preview);
      const lines = previewWarnings(preview);
      warnings.replaceChildren(...lines.map((line) => h('li', null, line)));
      warnings.hidden = lines.length === 0;
      header.update({ checked: preview.header });
      headerHost.hidden = web.format === 'json';
      decimal.update({ value: preview.decimal });
      dateHost.hidden = preview.dateOrder === null;
      dates.update({ value: preview.dateOrder });
    };

    /** Reads the answer that is already here another way: nothing is fetched again. */
    const readAgain = async (change: ReadOptions): Promise<void> => {
      if (busy !== null || staged === null) return;
      readSeq += 1;
      const mine = readSeq;
      busy = 'read';
      failure.hidden = true;
      paint();
      try {
        const next = await client.call('POST /data/:slug/sources/preview', { params: { slug }, body: { uploadId: staged.uploadId, read: { ...readOfPreview(preview), ...change } } });
        if (closed || mine !== readSeq) return;
        if (next.refused === null) {
          preview = next;
          if (change.header !== undefined) picked.clear();
        } else failure.textContent = curlyApostrophes(next.refused);
        failure.hidden = next.refused === null;
      } catch (error) {
        if (closed || mine !== readSeq) return;
        failure.textContent = `Couldn’t read it that way. ${errorText(error)}`;
        failure.hidden = false;
      }
      busy = null;
      paintTable();
      paint();
    };

    const add = async (): Promise<void> => {
      if (busy !== null || staged === null) return;
      busy = 'add';
      failure.hidden = true;
      paint();
      const called = name.trim();
      try {
        const page = await client.call('POST /data/:slug/sources', {
          params: { slug },
          body: { uploadId: staged.uploadId, name: called, read: readOfPreview(preview), columns: preview.columns.map((column) => ({ name: column.name, type: picked.get(column.name) ?? column.type })), baseSha: options.baseSha(), web },
        });
        // The answer is the page's now: closing must not free it.
        staged = null;
        if (!closed) sheet.close();
        options.onAdded(page, called);
      } catch (error) {
        if (closed) return;
        busy = null;
        failure.textContent = `Couldn’t add it. ${errorText(error)}`;
        failure.hidden = false;
        addIt.set({ label: 'Try again' });
        paint();
      }
    };

    paintTable();
    paint();
    sheet.body.replaceChildren(
      approveNote('info', `Approved. This is what ${webHost} answered.`, 'status'),
      nameHost,
      h('div', { class: 'dc-data-import-controls' }, headerHost, decimalHost, dateHost),
      warnings,
      h('div', { class: 'dc-data-import-scroll', role: 'region', 'aria-label': 'The first rows as read', tabindex: '0' }, table),
      caption,
      failure,
    );
    sheet.foot.replaceChildren(back.el, addIt.el);
    nameHost.querySelector('input')?.focus({ preventScroll: true });
  };

  chooseStep();
  return { close: () => sheet.close() };
};
