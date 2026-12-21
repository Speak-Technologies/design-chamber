// A1 through the static check (library and canvas spec §L): a scratch design linked to a system gets the three
// kinds of finding with the exact sentences, also after a round trip through check.json; an override the user set
// is not reported; a design with no copy gets none.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import { runStaticChecks } from '../../../src/service/check/static.ts';
import { parseCheckReport, withMessage } from '../../../src/shared/checks.ts';
import type { CheckFindingData, CopyRecord } from '../../../src/shared/types.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
const AT = '2026-11-01T10:00:00.000Z';
const FIT_CODES = new Set(['system-font', 'system-colour-token', 'system-off-scale']);

const SYSTEM_TOKENS = `:root {
  --font-sans: "Acme Sans", sans-serif;
  --space-1: 4px;
  --space-2: 8px;
  --radius-sm: 4px;
  --radius-md: 8px;
  --brand-500: #1f6feb;
  --ink: #111111;
}
`;
const SYSTEM_JSON = JSON.stringify({ version: 1, tokens: {}, type: [{ id: 'body', name: 'Body', family: 'Acme Sans', size: '16px' }, { id: 'small', name: 'Small', family: 'Acme Sans', size: '14px' }] });

const screen = (style: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Home</title><style>${style}</style></head><body><p>Hi</p></body></html>`;

const HOME = screen('body { font-family: "Inter", sans-serif; color: #1F6FEB; padding: 13px; border-radius: 5px; font-size: 15px; } p { margin: 7px; }');

const designJson = (): Record<string, unknown> => ({
  version: 1,
  kind: 'canvas',
  title: 'Demo',
  created: AT,
  updated: AT,
  viewports: [{ id: 'laptop', label: 'Laptop', width: 1280, height: 800 }],
  screens: [{ id: 'home', title: 'Home', file: 'screens/home.html' }],
});

/** A Ready system "Acme" and a canvas linked to it, its copy as Design Chamber writes it. */
const linkedCanvas = async (tmp: TmpRoot, slug: string, files: Record<string, string> = {}): Promise<string> => {
  await tmp.write('_systems/acme/tokens.css', SYSTEM_TOKENS);
  await tmp.write('_systems/acme/system.json', SYSTEM_JSON);
  await tmp.write('_systems/acme/.chamber/state.json', { v: 1, id: 'acme', name: 'Acme', status: 'ready' });
  const copy = { 'tokens.css': SYSTEM_TOKENS, 'system.json': SYSTEM_JSON };
  const record: CopyRecord = { v: 1, id: 'acme', name: 'Acme', revision: 3, treeHash: sha('tree'), at: AT, by: 'user', before: null, files: Object.fromEntries(Object.entries(copy).map(([rel, text]) => [rel, sha(text)])) };
  return tmp.writeDesign(slug, {
    'design.json': designJson(),
    'screens/home.html': HOME,
    'system/tokens.css': copy['tokens.css'],
    'system/system.json': copy['system.json'],
    'system/COPY.json': record,
    ...files,
  });
};

const fitOf = (findings: readonly CheckFindingData[]): CheckFindingData[] => findings.filter((finding) => FIT_CODES.has(finding.code));
const said = (findings: readonly CheckFindingData[]): [string, string][] => findings.map((finding) => withMessage(finding)).map((finding) => [finding.severity, finding.message]);

const EXPECTED: [string, string][] = [
  ['warning', 'Home uses the font "Inter", which the system Acme doesn\'t have.'],
  ['warning', 'Home hardcodes #1F6FEB; use var(--brand-500).'],
  ['info', 'Home has 2 spacing values off the system\'s scale, for example 13px.'],
  ['info', 'Home has 1 radius value off the system\'s scale, for example 5px.'],
  ['info', 'Home has 1 font size value off the system\'s scale, for example 15px.'],
];

test('runStaticChecks: a linked canvas gets the A1 findings with the exact sentences, also after check.json', async (t) => {
  const tmp = await useTmpRoot(t);
  const run = await runStaticChecks(await linkedCanvas(tmp, 'demo'), 10_000);
  const fit = fitOf(run.findings);
  assert.deepEqual(said(fit), EXPECTED);
  assert.ok(fit.every((finding) => finding.file === 'screens/home.html' && finding.screen === 'home'));
  assert.equal(fit[2]?.detail, '13px, 7px');

  // The stored report keeps every param the sentence needs.
  const report = parseCheckReport({ version: 1, slug: 'demo', kind: 'canvas', createdAt: AT, tool: 'cli', static: { findings: run.findings }, render: null });
  assert.ok(report !== null);
  assert.deepEqual(said(fitOf(report.static.findings)), EXPECTED);
});

test('runStaticChecks: values the design\'s own tokens.css sets on system tokens are never reported', async (t) => {
  const tmp = await useTmpRoot(t);
  const overrides = ':root {\n  --font-sans: "Inter", sans-serif;\n  --brand-500: #1F6FEB;\n  --space-2: 13px;\n  --radius-md: 5px;\n}\n';
  const run = await runStaticChecks(await linkedCanvas(tmp, 'tweaked', { 'tokens.css': overrides }), 10_000);
  // 7px is still off the spacing scale and 15px off the font sizes; the overridden values are not.
  assert.deepEqual(said(fitOf(run.findings)), [
    ['info', 'Home has 1 spacing value off the system\'s scale, for example 7px.'],
    ['info', 'Home has 1 font size value off the system\'s scale, for example 15px.'],
  ]);
});

test('runStaticChecks: a design with no copy of a system gets no A1 finding', async (t) => {
  const tmp = await useTmpRoot(t);
  const plain = await tmp.writeDesign('plain', { 'design.json': designJson(), 'screens/home.html': HOME, 'tokens.css': SYSTEM_TOKENS });
  assert.deepEqual(fitOf((await runStaticChecks(plain, 10_000)).findings), []);
  // A design that names a system but was never linked (no system/ folder) is the same.
  const chooser = await tmp.writeDesign('chooser', { 'design.json': { ...designJson(), systemChoice: 'acme' }, 'screens/home.html': HOME });
  assert.deepEqual(fitOf((await runStaticChecks(chooser, 10_000)).findings), []);
});
