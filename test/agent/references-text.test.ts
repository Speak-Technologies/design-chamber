// What the agent reads about a design's references (documentation/specs/phase-3-technical.md AD-15,
// §12, B17-3): the block on the next message, the list in a mention, the continue chip and `dc read`,
// and the RULES.md lines. Paths are design-relative; notes are quoted data, one line, clipped.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { buildChipText } from '../../src/shared/agent/chip.ts';
import { buildReferencesBlock, REFERENCE_LIST_FILES_MAX, REFERENCES_BLOCK_HEADER, referenceListLines, type ReferencesBlockEntry } from '../../src/shared/agent/references-block.ts';
import { buildRulesDoc } from '../../src/shared/agent/rules-doc.ts';
import { REFERENCES_BLOCK_MAX } from '../../src/shared/limits.ts';
import { blockLadder, budgetFor, withBlocks, type Blocks } from '../../src/service/routes/chat.ts';
import { baseContext } from './helpers.ts';

const entry = (seq: number, change: ReferencesBlockEntry['change'], name: string, note = ''): ReferencesBlockEntry => ({ seq, change, name, note });

describe('the references block', () => {
  test('lists each change with a design-relative path and its quoted note', () => {
    const block = buildReferencesBlock([entry(3, 'added', 'logo.png', 'use the "mark"\nonly'), entry(5, 'removed', 'old.pdf'), entry(6, 'note', 'brief.md', 'pages 2-4'), entry(7, 'note', 'x.txt')]);
    assert.ok(block);
    assert.equal(
      block.text,
      [
        REFERENCES_BLOCK_HEADER,
        `- Added references/logo.png, note: "use the 'mark' only"`,
        '- Removed references/old.pdf',
        '- New note on references/brief.md: "pages 2-4"',
        '- Cleared the note on references/x.txt',
      ].join('\n'),
    );
    assert.deepEqual({ upTo: block.upTo, count: block.count, compact: block.compact }, { upTo: 7, count: 4, compact: false });
    assert.equal(buildReferencesBlock([]), null);
  });

  test('never over its cap: older lines fold, then the compact line, then nothing', () => {
    const many = Array.from({ length: 100 }, (_, i) => entry(i + 1, 'added', `file-${i}.png`, 'n'.repeat(300)));
    const block = buildReferencesBlock(many);
    assert.ok(block);
    assert.ok(block.text.length <= REFERENCES_BLOCK_MAX, `${block.text.length}`);
    assert.match(block.text, /- and \d+ earlier changes to references\/$/);
    assert.ok(block.text.includes('references/file-99.png'), 'the newest change is kept');
    assert.equal(block.upTo, 100, 'the whole ledger is covered');
    const compact = buildReferencesBlock(many, { compact: true });
    assert.ok(compact?.compact);
    assert.match(compact?.text ?? '', /^I changed the references in references\/ since my last message \(added file-0\.png, .* and 94 more\)/);
    assert.equal(buildReferencesBlock(many, { maxChars: 20 }), null);
  });
});

describe('fitting the blocks into one message', () => {
  const hand = { text: 'H'.repeat(100), upTo: 1, count: 1, compact: false } as unknown as NonNullable<Blocks['hand']>;
  const handCompact = { text: 'h', upTo: 1, count: 1, compact: true } as unknown as NonNullable<Blocks['hand']>;
  const refs = buildReferencesBlock([entry(1, 'added', 'a.png')]);
  const refsCompact = buildReferencesBlock([entry(1, 'added', 'a.png')], { compact: true });

  test('hand edits first, then references, then the message', () => {
    assert.equal(withBlocks({ hand, refs }, 'msg'), `${hand.text}\n\n${refs?.text ?? ''}\n\nmsg`);
    assert.equal(budgetFor({ hand: null, refs: null }) - budgetFor({ hand, refs }), hand.text.length + (refs?.text.length ?? 0) + 4);
  });

  test('the references go compact, then go, before anything of the message; only an ask drops the hand edits', () => {
    const steps = blockLadder({ hand, refs }, { hand: handCompact, refs: refsCompact }, false);
    assert.deepEqual(
      steps.map((step) => [step.hand === hand ? 'H' : step.hand === handCompact ? 'h' : '-', step.refs === refs ? 'R' : step.refs === refsCompact ? 'r' : '-']),
      [['H', 'R'], ['h', 'R'], ['h', 'r'], ['h', '-']],
    );
    assert.deepEqual(blockLadder({ hand, refs }, { hand: handCompact, refs: refsCompact }, true).at(-1), { hand: null, refs: null });
    assert.equal(blockLadder({ hand: null, refs: null }, { hand: null, refs: null }, false).length, 1);
  });
});

describe('the reference list (mention, continue chip, dc read)', () => {
  test('names, notes and capture addresses; and N more past the cap; nothing when there are none', () => {
    const files = Array.from({ length: 20 }, (_, i) => ({ name: `r${i}.png`, note: i === 0 ? 'the teal "one"' : '', source: i === 1 ? 'https://example.com/a' : null }));
    const lines = referenceListLines(files, 20);
    assert.equal(lines.length, 1 + REFERENCE_LIST_FILES_MAX + 2);
    assert.equal(lines[1], `- references/r0.png, note: "the teal 'one'"`);
    assert.equal(lines[2], '- references/r1.png, captured from https://example.com/a');
    assert.equal(lines.at(-2), `- and ${20 - REFERENCE_LIST_FILES_MAX} more in references/`);
    assert.equal(lines.at(-1), 'Read them before your next change.');
    assert.deepEqual(referenceListLines([], 0), []);
  });

  test('the continue chip carries them; a new design chip does not', () => {
    const context = baseContext({ pending: false, references: { count: 1, files: [{ name: 'logo.png', note: 'mark' }] } });
    assert.ok(buildChipText(context, 'continue').includes('- references/logo.png, note: "mark"'));
    assert.ok(!buildChipText(context, 'new').includes('references/logo.png'));
  });
});

describe('RULES.md', () => {
  const docs = { designRules: '(design rules)', questions: '(questions)' };
  test('says how many references only when there are some, and always where interactions go', () => {
    const none = buildRulesDoc(baseContext(), docs);
    assert.ok(!none.includes('references in references/'));
    assert.ok(none.includes('describe it in INTERACTIONS.md at the design\'s root, one line per interaction.'));
    const one = buildRulesDoc(baseContext({ references: { count: 1, files: [] } }), docs);
    assert.ok(one.includes('This design has 1 reference in references/; read them before your next change.'));
    const three = buildRulesDoc(baseContext({ references: { count: 3, files: [] } }), docs);
    assert.ok(three.includes('This design has 3 references in references/; read them before your next change.'));
  });
});
