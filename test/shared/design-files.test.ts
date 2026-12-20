// File classes inside a design folder (Phase 3 technical design AD-8, §17 row 1): what is the
// design's own content, what is references, what is the handoff bundle, what is the service's.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { designFileClass, INCOMING_DIR, isAtomicTempName, isDesignFile, touchesDesign } from '../../src/shared/design-files.ts';

describe('designFileClass', () => {
  test('references/** is references, handoff/** is handoff, at any depth below the first segment', () => {
    assert.equal(designFileClass('references/a.png', false), 'references');
    assert.equal(designFileClass('references/deep/b.pdf', false), 'references');
    assert.equal(designFileClass('references', false), 'references', 'the folder itself, as a walk sees it');
    assert.equal(designFileClass('handoff/HANDOFF.md', false), 'handoff');
    assert.equal(designFileClass('handoff/screens/cart-laptop.png', false), 'handoff');
    assert.equal(designFileClass('handoff', false), 'handoff');
  });

  test('only the first segment counts: a folder of that name deeper down is the design\'s', () => {
    assert.equal(designFileClass('assets/references/a.png', false), 'design');
    assert.equal(designFileClass('screens/handoff/x.html', false), 'design');
    assert.equal(designFileClass('assets/handoff', false), 'design');
    assert.equal(designFileClass('references.png', false), 'design');
    assert.equal(designFileClass('handoffs/a.md', false), 'design');
    assert.equal(designFileClass('my-references/a.png', false), 'design');
  });

  test('the first segment folds case only where the filesystem does (Windows, macOS)', () => {
    assert.equal(designFileClass('References/a.png', true), 'references');
    assert.equal(designFileClass('REFERENCES/a.png', true), 'references');
    assert.equal(designFileClass('Handoff/x', true), 'handoff');
    assert.equal(designFileClass('References/a.png', false), 'design', 'Linux: a different folder');
    assert.equal(designFileClass('Handoff/x', false), 'design');
  });

  test('the service rules are the version store\'s, exact case as before', () => {
    for (const rel of ['.chamber/x', '.chamber/check.json', '.versions/index.json', '.thumb.png', '.thumb.123.png', 'sub/.thumb.png', '.index.html.2bba59ef828e.tmp', 'screens/home.html.2bba59ef828e.tmp']) {
      assert.equal(designFileClass(rel, false), 'service', rel);
      assert.equal(designFileClass(rel, true), 'service', rel);
    }
    // A service temp name inside references/ is still the service's (it is half-written).
    assert.equal(designFileClass('references/a.png.2bba59ef828e.tmp', false), 'service');
  });

  test('everything else is design: pages, screens, assets, tokens, the system copy, dot files outside the service folders', () => {
    for (const rel of ['index.html', 'design.json', 'screens/home.html', 'assets/pic.png', 'tokens.css', 'DESIGN.md', 'INTERACTIONS.md', 'system/system.css', 'notes.tmp', '.DS_Store', 'assets/._pic.png', '.hidden/x']) {
      assert.equal(designFileClass(rel, false), 'design', rel);
      assert.equal(isDesignFile(rel, true), true, rel);
    }
    assert.equal(isDesignFile('references/a.png', false), false);
    assert.equal(isDesignFile('handoff/a', false), false);
  });

  test('isAtomicTempName is the service temp rule: 12 hex then .tmp, with or without a leading dot', () => {
    assert.equal(isAtomicTempName('.index.html.2bba59ef828e.tmp'), true);
    assert.equal(isAtomicTempName('index.html.2bba59ef828e.tmp'), true);
    assert.equal(isAtomicTempName('notes.tmp'), false);
    assert.equal(isAtomicTempName('index.html.2bba59ef82.tmp'), false);
  });
});

describe('touchesDesign (thumbnail and check trigger)', () => {
  test('a files list with a design file touches it; one of only references, handoff or service paths does not', () => {
    assert.equal(touchesDesign(['index.html'], false), true);
    assert.equal(touchesDesign(['references/a.png', 'screens/home.html'], false), true);
    assert.equal(touchesDesign(['references/a.png'], false), false);
    assert.equal(touchesDesign(['handoff/HANDOFF.md', 'handoff/screens/a.png'], false), false);
    assert.equal(touchesDesign(['References/a.png'], true), false);
    assert.equal(touchesDesign(['References/a.png'], false), true, 'Linux: a design folder of its own');
    assert.equal(touchesDesign([], false), false);
  });

  test('no list (a restore) touches everything', () => {
    assert.equal(touchesDesign(undefined, false), true);
  });
});

describe('the incoming class (Phase 4 Data AD-D3)', () => {
  test('designFileClass never answers incoming: only the data adapter names it, so a design keeps its incoming/ folder', () => {
    assert.equal(INCOMING_DIR, 'incoming');
    for (const rel of ['incoming/sales.json', 'incoming/rows.csv', 'Incoming/sales.json', 'incoming']) {
      assert.equal(designFileClass(rel, false), 'design', rel);
      assert.equal(designFileClass(rel, true), 'design', rel);
    }
  });
});
