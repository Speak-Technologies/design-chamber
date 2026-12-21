// A stand-in `SceneLook` for the scene and SVG tests (the real one is scene/look.ts, ui-ux lane). Fixed values, so
// the golden SVGs only change when the scene or the backend does. Board helpers for building small pages.

import type { BoardColor, BoardFile, BoardItem, BoardTextSize } from '../../../src/shared/board/schema.ts';
import type { PaintRole, SceneLook, TextKind } from '../../../src/shared/board/scene/build.ts';

const BLOCKS: Record<string, string> = { yellow: '#ffe58a', blue: '#b3d8ff', green: '#bfe6ae', gray: '#e3e3e0', white: '#ffffff' };
const INKS: Record<string, string> = { ink: '#1f1f1d', blue: '#2a64c4', green: '#3d7a2a', terracotta: '#b3501a' };
const HEX = /^#[0-9a-f]{6}$/i;
const SIZES: Record<string, number> = { s: 12, m: 16, l: 24, xl: 32, xxl: 48 };

const resolve = (color: BoardColor | undefined, table: Record<string, string>, fallback: string): string => {
  if (typeof color === 'string' && HEX.test(color)) return color;
  return (typeof color === 'string' ? table[color] : undefined) ?? fallback;
};

export const TEST_LOOK: SceneLook = {
  theme: 'light',
  background: '#fbfaf7',
  paint(color: BoardColor | undefined, role: PaintRole): string {
    switch (role) {
      case 'sticky':
        return resolve(color, BLOCKS, '#ffe58a');
      case 'shape':
        return resolve(color, BLOCKS, '#b3d8ff');
      case 'section':
        return '#f1f0ec';
      case 'section-line':
        return '#d6d4cd';
      case 'section-title':
        return '#4a4945';
      case 'dot':
        return resolve(color, INKS, '#2a64c4');
      default:
        return resolve(color, INKS, '#1f1f1d');
    }
  },
  inkOn: () => '#1f1f1d',
  link: '#2a64c4',
  textSize(size: BoardTextSize | undefined, kind: TextKind): number {
    if (typeof size === 'number') return size;
    if (typeof size === 'string' && SIZES[size] !== undefined) return SIZES[size] ?? 16;
    return kind === 'sticky' ? 20 : kind === 'section' ? 18 : kind === 'connector' || kind === 'label' ? 14 : 16;
  },
  stickyMinSize: 8,
  stickyFont: 'sans',
  lineWidth: (weight) => (weight === 4 ? 4 : weight === 2 ? 2 : 1.5),
  dash: (style, width) => (style === 'dashed' ? [width * 4, width * 3] : style === 'dotted' ? [0.1, width * 2.5] : undefined),
  radius: { sticky: 4, section: 8, picture: 6 },
  padding: { sticky: 16, shape: 8, section: 16, label: 6 },
  placeholder: { fill: '#eeeeee', ink: '#8c8c8c' },
  shadows: true,
};

export const boardOf = (items: BoardItem[], page = 'pg_1'): BoardFile => ({ schema: 'design-chamber/board@1', pages: [{ id: page, title: 'Page 1', items }] });
