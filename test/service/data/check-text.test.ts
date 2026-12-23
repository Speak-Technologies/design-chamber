// The words of a data page's check (documentation/specs/phase-4-data-technical.md AD-D20, AD-D24): every data code
// has a plain sentence with a way forward and no em dash, built from the code and its numbers only; a data finding
// keeps its part id when it matches `DATA_ID_PATTERN` and drops anything else; an artboard keeps its scheme and plan
// fingerprint; `dc check` prints each picture with what it shows and each finding with its part, page text quoted and
// without markup; `dc read` prints the last check's line and its first findings, never a title or a value.
// Mutations that must turn it red: let a `part` through unchecked; drop the scheme or plan on read; print a detail
// with its `<`; leave the last check out of the read outline.

import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, test } from 'node:test';

import { CHECK_CODES, parseCheckReport, parseFindingData, severityOf, withMessage } from '../../../src/shared/checks.ts';
import type { CheckCode, CheckFindingData, CheckParams, CheckReport } from '../../../src/shared/types.ts';
import { dataJsonOutput, dataQuote, formatDataCheckText } from '../../../src/service/check/report-text.ts';
import { formatDataSection, readDataSection } from '../../../src/service/data/data-read.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { definitionWith, SALES_CSV } from './data-fixtures.ts';

const DATA_CODES = CHECK_CODES.filter((code) => code.startsWith('data-'));
const finding = (code: CheckCode, patch: Partial<CheckFindingData> = {}): CheckFindingData => ({ code, file: null, screen: null, viewport: null, ...patch });

const report = (findings: CheckFindingData[]): CheckReport => ({
  version: 1,
  slug: 'sales',
  kind: 'data',
  createdAt: '2026-12-20T10:00:00.000Z',
  tool: 'cli',
  static: { findings: findings.filter((one) => one.file !== null) },
  render: {
    state: 'done',
    browser: 'chrome',
    keys: { design: 'a'.repeat(64), entries: {} },
    skipped: 0,
    findings: findings.filter((one) => one.file === null),
    artboards: [
      { screen: 'dashboard', viewport: 'full', width: 1400, height: 972, docHeight: 972, pngs: ['.chamber/check/r-20261220100000-abcdef/dashboard-light@full.png'], ok: true, ms: 500, scheme: 'light', plan: '0123456789abcdef' },
      {
        screen: 'dashboard',
        viewport: 'beside-chat',
        width: 400,
        height: 800,
        docHeight: 932,
        pngs: ['.chamber/check/r-20261220100000-abcdef/dashboard-light@beside-chat.png', '.chamber/check/r-20261220100000-abcdef/dashboard-light@beside-chat-2.png'],
        ok: true,
        ms: 500,
        scheme: 'light',
        plan: 'fedcba9876543210',
      },
      { screen: 'step-2', viewport: 'full', width: 1400, height: 400, docHeight: 400, pngs: ['.chamber/check/r-20261220100000-abcdef/step-2-dark@full.png'], ok: true, ms: 500, scheme: 'dark', plan: '00000000ffffffff' },
    ],
  },
});

describe('data sentences', () => {
  test('every data code has a plain sentence: no em dash, no markup, a full stop, with and without numbers', () => {
    assert.ok(DATA_CODES.length >= 17);
    const params: CheckParams[] = [{}, { count: 3, max: 7, min: 13, px: 2400, field: 'steps' }, { field: 'sections', count: 1, max: 4 }, { field: 'stale' }, { field: 'failed' }, { field: 'unsupported' }, { scheme: 'dark' }];
    for (const code of DATA_CODES) {
      for (const where of [{}, { screen: 'dashboard', viewport: 'beside-chat' }, { screen: 'step-3', viewport: 'full' }]) {
        for (const one of params) {
          const message = withMessage(finding(code, { ...where, params: one })).message;
          assert.ok(message.length > 10 && /[.]$/.test(message), `${code}: ${message}`);
          assert.ok(!/—|undefined|NaN|null|[<>]/.test(message.replace('part:<id>', '')), `${code}: ${message}`);
        }
      }
    }
    assert.equal(withMessage(finding('data-axis-unreadable', { screen: 'dashboard', viewport: 'beside-chat' })).message.slice(0, 13), 'At 400 px, a ');
    assert.match(withMessage(finding('data-label-cut', { screen: 'step-3', viewport: 'full' })).message, /^In story step 3 at 1,400 px, a /);
  });

  test('a stale dataset is a note; one with no rows warns; a plan mismatch is an error', () => {
    assert.equal(severityOf('data-stale', { field: 'stale' }), 'info');
    assert.equal(severityOf('data-stale', { field: 'failed' }), 'warning');
    assert.equal(severityOf('data-plan-mismatch'), 'error');
  });

  test('a data finding keeps a part id that matches the pattern and drops anything else', () => {
    assert.equal(parseFindingData({ code: 'data-label-cut', file: null, screen: 'dashboard', viewport: 'full', params: { part: 'by-region' } })?.params?.part, 'by-region');
    for (const part of ['../x', 'By Region', 'a'.repeat(49), '<b>', 3]) {
      assert.equal(parseFindingData({ code: 'data-label-cut', file: null, screen: 'dashboard', viewport: 'full', params: { part } })?.params, undefined, String(part));
    }
    assert.equal(parseFindingData({ code: 'data-label-cut', file: null, screen: 'step:2', viewport: 'full' })?.screen ?? null, null);
  });

  test('an artboard keeps its scheme and plan fingerprint and drops odd ones', () => {
    const read = parseCheckReport(report([]));
    assert.deepEqual(read?.render?.artboards.map((one) => [one.scheme, one.plan]), [
      ['light', '0123456789abcdef'],
      ['light', 'fedcba9876543210'],
      ['dark', '00000000ffffffff'],
    ]);
    const odd = report([]);
    const first = odd.render?.artboards[0];
    if (first !== undefined) Object.assign(first, { scheme: 'sepia', plan: 'not-hex' });
    const back = parseCheckReport(odd)?.render?.artboards[0];
    assert.equal(back?.scheme, undefined);
    assert.equal(back?.plan, undefined);
  });
});

describe('dc check text', () => {
  const hostile = '</style><script>alert(1)</script>‮evil';
  const input = (findings: CheckFindingData[]) => ({ report: report(findings), title: `Sales ${hostile}`, slug: 'sales', dir: '/designs/sales', facts: { datasets: 1, parts: 3, steps: 2 }, reportPath: '/designs/sales/.chamber/check.json' });

  test('each picture with what it shows; each finding with its part; page text quoted, without markup', () => {
    const text = formatDataCheckText(
      input([
        finding('data-missing-column', { file: 'data.json', params: { part: 'ghost' }, detail: `ghost uses ${hostile}` }),
        finding('data-axis-unreadable', { screen: 'dashboard', viewport: 'beside-chat', params: { part: 'by-region' }, detail: hostile }),
        finding('data-axis-unreadable', { screen: 'dashboard', viewport: 'beside-chat', params: { count: 4, field: 'more' } }),
        finding('data-theme-stand-in', { params: { scheme: 'dark' } }),
      ]),
    );
    assert.ok(!/[<>‮]/.test(text.replace(/part:<id>/g, '')), text);
    assert.match(text, /^Data page "Sales ‹\/style›‹script›alert\(1\)‹\/script›evil" \(sales\): 1 dataset, 3 parts, 2 story steps\. 1 error, 2 warnings, 1 note\.$/m);
    assert.ok(text.includes(`${path.join('/designs/sales', '.chamber/check/r-20261220100000-abcdef/dashboard-light@beside-chat-2.png')}  dashboard, beside the chat (400 px), light, section 2 of 2`));
    assert.ok(text.includes('step-2-dark@full.png  story step 2, full width (1,400 px), dark'));
    assert.match(text, /^ {2}data-missing-column {2}part ghost "ghost uses ‹\/style›/m);
    assert.match(text, /^ {2}data-axis-unreadable {2}part by-region ".*": At 400 px, a chart's axis labels overlap/m);
    assert.match(text, /^ {2}data-axis-unreadable {2}and 4 more like this in the full report\.$/m);
    assert.match(text, /^Full report: \/designs\/sales\/\.chamber\/check\.json$/m);
    const json = JSON.parse(dataJsonOutput(input([finding('data-label-cut', { screen: 'dashboard', viewport: 'full', params: { part: 'revenue' } })]))) as { counts: { notes: number }; findings: { message: string }[] };
    assert.equal(json.counts.notes, 1);
    assert.match(json.findings[0]?.message ?? '', /^At 1,400 px, a part's title is cut short\./);
  });

  test('a quote is cut by code point, never through a surrogate pair', () => {
    const quoted = dataQuote(`${'a'.repeat(79)}😀😀`, 80);
    assert.equal(quoted, `"${'a'.repeat(79)}😀"`);
    assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(dataQuote(`${'a'.repeat(80)}😀`, 81)));
    assert.ok(formatDataCheckText({ ...input([]), title: `${'b'.repeat(79)}😀tail` }).includes(`"${'b'.repeat(79)}😀"`));
  });

  test('without a browser and with --static it says so', () => {
    const none = input([]);
    if (none.report.render !== null) none.report.render = { ...none.report.render, state: 'unavailable', artboards: [] };
    assert.match(formatDataCheckText(none), /Pictures need Chrome, Edge or Chromium; none was found\./);
    assert.match(formatDataCheckText({ ...none, report: { ...none.report, render: null } }), /Only the files were checked \(--static\)\./);
    assert.match(formatDataCheckText({ ...none, facts: null }), /: data\.json can't be read\./);
  });
});

describe('dc read: the last check', () => {
  test('none yet, then its counts, pictures and first findings: codes, part ids and sentences only', async (t) => {
    const tmp = await useTmpRoot(t, 'dc-data-text-');
    const dir = await tmp.writeDesign('sales', { 'artifact.json': { schema: 'design-chamber/artifact@1', type: 'data', title: 'Sales' }, 'data.json': definitionWith(), 'sources/sales.csv': SALES_CSV });
    assert.ok(formatDataSection(await readDataSection('sales', dir), 'sales').includes('Last check: none. Run dc check sales after changing data.json.'));
    const many = Array.from({ length: 7 }, (_, i) => finding('data-label-cut', { screen: 'dashboard', viewport: 'beside-chat', params: { part: `p${i}` }, detail: '<b>secret title</b>' }));
    const warn = Array.from({ length: 7 }, (_, i) => finding('data-axis-unreadable', { screen: 'dashboard', viewport: 'full', params: { part: `p${i}` }, detail: 'Hidden title' }));
    await tmp.write('sales/.chamber/check.json', report([...many, ...warn, finding('data-missing-dataset', { file: 'data.json', params: { part: 'ghost' } })]));
    const lines = formatDataSection(await readDataSection('sales', dir), 'sales');
    const text = lines.join('\n');
    assert.ok(text.includes('Last check: 1 error, 7 warnings, 7 notes, 4 pictures (2026-12-20T10:00:00.000Z).'), text);
    assert.match(text, /^- data-missing-dataset part ghost: Something on the page uses a dataset that isn't in data\.json\./m);
    assert.match(text, /^- data-axis-unreadable part p0: At 1,400 px, a chart's axis labels/m);
    assert.match(text, /^- and 3 more in the report$/m);
    assert.ok(!text.includes('secret') && !text.includes('Hidden title'), 'titles stay in the report');
  });
});
