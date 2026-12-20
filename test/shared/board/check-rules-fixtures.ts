// A dark stand-in look for the board check tests, beside scene-fixtures' light one (the real palette is
// scene/look.ts, ui-ux lane). Custom `#rrggbb` colours pass through unchanged in both, so a custom fill can pass in
// light and fail in dark.

import type { BoardColor, BoardItem, BoardTextSize } from '../../../src/shared/board/schema.ts';
import type { PaintRole, SceneLook, TextKind } from '../../../src/shared/board/scene/build.ts';
import { TEST_LOOK } from './scene-fixtures.ts';

const BLOCKS: Record<string, string> = { yellow: '#6b5a14', blue: '#1d3f66', green: '#2c4a22', gray: '#3a3a38', white: '#2b2b2b' };
const INKS: Record<string, string> = { ink: '#ececea', blue: '#8fb8ff', green: '#9fd68a', terracotta: '#f0a070' };
const HEX = /^#[0-9a-f]{6}$/i;

const resolve = (color: BoardColor | undefined, table: Record<string, string>, fallback: string): string => {
  if (typeof color === 'string' && HEX.test(color)) return color;
  return (typeof color === 'string' ? table[color] : undefined) ?? fallback;
};

export const DARK_LOOK: SceneLook = {
  ...TEST_LOOK,
  theme: 'dark',
  background: '#1b1b1a',
  paint(color: BoardColor | undefined, role: PaintRole): string {
    switch (role) {
      case 'sticky':
        return resolve(color, BLOCKS, '#6b5a14');
      case 'shape':
        return resolve(color, BLOCKS, '#1d3f66');
      case 'section':
        return '#262624';
      case 'section-line':
        return '#3d3c38';
      case 'section-title':
        return '#d6d4cd';
      case 'dot':
        return resolve(color, INKS, '#8fb8ff');
      default:
        return resolve(color, INKS, '#ececea');
    }
  },
  inkOn: () => '#f2f2f0',
  textSize(size: BoardTextSize | undefined, kind: TextKind): number {
    return TEST_LOOK.textSize(size, kind);
  },
};

export const LOOKS = { light: TEST_LOOK, dark: DARK_LOOK };

export const sticky = (id: string, x: number, y: number, extra: Record<string, unknown> = {}): BoardItem => ({ id, type: 'sticky', x, y, w: 200, h: 200, text: id, ...extra });
