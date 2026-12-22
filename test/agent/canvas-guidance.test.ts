// The drift guard for the canvas guidance the agent reads (Phase 4 PR 5): rules/reference/canvas.md
// and rules/reference/see.md. The rules author writes the words; this file fails when the code they
// describe moves: a finding code that is gone, a limit that changed, a command option that was
// dropped, or the sentence "design_check has no wall option yet" once the tool gets one. Each test
// says the change that turns it red. The docs are read from RULES_DIR (the repo's rules/, or another
// folder for a mutation check).

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { buildSkillReferenceDocs, SKILL_REFERENCE_DOC_MAX } from '../../src/shared/agent/skill-doc.ts';
import { CHECK_CODES } from '../../src/shared/checks.ts';
import { normalizeDesign } from '../../src/shared/design-json.ts';
import { DRAWING_TYPES } from '../../src/shared/drawings.ts';
import {
  BOARD_FILE_BYTES_MAX,
  BOARD_ITEMS_MAX,
  DRAWINGS_FILE,
  FLOW_NAME_MAX,
  PRINT_WALL_PAGES_MAX,
  RESPONSIVE_SNAP_PX,
  RESPONSIVE_WIDTH_MAX,
  RESPONSIVE_WIDTH_MIN,
  ROW_SCREENS_MAX,
  SCREENS_MAX,
  SCREENS_PER_WALL_MAX,
  TWEAKS_MAX,
  VIEWPORTS_MAX,
  WALL_NAME_MAX,
  WALLS_MAX,
  WORLD_HALF,
} from '../../src/shared/limits.ts';
import { PAPER_PX, SIZE_PRESETS } from '../../src/shared/sizes.ts';
import { parseDesignWhat } from '../../src/service/look/targets.ts';
import { parseArgs, USAGE } from '../../src/service/check/report-text.ts';
import { TOOL_INPUT } from '../../src/plugin/check-tool.ts';
import { existingShipped, NOTHING, readReference, realSkillInput } from './playbook-input.ts';

const reference = await readReference();
const canvas = reference['canvas.md'] ?? '';
const see = reference['see.md'] ?? '';
const DOCS = [
  ['canvas.md', canvas],
  ['see.md', see],
] as const;

/** `1,920`, the way the docs write a number of a thousand or more. */
const px = (value: number): string => value.toLocaleString('en-US');

/** The text of a doc must hold `needle`; the failure names the doc, the words and the constant behind them. */
const mustSay = (name: string, text: string, needle: string, because: string): void =>
  assert.ok(text.includes(needle), `${name} should say "${needle}" (${because}). The number or the sentence changed in the code or in the doc: make them match.`);

test('both docs are there and are not empty', () => {
  assert.ok(canvas.length > 1000, 'rules/reference/canvas.md is missing or empty');
  assert.ok(see.length > 1000, 'rules/reference/see.md is missing or empty');
});

test('every finding code a doc names in backticks is a real check code, and the wall and print codes are named', () => {
  const codes = new Set<string>(CHECK_CODES);
  // A backticked word with a hyphen and nothing else looks like a code; the data-dc-* marks are HTML attributes.
  const looksLikeCode = (token: string): boolean => /^[a-z]+(?:-[a-z]+)+$/.test(token) && !token.startsWith('data-dc-');
  for (const [name, text] of DOCS) {
    for (const match of text.matchAll(/`([^`\n]+)`/g)) {
      const token = match[1] ?? '';
      if (!looksLikeCode(token)) continue;
      assert.ok(codes.has(token), `${name} names the finding code \`${token}\`, which is not in CHECK_CODES (src/shared/checks.ts). The code was renamed or removed: update the doc.`);
    }
  }
  const named = (code: string): boolean => DOCS.some(([, text]) => text.includes(`\`${code}\``));
  for (const code of ['wall-full', 'wall-overruled', 'print-page-cut', 'print-pages-over']) {
    assert.ok(codes.has(code), `${code} is gone from CHECK_CODES; the canvas guidance depends on it.`);
    assert.ok(named(code), `neither canvas.md nor see.md names \`${code}\` any more; the agent is no longer told what that finding means.`);
  }
});

test('the numbers canvas.md states for walls and limits equal the constants', () => {
  mustSay('canvas.md', canvas, `Limits: ${SCREENS_MAX} screens (${SCREENS_PER_WALL_MAX} on a wall), ${WALLS_MAX} walls, ${VIEWPORTS_MAX} viewports, ${TWEAKS_MAX} tweaks, ${ROW_SCREENS_MAX} screens in a row or flow, names up to ${FLOW_NAME_MAX} characters.`, 'SCREENS_MAX, SCREENS_PER_WALL_MAX, WALLS_MAX, VIEWPORTS_MAX, TWEAKS_MAX, ROW_SCREENS_MAX, FLOW_NAME_MAX in src/shared/limits.ts');
  mustSay('canvas.md', canvas, `a name is 1 to ${WALL_NAME_MAX} characters`, 'WALL_NAME_MAX');
  mustSay('canvas.md', canvas, `A wall shows ${SCREENS_PER_WALL_MAX} screens: the ${SCREENS_PER_WALL_MAX + 1}st is on no wall`, 'SCREENS_PER_WALL_MAX');
  mustSay('canvas.md', canvas, `or past ${SCREENS_PER_WALL_MAX} screens`, 'SCREENS_PER_WALL_MAX');
  mustSay('canvas.md', canvas, `a flow with ${ROW_SCREENS_MAX + 1} screens`, 'ROW_SCREENS_MAX');
});

test('the responsive and print numbers equal the constants', () => {
  mustSay('canvas.md', canvas, `${RESPONSIVE_WIDTH_MIN} to ${px(RESPONSIVE_WIDTH_MAX)} px, snapping to your viewport widths within ${RESPONSIVE_SNAP_PX} px`, 'RESPONSIVE_WIDTH_MIN, RESPONSIVE_WIDTH_MAX, RESPONSIVE_SNAP_PX');
  mustSay('canvas.md', canvas, `The wall and the check show ${PRINT_WALL_PAGES_MAX} pages`, 'PRINT_WALL_PAGES_MAX');
  mustSay('canvas.md', canvas, `past ${PRINT_WALL_PAGES_MAX} pages \`print-pages-over\``, 'PRINT_WALL_PAGES_MAX');
  mustSay('see.md', see, `\`--width <px>\`: ${RESPONSIVE_WIDTH_MIN} to ${px(RESPONSIVE_WIDTH_MAX)}`, 'RESPONSIVE_WIDTH_MIN and RESPONSIVE_WIDTH_MAX, the look width range');
  mustSay('canvas.md', canvas, `A4 ${PAPER_PX.a4.width}×${PAPER_PX.a4.height}, Letter ${PAPER_PX.letter.width}×${PAPER_PX.letter.height}`, 'PAPER_PX in src/shared/sizes.ts');
  mustSay('canvas.md', canvas, `"id": "a4", "width": ${PAPER_PX.a4.width}, "height": ${PAPER_PX.a4.height}`, 'the print example uses the A4 box in PAPER_PX');
});

test('the common sizes canvas.md lists match the size presets', () => {
  const size = (id: string): string => {
    const preset = SIZE_PRESETS.find((one) => one.id === id);
    assert.ok(preset, `the size preset "${id}" is gone from SIZE_PRESETS`);
    return `${preset.width}×${preset.height}`;
  };
  // The doc lists Laptop, Phone, Desktop, Slide, Story and Square; Tablet and the social post are its own words.
  mustSay('canvas.md', canvas, `Laptop 1280×800`, 'the default Laptop viewport');
  mustSay('canvas.md', canvas, `Phone 390×844`, 'the default Phone viewport');
  mustSay('canvas.md', canvas, `Desktop ${size('desktop')}`, 'the Desktop preset');
  mustSay('canvas.md', canvas, `Slide ${size('slide')}`, 'the Slide preset');
  mustSay('canvas.md', canvas, `Story ${size('story')}`, 'the Story preset');
  mustSay('canvas.md', canvas, `Square ${size('social-post')}`, 'the social post preset');
});

test('canvas.md teaches drawings.json: one board page per wall, allowed item types and the caps', () => {
  mustSay('canvas.md', canvas, `\`${DRAWINGS_FILE}\``, 'DRAWINGS_FILE');
  const section = canvas.slice(canvas.indexOf('## Drawings'), canvas.indexOf('## Worked example'));
  assert.ok(section.length > 0, 'canvas.md has no Drawings section');
  for (const type of DRAWING_TYPES) assert.ok(section.includes(`\`${type}\``), `Drawings does not name ${type} (DRAWING_TYPES)`);
  mustSay('canvas.md', section, `±${WORLD_HALF.toLocaleString('en-US')} px`, 'WORLD_HALF in src/shared/limits.ts');
  mustSay('canvas.md', section, `${BOARD_FILE_BYTES_MAX / 1024 / 1024} MB, ${BOARD_ITEMS_MAX.toLocaleString('en-US')} items`, 'BOARD_FILE_BYTES_MAX and BOARD_ITEMS_MAX in src/shared/limits.ts');
  mustSay('canvas.md', section, 'Never rewrite it from memory', 'the drawings are the user\'s');
});

test('the examples in canvas.md read cleanly: the minimal design.json, the walls key, the print size', () => {
  const options = { kind: 'canvas' as const, fallbackTitle: 'x', fallbackTime: '2026-01-01T00:00:00Z' };
  const json = /```json\n([\s\S]*?)\n```/.exec(canvas)?.[1];
  assert.ok(json, 'canvas.md has no ```json example');
  const minimal = normalizeDesign(JSON.parse(json), options);
  assert.deepEqual(minimal.warnings, [], 'the minimal design.json example in canvas.md raises warnings');
  assert.equal(minimal.design.screens.length, 2);

  const wallsText = /`("walls": \[[^`]*\])`/.exec(canvas)?.[1];
  assert.ok(wallsText, 'canvas.md no longer shows a "walls" example in backticks');
  const withWalls = normalizeDesign({ ...JSON.parse(json), ...JSON.parse(`{${wallsText}}`) }, options);
  assert.deepEqual(withWalls.warnings, [], 'the walls example in canvas.md raises warnings');
  assert.deepEqual(withWalls.design.walls?.map((wall) => wall.id), ['site', 'admin'], 'the walls example no longer reads as two walls');

  // The viewport kinds the doc names: fixed (the default), responsive, print; paper a4 or letter; orientation.
  for (const word of ['`fixed`', '`responsive`', '`print`', '`a4`', '`letter`']) assert.ok(canvas.includes(word), `canvas.md no longer names ${word}`);
  const printText = /`(\{ "id": "a4"[^`]*\})`/.exec(canvas)?.[1];
  assert.ok(printText, 'canvas.md no longer shows a print viewport example in backticks');
  const printed = normalizeDesign({ ...JSON.parse(json), viewports: [JSON.parse(printText)] }, options);
  assert.deepEqual(printed.warnings, [], 'the print viewport example raises warnings: a kind, paper or orientation word changed in design-json.ts');
  const viewport = printed.design.viewports[0];
  assert.equal(viewport?.kind, 'print');
  assert.equal(viewport?.paper, 'a4');
  assert.equal(viewport?.orientation, 'portrait');
  const landscape = normalizeDesign({ ...JSON.parse(json), viewports: [{ ...JSON.parse(printText), orientation: 'landscape' }, { id: 'ltr', width: 816, height: 1056, kind: 'print', paper: 'letter' }, { id: 'fluid', width: 800, height: 600, kind: 'responsive' }] }, options);
  assert.deepEqual(landscape.warnings, [], 'landscape, letter or responsive no longer read');
  assert.deepEqual(landscape.design.viewports.map((one) => one.kind), ['print', 'print', 'responsive']);
});

test('`wall:<id>` is a look target, and `--wall` and `--from-screen` are check options', () => {
  assert.deepEqual(parseDesignWhat('wall:admin'), { kind: 'wall', id: 'admin' }, 'the look target wall:<id> no longer parses; canvas.md and see.md teach it');
  assert.deepEqual(parseDesignWhat('wall'), { kind: 'wall' }, 'the look target wall no longer parses');
  for (const [name, text] of DOCS) assert.ok(text.includes('`wall:<id>`') || text.includes('wall:<id>'), `${name} no longer names wall:<id>`);

  const wall = parseArgs(['check', 'shop', '--wall', 'admin']);
  assert.ok(wall.kind === 'check' && wall.wall === 'admin', `dc check --wall <id> no longer parses (${JSON.stringify(wall)}); canvas.md and see.md teach it`);
  const from = parseArgs(['check', 'shop', '--from-screen', 'cart']);
  assert.ok(from.kind === 'check' && from.fromScreen === 'cart', `dc check --from-screen <id> no longer parses (${JSON.stringify(from)}); canvas.md and see.md teach it`);
  const both = parseArgs(['check', 'shop', '--wall', 'admin', '--from-screen', 'cart']);
  assert.ok(both.kind === 'check' && both.wall === 'admin' && both.fromScreen === 'cart', 'dc check takes --wall with --from-screen (see.md says --from-screen keeps --wall)');
  const usage = String(USAGE);
  assert.ok(usage.includes('--wall <id>') && usage.includes('--from-screen <id>'), 'dc --help no longer lists --wall and --from-screen');
  for (const [name, text] of DOCS) {
    assert.ok(text.includes('`--wall'), `${name} no longer teaches --wall`);
    assert.ok(text.includes('--from-screen'), `${name} no longer teaches --from-screen`);
  }
});

const NO_WALL_SENTENCE = 'has no wall option yet';

test('"design_check has no wall option yet" is true until the tool gets a wall option', () => {
  const hasWallOption = 'wall' in TOOL_INPUT.properties;
  const saying = DOCS.filter(([, text]) => text.includes(NO_WALL_SENTENCE)).map(([name]) => name);
  if (hasWallOption) {
    assert.deepEqual(saying, [], `TOOL_INPUT (src/plugin/check-tool.ts) now has a wall option, but ${saying.join(' and ')} still say "design_check ${NO_WALL_SENTENCE}". Change that sentence in canvas.md (Walls) and see.md (The check) to teach the tool's wall option, and update this test.`);
  } else {
    assert.deepEqual(saying.sort(), ['canvas.md', 'see.md'], `TOOL_INPUT has no wall option, so canvas.md and see.md should both say "design_check ${NO_WALL_SENTENCE}"; only ${saying.join(', ') || 'neither'} does.`);
  }
});

test('canvas.md says what the token pickers list, linked or not, as the panel does', async () => {
  // The panel offers the design's own tokens.css when no system is linked ("From this design"); the doc must not say it lists none.
  const panel = await readFile(path.resolve(import.meta.dirname, '..', '..', 'src', 'ui', 'wall', 'feature-properties.ts'), 'utf8');
  assert.ok(panel.includes("tokensFrom = 'From this design'"), 'the Properties panel no longer lists the design’s own tokens.css when no system is linked: change the token sentence in canvas.md (Tokens) and this test.');
  mustSay('canvas.md', canvas, "lists the linked system's tokens by name (your tokens.css values win), else your own tokens.css ones, and writes `var(--name)`", 'the Properties panel lists the design’s own tokens.css when no system is linked');
  assert.ok(!canvas.includes('with none linked it lists none'), 'canvas.md still says the panel lists no tokens without a linked system');
});

test('canvas.md sends the user to the link card button by its real name, and a design.json note cannot be a link card', async () => {
  // Mutation: rename the menu entry in the wall's notes, or let design.json notes be of kind "link".
  const wall = path.resolve(import.meta.dirname, '..', '..', 'src', 'ui');
  const sources = await Promise.all(['wall/feature-notes.ts', 'wall/feature-link-cards.ts', 'model/link-card-model.ts'].map((file) => readFile(path.join(wall, file), 'utf8').catch(() => '')));
  assert.ok(sources.some((text) => text.includes('Add link card…')), 'the Add menu no longer says "Add link card…"');
  mustSay('canvas.md', canvas, 'press Add, then Add link card…', 'the entry in the Add menu');
  const json = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(canvas)?.[1] ?? '{}');
  const read = normalizeDesign({ ...json, notes: [{ id: 'card', kind: 'link', text: 'x', target: 'other' }] }, { kind: 'canvas', fallbackTitle: 'x', fallbackTime: '2026-01-01T00:00:00Z' });
  assert.equal(read.design.notes?.length ?? 0, 0, 'design.json notes can be link cards now: say so in canvas.md');
});

test('canvas.md as the skill ships it fits the doc cap, and neither doc has an em dash', async () => {
  const input = await realSkillInput();
  for (const [label, shipped] of [['nothing optional shipped', NOTHING], ['everything that exists shipped', existingShipped(input.reference)]] as const) {
    const built = buildSkillReferenceDocs({ ...input, shipped });
    const doc = built.find((one) => one.name === 'canvas.md');
    assert.ok(doc, `the skill build (${label}) has no canvas.md`);
    const left = SKILL_REFERENCE_DOC_MAX - doc.text.length;
    process.stdout.write(`# canvas.md as built (${label}): ${doc.text.length} of ${SKILL_REFERENCE_DOC_MAX} characters, ${left} left\n`);
    assert.ok(left >= 0, `canvas.md as built (${label}) is ${doc.text.length} characters, ${-left} over SKILL_REFERENCE_DOC_MAX (${SKILL_REFERENCE_DOC_MAX}). Trim the doc.`);
    for (const one of built.filter((entry) => entry.name === 'see.md' || entry.name === 'canvas.md')) assert.ok(!one.text.includes('—'), `${one.name} as built has an em dash`);
  }
  for (const [name, text] of DOCS) assert.ok(!text.includes('—'), `${name} has an em dash; write a comma, colon or full stop`);
});
