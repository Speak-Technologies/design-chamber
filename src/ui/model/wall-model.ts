// Pure wall geometry the UI adds on top of the guest camera: mapping between screen, world
// and frame pixels, pin placement and clustering, label room, and focus rules.

import { CAMERA_FIT_SCALE_MIN } from '../../guest/camera.ts';
import { CAMERA_SCALE_MIN, PAGE_FILL_VIEWPORT_ID, PAGE_LIVE_FRAMES_MAX } from '../../shared/limits.ts';
import type { Comment, Rect, RelPoint, Viewport } from '../../shared/types.ts';
import { hasFullTools, type FormFactor } from './surface-model.ts';

export type CameraLike = { x: number; y: number; scale: number };
export type BoardRect = { x: number; y: number; w: number; h: number };
export type Point = { x: number; y: number };

/** Wall-surface pixel → artboard frame pixel (what the bridge's `hit-test` wants). */
export const screenToFrame = (camera: CameraLike, board: BoardRect, screen: Point): Point => ({
  x: (screen.x - camera.x) / camera.scale - board.x,
  y: (screen.y - camera.y) / camera.scale - board.y,
});

/** Artboard frame pixel → wall-surface pixel. */
export const frameToScreen = (camera: CameraLike, board: BoardRect, frame: Point): Point => ({
  x: camera.x + (board.x + frame.x) * camera.scale,
  y: camera.y + (board.y + frame.y) * camera.scale,
});

export const contains = (board: BoardRect, world: Point): boolean =>
  world.x >= board.x && world.y >= board.y && world.x <= board.x + board.w && world.y <= board.y + board.h;

export const screenToWorld = (camera: CameraLike, screen: Point): Point => ({
  x: (screen.x - camera.x) / camera.scale,
  y: (screen.y - camera.y) / camera.scale,
});

/** The artboard under a wall-surface point, topmost last in the list. */
export const boardAt = <T extends { rect: BoardRect }>(camera: CameraLike, boards: readonly T[], screen: Point): T | null => {
  const world = screenToWorld(camera, screen);
  for (let index = boards.length - 1; index >= 0; index -= 1) {
    const board = boards[index];
    if (board && contains(board.rect, world)) return board;
  }
  return null;
};

/** Where a pin sits in frame pixels: inside the element rect at the stored relative point, minus the frame's scroll. */
export const pinFramePoint = (rect: Rect, point: RelPoint, scroll: Point): Point => ({
  x: rect.x + rect.w * point.x - scroll.x,
  y: rect.y + rect.h * point.y - scroll.y,
});

/**
 * A wall or page frame that has not said `ready` this long after its design file was asked for shows the error state with
 * Try again, the step it stopped at and Copy details (`guest/frame-trace.ts`), instead of a spinner that never ends (issue
 * #54); a `ready` that comes later still shows the screen.
 */
export const WALL_READY_TIMEOUT_MS = 12_000;

/**
 * Whether a frame's `ready` message is taken now: always while it loads, and after the stall timer fired only when the
 * slot may recover (the wall does, Present does not: its stage keeps showing Try again).
 */
export const acceptsReady = (state: string, stalled: boolean, recover: boolean): boolean => state === 'loading' || (state === 'error' && stalled && recover);

/**
 * How long the stall timer waits from this point, or null for no timer yet. A slot that recovers (the wall, the page) counts
 * from the render request, so a design file that never comes back gives up too, and at the document gets the time it has
 * left; the Present stage counts from its document only.
 */
export const readyTimerMs = (ms: number, recover: boolean, phase: 'request' | 'document', elapsedMs: number): number | null => {
  if (!recover) return phase === 'document' ? ms : null;
  return phase === 'request' ? ms : Math.max(0, ms - elapsedMs);
};

/** Whether the stall timer of load `mine` gives up on the frame: only the current load, and only while it still loads. */
export const shouldStall = (mine: number, token: number, state: string): boolean => mine === token && state === 'loading';

/** Live design frames on a phone (the owner's call, 2026-12-21; it was 2 for memory and battery, documentation/specs/native-extras.md §2.2). */
export const PHONE_LIVE_FRAMES_MAX = 4;

/** How many artboards stay loaded: 12 in the rail and on the page alike, 4 on a phone. */
export const liveBudget = (form: FormFactor): number => (hasFullTools(form) ? PAGE_LIVE_FRAMES_MAX : PHONE_LIVE_FRAMES_MAX);

/**
 * Artboards the live-frame budget keeps loaded: those nearest the wall's centre, among the visible ones. Distances count
 * to the whole screen pixel and a tie goes to the board earlier in `boards` (the caller passes screen order; the sort is stable), so floating
 * point noise between two boards the same distance from the centre cannot leave the first screen paused.
 */
export const liveBoards = <T extends { id: string; rect: BoardRect }>(
  boards: readonly T[],
  camera: CameraLike,
  surface: { w: number; h: number },
  budget: number,
  margin: number,
): T[] => {
  const left = -surface.w * margin;
  const top = -surface.h * margin;
  const right = surface.w * (1 + margin);
  const bottom = surface.h * (1 + margin);
  const centre = { x: surface.w / 2, y: surface.h / 2 };
  const visible = boards
    .map((board) => {
      const sx = camera.x + board.rect.x * camera.scale;
      const sy = camera.y + board.rect.y * camera.scale;
      const sw = board.rect.w * camera.scale;
      const sh = board.rect.h * camera.scale;
      const on = sx + sw >= left && sx <= right && sy + sh >= top && sy <= bottom;
      const distance = Math.round(Math.hypot(sx + sw / 2 - centre.x, sy + sh / 2 - centre.y));
      return { board, on, distance };
    })
    .filter((entry) => entry.on)
    // Stable: equal (rounded) distances keep the order `boards` came in.
    .sort((a, b) => a.distance - b.distance);
  return visible.slice(0, Math.max(1, budget)).map((entry) => entry.board);
};

/** The wall surface's size and where its top edge sits on screen (CSS px). */
export type SurfaceBox = { w: number; h: number; top: number };

/** What changed about the surface: nothing to go on yet or a new width (`'size'`), or its height alone (`'height'`). */
export const surfaceChange = (before: SurfaceBox | null, after: SurfaceBox): 'size' | 'height' =>
  before !== null && before.w !== 0 && before.h !== 0 && before.w === after.w ? 'height' : 'size';

/**
 * The wall's camera after its surface changed size. A change of height alone (a notice above or below the wall comes or
 * goes, or eases its edge there frame by frame) keeps the zoom and only shifts the view by how far the surface's top moved,
 * so what is on screen stays put, whether the camera is the fitted one or one the user moved (a pan or zoom made meanwhile
 * is already in `camera` and is kept as it is). Otherwise (the first real size, a change of width: the rail dragged) a
 * camera the user moved stays and an untouched one fits everything again. With a board `held` in the hand that fit
 * waits (the board would jump from the pointer): the camera stays, and the controller fits on release.
 */
export const cameraAfterResize = (input: { camera: CameraLike; userMoved: boolean; held?: boolean; before: SurfaceBox | null; after: SurfaceBox; fit: () => CameraLike }): CameraLike => {
  const { before, after } = input;
  if (before !== null && surfaceChange(before, after) === 'height') return { ...input.camera, y: input.camera.y - (after.top - before.top) };
  return input.userMoved || (input.held === true && before !== null) ? input.camera : input.fit();
};

/** The same zoom, with the content's top edge `padding` below the top of the surface instead of centred. */
export const alignTop = (camera: CameraLike, bounds: BoardRect, padding: number): CameraLike => ({ ...camera, y: padding - bounds.y * camera.scale });

// ---- Page viewer: one frame shown like a browser tab, no pan, no zoom ----

/** Space between the viewer's edges and a fixed-width page frame, screen px. */
export const PAGE_GUTTER = 24;
export const PAGE_GUTTER_COMPACT = 16;
/** The smallest scale a fixed-width frame shrinks to in a very narrow viewer. */
const PAGE_MIN_SCALE = 0.05;

/**
 * Where the page frame sits and how big it is. Full width (`frameW` null): scale 1 and the
 * frame is the stage. A viewport width: shrunk to fit the stage between gutters, never enlarged,
 * centred, `gutter` from the top and running to the bottom edge (frame px, so it fills the height).
 */
export const pageCamera = (input: { stageW: number; stageH: number; frameW: number | null; gutter: number }): { camera: CameraLike; frameW: number; frameH: number } => {
  const stageW = Math.max(1, Math.round(input.stageW));
  const stageH = Math.max(1, Math.round(input.stageH));
  if (input.frameW === null) return { camera: { x: 0, y: 0, scale: 1 }, frameW: stageW, frameH: stageH };
  const frameW = Math.max(1, input.frameW);
  const scale = Math.max(PAGE_MIN_SCALE, Math.min(1, (stageW - 2 * input.gutter) / frameW));
  return {
    camera: { x: (stageW - frameW * scale) / 2, y: input.gutter, scale },
    frameW,
    frameH: Math.max(1, Math.round((stageH - input.gutter) / scale)),
  };
};

/** Every comment on a page, whatever view it was made in: pins are re-anchored per layout. */
export const pageComments = (comments: readonly Comment[]): Comment[] => comments.filter((comment) => comment.screen === null);

/** A stored page view that still exists: Full width, or one of the design's viewports. Anything else falls back to Full width. */
export const resolvePageView = (stored: unknown, viewports: readonly Viewport[]): string =>
  typeof stored === 'string' && (stored === PAGE_FILL_VIEWPORT_ID || viewports.some((viewport) => viewport.id === stored)) ? stored : PAGE_FILL_VIEWPORT_ID;

/** The View select's choices: Full width first, then each viewport as "Laptop · 1280×800". */
export const pageViewOptions = (viewports: readonly Viewport[]): Array<{ id: string; label: string }> => [
  { id: PAGE_FILL_VIEWPORT_ID, label: 'Full width' },
  ...viewports.map((viewport) => ({ id: viewport.id, label: `${viewport.label} · ${viewport.width}×${viewport.height}` })),
];

/** Short host + path for a blocked URL, middle-truncated to `max` characters; the full URL goes in a tooltip. */
export const shortUrl = (url: string, max = 48): string => {
  let text = url;
  try {
    const parsed = new URL(url);
    text = `${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`;
  } catch {
    // Not a parseable URL: show it as written.
  }
  if (text.length <= max) return text;
  const head = Math.ceil((max - 1) * 0.6);
  return `${text.slice(0, head)}…${text.slice(text.length - (max - 1 - head))}`;
};

/** The remote-files banner: title, up to `shown` URLs, and how many more there are. */
export const remoteNotice = (urls: readonly string[], kind: 'page' | 'canvas', shown = 5): { title: string; urls: string[]; more: number } => {
  const count = urls.length;
  const what = kind === 'page' ? 'page' : 'design';
  return {
    title: `This ${what} loads ${count === 1 ? '1 file' : `${count} files`} from the internet`,
    urls: urls.slice(0, shown),
    more: Math.max(0, count - shown),
  };
};

/**
 * Whether a hidden remote-files banner stays hidden. `hiddenWith` is the URL list on screen when
 * the user pressed Hide (`null`: never hidden). It stays hidden while every blocked URL is one the
 * user already saw, also when some were fixed; a URL it did not list is a new problem and shows it again.
 */
export const remoteBannerHidden = (urls: readonly string[], hiddenWith: readonly string[] | null): boolean => {
  if (hiddenWith === null) return false;
  const seen = new Set(hiddenWith);
  return urls.every((url) => seen.has(url));
};

/** Keyboard pan step in screen pixels: bigger with Shift. */
export const nudgeStep = (shift: boolean): number => (shift ? 240 : 60);

// ---- Pins at any zoom: pins keep one screen size, so at low zoom neighbours collide ----

/** A pin's position on its artboard, frame px, in display order (lowest comment number first). */
export type PinSpot = { id: string; x: number; y: number };
/** Pins drawn as one: the first pin's spot anchors the group. */
export type PinGroup = { ids: string[]; x: number; y: number };

/** At or above this zoom pins that still overlap fan out into a row instead of folding into a count. */
export const PIN_FAN_SCALE = 1;

/**
 * Groups pins whose centres are less than `size` screen px apart at `scale` (a pin is `size` px
 * wide on screen whatever the zoom). Greedy in display order, so the lowest number anchors.
 */
export const clusterPins = (pins: readonly PinSpot[], scale: number, size: number): PinGroup[] => {
  const groups: PinGroup[] = [];
  const reach = size / Math.max(scale, 1e-6);
  for (const pin of pins) {
    const near = groups.find((group) => Math.hypot(group.x - pin.x, group.y - pin.y) < reach);
    if (near) near.ids.push(pin.id);
    else groups.push({ ids: [pin.id], x: pin.x, y: pin.y });
  }
  return groups;
};

/** A group laid out as a row of whole pins starting at its anchor, `gap` screen px apart. */
export const fanOut = (group: PinGroup, scale: number, size: number, gap = 4): PinSpot[] =>
  group.ids.map((id, index) => ({ id, x: group.x + (index * (size + gap)) / Math.max(scale, 1e-6), y: group.y }));

/**
 * The zoom a click on a folded group goes to: enough to pull its pins apart, at least double
 * the current one, never past `PIN_FAN_SCALE` (from there the group fans out instead).
 */
export const separatingScale = (spots: readonly PinSpot[], scale: number, size: number): number => {
  let closest = Infinity;
  for (let i = 0; i < spots.length; i += 1) {
    for (let j = i + 1; j < spots.length; j += 1) {
      const a = spots[i];
      const b = spots[j];
      if (a && b) closest = Math.min(closest, Math.hypot(a.x - b.x, a.y - b.y));
    }
  }
  const needed = closest > 0 && Number.isFinite(closest) ? (size * 1.5) / closest : PIN_FAN_SCALE;
  return Math.min(PIN_FAN_SCALE, Math.max(scale * 2, needed));
};

/** The quiet line over the wall when a zoom out stops at the lowest zoom (`CAMERA_SCALE_MIN`), or a Fit can't show it all. */
export const FLOOR_HINT = 'This is as far out as the wall goes';
/** How long it stays, in ms. */
export const FLOOR_HINT_MS = 2000;

/**
 * Whether a camera change hits the zoom floor and the hint should show: a Fit that stops at its own lower floor (each
 * press), or a move that reaches the zoom floor from above (once: panning or zooming further out on it adds nothing).
 */
export const floorHintFor = (change: { kind: 'fit' | 'move'; from: number; to: number }): boolean => {
  if (change.kind === 'fit') return change.to <= CAMERA_FIT_SCALE_MIN + 1e-9;
  const onFloor = (scale: number): boolean => scale <= CAMERA_SCALE_MIN + 1e-9;
  return onFloor(change.to) && !onFloor(change.from);
};

/** Screen px a board label's controls reach above its 22 px line under a finger, to a 44 px target (sizes.css). */
export const LABEL_TOUCH_REACH = 22;

/** Widest a label of the rightmost column may grow past its artboard, screen px. */
export const LABEL_TAIL_MAX = 260;

/**
 * Screen width for an artboard's label: the artboard's width, plus the gap up to the next
 * column (`nextX`, world px; null for the rightmost column, which may run on to
 * `LABEL_TAIL_MAX`), so a zoomed-out phone column still reads "Home · Phone · 390×844".
 */
export const labelWidth = (rect: BoardRect, nextX: number | null, scale: number, spacing = 12): number => {
  const own = rect.w * scale;
  const room = nextX === null ? LABEL_TAIL_MAX : (nextX - rect.x) * scale - spacing;
  return Math.max(own, room);
};
