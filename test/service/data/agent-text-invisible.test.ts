// Every string of a data page that reaches text the agent reads goes through `stripInvisible` (PR 4 code review):
// `dc check` (the first line, a finding's quoted detail, the JSON report's details), `dc read` and the `@` mention (the
// outline), `dc look` (its first line), the chips and the messages of the data chat branch (Continue in chat, Ask the
// agent, Fix what the check found), and the sentences built from a file name or a column name. One hostile string,
// made of characters that draw as nothing (tag characters, a soft hyphen, variation selectors, the grapheme joiner, a
// Hangul filler, the Mongolian vowel separator, the interlinear marks, bidi controls), is fed through each path.
//
// Mutations that must turn it red: drop `stripInvisible` from `dataDetail`; from `formatLookText`'s title; from the
// data chip's title.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import type { PromptResponse } from '../../../src/shared/api.ts';
import { buildDataChipText } from '../../../src/shared/agent/data-chip.ts';
import { buildDataAskText, buildDataChecksText, buildDataContinueText, buildDataPageChipText } from '../../../src/shared/agent/data-prompts.ts';
import { INVISIBLE_PATTERN } from '../../../src/shared/display-text.ts';
import { shownName } from '../../../src/shared/data/read/bytes.ts';
import { cleanName } from '../../../src/shared/data/read/text-clean.ts';
import type { CheckFindingData, CheckReport } from '../../../src/shared/types.ts';
import { createArtifactRegistry } from '../../../src/service/artifacts/registry.ts';
import { configureArtifactRegistry } from '../../../src/service/artifacts/store.ts';
import { dataJsonOutput, dataQuote, formatDataCheckText, formatLookText } from '../../../src/service/check/report-text.ts';
import { createDataAdapter } from '../../../src/service/data/adapter.ts';
import { dataDetail } from '../../../src/service/data/check-adapter.ts';
import { dataMentionText, formatDataSection, type DataReadSection } from '../../../src/service/data/data-read.ts';
import { registerDesignsRoutes } from '../../../src/service/routes/designs.ts';
import { createChatContext, serveRoutes } from '../../agent/helpers.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { fakeAdapter, shippedTypes } from '../artifacts/fake-types.ts';
import { ARTIFACT, definitionWith, SALES_CSV } from './data-fixtures.ts';

/** Tag A, soft hyphen, VS16, CGJ, Hangul filler, Mongolian vowel separator, interlinear anchor, RLO, ZWSP, LRI. */
const HIDDEN = '\u{E0041}­️͏ㅤ᠎￹‮​⁦';
const HOSTILE = `Sa${HIDDEN}les`;

/** Line breaks are the text's own (C0, so the pattern counts them); every other character must be visible. */
const clean = (label: string, text: string): void => {
  const at = text.replace(/\n/g, ' ').search(new RegExp(INVISIBLE_PATTERN.source, 'u'));
  assert.equal(at, -1, `${label}: an invisible character at ${at}: ${JSON.stringify(text.slice(Math.max(0, at - 20), at + 20))}`);
  assert.ok(text.includes('Sales'), `${label}: the visible words are kept: ${text.slice(0, 200)}`);
};

const report = (findings: CheckFindingData[]): CheckReport => ({
  version: 1,
  slug: 'sales',
  kind: 'data',
  createdAt: '2026-12-20T10:00:00.000Z',
  tool: 'cli',
  static: { findings },
  render: null,
});

test('agent text: one hostile string through every data path the agent reads comes out with nothing invisible', () => {
  // dc check: the detail the adapter stores, the quote the text prints, the first line and a finding's line.
  clean('dataDetail', dataDetail(HOSTILE));
  clean('dataQuote', dataQuote(HOSTILE, 80));
  const findings: CheckFindingData[] = [{ code: 'data-missing-column', file: 'data.json', screen: null, viewport: null, params: { part: 'ghost' }, detail: dataDetail(`ghost uses ${HOSTILE}`) }];
  const text = formatDataCheckText({ report: report(findings), title: HOSTILE, slug: 'sales', dir: '/designs/sales', facts: { datasets: 1, parts: 1, steps: 0 }, reportPath: null });
  clean('dc check first line', text.split('\n')[0] ?? '');
  clean('dc check', text);
  clean('dc check --json', dataJsonOutput({ report: report(findings), title: HOSTILE, slug: 'sales', dir: '/designs/sales', facts: null, reportPath: null }));
  // A report written by hand (a detail never cleaned) is cleaned when it is printed.
  clean('dc check, raw detail', formatDataCheckText({ report: report([{ ...findings[0], detail: HOSTILE } as CheckFindingData]), title: 'Sales', slug: 'sales', dir: '/d', facts: null, reportPath: null }));

  // dc read (and the outline every chat message carries): titles, column names, file names and problems.
  const section: DataReadSection = {
    state: 'ok',
    problem: null,
    datasets: [
      { id: 'orders', title: HOSTILE, kind: 'file', columns: [`${HOSTILE} (number)`], moreColumns: 0, file: { name: `${HOSTILE}.csv`, state: 'ok', bytes: 10 }, saved: null },
      { id: 'targets', title: HOSTILE, kind: 'saved', columns: [`${HOSTILE} (number)`], moreColumns: 0, file: null, saved: { state: 'ok', rows: 2, misfits: 1, misfitColumns: [HOSTILE] } },
    ],
    moreDatasets: 0,
    parts: 1,
    issues: [`The part ${HOSTILE} has no title.`],
    moreIssues: 0,
    check: { state: 'none' },
    handEdits: { count: 1, lines: [`- ${HOSTILE}`] },
  };
  const outline = formatDataSection(section, 'sales');
  clean('dc read', outline.join('\n'));
  clean('dc read with hand edits', formatDataSection(section, 'sales', { handEdits: true }).join('\n'));
  clean('dc read, unreadable', formatDataSection({ ...section, state: 'unreadable', problem: HOSTILE }, 'sales').join('\n'));

  // The chat branch's messages and chips, from a title and an outline holding the hostile string (raw, not cleaned).
  const ref = { title: HOSTILE, slug: 'sales' };
  const raw = [`- orders "${HOSTILE}": file`];
  clean('continue', buildDataContinueText({ ...ref, outline: raw, openComments: 0 }));
  clean('ask', buildDataAskText({ ...ref, text: 'Add a chart.', outline: raw }).text);
  clean('checks', buildDataChecksText({ ...ref, outline: raw }));
  clean('page chip', buildDataPageChipText({ ...ref, folder: '/designs/sales' }));
  clean('/data chip', buildDataChipText({ title: HOSTILE, folder: '/designs/sales', slug: 'sales', sources: ['file', 'saved', 'calc'] }));

  // dc look on a data page: its first line names the page.
  clean('dc look', formatLookText({ title: HOSTILE, what: 'data', pictures: [], seen: [], notes: [], next: [], runDir: null }).split('\n')[0] ?? '');

  // Sentences built from a file name, and a column name as the reader keeps it (and writes it into data.json).
  clean('file name sentence', `${shownName(`${HOSTILE}.csv`)} has no rows.`);
  clean('column name', cleanName(HOSTILE, 0));
});

const servePage = async (t: TestContext) => {
  const tmp = await useTmpRoot(t, 'dc-data-invisible-');
  const ctx = createChatContext(tmp);
  t.after(() => ctx.dispose());
  const types = shippedTypes();
  configureArtifactRegistry(ctx, createArtifactRegistry(types, [createDataAdapter({ types }), fakeAdapter(types, 'whiteboard')]));
  const { call, router } = await serveRoutes(t, ctx);
  registerDesignsRoutes(router, ctx);
  const definition = definitionWith();
  definition.datasets[0] = { ...definition.datasets[0], title: HOSTILE } as (typeof definition.datasets)[number];
  const dir = await tmp.writeDesign('sales', { 'artifact.json': { ...ARTIFACT, title: HOSTILE }, 'data.json': definition, 'sources/sales.csv': SALES_CSV });
  return { call, dir };
};

test('agent text: the data chat branch and the mention, end to end from the files, carry nothing invisible', async (t) => {
  const { call, dir } = await servePage(t);
  // Fix what the check found needs a report; its builder is fed above.
  for (const body of [{ purpose: 'continue' }, { purpose: 'ask', text: 'Add a chart.' }]) {
    const reply = await call('/designs/sales/prompt', { body });
    assert.equal(reply.status, 200, JSON.stringify(reply.json));
    const { text, chip } = reply.json as unknown as PromptResponse;
    clean(`prompt ${body.purpose}`, text);
    clean(`prompt ${body.purpose} chip`, chip.text);
    clean(`prompt ${body.purpose} chip title`, chip.title);
  }
  clean('mention', await dataMentionText({ slug: 'sales', dir, folder: dir, readAt: new Date(), maxChars: 4000 }));
});
