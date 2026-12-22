import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { BoardItem } from '../../../src/shared/board/schema.ts';
import { opsForCommit } from '../../../src/ui/model/board/commit-ops.ts';
import { hiddenMoveOps } from '../../../src/ui/model/board/layers.ts';
import { downRoute, pointerKindOf, wheelPixels, wheelZooms, type DownInput } from '../../../src/ui/model/board/gesture.ts';
import { boardKeyAction, isMacPlatform, type BoardKeyInput } from '../../../src/ui/model/board/keys.ts';
import { commitFromNudge } from '../../../src/ui/model/board/nudge.ts';
import { EMPTY_SELECTION, type Selection } from '../../../src/ui/model/board/select.ts';
import { createSelectTool, type SelectCommit, type SelectEffect, type ToolPointer } from '../../../src/ui/model/board/select-tool.ts';
import { ROTATE_OFFSET_PX } from '../../../src/ui/model/board/transform.ts';
import { board, item, line } from './helpers.ts';

const key = (over: Partial<BoardKeyInput>): BoardKeyInput => ({ key: '', code: '', shift: false, ctrl: false, meta: false, alt: false, typing: false, composing: false, mac: false, ...over });

describe('board keys (AD-18, the render layer part)', () => {
  test('arrows nudge by 1, by 10 with Shift', () => {
    assert.deepEqual(boardKeyAction(key({ key: 'ArrowLeft' })), { type: 'nudge', dx: -1, dy: 0 });
    assert.deepEqual(boardKeyAction(key({ key: 'ArrowDown', shift: true })), { type: 'nudge', dx: 0, dy: 10 });
  });

  test('Escape, Delete and Backspace; select all and duplicate with the platform key only', () => {
    assert.deepEqual(boardKeyAction(key({ key: 'Escape' })), { type: 'escape' });
    assert.deepEqual(boardKeyAction(key({ key: 'Backspace' })), { type: 'delete' });
    assert.deepEqual(boardKeyAction(key({ key: 'a', code: 'KeyA', ctrl: true })), { type: 'select-all' });
    assert.deepEqual(boardKeyAction(key({ key: 'd', code: 'KeyD', meta: true, mac: true })), { type: 'duplicate' });
    // Ctrl on a Mac and Cmd elsewhere are not shortcuts.
    assert.equal(boardKeyAction(key({ key: 'a', code: 'KeyA', ctrl: true, mac: true })), null);
    assert.equal(boardKeyAction(key({ key: 'a', code: 'KeyA', meta: true })), null);
    // Another layout: the letter comes from the code.
    assert.deepEqual(boardKeyAction(key({ key: 'ф', code: 'KeyA', ctrl: true })), { type: 'select-all' });
  });

  test('zoom and fit keys', () => {
    assert.deepEqual(boardKeyAction(key({ key: '=', ctrl: true })), { type: 'zoom', factor: 1.25 });
    assert.deepEqual(boardKeyAction(key({ key: '0', code: 'Digit0', ctrl: true })), { type: 'fit', what: 'page' });
    assert.deepEqual(boardKeyAction(key({ key: '!', code: 'Digit1', shift: true })), { type: 'fit', what: 'all' });
  });

  test('nothing while typing or composing, and tool letters are left to the tools', () => {
    assert.equal(boardKeyAction(key({ key: 'Delete', typing: true })), null);
    assert.equal(boardKeyAction(key({ key: 'ArrowLeft', composing: true })), null);
    assert.equal(boardKeyAction(key({ key: 'v', code: 'KeyV' })), null);
    assert.equal(boardKeyAction(key({ key: 's', code: 'KeyS' })), null);
  });

  test('the platform is read from the user agent too', () => {
    assert.equal(isMacPlatform('', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)'), true);
    assert.equal(isMacPlatform('Win32', 'Windows NT'), false);
  });
});

describe('board pointer routing', () => {
  const down = (over: Partial<DownInput>): DownInput => ({ kind: 'mouse', button: 0, space: false, hand: false, touches: 0, penRecent: false, ...over });

  test('main button goes to the tool; middle, Space and the Hand pan; the menu button is ignored', () => {
    assert.equal(downRoute(down({})), 'tool');
    assert.equal(downRoute(down({ button: 1 })), 'pan');
    assert.equal(downRoute(down({ space: true })), 'pan');
    assert.equal(downRoute(down({ hand: true })), 'pan');
    assert.equal(downRoute(down({ button: 2 })), 'ignore');
  });

  test('a second finger pinches; a palm next to a pen only pans', () => {
    assert.equal(downRoute(down({ kind: 'touch', touches: 1 })), 'pinch');
    assert.equal(downRoute(down({ kind: 'touch', penRecent: true })), 'pan');
    assert.equal(downRoute(down({ kind: 'touch' })), 'tool');
    assert.equal(pointerKindOf('pen'), 'pen');
    assert.equal(pointerKindOf('something'), 'mouse');
  });

  test('wheel: Ctrl or Cmd zooms; line and page deltas become px', () => {
    assert.equal(wheelZooms({ ctrl: true, meta: false, deltaMode: 0 }), true);
    assert.equal(wheelZooms({ ctrl: false, meta: false, deltaMode: 0 }), false);
    assert.equal(wheelPixels(3, 1, 800), 48);
    assert.equal(wheelPixels(1, 2, 800), 800);
  });
});

describe('select tool gestures', () => {
  const setup = (items = [item({ id: 'a', x: 0, y: 0 }), item({ id: 'b', x: 300, y: 0 }), item({ id: 'l', x: 0, y: 300, locked: true })]) => {
    const { table, index } = board(items);
    let selection: Selection = EMPTY_SELECTION;
    let readOnly = false;
    const tool = createSelectTool({
      table: () => table,
      index: () => index,
      selection: () => selection,
      scale: () => 1,
      readOnly: () => readOnly,
      grid: () => null,
      candidates: (exclude) => table.order.filter((id) => !exclude.has(id)).map((id) => table.byId.get(id)?.aabb ?? { x: 0, y: 0, w: 0, h: 0 }),
    });
    const commits: SelectCommit[] = [];
    const run = (effects: SelectEffect[]): SelectEffect[] => {
      for (const e of effects) {
        if (e.type === 'select') selection = e.selection;
        if (e.type === 'commit') commits.push(e.commit);
      }
      return effects;
    };
    const at = (x: number, y: number, over: Partial<ToolPointer> = {}): ToolPointer => ({ world: { x, y }, screen: { x, y }, kind: 'mouse', shift: false, alt: false, mod: false, ...over });
    const drag = (from: [number, number], to: [number, number], over: Partial<ToolPointer> = {}): void => {
      run(tool.down(at(from[0], from[1], over)));
      run(tool.move(at((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, over)));
      run(tool.move(at(to[0], to[1], over)));
      run(tool.up(at(to[0], to[1], over)));
    };
    return { tool, run, at, drag, commits, sel: () => selection, setReadOnly: (v: boolean) => (readOnly = v) };
  };

  test('a press selects at once; a drag moves the item in one commit', () => {
    const t = setup();
    t.run(t.tool.down(t.at(50, 50)));
    assert.deepEqual(t.sel().ids, ['a']);
    t.run(t.tool.move(t.at(90, 60, { mod: true })));
    assert.deepEqual(t.tool.preview().delta, { dx: 40, dy: 10 });
    t.run(t.tool.up(t.at(90, 60, { mod: true })));
    assert.equal(t.commits.length, 1);
    assert.deepEqual(t.commits[0]?.frames.get('a'), { x: 40, y: 10, w: 100, h: 100, rotation: 0 });
    assert.equal(t.tool.busy(), false);
  });

  test('a short wobble under the drag threshold is a click, not a move', () => {
    const t = setup();
    t.run(t.tool.down(t.at(50, 50)));
    t.run(t.tool.move(t.at(51, 51)));
    t.run(t.tool.up(t.at(51, 51)));
    assert.equal(t.commits.length, 0);
  });

  test('Escape during a drag saves nothing and leaves no preview', () => {
    const t = setup();
    t.run(t.tool.down(t.at(50, 50)));
    t.run(t.tool.move(t.at(120, 120)));
    t.run(t.tool.cancel());
    t.run(t.tool.up(t.at(120, 120)));
    assert.equal(t.commits.length, 0);
    assert.equal(t.tool.preview().frames.size, 0);
  });

  test('a drag from empty board draws a marquee; Escape restores the selection before it', () => {
    const t = setup();
    t.drag([-20, -20], [450, 150]);
    assert.deepEqual(t.sel().ids, ['a', 'b']);
    t.run(t.tool.down(t.at(-50, 600)));
    t.run(t.tool.move(t.at(10, 650)));
    t.run(t.tool.cancel());
    assert.deepEqual(t.sel().ids, ['a', 'b']);
  });

  test('a locked item selects but does not move; read-only boards do not move', () => {
    const t = setup();
    t.drag([50, 350], [150, 450]);
    assert.deepEqual(t.sel().ids, ['l']);
    assert.equal(t.commits.length, 0);
    t.setReadOnly(true);
    t.drag([50, 50], [150, 150]);
    assert.equal(t.commits.length, 0);
  });

  test('the corner handle resizes and the release commits the shown frame', () => {
    const t = setup();
    t.run(t.tool.down(t.at(50, 50)));
    t.run(t.tool.up(t.at(50, 50)));
    t.drag([100, 100], [140, 120], { mod: true });
    const c = t.commits.at(-1);
    assert.equal(c?.kind, 'resize');
    // A sticky keeps its square from a corner.
    assert.deepEqual(c?.frames.get('a'), { x: 0, y: 0, w: 140, h: 140, rotation: 0 });
  });

  test('Alt+drag asks for copies instead of moving', () => {
    const t = setup();
    const effects: SelectEffect[] = [];
    effects.push(...t.run(t.tool.down(t.at(50, 50, { alt: true }))));
    effects.push(...t.run(t.tool.move(t.at(100, 50, { alt: true, mod: true }))));
    effects.push(...t.run(t.tool.up(t.at(100, 50, { alt: true, mod: true }))));
    assert.deepEqual(effects.find((e) => e.type === 'duplicate'), { type: 'duplicate', ids: ['a'], dx: 50, dy: 0 });
    assert.equal(t.commits.length, 0);
  });

  test('hover shows the move cursor over a selected item and the resize cursor on a handle', () => {
    const t = setup();
    t.run(t.tool.down(t.at(50, 50)));
    t.run(t.tool.up(t.at(50, 50)));
    assert.equal(t.tool.hover(t.at(50, 50)).cursor, 'move');
    assert.equal(t.tool.hover(t.at(100, 100)).cursor, 'nwse-resize');
    assert.equal(t.tool.hover(t.at(350, 50)).cursor, 'default');
  });
});

describe('board operations from gestures (AD-7)', () => {
  const raw = new Map<string, BoardItem>([
    ['sec', { id: 'sec', type: 'section', x: 0, y: 0, w: 500, h: 400 } as BoardItem],
    ['a', { id: 'a', type: 'sticky', x: 20, y: 20, w: 100, h: 100, in: 'sec' } as BoardItem],
    ['t', { id: 't', type: 'text', x: 600, y: 0, w: 100, h: 40 } as BoardItem],
    ['c', { id: 'c', type: 'connector', from: { item: 'a' }, to: { x: 700, y: 300, extra: 'kept' } } as BoardItem],
  ]);
  const { table } = board([
    item({ id: 'sec', type: 'section', w: 500, h: 400 }),
    item({ id: 'a', x: 20, y: 20, parent: 'sec' }),
    item({ id: 't', type: 'text', x: 600, w: 100, h: 40 }),
    line('c', [{ x: 70, y: 70 }, { x: 700, y: 300 }], ['a']),
  ]);

  test('a move sets only what changed and takes the item out of the section it left', () => {
    const inside = opsForCommit({ commit: commitFromNudge(table, ['a'], 10, 0), table, raw });
    assert.deepEqual(inside, [{ op: 'set', id: 'a', props: { x: 30 } }]);
    const out = opsForCommit({ commit: commitFromNudge(table, ['a'], 0, 600), table, raw });
    assert.deepEqual(out, [{ op: 'set', id: 'a', props: { y: 620, in: null } }]);
  });

  test('dropping into a section sets its in', () => {
    const ops = opsForCommit({ commit: commitFromNudge(table, ['t'], -500, 100), table, raw });
    assert.deepEqual(ops, [{ op: 'set', id: 't', props: { x: 100, y: 100, in: 'sec' } }]);
  });

  test("a connector's free end moves with it, its other keys kept", () => {
    const ops = opsForCommit({ commit: commitFromNudge(table, ['c'], 5, 5), table, raw });
    assert.deepEqual(ops, [{ op: 'set', id: 'c', props: { to: { x: 705, y: 305, extra: 'kept' } } }]);
  });

  test('a text resize fixes its width; a turn back to 0 clears the rotation', () => {
    const resize: SelectCommit = { kind: 'resize', frames: new Map([['t', { x: 600, y: 0, w: 160, h: 40, rotation: 0 }]]), starts: new Map([['t', { x: 600, y: 0, w: 100, h: 40, rotation: 0 }]]), delta: null };
    assert.deepEqual(opsForCommit({ commit: resize, table, raw }), [{ op: 'set', id: 't', props: { w: 160, h: 40, width: 'fixed' } }]);
    const turn: SelectCommit = { kind: 'rotate', frames: new Map([['t', { x: 600, y: 0, w: 100, h: 40, rotation: 0 }]]), starts: new Map([['t', { x: 600, y: 0, w: 100, h: 40, rotation: 30 }]]), delta: null };
    assert.deepEqual(opsForCommit({ commit: turn, table, raw }), [{ op: 'set', id: 't', props: { rotation: null } }]);
  });
});

describe('a group resizes and turns what it holds', () => {
  const stored = [
    { id: 'g', type: 'group' },
    { id: 'a', type: 'sticky', x: 0, y: 0, w: 100, h: 100, in: 'g' },
    { id: 'b', type: 'sticky', x: 200, y: 0, w: 100, h: 100, in: 'g' },
    { id: 'c', type: 'connector', from: { x: 0, y: 100 }, to: { x: 300, y: 100 }, in: 'g' },
  ] as unknown as BoardItem[];

  /** Select the group and drag one of its handles, then the operations that would be written. */
  const drag = (from: [number, number], to: [number, number]) => {
    const { table, index } = board([
      item({ id: 'g', type: 'group', w: 300, hit: { kind: 'none' } }),
      item({ id: 'a', parent: 'g' }),
      item({ id: 'b', x: 200, parent: 'g' }),
      line('c', [{ x: 0, y: 100 }, { x: 300, y: 100 }]),
    ].map((one) => (one.id === 'c' ? { ...one, parent: 'g' } : one)));
    let selection: Selection = { ids: ['g'], scope: null };
    const tool = createSelectTool({ table: () => table, index: () => index, selection: () => selection, scale: () => 1, readOnly: () => false, grid: () => null, candidates: () => [] });
    const at = ([x, y]: [number, number]): ToolPointer => ({ world: { x, y }, screen: { x, y }, kind: 'mouse', shift: false, alt: false, mod: true });
    const effects = [...tool.down(at(from)), ...tool.move(at([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2])), ...tool.move(at(to)), ...tool.up(at(to))];
    const commit = effects.flatMap((effect) => (effect.type === 'commit' ? [effect.commit] : []))[0];
    assert.ok(commit, 'a commit');
    // As the file would hold them.
    return JSON.parse(JSON.stringify(opsForCommit({ commit, table, raw: new Map(stored.map((one) => [one.id, one])) }))) as unknown[];
  };

  test('a corner drag scales the members and the free ends of its lines; the group itself gets no size', () => {
    assert.deepEqual(drag([300, 100], [600, 200]), [
      { op: 'set', id: 'a', props: { w: 200, h: 200 } },
      { op: 'set', id: 'b', props: { x: 400, w: 200, h: 200 } },
      { op: 'set', id: 'c', props: { from: { x: 0, y: 200 }, to: { x: 600, y: 200 } } },
    ]);
  });

  test('a half turn swaps the members over and turns each', () => {
    // From the rotate handle, above the middle of the top edge, to the same distance below the centre: half a turn.
    const ops = drag([150, -ROTATE_OFFSET_PX], [150, 100 + ROTATE_OFFSET_PX]);
    assert.deepEqual(ops, [
      { op: 'set', id: 'a', props: { x: 200, w: 100, h: 100, rotation: 180 } },
      { op: 'set', id: 'b', props: { x: 0, w: 100, h: 100, rotation: 180 } },
      { op: 'set', id: 'c', props: { from: { x: 300, y: 0 }, to: { x: 0, y: 0 } } },
    ].map((op) => (op.id === 'c' ? op : { ...op, props: { x: op.props.x, rotation: 180 } })));
  });
});

describe('a turned section that is only its title', () => {
  // 400 by 400, a quarter turn: the title strip it is drawn as has its corner 182 px from the stored one.
  const stored = [
    { id: 'sec', type: 'section', x: 0, y: 0, w: 400, h: 400, title: 'S', rotation: 90, hidden: true },
    { id: 'in', type: 'sticky', x: 20, y: 80, w: 100, h: 100, in: 'sec' },
  ] as unknown as BoardItem[];

  test('moved by 10, it and what it hides are saved 10 along', () => {
    // The table as Align builds it: the strip's frame, and nothing that says it is one.
    const { table } = board([item({ id: 'sec', type: 'section', x: 182, y: 182, w: 400, h: 36, rotation: 90 })]);
    const ops = opsForCommit({ commit: commitFromNudge(table, ['sec'], 10, 0), table, raw: new Map(stored.map((one) => [one.id, one])) });
    assert.deepEqual(ops, [{ op: 'set', id: 'sec', props: { x: 10 } }]);
    assert.deepEqual(hiddenMoveOps({ id: 'p', title: 'P', items: stored }, ops), [{ op: 'set', id: 'in', props: { x: 30, y: 80 } }]);
  });
});
