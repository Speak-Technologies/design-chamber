// Small builders the bundled board templates are written with (documentation/specs/phase-4-whiteboard-technical.md
// AD-22 "Templates"). A template is plain board items, positions in board units from the top left of its outer
// section, colours by palette name so light and dark both read. Pure data: no agent or user text comes through here.

import { BOARD_FRAGMENT_SCHEMA, type BoardFragment } from '../parse.ts';
import type { BoardConnectorHead, BoardItem, BoardShapeKind, BoardTextSize, Topic } from '../schema.ts';

export type BoardTemplate = {
  /** A stable id: `brainstorm`, `two-by-two`. */
  id: string;
  /** The name the strip and the Insert menu show, and the one the agent uses ("start from the Retro template"). */
  title: string;
  /** One line under the name. */
  hint: string;
  /** What is inserted, bottom first: one outer section with everything in it. Ids are made anew on insert. */
  fragment: BoardFragment;
};

/** The space a section keeps clear at its top for its title. */
export const TITLE_BAND = 72;
export const GAP = 40;
export const NOTE = 200;

type Place = { x: number; y: number; w: number; h: number };

export const section = (id: string, title: string, place: Place, more: { in?: string; color?: string } = {}): BoardItem => ({ id, type: 'section', ...place, title, ...more });

export const sticky = (id: string, holder: string, x: number, y: number, text: string, color: string): BoardItem => ({ id, type: 'sticky', x, y, w: NOTE, h: NOTE, in: holder, text, color });

export const label = (id: string, holder: string, place: Place, text: string, size: BoardTextSize = 'm', align: 'left' | 'center' = 'left'): BoardItem => ({ id, type: 'text', ...place, in: holder, text, size, width: 'fixed', align });

export const shape = (id: string, holder: string, kind: BoardShapeKind, place: Place, text: string, color: string): BoardItem => ({ id, type: 'shape', shape: kind, ...place, in: holder, text, color });

type EndSide = 'auto' | 'top' | 'right' | 'bottom' | 'left';

export const arrow = (id: string, holder: string, from: string, to: string, more: { label?: string; fromSide?: EndSide; toSide?: EndSide; head?: BoardConnectorHead } = {}): BoardItem => ({
  id,
  type: 'connector',
  in: holder,
  from: { item: from, side: more.fromSide ?? 'auto' },
  to: { item: to, side: more.toSide ?? 'auto' },
  route: 'elbow',
  heads: { end: more.head ?? 'arrow' },
  ...(more.label === undefined ? {} : { label: more.label }),
});

export const topic = (id: string, text: string, children: Topic[] = []): Topic => ({ id, text, ...(children.length === 0 ? {} : { children }) });

export const template = (id: string, title: string, hint: string, items: BoardItem[]): BoardTemplate => ({
  id,
  title,
  hint,
  fragment: { schema: BOARD_FRAGMENT_SCHEMA, items, topics: [], assets: [], source: null },
});
