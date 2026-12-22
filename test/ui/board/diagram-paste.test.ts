// A diagram or outline pasted on a board (src/ui/model/board/diagram-paste.ts): what is taken for one and what stays
// ordinary text, what each choice puts on the board, where it goes, and the words that are never lost.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { pasteText } from '../../../src/guest/whiteboard/clipboard.ts';
import { MERMAID_ONLY } from '../../../src/shared/board/import/mermaid.ts';
import { applyOps } from '../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import type { BoardFile, BoardItem } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { BOARD_MERMAID_CHARS_MAX, BOARD_TEXT_MAX } from '../../../src/shared/limits.ts';
import { addedBounds, buildDiagram, detectDiagram, DIAGRAM_CHOICES, isDiagramFile, isMermaidFile, type DiagramChoice } from '../../../src/ui/model/board/diagram-paste.ts';
import { fileRole } from '../../../src/ui/model/board/media/insert-plan.ts';
import { board, page } from '../../shared/board/helpers.ts';

const empty = (): BoardFile => board([page('pg_1', [])]);
const FLOW = 'flowchart TD\n  start([Webhook received]) --> auth{Signature valid?}\n  auth -->|yes| parse[Parse payload]\n  auth -->|no| reject[Reject]';
const MIND = 'mindmap\n  root((Launch))\n    Docs\n      Guide\n    Ads';
const OUTLINE = '# Launch\n- Write the docs\n  - Guide\n- Run ads\n# Later\n- Translate';

describe('what a paste is taken for', () => {
  const taken: readonly [string, string, ReturnType<typeof detectDiagram>][] = [
    ['a flowchart', FLOW, 'flowchart'],
    ['graph with its direction', 'graph LR\n A-->B', 'flowchart'],
    ['graph on one line', 'graph TD; a-->b', 'flowchart'],
    ['flowchart with no direction but links', 'flowchart\n a --> b', 'flowchart'],
    ['a wrong direction, so the importer can say so', 'flowchart XY\n a --> b', 'flowchart'],
    ['a tab-indented, quoted flowchart (looks like cells too)', 'flowchart TD\n\tA["One"] --> B["Two"]', 'flowchart'],
    ['a fenced mermaid block', '```mermaid\nflowchart LR\n A --> B\n```', 'flowchart'],
    ['comments before the header', '%% mine\n\nflowchart TD\n a-->b', 'flowchart'],
    ['settings before the header', '%%{init: {"theme": "dark"}}%%\nflowchart TD\n a-->b', 'flowchart'],
    ['front matter before the header', '---\ntitle: Mine\n---\nflowchart TD\n a-->b', 'flowchart'],
    ['a mind map', MIND, 'mindmap'],
    ['a heading and bullet outline', OUTLINE, 'outline'],
    ['two bullets', '- one\n- two', 'outline'],
    ['a numbered list', '1. Open the app\n2. Press Save', 'outline'],
    ['a list under one plain line', 'Shopping\n- milk\n- eggs', 'outline'],
    ['a tab-nested list', '- a\n\t- b\n\t- c', 'outline'],
    ['a sequence diagram', 'sequenceDiagram\n  Alice->>Bob: Hi', 'unsupported'],
    ['a state diagram', 'stateDiagram-v2\n  [*] --> Still', 'unsupported'],
    ['a gantt chart', 'gantt\n  title Plan\n  section A\n  One :a1, 2026-01-01, 3d', 'unsupported'],
    ['a pie with its title', 'pie title Pets\n  "Dogs" : 3', 'unsupported'],
  ];
  for (const [name, text, expected] of taken) test(`takes ${name}`, () => assert.equal(detectDiagram(text), expected));

  const ordinary: readonly [string, string][] = [
    ['a sentence', 'See you at ten tomorrow.'],
    ['several lines of prose', 'Hello\nthis is a note\nabout nothing'],
    ['prose starting with graph', 'graph of the sales\nfor Q3'],
    ['prose starting with flowchart', 'flowchart\nof the whole process'],
    ['the header alone', 'graph TD'],
    ['prose starting with mindmap', 'mindmap\nis a great tool'],
    ['prose starting with a diagram word', 'timeline\nQ1 launch, Q2 more'],
    ['prose about a sequence diagram', 'sequenceDiagram is a UML drawing\nused often'],
    ['one bullet', '- call the bank'],
    ['one heading', '# Meeting notes'],
    ['an email with a short list in it', 'Hi team,\n\n- the build is green\n- the docs are in\n\nThanks,\nSam'],
    ['bare numbers with a full stop', '2024.\n2025.'],
    ['negative numbers', '-5 degrees\n-10 degrees'],
    ['hashtags', '#urgent fix\n#later'],
    ['a web address', 'https://example.com/a-b'],
    ['spreadsheet cells that start with a dash', '- a\t10\n- b\t20'],
    ['only spaces', '   \n  '],
    ['nothing', ''],
  ];
  for (const [name, text] of ordinary) test(`leaves ${name} as text`, () => assert.equal(detectDiagram(text), null));

  test('a huge paste of ordinary words is answered fast and stays text', () => {
    const from = performance.now();
    assert.equal(detectDiagram('word '.repeat(400_000)), null);
    assert.equal(detectDiagram(`graph ${'['.repeat(BOARD_MERMAID_CHARS_MAX * 2)}`), null);
    const run = ' '.repeat(99_000);
    for (const text of [`graph x${run}y`, `graph${run}of it`, `mindmap${run}is`, `- a\n${'\t'.repeat(99_000)}b`, `${'#'.repeat(99_000)}x`, 'x\n'.repeat(50_000)]) assert.equal(detectDiagram(text), null);
    assert.ok(performance.now() - from < 2_000);
  });

  test('files: .mmd and .md are diagrams, other files keep their roles', () => {
    for (const name of ['a.mmd', 'A.MMD', 'b.mermaid', 'notes.md', 'README.markdown']) assert.equal(fileRole(name, ''), 'diagram', name);
    assert.equal(isMermaidFile('a.mmd') && !isMermaidFile('a.md') && isDiagramFile('a.md') && !isDiagramFile('a.txt'), true);
    assert.equal(fileRole('a.csv', ''), 'table');
    assert.equal(fileRole('a.png', 'image/png'), 'media');
  });

  test('each kind offers its ways, and keeping the text is always one of them, last', () => {
    for (const choices of Object.values(DIAGRAM_CHOICES)) assert.equal(choices.at(-1), 'text');
    assert.deepEqual(DIAGRAM_CHOICES.outline, ['mindmap', 'stickies', 'text']);
  });
});

/** The ops applied in one go and read back by the file's own rules. */
const applied = (start: BoardFile, ops: Parameters<typeof applyOps>[1]): BoardItem[] => {
  const after = applyOps(start, ops);
  assert.deepEqual(after.skipped, []);
  assert.equal(parseBoard(serializeBoard(after.board)).ok, true);
  return after.board.pages[0]?.items ?? [];
};

const build = (text: string, choice: Exclude<DiagramChoice, 'text'>, start: BoardFile = empty(), at = { x: 1000, y: 800 }) => {
  const result = buildDiagram(start, 'pg_1', text, choice, at);
  assert.ok(result.ok, result.ok ? '' : result.message);
  return { result, items: applied(start, result.ops), added: addedBounds(result.ops) };
};
const count = (items: readonly BoardItem[], type: string): number => items.filter((item) => item.type === type).length;
const middleOf = (box: { x: number; y: number; w: number; h: number } | null) => (box === null ? null : { x: box.x + box.w / 2, y: box.y + box.h / 2 });

describe('what each choice puts on the board', () => {
  test('a flowchart becomes shapes joined by links, in one set of ops', () => {
    const { result, items } = build(FLOW, 'shapes');
    assert.equal(count(items, 'shape'), 4);
    assert.equal(count(items, 'connector'), 3);
    assert.deepEqual(result.ids, items.map((item) => item.id));
  });

  test('a Mermaid mind map becomes one native mind map with its topics', () => {
    const { items } = build(MIND, 'mindmap');
    assert.deepEqual(items.map((item) => item.type), ['mindmap']);
    assert.match(JSON.stringify(items[0]), /Launch.*Docs.*Guide.*Ads/);
  });

  test('an outline becomes a mind map, or stickies in a section for each heading', () => {
    assert.deepEqual(build(OUTLINE, 'mindmap').items.map((item) => item.type), ['mindmap']);
    const stickies = build(OUTLINE, 'stickies').items;
    assert.equal(count(stickies, 'section'), 2);
    assert.equal(count(stickies, 'sticky'), 4);
    assert.equal(count(stickies, 'mindmap'), 0);
  });

  test('lines that only style the diagram are left out and said in plain words', () => {
    const { result } = build(`${FLOW}\n  classDef big fill:#f00\n  click reject "https://example.com"`, 'shapes');
    assert.equal(result.notes.length, 1);
    assert.match(result.notes[0] ?? '', /Left out 1 "classDef" line and 1 "click" line/);
  });

  test('a diagram the importer refuses gives its sentence and no ops', () => {
    const broken = buildDiagram(empty(), 'pg_1', 'flowchart TD\n a[Open --> b', 'shapes', { x: 0, y: 0 });
    assert.equal(broken.ok, false);
    assert.match(broken.ok ? '' : broken.message, /^Line 2: a shape is not closed\./);
    const other = buildDiagram(empty(), 'pg_1', 'sequenceDiagram\n A->>B: Hi', 'shapes', { x: 0, y: 0 });
    assert.equal(other.ok ? '' : other.message, MERMAID_ONLY);
  });

  test('over an empty board it is centred on the paste point', () => {
    for (const [text, choice] of [[FLOW, 'shapes'], [MIND, 'mindmap'], [OUTLINE, 'stickies']] as const) {
      const at = middleOf(build(text, choice).added);
      assert.ok(at !== null && Math.abs(at.x - 1000) <= 2 && Math.abs(at.y - 800) <= 2, `${choice}: ${JSON.stringify(at)}`);
    }
  });

  test('over something already there it goes under everything instead of on top', () => {
    const start = board([page('pg_1', [{ id: 'keep', type: 'sticky', x: 900, y: 700, w: 200, h: 200, text: 'Keep' } as BoardItem])]);
    const { added, items } = build(FLOW, 'shapes', start);
    assert.ok(added !== null && added.y >= 900, `top ${added?.y}`);
    assert.deepEqual(items[0], start.pages[0]?.items[0]);
  });

  test('keeping it as text puts every word on one sticky, unchanged', () => {
    const result = pasteText(empty(), 'pg_1', FLOW, { x: 0, y: 0 });
    assert.ok(result.ok);
    assert.equal(result.cut, undefined);
    const [sticky] = applied(empty(), result.ops);
    assert.equal(sticky?.type, 'sticky');
    assert.equal(sticky?.text, FLOW);
  });

  test('text too long for a sticky says so', () => {
    const long = pasteText(empty(), 'pg_1', 'x'.repeat(BOARD_TEXT_MAX + 1), { x: 0, y: 0 });
    assert.equal(long.ok && long.cut, true);
    const lines = pasteText(empty(), 'pg_1', 'a\n'.repeat(201), { x: 0, y: 0 }, { perLine: true });
    assert.equal(lines.ok && lines.cut, true);
    const fits = pasteText(empty(), 'pg_1', 'x'.repeat(BOARD_TEXT_MAX), { x: 0, y: 0 });
    assert.equal(fits.ok && fits.cut, undefined);
  });
});
