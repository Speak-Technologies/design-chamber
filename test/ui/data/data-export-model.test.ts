// The data page's export menu as pure decisions (WP-D8 UI, documentation/features/data-pages.md "Ways out"): which rows
// it has, what each starts, what a phone, a missing browser and a running export turn off, and that every export says the
// page's data goes into the file. The service keeps every rule; this only decides what the menu offers.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { DATA_EXPORT_KINDS } from '../../../src/shared/api.ts';
import { NOTHING_LAID_OUT_SENTENCE } from '../../../src/shared/data/view-plan.ts';
import { NO_BROWSER_REASON } from '../../../src/ui/model/export-sheet-model.ts';
import {
  DATA_EXPORT_BROKEN_LINE,
  DATA_EXPORT_BUSY_LINE,
  DATA_EXPORT_PHONE_REASON,
  DATA_EXPORT_SENTENCE,
  dataExportBody,
  dataExportEntries,
  dataExportId,
  dataExportNotes,
  parseDataExportId,
  type DataExportInput, exportTakesFilters } from '../../../src/ui/model/data-export-model.ts';
import { dataViewerMenuEntries, withoutComputerOnly } from '../../../src/ui/model/viewer-menu.ts';

const input = (more: Partial<DataExportInput> = {}): DataExportInput => ({ phone: false, browser: true, busy: false, broken: false, missing: null, empty: false, story: false, datasets: [{ id: 'orders', title: 'Orders' }], ...more });
const rows = (more: Partial<DataExportInput> = {}) => dataExportEntries(input(more)).filter((entry): entry is Extract<ReturnType<typeof dataExportEntries>[number], { id: string }> => 'id' in entry);
const ids = (more: Partial<DataExportInput> = {}): string[] => rows(more).map((entry) => entry.id);

describe('the rows', () => {
  test('one dataset and no story: CSV, the snapshot, a picture, a PDF and the ZIP', () => {
    assert.deepEqual(ids(), ['data-csv:orders', 'data-html', 'data-png:dashboard', 'data-pdf:dashboard', 'data-zip']);
    assert.equal(rows()[0]?.label, 'Download CSV');
  });

  test('a story adds a picture and a PDF of its steps', () => {
    assert.deepEqual(ids({ story: true }), ['data-csv:orders', 'data-html', 'data-png:dashboard', 'data-png:story', 'data-pdf:dashboard', 'data-pdf:story', 'data-zip']);
    assert.match(rows({ story: true }).find((entry) => entry.id === 'data-png:story')?.label ?? '', /story/i);
  });

  test('several datasets give one CSV row each, named by the dataset; none gives no CSV row', () => {
    const datasets = [{ id: 'orders', title: 'Orders' }, { id: 'tickets', title: 'Tickets' }];
    assert.deepEqual(ids({ datasets }).slice(0, 2), ['data-csv:orders', 'data-csv:tickets']);
    assert.deepEqual(rows({ datasets }).slice(0, 2).map((entry) => entry.label), ['Download CSV: Orders', 'Download CSV: Tickets']);
    assert.equal(ids({ datasets: [] }).some((id) => id.startsWith('data-csv')), false);
  });

  test('a dataset title that is empty or hostile still gives a readable row', () => {
    const [row] = rows({ datasets: [{ id: 'a', title: '' }, { id: 'b', title: 'B' }] });
    assert.equal(row?.label, 'Download CSV: a');
  });

  test('the ids round trip, and an id that is not ours is refused', () => {
    for (const id of ids({ story: true, datasets: [{ id: 'orders', title: 'Orders' }, { id: 'a:b', title: 'Colon' }] })) {
      const choice = parseDataExportId(id);
      assert.notEqual(choice, null, id);
      assert.equal(dataExportId(choice as NonNullable<typeof choice>), id);
    }
    for (const bad of ['', 'zip', 'data-', 'data-csv:', 'data-png:sideways', 'data-pdf', 'data-exe:x', 'reveal']) assert.equal(parseDataExportId(bad), null, bad);
  });
});

describe('what is off, and why', () => {
  test('no browser turns off the picture and the PDF rows with the usual sentence, and nothing else', () => {
    const off = rows({ browser: false, story: true }).filter((entry) => 'disabled' in entry && entry.disabled === true);
    assert.deepEqual(off.map((entry) => entry.id), ['data-png:dashboard', 'data-png:story', 'data-pdf:dashboard', 'data-pdf:story']);
    for (const entry of off) assert.equal('reason' in entry ? entry.reason : null, NO_BROWSER_REASON);
  });

  test('a browser not known yet leaves the rows on: the service says it if it is missing', () => {
    assert.equal(rows({ browser: null }).every((entry) => !('disabled' in entry && entry.disabled === true)), true);
  });

  test('a running export turns every row off and the menu says why at the top', () => {
    assert.equal(rows({ busy: true }).every((entry) => 'disabled' in entry && entry.disabled === true), true);
    assert.equal(dataExportNotes(input({ busy: true })).lead, DATA_EXPORT_BUSY_LINE);
    assert.equal(dataExportNotes(input()).lead, undefined);
  });

  test('a page that can’t be drawn turns every row off but the ZIP, and the menu says why at the top', () => {
    for (const browser of [true, false]) {
      const list = rows({ broken: true, browser, story: true });
      assert.deepEqual(list.filter((entry) => !('disabled' in entry && entry.disabled === true)).map((entry) => entry.id), ['data-zip'], `browser ${browser}`);
    }
    assert.equal(dataExportNotes(input({ broken: true })).lead, DATA_EXPORT_BROKEN_LINE);
    assert.equal(dataExportNotes(input({ broken: true })).foot, DATA_EXPORT_SENTENCE);
    // A running export still turns the ZIP off too, and is the line that shows.
    assert.equal(rows({ broken: true, busy: true }).every((entry) => 'disabled' in entry && entry.disabled === true), true);
    assert.equal(dataExportNotes(input({ broken: true, busy: true })).lead, DATA_EXPORT_BUSY_LINE);
  });

  test('a page with no data.json yet turns every row off but the ZIP, with the service’s own sentence at the top', () => {
    const missing = 'The agent hasn\'t laid out this page yet.';
    const on = rows({ missing, datasets: [] }).filter((entry) => !('disabled' in entry && entry.disabled === true));
    assert.deepEqual(on.map((entry) => entry.id), ['data-zip']);
    assert.equal(dataExportNotes(input({ missing })).lead, missing);
    assert.equal(dataExportNotes(input({ missing, busy: true })).lead, DATA_EXPORT_BUSY_LINE);
  });

  test('a page with nothing on it turns off the snapshot, the pictures and the PDFs, and keeps the CSV and the ZIP', () => {
    const on = (more: Partial<DataExportInput>): string[] => rows({ empty: true, ...more }).filter((entry) => !('disabled' in entry && entry.disabled === true)).map((entry) => entry.id);
    // A source and no parts (a story on such a page has nothing to draw either); with and without a browser.
    for (const browser of [true, false, null]) assert.deepEqual(on({ story: true, browser }), ['data-csv:orders', 'data-zip'], `browser ${browser}`);
    // A new page has no source: only its folder can be saved.
    assert.deepEqual(on({ datasets: [] }), ['data-zip']);
    assert.deepEqual(on({ busy: true }), []);
    assert.deepEqual(on({ broken: true }), ['data-zip']);
    // One reason, at the top: no off row says a browser is what is missing.
    assert.equal(rows({ empty: true, browser: false }).some((entry) => 'reason' in entry && entry.reason !== undefined), false);
  });

  test('the top line of a page with nothing on it is the service’s own sentence, after a running export, a broken and a missing data.json', () => {
    assert.equal(dataExportNotes(input({ empty: true })).lead, NOTHING_LAID_OUT_SENTENCE);
    assert.equal(dataExportNotes(input({ empty: true })).foot, DATA_EXPORT_SENTENCE);
    assert.equal(dataExportNotes(input({ empty: true, missing: 'Not yet.' })).lead, 'Not yet.');
    assert.equal(dataExportNotes(input({ empty: true, broken: true })).lead, DATA_EXPORT_BROKEN_LINE);
    assert.equal(dataExportNotes(input({ empty: true, busy: true })).lead, DATA_EXPORT_BUSY_LINE);
  });

  test('a phone gets one off row with the computer sentence, never a way to start one', () => {
    const entries = dataExportEntries(input({ phone: true, story: true }));
    assert.equal(entries.length, 1);
    const [only] = entries;
    assert.deepEqual(only, { id: 'data-export-off', label: 'Export', disabled: true, reason: DATA_EXPORT_PHONE_REASON });
    assert.match(DATA_EXPORT_PHONE_REASON, /computer/);
  });
});

describe('every data export says it holds the data', () => {
  test('the menu carries the sentence whatever is chosen, and a phone (which exports nothing) has no use for it', () => {
    for (const more of [{}, { story: true }, { browser: false }, { busy: true }, { datasets: [] }]) assert.equal(dataExportNotes(input(more)).foot, DATA_EXPORT_SENTENCE, JSON.stringify(more));
    assert.equal(DATA_EXPORT_SENTENCE, 'This file contains your data.');
    assert.equal(dataExportNotes(input({ phone: true })).foot, undefined);
  });
});

describe('the job bodies', () => {
  test('each row starts the kind it names, with no filters (the whole data)', () => {
    assert.deepEqual(dataExportBody({ kind: 'csv', dataset: 'orders' }, 'p'), { kind: 'data-csv', slug: 'p', options: { dataset: 'orders' } });
    assert.deepEqual(dataExportBody({ kind: 'html' }, 'p'), { kind: 'data-html', slug: 'p' });
    assert.deepEqual(dataExportBody({ kind: 'png', view: 'dashboard' }, 'p'), { kind: 'data-png', slug: 'p', options: { view: 'dashboard', width: 1280, scale: 2, filters: {} } });
    assert.deepEqual(dataExportBody({ kind: 'png', view: 'story' }, 'p'), { kind: 'data-png', slug: 'p', options: { view: 'story', width: 1280, scale: 2, filters: {} } });
    assert.deepEqual(dataExportBody({ kind: 'pdf', view: 'story' }, 'p'), { kind: 'data-pdf', slug: 'p', options: { view: 'story', filters: {} } });
  });

  test('the ZIP is not a job: it has no body', () => {
    assert.equal(dataExportBody({ kind: 'zip' }, 'p'), null);
  });

  test('every data kind the contract has is reachable from a row', () => {
    const kinds = new Set(
      ids({ story: true })
        .map((id) => parseDataExportId(id))
        .map((choice) => (choice === null ? null : dataExportBody(choice, 'p')?.kind ?? null))
        .filter((kind): kind is NonNullable<typeof kind> => kind !== null),
    );
    for (const kind of DATA_EXPORT_KINDS) assert.equal(kinds.has(kind), true, kind);
  });
});

describe('the menus on a phone and the rail', () => {
  const menu = (phone: boolean) => dataViewerMenuEntries({ compact: true, phone, sourcesInMenu: false, exports: dataExportEntries(input({ phone })) });
  const idsOf = (entries: ReturnType<typeof menu>): string[] => entries.filter((entry): entry is Extract<(typeof entries)[number], { id: string }> => 'id' in entry).map((entry) => entry.id);

  test('the rail lists the rows in its ⋯ menu after the page group, behind one separator', () => {
    const list = idsOf(menu(false));
    assert.deepEqual(list.slice(-5), ['data-csv:orders', 'data-html', 'data-png:dashboard', 'data-pdf:dashboard', 'data-zip']);
    assert.equal(list.indexOf('reveal') < list.indexOf('data-csv:orders'), true);
  });

  test('a phone keeps the one off Export row and none of the real ones', () => {
    const list = idsOf(menu(true));
    assert.equal(list.includes('data-export-off'), true);
    assert.equal(list.some((id) => /^data-(csv|html|png|pdf|zip)/.test(id)), false);
    assert.equal(list.includes('reveal'), false);
  });

  test('the computer-only filter drops a data row even if one reaches a phone menu', () => {
    const kept = withoutComputerOnly([{ id: 'data-csv:orders', label: 'x' }, { id: 'data-zip', label: 'z' }, { id: 'data-export-off', label: 'Export' }, { id: 'chat', label: 'c' }]);
    assert.deepEqual(kept.map((entry) => ('id' in entry ? entry.id : '')), ['data-export-off', 'chat']);
  });
});

describe('exports and the filters on the page', () => {
  test('the drawn kinds carry the chosen filters; a CSV and the ZIP never do', () => {
    const filters = { region: 'EU' };
    assert.deepEqual(dataExportBody({ kind: 'html' }, 'p', filters), { kind: 'data-html', slug: 'p', filters });
    assert.deepEqual(dataExportBody({ kind: 'html' }, 'p', {}), { kind: 'data-html', slug: 'p' });
    assert.deepEqual(dataExportBody({ kind: 'pdf', view: 'dashboard' }, 'p', filters), { kind: 'data-pdf', slug: 'p', options: { view: 'dashboard', filters } });
    assert.deepEqual(dataExportBody({ kind: 'csv', dataset: 'orders' }, 'p', filters), { kind: 'data-csv', slug: 'p', options: { dataset: 'orders' } });
    assert.equal(exportTakesFilters({ kind: 'png', view: 'story' }), true);
    assert.equal(exportTakesFilters({ kind: 'csv', dataset: 'orders' }), false);
    assert.equal(exportTakesFilters({ kind: 'zip' }), false);
  });
});
