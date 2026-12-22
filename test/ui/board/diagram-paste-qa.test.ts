// QA of pasted diagrams and outlines: what a choice in the menu may not do is drop words without saying so.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BOARD_TEXT_MAX, BOARD_TITLE_MAX } from '../../../src/shared/limits.ts';
import { buildDiagram } from '../../../src/ui/model/board/diagram-paste.ts';
import { board, page } from '../../shared/board/helpers.ts';

const keptOrSaid = (text: string, choice: 'mindmap' | 'stickies'): void => {
  const result = buildDiagram(board([page('pg_1', [])]), 'pg_1', text, choice, { x: 0, y: 0 });
  // A refusal keeps the words: the paste goes on as a sticky with the reason.
  if (!result.ok) return;
  assert.ok(JSON.stringify(result.ops).includes('LASTWORD') || result.notes.length > 0, `${choice}: the end of the text is gone and no note says so`);
};

for (const choice of ['mindmap', 'stickies'] as const) {
  test(`${choice}: a heading longer than a section title is kept, or the cut is said`, () => {
    keptOrSaid(`# ${'word '.repeat(BOARD_TITLE_MAX / 5)}LASTWORD\n- one\n- two`, choice);
  });
  test(`${choice}: a list line longer than a sticky holds is kept, or the cut is said`, () => {
    keptOrSaid(`- ${'word '.repeat(BOARD_TEXT_MAX / 5)}LASTWORD\n- two`, choice);
  });
}
