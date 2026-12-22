// The Eraser only meets what is on the board: a hidden drawing, or one in a hidden group or section, is left alone.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { BoardItem, BoardOp, BoardPage } from '../../../src/shared/board/schema.ts';
import type { BoardPointer, BoardView } from '../../../src/ui/whiteboard/render/board-view-types.ts';
import { createEraserTool } from '../../../src/ui/whiteboard/tools/eraser.ts';
import type { ToolHost } from '../../../src/ui/whiteboard/tools/tool-host.ts';

/** A line 100 long, `y` down the board. */
const stroke = (id: string, y: number, more: Record<string, unknown> = {}) => ({ id, type: 'stroke', x: 0, y, width: 4, brush: 'pen', points: [0, 0, 0.5, 100, 0, 0.5], ...more });
const page: BoardPage = {
  id: 'p',
  title: 'P',
  items: [
    stroke('seen', 0),
    stroke('hidden', 100, { hidden: true }),
    { id: 'g', type: 'group', hidden: true },
    stroke('grouped', 200, { in: 'g' }),
    { id: 'sec', type: 'section', x: -20, y: 280, w: 200, h: 80, title: 'S', hidden: true },
    stroke('sectioned', 300, { in: 'sec' }),
  ] as unknown as BoardItem[],
};

/** Rub from above the first line to below the last one; answers the operations written. */
const rub = (top: number, bottom: number, alt: boolean): BoardOp[] => {
  const written: BoardOp[] = [];
  const view = { page: () => page, camera: () => ({ x: 0, y: 0, scale: 1 }), requestOverlay: () => undefined } as unknown as BoardView;
  const tool = createEraserTool({ view, readOnly: () => false, editor: { isOpen: () => false }, taken: () => false, commit: (ops: BoardOp[]) => (written.push(...ops), true), done: () => undefined } as unknown as ToolHost);
  const at = (y: number): BoardPointer => ({ id: 1, button: 0, kind: 'mouse', alt, world: { x: 50, y }, coalesced: [] }) as unknown as BoardPointer;
  tool.down?.(at(top), view);
  tool.move?.(at((top + bottom) / 2), view);
  tool.up?.(at(bottom), view);
  return written;
};

describe('the eraser and hidden drawings', () => {
  for (const alt of [false, true]) {
    test(`${alt ? 'cutting' : 'erasing'} over hidden drawings changes nothing`, () => {
      assert.deepEqual(rub(60, 340, alt), []);
    });
  }

  test('a drawing on the board is still erased, and only it', () => {
    assert.deepEqual(rub(-30, 340, false), [{ op: 'remove', id: 'seen' }]);
  });
});
