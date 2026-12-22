// W9 imports (whiteboard technical design AD-24): Mermaid flowcharts and mind maps and Markdown outlines become board
// ops. Layout is judged on what the board really draws (scene and router), not on the importer's own numbers.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { importKind, importText, IMPORT_ONLY, type ImportOptions } from '../../../src/shared/board/import/index.ts';
import { MERMAID_ONLY } from '../../../src/shared/board/import/mermaid.ts';
import { applyOps } from '../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import { createRouter } from '../../../src/shared/board/route.ts';
import { buildScene, type SceneItem } from '../../../src/shared/board/scene/build.ts';
import { lookFor } from '../../../src/shared/board/scene/look.ts';
import type { BoardFile, BoardItem } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { board, int, page, rng } from './helpers.ts';

type Box = { x: number; y: number; w: number; h: number };
type Any = Record<string, unknown>;

const empty = (): BoardFile => board([page('pg_1', [])]);

/** Imports onto `start`, applies the ops and reads the board back through the file parser. */
const imported = (text: string, extra: Partial<ImportOptions> = {}, start: BoardFile = empty()) => {
  const result = importText(text, { board: start, page: 'pg_1', ...extra });
  if (!result.ok) throw new Error(result.message);
  const applied = applyOps(start, result.ops);
  assert.equal(applied.skipped.length, 0, `skipped ${JSON.stringify(applied.skipped.slice(0, 3))}`);
  const read = parseBoard(serializeBoard(applied.board));
  if (!read.ok) throw new Error(read.fatal.message);
  const items = read.board.pages[0]?.items ?? [];
  const added = new Set(result.ids);
  return { result, board: read.board, items: items.filter((item) => added.has(item.id)) as (BoardItem & Any)[] };
};

const refused = (text: string): string => {
  const result = importText(text, { board: empty(), page: 'pg_1' });
  assert.equal(result.ok, false, `should be refused: ${text.slice(0, 60)}`);
  const message = result.ok ? '' : result.message;
  assert.ok(/^[^\n]{10,200}\.$/.test(message), `one plain sentence, got: ${message}`);
  return message;
};

const overlaps = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (a: Box, b: Box): boolean => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
const through = (p: { x: number; y: number }, q: { x: number; y: number }, box: Box): boolean =>
  Math.max(p.x, q.x) > box.x + 1 && Math.min(p.x, q.x) < box.x + box.w - 1 && Math.max(p.y, q.y) > box.y + 1 && Math.min(p.y, q.y) < box.y + box.h - 1;

/** What is wrong with the drawn page: every list should be empty. */
const faults = (file: BoardFile) => {
  const items = file.pages[0]?.items ?? [];
  const scene = buildScene(file, 'pg_1', null, lookFor('light'), { route: createRouter(file.pages[0] as BoardFile['pages'][number]) });
  const drawn = new Map(scene.items.map((item) => [item.id, item]));
  const out = { overlap: [] as string[], outside: [] as string[], clipped: [] as string[], labelOnShape: [] as string[], labelOnLabel: [] as string[], throughShape: [] as string[] };
  const boxed = items.filter((item) => item.type !== 'connector');
  const holds = (outer: string, item: BoardItem): boolean => {
    for (let at = item.in; typeof at === 'string'; at = items.find((each) => each.id === at)?.in) if (at === outer) return true;
    return false;
  };
  for (const [n, a] of boxed.entries()) {
    const one = drawn.get(a.id) as SceneItem;
    if (one.textOverflow) out.clipped.push(a.id);
    for (const b of boxed.slice(n + 1)) {
      if (holds(a.id, b) || holds(b.id, a)) continue;
      if (overlaps(one.box, (drawn.get(b.id) as SceneItem).box)) out.overlap.push(`${a.id}/${b.id}`);
    }
    if (typeof a.in === 'string' && !inside(one.box, (drawn.get(a.in) as SceneItem).box)) out.outside.push(a.id);
  }
  const shapes = boxed.filter((item) => item.type !== 'section').map((item) => ({ id: item.id, box: (drawn.get(item.id) as SceneItem).box }));
  const labels: { id: string; box: Box }[] = [];
  for (const item of items as (BoardItem & Any)[]) {
    if (item.type !== 'connector') continue;
    const node = drawn.get(item.id) as SceneItem;
    const line = node.prims.find((prim) => prim.kind === 'path');
    const points = line?.kind === 'path' ? line.commands.flatMap((c) => (c[0] === 'M' || c[0] === 'L' ? [{ x: c[1], y: c[2] }] : [])) : [];
    const ends = [(item.from as Any).item, (item.to as Any).item];
    for (const shape of shapes) {
      if (!ends.includes(shape.id) && points.some((p, i) => i > 0 && through(points[i - 1] as { x: number; y: number }, p, shape.box))) out.throughShape.push(`${item.id}>${shape.id}`);
    }
    const back = node.prims.find((prim) => prim.kind === 'rect');
    if (back?.kind !== 'rect') continue;
    const box = { x: back.x, y: back.y, w: back.w, h: back.h };
    for (const shape of shapes) if (overlaps(box, shape.box)) out.labelOnShape.push(`${item.id}/${shape.id}`);
    for (const other of labels) if (overlaps(box, other.box)) out.labelOnLabel.push(`${item.id}/${other.id}`);
    labels.push({ id: item.id, box });
  }
  return { ...out, labels: labels.length };
};

const clean = (file: BoardFile, what: string): number => {
  const { labels, ...lists } = faults(file);
  for (const [name, list] of Object.entries(lists)) assert.equal(list.slice(0, 5).join(' '), '', `${what}: ${name}`);
  return labels;
};

// A realistic order integration: decisions with three and four outcomes, nested conditions, merges, retry loops,
// error paths, two links between one pair, and subgraphs two deep.
const FLOW = (direction: string): string => `flowchart ${direction}
  start([Webhook received]) --> auth{Signature valid?}
  auth -->|yes| parse[Parse payload]
  auth -->|no| reject[Reject with 401]
  auth -->|header missing| reject
  parse --> audit[(Audit log)]
  parse --> type{Event type}
  type -->|order created| validate
  type -->|order cancelled| cancelFlow[Cancel order]
  type -->|refund issued| refundFlow[Start refund]
  type -->|unknown| deadletter[(Dead letter queue)]
  subgraph intake [Order intake]
    validate{Payload complete?}
    validate -->|yes| dedupe{Seen before?}
    validate -->|no| enrich[Fetch missing fields]
    enrich -->|retry| validate
    dedupe -->|new| store[(Orders database)]
    dedupe -->|duplicate| skip[Ignore and log]
    dedupe -->|changed| update[Update existing order]
  end
  subgraph payment [Payment]
    capture[Capture payment] --> status{Capture result}
    status -->|succeeded| receipt[Send receipt]
    status -->|declined| notify[Email customer]
    status -->|gateway error| alert[Page the on-call engineer]
    subgraph retries [Retry loop]
      status -->|timeout| wait[Wait with backoff]
      wait --> retry{Tries left?}
    end
    retry -->|yes| capture
    retry -->|no| alert
  end
  store --> fraud{Fraud score}
  update --> fraud
  fraud -->|low| capture
  fraud -->|medium| hold[Hold for review]
  fraud -->|high| alert
  hold -.->|approved| capture
  cancelFlow --> refundCheck{Already paid?}
  refundCheck -->|yes| refundFlow
  refundCheck -->|no| closed((Closed))
  refundFlow --> refundResult{Refund result}
  refundResult -->|ok| closed
  refundResult -->|partial| manual[Manual review]
  refundResult -->|failed| alert
  receipt ==> ship[Create shipment]
  ship --> crm[Sync to CRM]
  notify --> closed
  manual --> closed
  crm --> done([Done])
  closed --> done
  alert --> manual
  skip --> done
  reject --> done
  deadletter --> alert
`;
const LINKS = FLOW('TD').match(/-->|==>|-\.->/g)?.length ?? 0;

describe('a realistic integration flow', () => {
  for (const direction of ['TD', 'LR', 'BT', 'RL']) {
    test(`${direction}: nothing overlaps, every link keeps both ends and its label, and the flow reads ${direction}`, () => {
      const { board: file, items } = imported(FLOW(direction));
      const of = (type: string) => items.filter((item) => item.type === type);
      assert.equal(of('shape').length, 31);
      assert.equal(of('section').length, 3);
      assert.equal(of('connector').length, LINKS);

      const name = new Map(of('shape').map((item) => [item.id, String(item.text)]));
      const links = of('connector').map((item) => {
        const from = name.get(String((item.from as Any).item));
        const to = name.get(String((item.to as Any).item));
        assert.ok(from !== undefined && to !== undefined, `${item.id} lost an end`);
        return `${from} | ${String(item.label ?? '').replace(/\n/g, ' ')} | ${to}`;
      });
      for (const link of [
        'Event type | order created | Payload complete?', 'Event type | order cancelled | Cancel order', 'Event type | refund issued | Start refund', 'Event type | unknown | Dead letter queue',
        'Seen before? | new | Orders database', 'Seen before? | duplicate | Ignore and log', 'Seen before? | changed | Update existing order',
        'Capture result | succeeded | Send receipt', 'Capture result | declined | Email customer', 'Capture result | gateway error | Page the on-call engineer', 'Capture result | timeout | Wait with backoff',
        'Tries left? | yes | Capture payment', 'Tries left? | no | Page the on-call engineer',
        'Signature valid? | no | Reject with 401', 'Signature valid? | header missing | Reject with 401',
      ]) assert.ok(links.includes(link), link);

      assert.equal(clean(file, direction), links.filter((link) => !link.includes('|  |')).length);

      const at = (text: string): Box => of('shape').find((item) => item.text === text) as unknown as Box;
      const [first, last] = [at('Webhook received'), at('Done')];
      const forward = direction === 'TD' ? last.y - first.y : direction === 'BT' ? first.y - last.y : direction === 'LR' ? last.x - first.x : first.x - last.x;
      assert.ok(forward > 1_000, `${direction} runs the right way: ${forward}`);
    });
  }

  test('the same text gives the same ops, and they are all adds', () => {
    const a = importText(FLOW('TD'), { board: empty(), page: 'pg_1' });
    const b = importText(FLOW('TD'), { board: empty(), page: 'pg_1' });
    assert.ok(a.ok && b.ok && JSON.stringify(a.ops) === JSON.stringify(b.ops));
    assert.ok(a.ok && a.ops.every((op) => op.op === 'add'));
  });
});

describe('flowchart syntax', () => {
  test('shapes, link styles and labels in both forms', () => {
    const { items, board: file } = imported(`%% a comment
graph LR; a[Box] --> b(Soft); b --- c([Stadium])
  c -.-> d{Choice}
  d ==> e[(Store)]
  e -- plain words --> f((Round))
  f -. dotted words .-> g>Flag]
  g == thick words ==> a
  a ---|no head| b
  b -->|"a | pipe (and) [brackets]"| c
  c --> h["Say #quot;hi#quot; #35;1"] & i & j
  h & i ---> j
`);
    const shapes = Object.fromEntries(items.filter((item) => item.type === 'shape').map((item) => [item.id, `${String(item.shape)}:${String(item.text)}`]));
    assert.equal(shapes.a, 'rect:Box');
    assert.equal(shapes.b, 'rounded:Soft');
    assert.equal(shapes.c, 'pill:Stadium');
    assert.equal(shapes.d, 'diamond:Choice');
    assert.equal(shapes.e, 'cylinder:Store');
    assert.equal(shapes.f, 'ellipse:Round');
    assert.equal(shapes.g, 'chevron:Flag');
    assert.equal(shapes.h, 'rect:Say "hi" #1');
    assert.equal(shapes.i, 'rect:i');
    const links = items.filter((item) => item.type === 'connector').map((item) => {
      const line = item.line as Any | undefined;
      const heads = item.heads as Any | undefined;
      return `${String((item.from as Any).item)}>${String((item.to as Any).item)} ${String(line?.style ?? line?.weight ?? 'solid')} ${String(heads?.end ?? 'arrow')} ${String(item.label ?? '').replace(/\n/g, ' ')}`.trim();
    });
    assert.equal(
      links.join('; '),
      'a>b solid arrow; b>c solid none; c>d dashed arrow; d>e 4 arrow; e>f solid arrow plain words; f>g dashed arrow dotted words; g>a 4 arrow thick words; a>b solid none no head; b>c solid arrow a | pipe (and) [brackets]; c>h solid arrow; c>i solid arrow; c>j solid arrow; h>j solid arrow; i>j solid arrow',
    );
    clean(file, 'syntax');
  });

  test('<br> in any case and \\n are new lines; no other tag is read, and the cap counts the result', () => {
    const { items } = imported('flowchart TD\n a["One<br>two<br/>three <br /> four"] -->|yes<br/>please| b\n subgraph g [Big<br>group]\n b\n end');
    assert.equal(items.find((item) => item.id === 'a')?.text, 'One\ntwo\nthree\nfour');
    assert.equal(items.find((item) => item.type === 'connector')?.label, 'yes\nplease');
    assert.equal(items.find((item) => item.type === 'section')?.title, 'Big group');
    const map = imported('mindmap\n  Launch<br/>plan\n    id[Press<br />release]').items[0]?.root as { text: string; children: { text: string }[] };
    assert.equal(`${map.text}|${map.children[0]?.text}`, 'Launch\nplan|Press\nrelease');
    for (const tag of ['<br class=x>', '</br>', '<b>bold</b>', '<IMG src=x>', '<DIV>', '<br><img src=x>', '<script>alert(1)</script>', '<!-- x']) assert.ok(/HTML/.test(refused(`flowchart TD\n a["x${tag}y"]`)), tag);
    assert.equal(imported('flowchart TD\n a["One\\ntwo<BR>three<Br/>four<br >five"] -->|go\\nnow| b').items.map((item) => item.text ?? item.label).join('|'), 'One\ntwo\nthree\nfour\nfive|b|go\nnow');
    // Words with an angle bracket are words.
    for (const words of ['a<b', 'a < b and c > d', 'List<String>', 'Map<K, List<Object>>', 'x<brx>y', '<order id>', '1<2', '<']) assert.equal(imported(`flowchart TD\n a["${words}"]`).items[0]?.text, words);
    // 249 letters, a new line, 250 letters: 500 characters, exactly the cap.
    assert.equal((imported(`flowchart TD\n a["${'x'.repeat(249)}<br/>${'y'.repeat(250)}"]`).items[0]?.text as string).length, 500);
    assert.ok(/longer than 500/.test(refused(`flowchart TD\n a["${'x'.repeat(250)}<br/>${'y'.repeat(250)}"]`)));
  });

  test('subgraphs nest as sections, a link may end on a subgraph, and a node may be named like a keyword', () => {
    const { items, board: file } = imported(`flowchart TB
  style --> one
  subgraph one [First group]
    direction LR
    x --> y
    subgraph two
      z --> x
    end
  end
  subgraph "Third one"
    w
  end
  one --> w
`);
    const by = new Map(items.map((item) => [item.id, item]));
    assert.equal(by.get('one')?.type, 'section');
    assert.equal(by.get('two')?.in, 'one');
    // x is mentioned in the outer group first and the inner one after: the inner one holds it.
    assert.equal(by.get('x')?.in, 'two');
    assert.equal(by.get('y')?.in, 'one');
    assert.equal(by.get('style')?.type, 'shape');
    assert.ok(items.some((item) => item.type === 'section' && item.title === 'Third one'));
    assert.ok(items.some((item) => item.type === 'connector' && (item.from as Any).item === 'one' && (item.to as Any).item === 'w'));
    clean(file, 'subgraphs');
  });

  test('a shape linked to itself keeps room for its loop and label', () => {
    const { board: file } = imported('flowchart TD\n a[Poll] -->|not ready, try again later| a\n a --> b\n c --> b\n a --> c');
    assert.equal(clean(file, 'self loop'), 1);
  });

  test('styles, classes and clicks are left out with one note, and nothing in them is kept', () => {
    const plain = imported('flowchart TD\n a[Box] --> b\n b --> c\n subgraph g [Group]\n c\n end');
    const styled = imported(`flowchart TD
  classDef hot fill:#f00,stroke:evil; classDef cold fill:url(javascript:evil)
  a[Box]:::hot --> b:::cold
  b-->c
  class a,b hot
  style a fill:#f00;linkStyle 0 stroke:evil
  click a "javascript:evil;evil()" "evil; tip"
  click b call evil()
  subgraph g [Group]:::hot
    c:::hot
  end
`);
    assert.equal(JSON.stringify(styled.result.ops), JSON.stringify(plain.result.ops));
    assert.equal(JSON.stringify(plain.result.notes), '[]');
    assert.equal(styled.result.notes.join('\n'), 'Left out 2 "classDef" lines, 4 ":::" class names, 1 "class" line, 1 "style" line, 1 "linkStyle" line and 2 "click" lines: styles, classes and clicks aren\'t imported.');
    const map = imported('mindmap\n root\n  a\n  :::urgent large\n  b');
    assert.equal(map.result.notes.join(), 'Left out 1 ":::" class name: styles, classes and clicks aren\'t imported.');
    assert.equal((map.items[0]?.root as { children: unknown[] }).children.length, 2);
    // Still names for shapes, when they are used as one.
    assert.equal(imported('flowchart TD\n click[Click me] --> style').items.filter((item) => item.type === 'shape').length, 2);
  });

  test('a fenced block imports the same', () => {
    assert.ok(imported('```mermaid\nflowchart TD\n  a --> b\n```').items.length === 3);
  });

  test('random flows with subgraphs never overlap', () => {
    for (let seed = 1; seed <= 25; seed += 1) {
      const random = rng(seed);
      const count = int(random, 3, 18);
      const lines = [`flowchart ${['TD', 'LR', 'BT', 'RL'][seed % 4]}`];
      const node = (): string => {
        const n = int(random, 0, count - 1);
        return ['%[Step %]', '%{Is % ok?}', '%([End %])', '%[(Data %)]', '%((%))'][n % 5]?.replace(/%/g, String(n)).replace(/^/, 'n') ?? `n${n}`;
      };
      for (let g = 0; g < int(random, 0, 2); g += 1) {
        lines.push(`subgraph g${g} [Group number ${g}]`, `  ${node()} --> ${node()}`, `  subgraph h${g}`, `    ${node()}`, '  end', 'end');
      }
      for (let e = 0; e < int(random, 1, count * 2); e += 1) lines.push(`  ${node()} -->${random() < 0.5 ? `|case ${e}|` : ''} ${node()}`);
      const { board: file } = imported(lines.join('\n'));
      const { overlap, outside, clipped } = faults(file);
      assert.equal([...overlap, ...outside, ...clipped].slice(0, 5).join(' '), '', `seed ${seed}`);
    }
  });
});

describe('placing on a board that has content', () => {
  test('new items go below what is there and take free ids', () => {
    const start = board([page('pg_1', [{ id: 'a', type: 'sticky', x: 100, y: 50, w: 200, h: 200 }, { id: 'e1', type: 'sticky', x: 400, y: 50, w: 200, h: 400 }])]);
    const { items, board: file } = imported('flowchart TD\n a --> b', {}, start);
    assert.equal(items.map((item) => item.id).join(' '), 'a_2 b e1_2');
    for (const item of items) if (item.type === 'shape') assert.ok((item.y as number) >= 450 + 200 && (item.x as number) >= 100);
    assert.equal(file.pages[0]?.items.length, 5);
  });

  test('content at the edge of the board leaves no room, for every kind', () => {
    const start = board([page('pg_1', [{ id: 'far', type: 'sticky', x: 0, y: 999_700, w: 200, h: 200 }])]);
    for (const [text, outlineAs] of [['flowchart TD\n a-->b', 'mindmap'], ['mindmap\n r\n  a', 'mindmap'], ['- a', 'mindmap'], ['- a', 'stickies']] as const) {
      const result = importText(text, { board: start, page: 'pg_1', outlineAs });
      assert.ok(!result.ok && /no room left|doesn't fit/.test(result.message), `${outlineAs} ${text}`);
    }
  });

  test('a missing page and a full board are refused', () => {
    const missing = importText('flowchart TD\n a-->b', { board: empty(), page: 'nope' });
    assert.ok(!missing.ok && missing.message === "That board page isn't there.");
    const full = board([page('pg_1', Array.from({ length: 2_999 }, (_, n) => ({ id: `s${n}`, type: 'sticky', x: 0, y: 0 })))]);
    const result = importText('flowchart TD\n a-->b', { board: full, page: 'pg_1' });
    assert.ok(!result.ok && /room for 1 more items and this needs 3\.$/.test(result.message), result.ok ? 'ok' : result.message);
  });
});

describe('mind maps and outlines', () => {
  test('a Mermaid mind map becomes one mind map item with its tree and shapes', () => {
    const { items, result } = imported('mindmap\n  root((Launch plan))\n    Marketing\n      id[Press release]\n      (Social posts)\n    Costs (monthly)\n    Risks))Big risk((\n');
    assert.ok(result.ok && result.kind === 'mindmap');
    assert.equal(items.length, 1);
    const root = items[0]?.root as { text: string; shape?: string; children: { text: string; shape?: string; children?: { text: string; shape?: string }[] }[] };
    assert.equal(root.text, 'Launch plan');
    assert.equal(root.shape, 'pill');
    assert.equal(root.children.map((child) => child.text).join('|'), 'Marketing|Costs (monthly)|Big risk');
    assert.equal(root.children[0]?.children?.map((child) => `${child.text}:${child.shape}`).join('|'), 'Press release:rounded|Social posts:rounded');
  });

  const OUTLINE = '# Release\n\n## Build\n- Tag the version\n  - Run the checks\n- Publish\n  with the notes\n\n---\n\n## Tell people\n1. Post in chat\n2) Email **customers**\n';

  test('an outline becomes a mind map that follows headings and bullets', () => {
    const { items, result } = imported(OUTLINE);
    assert.ok(result.ok && result.kind === 'outline');
    type Node = { text: string; children?: Node[] };
    const lines = (node: Node, depth: number): string[] => [`${'.'.repeat(depth)}${node.text.replace(/\n/g, '/')}`, ...(node.children ?? []).flatMap((child) => lines(child, depth + 1))];
    assert.equal(lines(items[0]?.root as Node, 0).join(' '), 'Release .Build ..Tag the version ...Run the checks ..Publish/with the notes .Tell people ..Post in chat ..Email **customers**');
  });

  test('a heading over the title cap is also the first sticky, in full, and counts towards the cap', () => {
    const heading = 'word '.repeat(60).trim();
    const { result, items } = imported(`# ${heading}\n- one`, { outlineAs: 'stickies' });
    const [section, first] = items;
    assert.equal(section?.title, heading.slice(0, 200));
    assert.equal(first?.text, heading);
    assert.equal(first?.in, section?.id);
    assert.deepEqual(result.notes, []);
    // Section, full heading and 498 lines are the 500 allowed; one more line is refused.
    const full = (n: number): string => `# ${heading}\n${'- x\n'.repeat(n)}`;
    assert.equal(imported(full(498), { outlineAs: 'stickies' }).items.length, 500);
    const over = importText(full(499), { board: empty(), page: 'pg_1', outlineAs: 'stickies' });
    assert.ok(!over.ok && /too long for stickies/.test(over.message));
  });

  test('text over what a sticky holds is cut with a note, in a heading too', () => {
    const long = 'x'.repeat(10_001);
    for (const text of [`# ${long}\n- one`, `- ${long}\n- two`]) {
      const { result } = imported(`${text}\n\n\`\`\`\ncode\n\`\`\``, { outlineAs: 'stickies' });
      assert.deepEqual(result.notes, ['Code blocks were left out.', 'Some text was longer than 10,000 characters and was cut.']);
    }
    assert.deepEqual(imported(`- ${'x'.repeat(10_000)}`, { outlineAs: 'stickies' }).result.notes, []);
  });

  test('an outline becomes stickies in a section per heading, none overlapping', () => {
    const long = 'a sentence that goes on and on '.repeat(12);
    const { items, board: file } = imported(`${OUTLINE}- ${long}\n- x\n- y\n- z\n`, { outlineAs: 'stickies' });
    assert.equal(items.filter((item) => item.type === 'section').length, 3);
    assert.equal(items.filter((item) => item.type === 'sticky').length, 9);
    clean(file, 'stickies');
  });

  test('importKind names what a paste holds', () => {
    assert.equal(importKind('graph TD\n a-->b'), 'flowchart');
    assert.equal(importKind('mindmap\n x'), 'mindmap');
    assert.equal(importKind('- one\n- two'), 'outline');
    assert.equal(importKind('just a sentence'), null);
    assert.equal(importKind('sequenceDiagram\n- a'), null);
  });
});

describe('refusals', () => {
  test('other diagrams and plain prose', () => {
    for (const text of ['sequenceDiagram\n A->>B: hi', 'classDiagram\n class A', 'erDiagram\n A ||--o{ B : has', 'gantt\n title x', 'stateDiagram-v2\n [*] --> A']) assert.equal(refused(text), MERMAID_ONLY);
    for (const text of ['Just some prose about a plan.', '', '{"nodes": []}', '<ul><li>x</li></ul>']) assert.equal(refused(text), IMPORT_ONLY);
  });

  test('syntax the board has no equivalent for names its line', () => {
    const cases: [string, RegExp][] = [
      ['callback x', /"callback"/], ['accTitle x', /"accTitle"/], ['a::: --> b', /class name/], ['%%{init: {"theme":"dark"}}%%', /settings/], ['a[line one<hr/>two] --> b', /HTML/], ['a -->|<img src=x onerror=alert(1)>| b', /HTML/],
      ['a <--> b', /two arrow heads/], ['a ~~~ b', /invisible/], ['a --o b', /arrow heads/], ['a x--x b', /arrow heads/], ['a{{Hex}}', /shape/], ['a[/Lean/]', /shape/], ['a@{ shape: rect }', /shape/],
      ['a[open --> b', /not closed/], ['a -- never ends', /not finished/], ['a -->|open b', /\|/], ['a --> ', /couldn't read/], ['end', /without a "subgraph"/], ['direction UP', /direction/],
    ];
    for (const [line, reason] of cases) {
      const message = refused(`flowchart TD\n  ${line}`);
      assert.ok(reason.test(message), `${line}: ${message}`);
      assert.ok(message.startsWith('Line 2: '), message);
    }
    assert.ok(/missing its "end"/.test(refused('flowchart TD\n subgraph a\n  x')));
    assert.ok(/direction/.test(refused('flowchart XY\n a-->b')));
    assert.ok(/no shapes/.test(refused('flowchart TD')));
    assert.ok(/settings block/.test(refused('---\ntitle: Orders\n---\nflowchart TD\n a-->b')));
    assert.ok(/icons/.test(refused('mindmap\n root\n  ::icon(fa fa-book)')));
    assert.ok(/one central topic/.test(refused('mindmap\n one\n two')));
  });

  test('caps', () => {
    const lines = (n: number, line: (i: number) => string): string => Array.from({ length: n }, (_, i) => line(i)).join('\n');
    assert.ok(/too long/.test(refused(`flowchart TD\n${'%'.repeat(100_001)}`)));
    assert.ok(/most shapes.*500/.test(refused(`flowchart TD\n${lines(501, (i) => `n${i}`)}`)));
    const many = lines(40, (i) => `n${i}`).split('\n').join(' & ');
    assert.ok(/most links.*1000/.test(refused(`flowchart TD\n${many} --> ${many}`)));
    assert.ok(/at most 3 inside/.test(refused('flowchart TD\nsubgraph a\nsubgraph b\nsubgraph c\nsubgraph d\nx\nend\nend\nend\nend')));
    assert.ok(/most subgraphs/.test(refused(`flowchart TD\n${lines(201, (i) => `subgraph g${i}\nend`)}`)));
    assert.ok(/longer than 500/.test(refused(`flowchart TD\n a["${'x'.repeat(501)}"]`)));
    assert.ok(/longer than 200/.test(refused(`flowchart TD\n a -->|${'x'.repeat(201)}| b`)));
    assert.ok(/name is too long/.test(refused(`flowchart TD\n ${'x'.repeat(201)} --> b`)));
    assert.ok(/32 levels/.test(refused(`mindmap\n${lines(33, (i) => `${' '.repeat(i + 1)}t`)}`)));
    assert.ok(/500 topics/.test(refused(`mindmap\n r\n${lines(500, () => '  t')}`)));
    assert.ok(/too long for stickies/.test((() => {
      const result = importText(lines(501, () => '- x'), { board: empty(), page: 'pg_1', outlineAs: 'stickies' });
      return result.ok ? '' : result.message;
    })()));
  });
});

test('about 100,000 hostile characters answer fast, and nothing is kept as markup', () => {
  const fill = (unit: string, head = 'flowchart TD\n'): string => head + unit.repeat(Math.floor((99_000 - head.length) / unit.length));
  const inputs = [
    fill('['), fill('a-->'), fill('a -- '), fill('-.'), fill('=='), fill('a & '), fill('; '), fill('#35'), fill('%%\n'), fill(' '), `flowchart TD\n a[${' '.repeat(99_000)}x]`,
    `flowchart TD\n a["${'<'.repeat(99_000)}"]`, fill('a["', 'flowchart TD\n '), fill('  x\n', 'mindmap\n'), fill('a:::b', 'flowchart TD\n '), fill('a:::b', 'flowchart TD\n subgraph '), fill('click "', 'flowchart TD\n click '), fill('style x;'), fill('<b ', 'flowchart TD\n a['), `flowchart TD\n a[<b ${' '.repeat(99_000)}]`, `flowchart TD\n a[${'<br '.repeat(24_000)}]`, fill('(', 'mindmap\n a'),
    fill(' ', '- a'), `- a${' '.repeat(99_000)}b`, `# t${' #'.repeat(49_000)}`, `#${' '.repeat(99_000)}x`, fill('- x\n', ''), fill('#', '- a\n'), fill('`', '- a\n'), fill('\t', '- a\n'),
    Array.from({ length: 440 }, (_, n) => `${' '.repeat(n)}- x`).join('\n'),
    // The largest diagram that imports: 500 shapes and 1,000 labelled links.
    `flowchart TD\n${Array.from({ length: 1_000 }, (_, n) => `n${n % 500} -->|c${n}| n${(n * 7 + 1) % 500}`).join('\n')}`,
  ];
  for (const [n, input] of inputs.entries()) {
    for (const outlineAs of ['mindmap', 'stickies'] as const) {
      const from = performance.now();
      const result = importText(input, { board: empty(), page: 'pg_1', outlineAs });
      const took = performance.now() - from;
      assert.ok(took < 2_000, `input ${n}: ${Math.round(took)} ms`);
      assert.ok(result.ok || result.message.length < 250, `input ${n}`);
    }
  }
});
