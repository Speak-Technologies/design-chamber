// Which tools a board offers, and so which items it can make (rail-parity-and-canvas-tools.md: the design canvas has no
// mind maps, stickers or pictures among its drawings). No list: everything, as on a whiteboard. Pure.

import type { ToolId } from '../../../whiteboard/chrome/port.ts';

/** The tool that makes each kind of item. An item no tool makes (a picture, an emoji, a widget) is not here. */
const MADE_BY: Readonly<Record<string, ToolId>> = Object.freeze({
  sticky: 'sticky',
  text: 'text',
  shape: 'shape',
  section: 'section',
  connector: 'connector',
  mindmap: 'mindmap',
  table: 'table',
  stroke: 'draw',
  sticker: 'stickers',
});

export type ToolGate = {
  tool: (id: ToolId) => boolean;
  /** Whether an item of this type can be made here (typed, pasted, dropped or copied). */
  item: (type: string) => boolean;
  /** Emoji, widgets and pictures, which no tool of the list makes. */
  extras: boolean;
};

/** Select and Hand are always there: they change nothing. */
export const toolGate = (allowed: ReadonlySet<ToolId> | undefined): ToolGate => {
  if (allowed === undefined) return { tool: () => true, item: () => true, extras: true };
  const tool = (id: ToolId): boolean => id === 'select' || id === 'hand' || allowed.has(id);
  return {
    tool,
    item: (type) => {
      if (type === 'group') return true;
      const maker = Object.hasOwn(MADE_BY, type) ? MADE_BY[type] : undefined;
      return maker !== undefined && allowed.has(maker);
    },
    extras: false,
  };
};
