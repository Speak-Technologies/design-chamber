// The renderer's view of the scene (WB AD-2): what one item draws, as the shared scene's primitives in board units,
// plus the geometry the view hits and moves it by. `board-scene.ts` stands behind this port with the shared scene
// builder (`src/shared/board/scene/*`). Text arrives already broken into lines and positioned (our own layout, never
// the browser's), so the canvas only calls `fillText`: nothing agent-written becomes markup.

import type { FaceId } from '../../../shared/board/fonts/faces.ts';
import type { ScenePrim, SceneLook } from '../../../shared/board/scene/build.ts';
import type { BoardItem, BoardPage } from '../../../shared/board/schema.ts';
import type { Box, Frame, Point } from '../../model/board/geometry.ts';
import type { HitShape } from '../../model/board/view-items.ts';

export type { SceneLook, ScenePrim };

export type ItemScene = {
  id: string;
  type: string;
  /** The box as drawn (a sticky that grew is taller than its stored `h`), turned about its centre by `rotation`. */
  frame: Frame;
  /** The axis-aligned box around everything the item draws. */
  aabb: Box;
  hit: HitShape;
  /** Items a connector's ends attach to. */
  ends: readonly string[];
  /** A connector's drawn end points, `from` then `to`, and the box behind its label. */
  tips?: readonly [Point, Point];
  labelBox?: Box;
  locked: boolean;
  /** The section or group that holds it, when that container is on the page. */
  parent: string | null;
  prims: readonly ScenePrim[];
  /**
   * The same primitives in parts, each with the box it covers (a mind map: one part per topic). A renderer drawing an
   * area draws only the parts that meet it; without `parts` it draws `prims`.
   */
  parts?: readonly { box: Box; prims: readonly ScenePrim[] }[];
  /** Every font face the item's text uses: loaded before they are drawn with. */
  faces: readonly FaceId[];
};

export type SceneContext = {
  look: SceneLook;
  /** The resolved frame of another item (a connector's ends). */
  frameOf: (id: string) => Frame | undefined;
  /** The page's item ids, for checking a container or end exists. */
  has: (id: string) => boolean;
  /** An item is being dragged: connectors take the cheap route (a simple elbow), the full one comes on drop (AD-17). */
  live?: boolean;
  /**
   * The frames are a drag's: connector ends meet each item's outline where the drag shows it, turned with it, with no
   * way around anything. `resized`: the frames' sizes are new too (else an item keeps its stored size, as on drop).
   */
  drag?: { resized: boolean };
};

export type ScenePort = {
  /** Positions and sizes for items the file leaves out (AD-6); the rest keep their own. Called once before a page is built. */
  place: (page: BoardPage) => ReadonlyMap<string, Box>;
  /** One item's primitives and geometry; null for an item that draws nothing (a group, an item without a position). */
  build: (item: BoardItem, placed: Box | undefined, ctx: SceneContext) => ItemScene | null;
};
