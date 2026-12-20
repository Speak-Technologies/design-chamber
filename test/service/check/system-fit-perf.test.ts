// The static check on hostile screens (QA PR 2, round 1): the agent writes the HTML and the CSS, so the check reads
// them in linear time. Each shape that used to be quadratic (an unclosed `a(`, `<!--`, `var(--a,`, `@font-face {`,
// `<style>`, `/*`, `<html`, `<title`, a run of dashes, a long run of digits) at 256 KB in one screen, then 60 such
// screens, stays far under a ceiling a slow CI box keeps; the system fit, the hygiene checks and the token checks
// all read it. The linear scanners find exactly what the old patterns found: each is held to its pattern on seeded
// random text. And the fit runs inside the check's time budget: when the budget ends, so does the fit.
//
// Ceilings: 500 ms for one 256 KB screen and 10 s for 60 of them (the check's own budget). Linear, a screen takes a
// few milliseconds here; the quadratic patterns took 1 to 15 s for one screen, so a regression fails either way.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import {
  customDefinitions,
  dropDefinitions,
  dropFontFaces,
  dropFunctions,
  dropVarFallbacks,
  firstTag,
  removeSpans,
  someTagHas,
  someTagIsFollowedByText,
  styleBlocks,
} from '../../../src/service/check/css-scan.ts';
import { docHygiene, runStaticChecks, tokenFindings } from '../../../src/service/check/static.ts';
import { systemFitFindings, SYSTEM_FIT_CSS_BYTES, SYSTEM_FIT_SCREENS_MAX, type SystemFitDoc, type SystemFitSystem } from '../../../src/service/check/system-fit.ts';
import type { CheckFindingData, CopyRecord } from '../../../src/shared/types.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const SCREEN_CEILING_MS = 500;
const SIXTY_CEILING_MS = 10_000;
const SIZE = SYSTEM_FIT_CSS_BYTES;
/** A body that still ends inside the text the check reads (the cap would cut a closing `</style>` off a full 256 KB). */
const BODY = SIZE - 256;

const SYSTEM_TOKENS = ':root {\n  --font-sans: "Acme Sans", sans-serif;\n  --space-1: 4px;\n  --space-2: 8px;\n  --radius-sm: 4px;\n  --radius-md: 8px;\n  --fs-1: 12px;\n  --fs-2: 14px;\n  --brand-500: #1f6feb;\n}\n';
const SYSTEM: SystemFitSystem = { name: 'Acme', copyCss: SYSTEM_TOKENS, systemJson: null, designCss: null };

const repeatTo = (unit: string, size: number): string => unit.repeat(Math.ceil(size / unit.length)).slice(0, size);
const inStyle = (body: string): string => `<style>${body}</style>`;

/** Every shape that was quadratic somewhere in the static check, as one screen of at most 256 KB. */
const HOSTILE: Record<string, string> = {
  'unclosed a(': inStyle(`.x{padding:${repeatTo('a(', BODY)}}`),
  'a long name before (': inStyle(`.x{padding:${repeatTo('a', BODY)}(}`),
  'unclosed <!--': repeatTo('<!--', SIZE),
  'unclosed var(--a,': inStyle(repeatTo('var(--a,', BODY)),
  'unclosed @font-face {': inStyle(repeatTo('@font-face {', BODY)),
  'unclosed <style>': repeatTo('<style>', SIZE),
  '<style with no >': repeatTo('<style', SIZE),
  'unclosed /*': inStyle(repeatTo('/*a', BODY)),
  'repeated --a': inStyle(repeatTo('--a', BODY)),
  'a run of dashes': inStyle(repeatTo('-', BODY)),
  'a run of digits': inStyle(`.x{padding:${repeatTo('1', BODY)}x}`),
  'unclosed style="': repeatTo(' style="', SIZE),
  'declarations with no value': inStyle(repeatTo(' a:', BODY)),
  'rgb( with no )': inStyle(`.x{color:${repeatTo('rgb(', BODY)}}`),
  '<html with no >': repeatTo('<html ', SIZE),
  'many <meta in one tag': `${repeatTo('<meta ', BODY)}>`,
  '<title with no >': repeatTo('<title ', SIZE),
  '<title> then spaces': repeatTo('<title>  ', SIZE),
};

const doc = (html: string, index = 0): SystemFitDoc => ({ file: `screens/s${index}.html`, screen: `s${index}`, name: `S${index}`, html });

const timed = (run: () => void): number => {
  const started = performance.now();
  run();
  return performance.now() - started;
};

/** Everything the static check reads one screen's text with (the design's own tokens.css is the agent's too). */
const checkText = (html: string): void => {
  systemFitFindings(SYSTEM, [doc(html)]);
  docHygiene(html);
  tokenFindings({ tokensCss: SYSTEM_TOKENS, html });
  tokenFindings({ tokensCss: html, html: '' });
};

for (const [name, html] of Object.entries(HOSTILE)) {
  test(`static check: ${name} at 256 KB in one screen stays under ${SCREEN_CEILING_MS} ms`, () => {
    assert.ok(html.length <= SIZE, 'the whole screen is inside what the check reads');
    const ms = timed(() => checkText(html));
    assert.ok(ms < SCREEN_CEILING_MS, `${name} took ${ms.toFixed(0)} ms`);
  });
}

test(`system fit: ${SYSTEM_FIT_SCREENS_MAX} hostile 256 KB screens stay under ${SIXTY_CEILING_MS} ms`, () => {
  const patterns = Object.values(HOSTILE);
  const docs = Array.from({ length: SYSTEM_FIT_SCREENS_MAX }, (_, index) => doc(patterns[index % patterns.length] ?? '', index));
  const ms = timed(() => {
    systemFitFindings(SYSTEM, docs);
    for (const one of docs) {
      docHygiene(one.html);
      tokenFindings({ tokensCss: SYSTEM_TOKENS, html: one.html });
    }
  });
  assert.ok(ms < SIXTY_CEILING_MS, `60 screens took ${ms.toFixed(0)} ms`);
});

// ---- the scanners find what the patterns found ----

/** A small seeded generator (mulberry32), so a failure prints a case that comes back on the next run. */
const random = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
};

const textOf = (next: () => number, pieces: readonly string[]): string => {
  let text = '';
  const count = Math.floor(next() * 24);
  for (let index = 0; index < count; index += 1) text += pieces[Math.floor(next() * pieces.length)] ?? '';
  return text;
};

const sameAsPattern = <T>(name: string, pieces: readonly string[], scanner: (text: string) => T, pattern: (text: string) => T): void => {
  let seed = 0;
  for (const char of name) seed = (seed * 31 + char.charCodeAt(0)) >>> 0;
  const next = random(seed);
  for (let round = 0; round < 4000; round += 1) {
    const text = textOf(next, pieces);
    assert.deepEqual(scanner(text), pattern(text), `${name} on ${JSON.stringify(text)}`);
  }
};

const NBSP = String.fromCharCode(0xa0);
const NEWLINE = String.fromCharCode(10);

test('the scanners find exactly what the old patterns found, on random text', () => {
  sameAsPattern('html comments', ['<!--', '-->', '<', '!', '-', '>', 'a', ' '], (text) => removeSpans(text, '<!--', '-->'), (text) => text.replace(/<!--[\s\S]*?-->/g, ''));
  sameAsPattern('css comments', ['/*', '*/', '/', '*', 'a', NEWLINE], (text) => removeSpans(text, '/*', '*/'), (text) => text.replace(/\/\*[\s\S]*?\*\//g, ''));
  sameAsPattern(
    'style blocks',
    ['<style', '<STYLE', '<styles', '</style>', '</STYLE>', '</style', '>', ' media="x"', 'a', '<', NEWLINE],
    styleBlocks,
    (text) => [...text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((match) => match[1] ?? ''),
  );
  sameAsPattern('font faces', ['@font-face', '@FONT-FACE', ' ', NEWLINE, '{', '}', 'a', '@'], dropFontFaces, (text) => text.replace(/@font-face\s*\{[^}]*\}/gi, ''));
  sameAsPattern('functions', ['a', 'B', '-', '(', ')', ' ', '1', 'x(', 'calc(', '/', '_'], dropFunctions, (text) => text.replace(/[a-z-]+\([^)]*\)/gi, ' '));
  sameAsPattern('var fallbacks', ['var(', '--', 'a', '_', '9', ' ', ',', ')', '-', 'v', 'VAR('], dropVarFallbacks, (text) => text.replace(/var\(\s*--[A-Za-z0-9_-]+\s*,[^)]*\)/g, ''));

  const definitionPieces = ['--', '-', 'a', 'Z', '0', '_', ' ', NEWLINE, NBSP, ':', ';', '}', '{', '#fff'];
  sameAsPattern('definitions', definitionPieces, dropDefinitions, (text) => text.replace(/--[A-Za-z0-9_-]+\s*:[^;}]*/g, ''));
  sameAsPattern(
    'definitions with values',
    definitionPieces,
    (text) => customDefinitions(text, true).map((one) => [one.name, one.value]),
    (text) => [...text.matchAll(/(--[A-Za-z0-9_-]+)\s*:([^;}]*)/g)].map((match) => [match[1] ?? '', match[2] ?? '']),
  );
  sameAsPattern(
    'definition names',
    definitionPieces,
    (text) => customDefinitions(text, false).map((one) => one.name),
    (text) => [...text.matchAll(/(--[A-Za-z0-9_-]+)\s*:/g)].map((match) => match[1] ?? ''),
  );

  const tagPieces = ['<html', '<HTML', '<htmlx', '<meta', '<META', '<metas', '<title', '<titles', '>', ' ', NEWLINE, 'lang=en', ' name=viewport', ' name="viewport"', 'charset=', ' http-equiv="content-type"', 'a', '<', 'x'];
  sameAsPattern('first html tag', tagPieces, (text) => firstTag(text, /<html\b/gi), (text) => /<html\b[^>]*>/i.exec(text)?.[0] ?? null);
  sameAsPattern('viewport meta', tagPieces, (text) => someTagHas(text, /<meta\b/gi, /\bname\s*=\s*["']?viewport\b/i), (text) => /<meta\b[^>]*\bname\s*=\s*["']?viewport\b/i.test(text));
  sameAsPattern(
    'charset meta',
    tagPieces,
    (text) => someTagHas(text, /<meta\b/gi, /\b(charset\s*=|http-equiv\s*=\s*["']?content-type)/i),
    (text) => /<meta\b[^>]*\b(charset\s*=|http-equiv\s*=\s*["']?content-type)/i.test(text),
  );
  sameAsPattern('title text', tagPieces, (text) => someTagIsFollowedByText(text, /<title\b/gi), (text) => /<title\b[^>]*>\s*[^\s<]/i.test(text));
});

test('a length reads the same with the digit pattern that cannot split a run two ways', () => {
  const before = /^(-?(?:\d+\.?\d*|\.\d+))(px|rem)$/i;
  const after = /^(-?(?:\d+(?:\.\d*)?|\.\d+))(px|rem)$/i;
  sameAsPattern('lengths', ['1', '0', '.', '-', 'px', 'PX', 'rem', 'em', 'x'], (text) => after.exec(text)?.slice(1) ?? null, (text) => before.exec(text)?.slice(1) ?? null);
});

// ---- inside the check's budget ----

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
const AT = '2026-11-01T10:00:00.000Z';
const FIT_CODES = new Set(['system-font', 'system-colour-token', 'system-off-scale']);
const fitOf = (findings: readonly CheckFindingData[]): CheckFindingData[] => findings.filter((finding) => FIT_CODES.has(finding.code));

test('runStaticChecks: hostile screens with a linked system finish fast, and the fit stops with the budget', async (t) => {
  const tmp = await useTmpRoot(t);
  const record: CopyRecord = { v: 1, id: 'acme', name: 'Acme', revision: 1, treeHash: sha('tree'), at: AT, by: 'user', before: null, files: { 'tokens.css': sha(SYSTEM_TOKENS) } };
  const ids = ['one', 'two', 'three'];
  const hostile = inStyle(repeatTo('-', BODY - 200));
  const screens = Object.fromEntries(ids.map((id) => [`screens/${id}.html`, `<!doctype html><title>${id}</title><style>body{font-family:"Inter";}</style>${hostile}`]));
  await tmp.write('_systems/acme/tokens.css', SYSTEM_TOKENS);
  await tmp.write('_systems/acme/.chamber/state.json', { v: 1, id: 'acme', name: 'Acme', status: 'ready' });
  const dir = await tmp.writeDesign('hostile', {
    'design.json': { version: 1, kind: 'canvas', title: 'Hostile', created: AT, updated: AT, viewports: [{ id: 'laptop', label: 'Laptop', width: 1280, height: 800 }], screens: ids.map((id) => ({ id, title: id, file: `screens/${id}.html` })) },
    ...screens,
    // The design's own tokens.css, hostile too.
    'tokens.css': repeatTo('--a', BODY),
    'system/tokens.css': SYSTEM_TOKENS,
    'system/COPY.json': record,
  });

  // The whole design: every screen held against the system, well inside the real 10 s budget.
  const started = performance.now();
  const full = await runStaticChecks(dir, 10_000);
  const ms = performance.now() - started;
  assert.ok(ms < 3 * SCREEN_CEILING_MS, `three hostile screens took ${ms.toFixed(0)} ms`);
  assert.equal(full.partial, false);
  assert.deepEqual(fitOf(full.findings).map((finding) => finding.screen), ['one', 'two', 'three']);

  // A budget spent after the first screen: the run is partial and the fit has only that screen.
  const ticks = [0, 0];
  const clock = (): number => ticks.shift() ?? 1_000_000;
  const cut = await runStaticChecks(dir, 10_000, clock);
  assert.equal(cut.partial, true);
  assert.deepEqual(fitOf(cut.findings).map((finding) => finding.screen), ['one']);
  assert.ok(cut.findings.some((finding) => finding.code === 'check-partial'));
});
