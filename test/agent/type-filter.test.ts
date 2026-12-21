// The line filter for the agent's guidance (phase-4-agent-playbook.md B.4, B.5): lines about a type
// this build does not ship are dropped, a kept line loses its marker, a marked recipe heading drops
// the whole recipe, and a marker outside the closed list fails the build with one sentence.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { ARTIFACT_TYPES } from '../../src/shared/artifact-types.ts';
import { filterTypeLines, shippedTypesOf, type ShippedTypes } from '../../src/shared/agent/type-filter.ts';

const NONE: ShippedTypes = { whiteboard: false, data: false, dataWeb: false, dataAgent: false };
const ALL: ShippedTypes = { whiteboard: true, data: true, dataWeb: true, dataAgent: true };
const WEB_ONLY: ShippedTypes = { ...ALL, dataAgent: false };
const WHERE = 'rules/CHOOSER.md';

const lines = (...parts: string[]): string => `${parts.join('\n')}\n`;

describe('filterTypeLines: single lines', () => {
  const text = lines('plain', '[whiteboard] board', '[!whiteboard] no board', '[data] data', '[!data] no data', 'end');

  test('everything shipped: [x] lines stay without their marker, [!x] lines go', () => {
    assert.equal(filterTypeLines(text, ALL, WHERE), lines('plain', 'board', 'data', 'end'));
  });

  test('nothing shipped: [!x] lines stay without their marker, [x] lines go', () => {
    assert.equal(filterTypeLines(text, NONE, WHERE), lines('plain', 'no board', 'no data', 'end'));
  });

  test('each type on its own', () => {
    assert.equal(filterTypeLines(text, { ...NONE, whiteboard: true }, WHERE), lines('plain', 'board', 'no data', 'end'));
    assert.equal(filterTypeLines(text, { ...NONE, data: true }, WHERE), lines('plain', 'no board', 'data', 'end'));
  });

  test('"[!data]" is not "[data]": it is kept exactly when data does not ship', () => {
    assert.equal(filterTypeLines('[!data] a', NONE, WHERE), 'a');
    assert.equal(filterTypeLines('[!data] a', ALL, WHERE), '');
    assert.equal(filterTypeLines('[data] a', NONE, WHERE), '');
    assert.equal(filterTypeLines('[data] a', ALL, WHERE), 'a');
  });

  test('the space after a marker is optional and only one is removed', () => {
    assert.equal(filterTypeLines('[whiteboard]- item', ALL, WHERE), '- item');
    assert.equal(filterTypeLines('[whiteboard] - item', ALL, WHERE), '- item');
    assert.equal(filterTypeLines('[whiteboard]   indented', ALL, WHERE), '  indented');
  });

  test('a marker only counts at the start of a line', () => {
    assert.equal(filterTypeLines('see [whiteboard] here', NONE, WHERE), 'see [whiteboard] here');
    assert.equal(filterTypeLines('  [whiteboard] x', NONE, WHERE), '  [whiteboard] x');
  });

  test('text with no marker comes back unchanged, line endings made LF', () => {
    const plain = '# Title\n\nSome text.\n\n- a\n- b\n';
    assert.equal(filterTypeLines(plain, NONE, WHERE), plain);
    assert.equal(filterTypeLines(plain.replace(/\n/g, '\r\n'), ALL, WHERE), plain);
    assert.equal(filterTypeLines('no final newline', NONE, WHERE), 'no final newline');
  });

  test('a dropped line leaves no doubled blank line behind', () => {
    assert.equal(filterTypeLines(lines('a', '', '[whiteboard] gone', '', 'b'), NONE, WHERE), lines('a', '', 'b'));
    assert.equal(filterTypeLines(lines('a', '', '[whiteboard] kept', '', 'b'), ALL, WHERE), lines('a', '', 'kept', '', 'b'));
  });
});

describe('filterTypeLines: data source markers follow the shipped source kinds', () => {
  const text = lines('[data] data', '[data-web] web', '[data-agent] agent');

  test('both kinds shipped: both lines stay', () => {
    assert.equal(filterTypeLines(text, ALL, WHERE), lines('data', 'web', 'agent'));
  });

  test('web only: the agent line is gone', () => {
    assert.equal(filterTypeLines(text, WEB_ONLY, WHERE), lines('data', 'web'));
  });

  test('agent only: the web line is gone', () => {
    assert.equal(filterTypeLines(text, { ...ALL, dataWeb: false }, WHERE), lines('data', 'agent'));
  });

  test('neither kind: both lines are gone and the data line stays', () => {
    assert.equal(filterTypeLines(text, { ...ALL, dataWeb: false, dataAgent: false }, WHERE), lines('data'));
  });

  test('data not shipped: the source lines go with it', () => {
    assert.equal(filterTypeLines(text, NONE, WHERE).trim(), '');
  });

  test('shippedTypesOf: a source kind counts only with data shipped, and none counts until the constant exists', () => {
    // A build from before Phase 4 PR 3: neither the whiteboard nor data shipped.
    const before = ARTIFACT_TYPES.map((spec) => (spec.id === 'whiteboard' || spec.id === 'data' ? { ...spec, shipped: false } : spec));
    const flipped = (id: string) => before.map((spec) => (spec.id === id ? { ...spec, shipped: true } : spec));
    // This build: data pages ship with file, saved and calc sources; web and agent sources are Phase 5.
    assert.deepEqual(shippedTypesOf(), { whiteboard: true, data: true, dataWeb: false, dataAgent: false }, 'this build');
    assert.deepEqual(shippedTypesOf(before), { whiteboard: false, data: false, dataWeb: false, dataAgent: false });
    assert.deepEqual(shippedTypesOf(flipped('data')), { whiteboard: false, data: true, dataWeb: false, dataAgent: false });
    assert.deepEqual(shippedTypesOf(flipped('data'), ['web']), { whiteboard: false, data: true, dataWeb: true, dataAgent: false });
    assert.deepEqual(shippedTypesOf(before, ['web', 'agent']), { whiteboard: false, data: false, dataWeb: false, dataAgent: false });
    assert.equal(shippedTypesOf(flipped('whiteboard')).whiteboard, true);
  });
});

describe('filterTypeLines: a marked heading drops the whole recipe', () => {
  const recipes = lines(
    '# Recipes',
    '',
    '**R1 Landing page**',
    'Uses: page',
    '',
    '[whiteboard]**R16 Mind map**',
    'They say: "a mind map".',
    '```',
    '# not a heading, a comment in a code block',
    '```',
    'Uses: whiteboard',
    '',
    '[!whiteboard]**R16 Mind map**',
    'Until then: a page.',
    'Uses: page',
    '',
    '**R17 Brainstorm**',
    'Uses: whiteboard',
    '',
    '## Another section',
    'tail',
  );

  test('without the whiteboard: its recipe is gone to the next recipe, the "until" recipe stays', () => {
    assert.equal(
      filterTypeLines(recipes, NONE, 'rules/reference/recipes-plan.md'),
      lines('# Recipes', '', '**R1 Landing page**', 'Uses: page', '', '**R16 Mind map**', 'Until then: a page.', 'Uses: page', '', '**R17 Brainstorm**', 'Uses: whiteboard', '', '## Another section', 'tail'),
    );
  });

  test('with the whiteboard: its recipe stays, the "until" recipe is gone to the next recipe', () => {
    assert.equal(
      filterTypeLines(recipes, ALL, 'rules/reference/recipes-plan.md'),
      lines(
        '# Recipes',
        '',
        '**R1 Landing page**',
        'Uses: page',
        '',
        '**R16 Mind map**',
        'They say: "a mind map".',
        '```',
        '# not a heading, a comment in a code block',
        '```',
        'Uses: whiteboard',
        '',
        '**R17 Brainstorm**',
        'Uses: whiteboard',
        '',
        '## Another section',
        'tail',
      ),
    );
  });

  test('a marked "#" heading drops its section up to the next heading; a "#" inside a code block does not end the drop', () => {
    const section = lines('## Keep', 'a', '', '[data]## Data', 'x', '```', '# comment', '```', 'y', '', '## After', 'b');
    assert.equal(filterTypeLines(section, NONE, WHERE), lines('## Keep', 'a', '', '## After', 'b'));
    assert.equal(filterTypeLines(section, ALL, WHERE), lines('## Keep', 'a', '', '## Data', 'x', '```', '# comment', '```', 'y', '', '## After', 'b'));
  });

  test('the drop ends at a marked heading too, and that heading is judged on its own', () => {
    const text = lines('[whiteboard]**R1 A**', 'a', '[data]**R2 B**', 'b', '**R3 C**', 'c');
    assert.equal(filterTypeLines(text, { ...NONE, data: true }, WHERE), lines('**R2 B**', 'b', '**R3 C**', 'c'));
  });

  test('a recipe dropped at the end of the text ends the text cleanly', () => {
    assert.equal(filterTypeLines(lines('**R1 A**', 'a', '', '[data]**R2 B**', 'b'), NONE, WHERE), lines('**R1 A**', 'a'));
  });
});

describe('filterTypeLines: what is not a marker, and what fails', () => {
  test('a markdown link or a reference definition at the start of a line is text', () => {
    const text = lines('[a link](https://example.com) at the start', '[ref]: https://example.com', '[Capitalised] words', '[1] note');
    assert.equal(filterTypeLines(text, NONE, WHERE), text);
  });

  test('a marker inside a fenced code block is code, not a marker', () => {
    const text = lines('```', '[whiteboard] stays as written', '[nonsense] too', '```');
    assert.equal(filterTypeLines(text, NONE, WHERE), text);
  });

  test('an unknown marker throws one sentence naming the file and the line', () => {
    assert.throws(() => filterTypeLines(lines('ok', '[motion] x'), ALL, WHERE), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(
        error.message,
        'rules/CHOOSER.md line 2: "[motion]" is not a marker Design Chamber knows. Use [whiteboard], [data], [!whiteboard], [!data], [data-web] or [data-agent] at the start of a line.',
      );
      assert.ok(!error.message.includes('\n') && !error.message.includes('—'));
      return true;
    });
  });

  test('"[!data-web]" and "[!data-agent]" have no form: they fail; so does a misspelling inside a dropped recipe', () => {
    assert.throws(() => filterTypeLines('[!data-web] x', ALL, WHERE), /"\[!data-web\]" is not a marker/);
    assert.throws(() => filterTypeLines('[!data-agent] x', NONE, WHERE), /"\[!data-agent\]" is not a marker/);
    assert.throws(() => filterTypeLines(lines('[whiteboard]**R1 A**', 'a', '[whiteboad] typo', 'b'), NONE, WHERE), /line 3: "\[whiteboad\]" is not a marker/);
  });
});
