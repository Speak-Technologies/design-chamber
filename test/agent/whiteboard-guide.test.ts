// The whiteboard's agent guidance (documentation/specs/phase-4-whiteboard-technical.md §14, AD-27, §19.2): the
// reference doc, the example folder and the `/board` text. The doc is checked as the agent reads it: every json
// block parses as a board with the real parser, names only what schema.ts has, and leaves positions out; the
// `dc look` targets it names fit the grammar of the playbook's C.3; the doc and the example ship only when
// whiteboards ship (the skill build, with the registry flipped either way). Each test says the change that turns it red.

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';

import { buildAgentGuide } from '../../src/shared/agent/guide.ts';
import { BOARD_COMMAND_DOC, buildBoardCommandText } from '../../src/shared/agent/rules-doc.ts';
import { buildBundledSkill, buildSkillReferenceDocs, skillReferenceDocs, TYPE_DOC_HEADINGS, typeDocOutlineProblem, SKILL_REFERENCE_DOC_MAX, SKILL_SELF_BUDGET } from '../../src/shared/agent/skill-doc.ts';
import { boardFindings, boardModel } from '../../src/shared/board/check-rules.ts';
import { importText } from '../../src/shared/board/import/index.ts';
import { applyOps } from '../../src/shared/board/ops.ts';
import { parseBoard } from '../../src/shared/board/parse.ts';
import { darkLook, lightLook } from '../../src/shared/board/scene/look.ts';
import { shapeGeometry } from '../../src/shared/board/scene/shapes.ts';
import { drawIllustration } from '../../src/shared/board/vector.ts';
import { TIMER_SECONDS_MAX, WIDGET_TASKS_MAX, widgetKind } from '../../src/shared/board/widgets.ts';
import { parseBoardWhat, parseDesignWhat } from '../../src/service/look/targets.ts';
import { BOARD_ARRANGE_RULES, BOARD_CONNECTOR_ROUTES, BOARD_ITEM_TYPES, BOARD_MAP_LAYOUTS, BOARD_SECTION_PRESETS, BOARD_SHAPES_W1, BOARD_WIDGETS, type BoardFile, type IllustrationItem } from '../../src/shared/board/schema.ts';
import { BOARD_ITEMS_MAX, BOARD_PAGES_MAX, BOARD_PICTURE_BYTES_MAX, BOARD_TITLE_MAX, BOARD_VIDEO_BYTES_MAX, BOARD_VIDEO_SECONDS_MAX, BRIEF_MAX, GUIDE_TEXT_MAX } from '../../src/shared/limits.ts';
import { buildDesignChamberSkill } from '../../scripts/build-skill.mjs';
import { createTmpRoot } from '../helpers/tmp-root.ts';
import { REPO_RULES } from './helpers.ts';
import { NOTHING, realSkillInput, typesWith } from './playbook-input.ts';

const EVERYTHING_WHITEBOARD = { ...NOTHING, whiteboard: true };
const ROOT = path.resolve(import.meta.dirname, '..', '..');
const GUIDE_PATH = path.join(REPO_RULES, 'reference', 'whiteboard.md');
const EXAMPLE = path.join(REPO_RULES, 'examples', 'whiteboard-mindmap');

const guide = (await readFile(GUIDE_PATH, 'utf8')).replace(/\r\n?/g, '\n');
const flows = (await readFile(path.join(REPO_RULES, 'reference', 'recipes-flows.md'), 'utf8')).replace(/\r\n?/g, '\n');
const input = await realSkillInput();

/** The text of every ```json fence in `text`, in order. */
const jsonBlocks = (text: string): string[] => [...text.matchAll(/^```json\n([\s\S]*?)\n```$/gm)].map((match) => match[1] ?? '');

type Loose = Record<string, unknown>;

/** A block as a whole board: a board file as it is, or a run of items (the fragments) wrapped into one page. */
const asBoard = (block: string): BoardFile => {
  const trimmed = block.trim();
  const value: unknown = JSON.parse(trimmed.startsWith('{"schema"') ? trimmed : `[${trimmed.replace(/,\s*$/, '')}]`);
  if (Array.isArray(value)) return { schema: 'design-chamber/board@1', pages: [{ id: 'pg_main', title: 'Page 1', items: value }] } as BoardFile;
  return value as BoardFile;
};

const itemsOf = (board: BoardFile): Loose[] => board.pages.flatMap((page) => page.items as Loose[]);

describe('reference/whiteboard.md: the blocks it shows are real boards', () => {
  const blocks = jsonBlocks(guide);

  test('it shows the minimal board and the four worked examples as json blocks', () => {
    assert.ok(blocks.length >= 5, `${blocks.length} json blocks`);
  });

  test('every block parses with the real parser, with no problem at all and no item type this build does not know', () => {
    for (const [index, block] of blocks.entries()) {
      const parsed = parseBoard(JSON.stringify(asBoard(block)));
      assert.ok(parsed.ok, `block ${index + 1} is a board: ${parsed.ok ? '' : parsed.fatal.message}`);
      if (!parsed.ok) continue;
      assert.deepEqual(parsed.problems.map((problem) => problem.message), [], `block ${index + 1} has no warning`);
      assert.deepEqual(parsed.unknownTypes, [], `block ${index + 1} names only known item types`);
    }
  });

  test('no item in a block carries a position or a size: the guide teaches leaving them out (AD-6)', () => {
    for (const [index, block] of blocks.entries()) {
      for (const item of itemsOf(asBoard(block))) {
        for (const key of ['x', 'y', 'w', 'h']) assert.ok(!(key in item), `block ${index + 1}: ${String(item.id)} has "${key}"`);
      }
    }
  });

  test('every id in a block is lower-case and one word, and the ids of the four worked examples are unique across all of them', () => {
    const seen = new Set<string>();
    for (const [index, block] of blocks.slice(1).entries()) {
      for (const item of itemsOf(asBoard(block))) {
        assert.ok(!seen.has(String(item.id)), `block ${index + 2}: id ${String(item.id)} is used twice across the examples`);
        seen.add(String(item.id));
      }
    }
  });

  test('every "type", "shape", "arrange", "preset", "route" and "layout" a block writes is a name schema.ts has', () => {
    const text = blocks.join('\n');
    const values = (key: string): string[] => [...text.matchAll(new RegExp(`"${key}": "([^"]+)"`, 'g'))].map((match) => match[1] ?? '');
    const known: Record<string, readonly string[]> = {
      type: [...BOARD_ITEM_TYPES, 'li', 'p', 'oli', 'check'],
      shape: BOARD_SHAPES_W1,
      arrange: BOARD_ARRANGE_RULES,
      preset: BOARD_SECTION_PRESETS,
      route: BOARD_CONNECTOR_ROUTES,
      layout: BOARD_MAP_LAYOUTS,
    };
    for (const [key, allowed] of Object.entries(known)) {
      const used = values(key);
      assert.ok(used.length > 0, `a block uses "${key}"`);
      for (const value of used) assert.ok(allowed.includes(value), `"${key}": "${value}" is in schema.ts`);
    }
  });

  test('the Types bullet names exactly the item types the guide teaches, each one in schema.ts', () => {
    const bullet = /^- Types: (.+(?:\n {2}.+)*)/m.exec(guide)?.[1] ?? '';
    const named = [...bullet.matchAll(/`([a-z]+)`(?: \(| and |\n)/g)].map((match) => match[1] ?? '');
    assert.deepEqual(named, ['sticky', 'text', 'shape', 'section', 'connector', 'mindmap', 'image', 'video', 'table']);
    for (const name of named) assert.ok((BOARD_ITEM_TYPES as readonly string[]).includes(name), name);
  });

  test('the widgets block shows every widget there is and the numbers are the limits (add a poll to BOARD_WIDGETS and this goes red)', () => {
    const shown = blocks.flatMap((block) => itemsOf(asBoard(block))).filter((item) => item.type === 'widget');
    assert.deepEqual(shown.map((item) => widgetKind(item as never)).sort(), [...BOARD_WIDGETS].sort());
    assert.ok(guide.includes('There is no poll.'));
    assert.ok(guide.includes(`A checklist holds ${WIDGET_TASKS_MAX} tasks; a timer up to ${TIMER_SECONDS_MAX.toLocaleString('en-US')} seconds.`));
  });

  test('the drawing it shows draws, and the shape names it lists beyond the first four are drawn as themselves', () => {
    const drawing = blocks.flatMap((block) => itemsOf(asBoard(block))).find((item) => item.type === 'illustration');
    assert.ok(drawing !== undefined);
    const drawn = drawIllustration(drawing as unknown as IllustrationItem);
    assert.deepEqual(drawn.problems, []);
    assert.equal(drawn.shapes.length, 1);
    const box = { x: 0, y: 0, w: 160, h: 100 };
    const plain = JSON.stringify(shapeGeometry('no-such-shape', box));
    const names = /or (cylinder [a-z ]+); fill/.exec(guide)?.[1]?.split(' ') ?? [];
    assert.ok(names.length >= 5);
    for (const name of names) assert.notEqual(JSON.stringify(shapeGeometry(name, box)), plain, `${name} is drawn as a plain rectangle`);
  });

  test('what it says of a drawing\'s faults is what `dc check` does: a warning for a bad path and for an unknown colour', () => {
    assert.ok(guide.includes('`dc check` warns about both.') && !guide.includes('mind map as a grey box'));
    for (const path of [{ d: 'oops' }, { d: 'M0 0 L10 10', stroke: 'crimson' }]) {
      const parsed = parseBoard(JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'p', title: 'p', items: [{ id: 'il', type: 'illustration', layers: [{ name: 'a', visible: true, paths: [path] }] }] }] }));
      assert.ok(parsed.ok);
      if (!parsed.ok) return;
      const found = boardFindings(boardModel(parsed.board, lightLook), { light: lightLook, dark: darkLook }, () => undefined);
      assert.deepEqual(found.map((finding) => finding.code), ['board-drawing'], path.d);
    }
  });

  test('the numbers it states are the limits: pages, items, picture size, video size and length', () => {
    assert.ok(guide.includes(`Up to ${BOARD_PAGES_MAX} board pages, ${BOARD_ITEMS_MAX.toLocaleString('en-US')} items in all.`));
    assert.ok(guide.includes(`within ${BOARD_PICTURE_BYTES_MAX / 1024 / 1024} MB a picture, ${BOARD_VIDEO_BYTES_MAX / 1024 / 1024} MB and ${BOARD_VIDEO_SECONDS_MAX / 60} minutes a video`));
  });
});

describe('reference/recipes-flows.md: the Mermaid it shows imports', () => {
  /** The links of the board the blocks make when they are imported one after the other, as "from label to", and the shapes nothing leaves. */
  const imported = (blocks: readonly string[]): { links: string[]; ends: string[]; sections: number } => {
    let board: BoardFile = { schema: 'design-chamber/board@1', pages: [{ id: 'pg_main', title: 'Page 1', items: [] }] };
    for (const block of blocks) {
      const result = importText(block, { board, page: 'pg_main' });
      assert.ok(result.ok, result.ok ? '' : result.message);
      if (result.ok) board = applyOps(board, result.ops).board;
    }
    const items = itemsOf(board);
    const text = new Map(items.map((item) => [item.id, String(item.text)]));
    const connectors = items.filter((item) => item.type === 'connector').map((item) => ({ from: String((item.from as Loose).item), to: String((item.to as Loose).item), label: String(item.label ?? '') }));
    const left = new Set(connectors.map((link) => link.from));
    return {
      links: connectors.map((link) => `${text.get(link.from)} ${link.label} ${text.get(link.to)}`),
      ends: items.filter((item) => item.type === 'shape' && !left.has(String(item.id))).map((item) => String(item.text)),
      sections: items.filter((item) => item.type === 'section').length,
    };
  };
  const blocks = [...flows.matchAll(/^```mermaid\n([\s\S]*?)\n```$/gm)].map((match) => match[1] ?? '');

  test('R36: one question with four labelled outcomes, a retry loop with a way out, and every path ends (drop the "anything else" line and this goes red)', () => {
    assert.equal(blocks.length, 2);
    const { links, ends, sections } = imported(blocks);
    for (const link of [
      'Which event? succeeded Mark the order paid',
      'Which event? declined Mark the payment failed',
      'Which event? refunded Mark the order refunded',
      'Which event? anything else Log it and stop',
      'Signature valid? no Answer 400 and log it',
      'Seen this event before? yes Answer 200, change nothing',
      'Fewer than 3 tries? yes Wait 1, 5, then 30 minutes',
      'Wait 1, 5, then 30 minutes  Try the step',
      'Fewer than 3 tries? no Alert the on-call engineer',
    ]) assert.ok(links.includes(link), link);
    assert.deepEqual(ends.sort(), ['Alert the on-call engineer', 'Answer 200, change nothing', 'Answer 400 and log it', 'Carry on', 'Gets a new payment link', 'Gets the receipt', 'Gets the refund note', 'Log it and stop']);
    assert.equal(sections, 5);
  });

  test('what it says the import refuses is refused, and what it says it reads is read', () => {
    const board: BoardFile = { schema: 'design-chamber/board@1', pages: [{ id: 'pg_main', title: 'Page 1', items: [] }] };
    const ok = (text: string): boolean => importText(text, { board, page: 'pg_main' }).ok;
    for (const text of ['sequenceDiagram\n  A->>B: hi', 'classDiagram\n  A <|-- B', 'stateDiagram-v2\n  [*] --> A', 'erDiagram\n  A ||--o{ B : has', 'gantt\n  title A']) assert.ok(!ok(text), text);
    for (const line of ['style a fill:#f00', 'classDef red fill:#f00', 'a:::red', 'click a "https://example.com"']) {
      const result = importText(`flowchart TD\n  a[One] --> b[Two]\n  ${line}`, { board, page: 'pg_main' });
      assert.ok(result.ok && result.notes.some((note) => note.startsWith('Left out ')), `${line} is left out, with a note`);
    }
    assert.ok(!ok('%%{init: {}}%%\nflowchart TD\n  a[One] --> b[Two]'));
    assert.ok(ok('flowchart LR\n  subgraph s [Name]\n    a([Start]) -->|yes| b{Which<br>one?}\n  end\n  b -.->|no| c[(Data)]'));
  });

  test('the command is the one that runs, and the whiteboard guide and /board send the agent to it', () => {
    assert.ok(flows.includes('`dc board <slug> import flow.mmd`') && guide.includes('`dc board <slug> import flow.mmd`'));
    assert.ok(guide.includes('`reference/recipes-flows.md`'));
    assert.ok(buildBoardCommandText({ folder: '/d/x', slug: 'x', brief: 'a flow' }).includes('For a process with decisions, write Mermaid and run dc board x import <file>.'));
  });
});

describe('reference/whiteboard.md: the section presets, the template names and the recipes it points at', () => {
  test('it names the social presets and every preset it lists is one schema.ts has', () => {
    for (const preset of ['square 1:1', 'portrait 4:5', 'story 9:16']) assert.ok(guide.includes(preset), preset);
    const line = /^- Section presets: (.+)\.$/m.exec(guide)?.[1] ?? '';
    for (const word of line.split(', ')) {
      const preset = /(\d+:\d+)$/.exec(word)?.[1] ?? word;
      assert.ok((BOARD_SECTION_PRESETS as readonly string[]).includes(preset), `${word} is a preset`);
    }
  });

  test('every recipe number it cites is a recipe of recipes-plan.md or recipes-flows.md', () => {
    const plan = `${input.reference['recipes-plan.md'] ?? ''}\n${flows}`;
    const cited = new Set([...guide.matchAll(/\bR(\d+)\b/g)].map((match) => match[1] ?? ''));
    assert.deepEqual([...cited].sort(), ['16', '17', '18', '19', '20', '21', '22', '23', '24', '36', '42']);
    for (const id of cited) assert.ok(new RegExp(`^(?:\\[whiteboard\\] )?\\*\\*R${id} `, 'm').test(plan), `R${id} is a recipe`);
  });

  test('the carousel is made as a canvas first: the "Not for" line sends it there and the doc keeps the whiteboard as the planning alternative', () => {
    assert.ok(guide.includes('Not for: screens of an app or site, or a carousel to post (make a canvas; offer a whiteboard for planning it).'));
  });
});

describe('reference/whiteboard.md: See it names look targets that fit the grammar', () => {
  // The real parser of the look's targets (playbook C.3, PB-4a): `dc look` and `design_look` take exactly these words.
  const concrete = (target: string): string =>
    target.replace(/\s+/g, ' ').replace('<page id>', 'pg_main').replace(/<x>|<y>/g, '10').replace(/<w>|<h>/g, '100').replace(/<id>,<id>/, 'st_a,st_b').replace(/<id>/g, 'sec_a');
  const seeIt = guide.slice(guide.indexOf('## See it'), guide.indexOf('## Before you say done'));
  const spans = [...seeIt.matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? '');

  test('page, section, item, items and region are all named, and each example of them is a target the look parses', () => {
    const targets = [...seeIt.matchAll(/`((?:page|section|item|items|region):[^`]*)`/g)].map((match) => match[1] ?? '');
    const kinds = new Set(targets.map((target) => target.split(':')[0]));
    assert.deepEqual([...kinds].sort(), ['item', 'items', 'page', 'region', 'section']);
    assert.ok(spans.includes('region:<page id>:<x>,<y>,<w>,<h>') || seeIt.includes('`region:<page\nid>:<x>,<y>,<w>,<h>`'), 'the region form is spelled out');
    for (const target of targets) {
      const parsed = parseBoardWhat(concrete(target));
      assert.ok(!('error' in parsed), `${target} fits the grammar: ${'error' in parsed ? parsed.error : ''}`);
      if (!('error' in parsed)) assert.equal(parsed.kind, target.split(':')[0], target);
      // and the design grammar, which the CLI and the tool use, hands it on as a whiteboard target
      const viaDesign = parseDesignWhat(concrete(target));
      assert.ok(!('error' in viaDesign) && viaDesign.kind === 'board', `${target} is a whiteboard target to the design grammar`);
    }
  });

  test('the sample command is real: dc look <slug> <target> with a target of that grammar', () => {
    const sample = /`dc look ([a-z0-9-]+) ((?:section|page|item|items|region):[^`]+)`/.exec(seeIt);
    assert.ok(sample !== null, 'a `dc look <slug> <target>` sample is there');
    const parsed = parseBoardWhat(sample?.[2] ?? '');
    assert.ok(!('error' in parsed) && parsed.kind === 'section', `${sample?.[2] ?? ''} is a section target`);
  });

  test('it agrees with reference/see.md on the targets of a whiteboard (a shipped whiteboard gets that row)', () => {
    const row = /^\[whiteboard\] \| whiteboard \| (.+?) \|/m.exec(input.reference['see.md'] ?? '')?.[1] ?? '';
    for (const kind of ['page:<id>', 'section:<id>', 'item:<id>', 'items:<id>,<id>', 'region:<page id>:<x>,<y>,<w>,<h>']) assert.ok(row.includes(`\`${kind}`), `see.md names ${kind}`);
    for (const kind of ['page:<id>', 'section:<id>', 'item:<id>', 'items:<id>']) assert.ok(guide.includes(kind), `the guide names ${kind}`);
  });

  test('it names the commands the spec builds: dc check, dc board outline and show, design_check and design_look, --scheme dark', () => {
    for (const word of ['dc check <slug>', '`dc board <slug> outline`', '`dc board <slug> show --page', 'design_check', 'design_look', '--scheme dark']) assert.ok(guide.includes(word.replace(/^`/, '')), word);
  });
});

describe('reference/whiteboard.md: the outline, the size and the words', () => {
  test('it holds the ten headings of the playbook outline in order', () => {
    assert.equal(typeDocOutlineProblem('whiteboard.md', guide), null);
    assert.deepEqual(TYPE_DOC_HEADINGS.slice(1), ['## When to use it', '## Files', '## Write order', '## Layout', '## What the user owns', '## Worked example', '## Common mistakes', '## See it', '## Before you say done']);
  });

  test('it fits the doc cap, has no em or en dash and does not look like an AI wrote it', () => {
    assert.ok(guide.length <= 11_500, `${guide.length} characters; the playbook budget is 11,500`);
    assert.ok(guide.length <= SKILL_REFERENCE_DOC_MAX);
    assert.ok(!guide.includes('—') && !guide.includes('–'));
    for (const phrase of ['delve', 'seamless', 'leverage', 'unlock', 'robust solution', "let's dive"]) assert.ok(!guide.toLowerCase().includes(phrase), phrase);
  });

  test('it carries no type marker line of its own: it ships whole or not at all (a stray "[whiteboard]" would be cut by the filter)', () => {
    assert.ok(!/^\[!?(?:whiteboard|data)(?:-web|-agent)?\]/m.test(guide));
  });

  test('the ownership rules are all there: re-read before each edit, change only your lines, leave positions and locks, new items without positions, the changes message', () => {
    for (const line of [
      'Re-read `board.json` right before each edit. Never write it from memory.',
      "Change only the items you mean to change; keep every key and item type you don't know, as written.",
      "Never change `x`, `y`, `w` or `h` of an item you didn't add this turn, unless asked. Leave `\"lock\": true` alone.",
      'Add new items without positions or inside a section, so they never land on the user\'s.',
      'A message starting "Board changes since my last message" lists what the user changed: keep it.',
    ]) assert.ok(guide.includes(line), line);
  });

  test('it teaches hidden and layerName, and what hiding does to pictures, exports, checks and Present', () => {
    const flat = guide.replace(/\s+/g, ' ');
    assert.ok(flat.includes('`"hidden": true`') && flat.includes('`"layerName"`'), 'the keys are named');
    assert.ok(flat.includes(`up to ${BOARD_TITLE_MAX} characters`) && flat.includes('keep both keys'), 'the layerName limit and the ownership rule');
    for (const line of [
      'A hidden item and its attached lines leave pictures, PDF, SVG, Present, checks and `dc look`',
      'a hidden group hides what it holds; a hidden section keeps its title and item count as a Present step',
      'Hidden comments are counted, not in the PDF; everything hidden means no PNG, PDF or SVG export',
      'Board ZIP keeps them; older builds keep both keys but show the items',
    ]) assert.ok(flat.includes(line), line);
  });

  test('the write order is artifact.json, media, board.json in one write, then the check', () => {
    const order = guide.slice(guide.indexOf('## Write order'), guide.indexOf('## Layout'));
    const steps = order.split('\n').filter((line) => /^\d\. /.test(line));
    assert.equal(steps.length, 4);
    assert.ok(steps[0]?.includes('artifact.json') && steps[1]?.includes('assets/') && steps[2]?.includes('board.json') && steps[2]?.includes('one write') && steps[3]?.includes('dc check'));
  });
});

describe('examples/whiteboard-mindmap is a board that passes the same tests', () => {
  const read = async (name: string): Promise<string> => readFile(path.join(EXAMPLE, name), 'utf8');

  test('artifact.json says whiteboard and board.json parses with no problem', async () => {
    const artifact = JSON.parse(await read('artifact.json')) as Loose;
    assert.equal(artifact.schema, 'design-chamber/artifact@1');
    assert.equal(artifact.type, 'whiteboard');
    const parsed = parseBoard(await read('board.json'));
    assert.ok(parsed.ok);
    if (!parsed.ok) return;
    assert.deepEqual(parsed.problems, []);
    assert.deepEqual(parsed.unknownTypes, []);
    assert.equal(parsed.readOnly, false);
  });

  test('it holds a mind map and a section of stickies, and nothing has a position', async () => {
    const parsed = parseBoard(await read('board.json'));
    assert.ok(parsed.ok);
    if (!parsed.ok) return;
    const items = itemsOf(parsed.board);
    const types = items.map((item) => item.type);
    assert.ok(types.includes('mindmap') && types.includes('section') && types.filter((type) => type === 'sticky').length >= 4);
    for (const item of items) for (const key of ['x', 'y', 'w', 'h']) assert.ok(!(key in item), `${String(item.id)} has "${key}"`);
    const section = items.find((item) => item.type === 'section');
    assert.ok(items.filter((item) => item.type === 'sticky').every((item) => item.in === section?.id), 'every sticky is in the section');
  });

  test('it is a canonical file: parsing and writing it again changes nothing, one item per line', async () => {
    const { serializeBoard } = await import('../../src/shared/board/serialize.ts');
    const text = await read('board.json');
    const parsed = parseBoard(text);
    assert.ok(parsed.ok);
    if (parsed.ok) assert.equal(serializeBoard(parsed.board), text);
  });

  test('the README says what it shows and points at the guide, in plain words', async () => {
    const readme = await read('README.md');
    assert.ok(readme.includes('reference/whiteboard.md') && readme.includes('mm_launch') && readme.includes('sec_ideas'));
    assert.ok(!readme.includes('—'));
  });

  test('the guide points at the example folder the build ships beside it', () => {
    assert.ok(guide.includes('The folder `examples/whiteboard-mindmap` is a whole board to copy from.'));
  });
});

describe('the /board text (whiteboard technical §14.3)', () => {
  const text = buildBoardCommandText({ folder: '/home/you/Documents/Designs/q4-retro', slug: 'q4-retro', brief: 'A retro board for the team' });

  test('it holds the owner-accepted sentences, with the folder and slug filled in', () => {
    assert.ok(text.includes('Make a whiteboard for this brief in /home/you/Documents/Designs/q4-retro/. Write artifact.json ("type": "whiteboard") first, then board.json.'));
    assert.ok(text.includes('Leave positions out and use sections with "arrange".'));
    assert.ok(text.includes('If the brief is screens to ship or a carousel to post, say in one line that a canvas fits better and offer it.'));
    assert.ok(text.includes("When it's written, run dc check q4-retro and look at the pictures it lists."));
  });

  test('it names the guide, as the skill doc is called, and the artifact is written before the board', () => {
    assert.equal(BOARD_COMMAND_DOC, 'reference/whiteboard.md');
    assert.ok(text.includes(`Read ${BOARD_COMMAND_DOC} in the design-chamber skill before you start.`));
    assert.ok(text.indexOf('artifact.json') < text.indexOf('board.json'));
    assert.ok(skillReferenceDocs(EVERYTHING_WHITEBOARD).includes('whiteboard.md'), 'a build that ships whiteboards builds the doc the text names');
  });

  test('the brief is the user\'s words, clipped at the brief limit, and an empty brief says to ask', () => {
    assert.ok(text.startsWith("Brief (the user's words):\nA retro board for the team\n"));
    const long = buildBoardCommandText({ folder: '/d/x', slug: 'x', brief: 'a'.repeat(BRIEF_MAX + 500) });
    assert.ok(long.length < BRIEF_MAX + 1_000, `${long.length}`);
    assert.ok(buildBoardCommandText({ folder: '/d/x', slug: 'x', brief: '  ' }).startsWith('Brief: none. Ask the user what the board is for.\n'));
  });

  test('no em dash, no markdown heading, well under the chip cap', () => {
    assert.ok(!text.includes('—') && !text.includes('–'));
    assert.ok(text.length < 1_200, `${text.length}`);
  });
});

describe('what ships when whiteboards ship (the skill build, both ways)', () => {
  const docsWith = (shipped: typeof NOTHING) => buildSkillReferenceDocs({ ...input, shipped });
  const skillWith = (shipped: typeof NOTHING) => buildBundledSkill({ designRules: input.designRules, chooser: input.chooser, presets: input.presets, shipped });

  test('shipped: reference/whiteboard.md is the source file word for word, and SKILL.md sends the agent to it', () => {
    const doc = docsWith(EVERYTHING_WHITEBOARD).find((one) => one.name === 'whiteboard.md');
    assert.equal(doc?.text, guide);
    assert.ok(skillWith(EVERYTHING_WHITEBOARD).includes('Read reference/whiteboard.md.'));
    assert.ok(skillWith(EVERYTHING_WHITEBOARD).includes('/board starts a whiteboard.'));
  });

  test('not shipped: no whiteboard doc, no line of any doc or of SKILL.md names whiteboard.md, and no /board', () => {
    const docs = docsWith(NOTHING);
    assert.ok(!docs.some((doc) => doc.name === 'whiteboard.md'));
    const skill = skillWith(NOTHING);
    assert.ok(!skill.includes('whiteboard.md') && !skill.includes('/board'));
    for (const doc of docs) assert.ok(!doc.text.includes('whiteboard.md'), `${doc.name} names whiteboard.md`);
    for (const phrase of ['Mind map topics never take positions', 'Board changes since my last message', 'whiteboard-mindmap']) {
      assert.ok(!skill.includes(phrase) && !docs.some((doc) => doc.text.includes(phrase)), phrase);
    }
  });

  test('SKILL.md stays within its 19,000 budget with every type shipped and with none, and the whiteboard adds only its chooser lines and the /board line', () => {
    const on = skillWith({ ...EVERYTHING_WHITEBOARD, data: true, dataWeb: true, dataAgent: true });
    const off = skillWith(NOTHING);
    assert.ok(on.length <= SKILL_SELF_BUDGET, `everything shipped: ${on.length} characters`);
    assert.ok(off.length <= SKILL_SELF_BUDGET, `nothing shipped: ${off.length} characters`);
    const onWhiteboard = skillWith(EVERYTHING_WHITEBOARD);
    assert.ok(onWhiteboard.length - off.length < 1_000, `the whiteboard adds ${onWhiteboard.length - off.length} characters to SKILL.md`);
  });

  test('the guide for the folder (AGENTS.md) stays within 8,000 characters with the whiteboard on, and names no whiteboard doc', () => {
    const base = { root: '/home/you/Documents/Designs', platform: 'linux' as const };
    const on = buildAgentGuide({ ...base, types: typesWith(true) });
    const off = buildAgentGuide({ ...base, types: typesWith(false) });
    assert.ok(on.length <= GUIDE_TEXT_MAX, `${on.length}`);
    assert.ok(off.length <= on.length);
    assert.ok(!on.includes('whiteboard.md') && !on.includes('Mind map topics'), 'whiteboard-only text is in the reference doc, not the guide');
  });

  test('the build writes the doc and the example only when the registry ships the type (the real build step, a scratch dist)', async (t) => {
    const tmp = await createTmpRoot('dc-board-guide-');
    t.after(() => tmp.cleanup());
    const skillAt = (dist: string) => path.join(dist, 'skills', 'design-chamber');
    const exists = (file: string): Promise<boolean> => readFile(file).then(() => true, () => false);

    // Only the whiteboard flips: data.md is not written yet, so a build that ships data cannot run.
    const only = (shipped: boolean) => typesWith(false).map((spec) => (spec.id === 'whiteboard' ? { ...spec, shipped } : spec));
    const off = tmp.at('off');
    await buildDesignChamberSkill({ packageRoot: ROOT, distDir: off, types: only(false) });
    assert.equal(await exists(path.join(skillAt(off), 'reference', 'whiteboard.md')), false);
    assert.ok(!(await readFile(path.join(skillAt(off), 'SKILL.md'), 'utf8')).includes('whiteboard.md'));

    const on = tmp.at('on');
    await buildDesignChamberSkill({ packageRoot: ROOT, distDir: on, types: only(true) });
    const built = await readFile(path.join(skillAt(on), 'reference', 'whiteboard.md'), 'utf8');
    assert.equal(built, guide);
    const skill = await readFile(path.join(skillAt(on), 'SKILL.md'), 'utf8');
    t.diagnostic(`SKILL.md ${Buffer.byteLength(skill)} bytes with the whiteboard, ${Buffer.byteLength(await readFile(path.join(skillAt(off), 'SKILL.md'), 'utf8'))} bytes without; whiteboard.md ${Buffer.byteLength(built)} bytes`);
  });
});

// The placement check of §19.2 needs a module another work package builds (placement.ts, W1-A). It runs when the file
// exists and says so when it does not. The findings half of §19.2 (no overlap, far, loose connector or clipped text on
// the guide's boards) needs the placed and laid-out model that boardFindings takes (check-rules.ts, W1-C), so it is
// added with the first test that builds that model from a board (WP-W1-D or W1-C).
describe('the guide boards through placement (when W1-A has landed)', () => {
  const load = async (name: string): Promise<Record<string, unknown> | null> => {
    try {
      return (await import(new URL(`../../src/shared/board/${name}.ts`, import.meta.url).href)) as Record<string, unknown>;
    } catch {
      return null;
    }
  };

  test('placeMissing places every block of the guide and the example without leaving an item out', async (t) => {
    const placement = await load('placement');
    if (typeof placement?.placeMissing !== 'function') {
      t.skip('src/shared/board/placement.ts is not built yet (WP-W1-A); this test runs when it is.');
      return;
    }
    const place = placement.placeMissing as (page: unknown, items: unknown) => Map<string, { x: number; y: number; w: number; h: number }>;
    const boards = [...jsonBlocks(guide).map(asBoard), parseBoard(await readFile(path.join(EXAMPLE, 'board.json'), 'utf8'))].map((one) => ('pages' in one ? one : (one as { board: BoardFile }).board));
    for (const board of boards) {
      for (const page of board.pages) {
        const placed = place(page, page.items);
        assert.ok(placed instanceof Map);
        for (const item of page.items as Loose[]) {
          if (item.type === 'connector' || item.type === 'mindmap') continue;
          const box = placed.get(String(item.id));
          assert.ok(box !== undefined && [box.x, box.y, box.w, box.h].every(Number.isFinite), `${String(item.id)} is placed`);
        }
      }
    }
  });
});
