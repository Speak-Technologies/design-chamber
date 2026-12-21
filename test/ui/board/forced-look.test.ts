// Forced colours (Windows high contrast): the board draws its content in the system's colours, so text, lines and
// item edges read on the board whatever the theme was (WB §9 accessibility).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { lookFor } from '../../../src/shared/board/scene/look.ts';
import type { BoardPage } from '../../../src/shared/board/schema.ts';
import { createBoardScene } from '../../../src/ui/whiteboard/render/board-scene.ts';
import { forcedLook, type SystemColours } from '../../../src/ui/whiteboard/render/forced-look.ts';
import type { ItemScene, SceneContext } from '../../../src/ui/whiteboard/render/scene-port.ts';
import { demoPage } from './fixtures.ts';

const SYSTEM: SystemColours = { canvas: 'rgb(255, 255, 255)', text: 'rgb(0, 0, 0)', link: 'rgb(0, 0, 159)', gray: 'rgb(96, 96, 96)' };

const build = (page: BoardPage, ctxLook: SceneContext['look']): Map<string, ItemScene> => {
  const port = createBoardScene();
  const placed = port.place(page);
  const out = new Map<string, ItemScene>();
  const ctx: SceneContext = { look: ctxLook, frameOf: (id) => out.get(id)?.frame, has: () => true };
  for (const pass of [false, true])
    for (const item of page.items) {
      if (item.type === 'group' || (item.type === 'connector') !== pass) continue;
      const built = port.build(item, placed.get(item.id), ctx);
      if (built) out.set(item.id, built);
    }
  return out;
};

const paints = (scene: ItemScene | undefined): string[] =>
  (scene?.prims ?? []).flatMap((prim) => {
    const out: string[] = [];
    if ('fill' in prim && typeof prim.fill === 'string') out.push(`fill:${prim.fill}`);
    if ('stroke' in prim && prim.stroke) out.push(`stroke:${prim.stroke.paint}`);
    if (prim.kind === 'text') out.push(`text:${prim.paint}`);
    return out;
  });

describe('forced colours', () => {
  for (const theme of ['light', 'dark'] as const)
    test(`whatever the theme (${theme}), content is drawn in the system's text and board colours`, () => {
      const look = forcedLook(lookFor(theme), SYSTEM);
      assert.equal(look.background, SYSTEM.canvas);
      assert.equal(look.shadows, false);
      const built = build(demoPage(), look);
      // A sticky: the board's colour inside, an edge and its words in the text colour.
      assert.deepEqual(paints(built.get('st_1')).sort(), ['fill:rgb(255, 255, 255)', 'stroke:rgb(0, 0, 0)', 'text:rgb(0, 0, 0)']);
      // A filled shape keeps an edge too; a section its line and title.
      assert.ok(paints(built.get('sh_rect')).includes('stroke:rgb(0, 0, 0)'), JSON.stringify(paints(built.get('sh_rect'))));
      assert.ok(paints(built.get('sec_ideas')).includes('stroke:rgb(0, 0, 0)'));
      assert.ok(paints(built.get('sec_ideas')).includes('text:rgb(0, 0, 0)'));
      // A connector and its head.
      const line = paints(built.get('cn_2'));
      assert.ok(line.length > 0 && line.every((p) => p.endsWith('rgb(0, 0, 0)') || p === 'fill:rgb(255, 255, 255)'), JSON.stringify(line));
      // Nothing of the theme's own palette is left.
      const every = [...built.values()].flatMap(paints);
      assert.deepEqual(every.filter((p) => !Object.values(SYSTEM).some((c) => p.endsWith(c))), []);
    });

  test('without forced colours nothing has an edge it did not have', () => {
    const built = build(demoPage(), lookFor('light'));
    assert.ok(!paints(built.get('st_1')).some((p) => p.startsWith('stroke:')));
  });
});
