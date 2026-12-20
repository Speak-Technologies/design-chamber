// The renderer's view of the scene (WB AD-2): what one item draws, as primitives in board units, plus the geometry
// the view hits and moves it by. The shared scene builder (`src/shared/board/scene/*`, WP-W1-A2) stands behind this
// port; until it lands `fake-scene.ts` does. Text arrives already broken into lines and positioned (our own layout,
// never the browser's), so the canvas only calls `fillText`: nothing agent-written becomes markup.

import type { BoardItem, BoardPage } from '../../../shared/board/schema.ts';
import type { Box, Frame } from '../../model/board/geometry.ts';
import type { HitShape } from '../../model/board/view-items.ts';

/** A CSS colour the scene resolved from the palette (content, not chrome). */
export type Paint = string;

export type PathCommand =
  | readonly ['M', number, number]
  | readonly ['L', number, number]
  | readonly ['Q', number, number, number, number]
  | readonly ['C', number, number, number, number, number, number]
  | readonly ['Z'];

export type Stroke = { paint: Paint; width: number; dash?: readonly number[] };

export type TextLine = { text: string; x: number; y: number; w: number };

export type ScenePrimitive =
  | { kind: 'rect'; x: number; y: number; w: number; h: number; radius?: number; fill?: Paint; stroke?: Stroke; shadow?: boolean }
  | { kind: 'ellipse'; x: number; y: number; w: number; h: number; fill?: Paint; stroke?: Stroke }
  | { kind: 'path'; commands: readonly PathCommand[]; fill?: Paint; stroke?: Stroke; shadow?: boolean }
  /**
   * Lines of text, baseline at each line's `y`, `x` where the line starts (alignment already applied), `w` its width.
   * `title` text stays readable when zoomed out (sections); other text turns into bars below 30% (AD-13).
   */
  | { kind: 'text'; lines: readonly TextLine[]; family: string; size: number; weight: number; italic: boolean; paint: Paint; title?: boolean }
  /** A picture or anything not drawn yet: a tinted box with a short label. */
  | { kind: 'placeholder'; x: number; y: number; w: number; h: number; label: string; fill: Paint; ink: Paint };

export type ItemScene = {
  id: string;
  frame: Frame;
  aabb: Box;
  hit: HitShape;
  /** Items a connector's ends attach to. */
  ends?: readonly string[];
  locked: boolean;
  parent: string | null;
  prims: readonly ScenePrimitive[];
};

/** How the scene colours content: the palette's light or dark rendering (W-D5). */
export type SceneLook = { mode: 'light' | 'dark' };

export type SceneContext = {
  look: SceneLook;
  /** The resolved frame of another item (a connector's ends). */
  frameOf: (id: string) => Frame | undefined;
  /** The page's item ids, for checking a container or end exists. */
  has: (id: string) => boolean;
};

export type ScenePort = {
  /** Positions and sizes for items the file leaves out (AD-6); the rest keep their own. */
  place: (page: BoardPage) => ReadonlyMap<string, Box>;
  /** One item's primitives and geometry. Must not depend on anything but its arguments. */
  build: (item: BoardItem, placed: Box | undefined, ctx: SceneContext) => ItemScene;
};
