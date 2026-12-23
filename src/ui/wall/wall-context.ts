// The wall's shared state and read-only helpers. Every controller in `src/ui/wall/` receives one
// `WallContext`: the DOM roots, the options, the design data and the view flags (mode, version,
// pins shown, page view), plus small getters derived from them. The context holds state;
// controllers hold behaviour and never reach into each other's fields.
//
// Also here: `late`, the one-slot hook that lets `createWall` hand a controller something that is
// built after it (the wiring has a few such cycles; module imports never do).

import { commentsForArtboard } from '../../guest/anchoring.ts';
import type { DesignDetailResponse } from '../../shared/api.ts';
import type { BridgeMode } from '../../shared/bridge-protocol.ts';
import { PAGE_FILL_VIEWPORT_ID } from '../../shared/limits.ts';
import type { Comment, Screen, Viewport } from '../../shared/types.ts';
import { currentDevice } from '../components/device.ts';
import { createScope, h, type Scope } from '../components/dom.ts';
import { pinNumbers } from '../model/comments-model.ts';
import { inputWords } from '../model/input-words.ts';
import { liveBudget, pageComments, type Point } from '../model/wall-model.ts';
import { frameModeOf } from '../model/wall-input.ts';
import type { Artboard, Board, Rect, WallOptions } from './wall-types.ts';

export type WallContext = {
  readonly options: WallOptions;
  /** One frame, no pan or zoom: a page design's viewer, or the Present stage. */
  readonly pageMode: boolean;
  /** The Present stage (`presentation: 'present'`): one screen at one size, its frame in present mode. */
  readonly present: boolean;
  /** How many artboards may hold a loaded frame at once. */
  readonly liveBudget: number;
  readonly scope: Scope;
  readonly surface: HTMLElement;
  readonly world: HTMLElement;
  readonly labels: HTMLElement;
  readonly overlay: HTMLElement;
  /** Moves with `world`, over the drawings: the comment pins of a wall. Null on a page and the Present stage. */
  readonly pinWorld: HTMLElement | null;

  // Mutable view state. Controllers read it freely; the wall handle and the owning controller write it.
  detail: DesignDetailResponse;
  mode: BridgeMode;
  hidden: Set<string>;
  pageView: string;
  /** The saved version on show (read only), or null for the current design. */
  version: string | null;
  /** Split each artboard: the saved version left, the current design right. */
  compare: boolean;
  showPins: boolean;
  /** The inline text editor is open: the wall ignores presses and hover until it closes (the editor handles click-away itself). */
  editing: boolean;
  /** A screen action is running (Phase 2 §5.4): no new menu, no drag; `id` is the screen it is about (its label shows progress). */
  screensBusy: { id: string | null } | null;
  disposed: boolean;
  /** The surface's size in CSS px; the camera controller keeps it current. */
  surfaceSize: { w: number; h: number };

  /** The drawings on show, as boxes in world px: Fit and the map take them in (feature-draw.ts sets it). */
  drawn: () => readonly Rect[];

  readOnly: () => boolean;
  /** The Present stage covers this wall (it is started over it), so none of its frames is in sight. */
  covered: boolean;
  /** The mode a frame runs in (`frameModeOf`). Without a board: what the wall as a whole runs in. */
  frameMode: (board?: Pick<Board, 'away'> | null) => BridgeMode;
  comments: () => readonly Comment[];
  numbers: () => Map<string, number>;
  commentsOf: (art: Artboard) => Comment[];
  screens: () => readonly Screen[];
  fileOf: (screenId: string | null) => string;
  /** The viewport a page view shows; null for Full width or a viewport the design no longer has. */
  pageViewport: () => Viewport | null;
  size: () => { width: number; height: number };
  surfaceRect: () => DOMRect;
  /** A pointer event's position in surface px. */
  local: (event: { clientX: number; clientY: number }) => Point;
  /** A pin's diameter on screen (CSS `--dc-pin`); it stays the same at every zoom. */
  pinSize: () => number;
};

export const createWallContext = (options: WallOptions, initialDetail: DesignDetailResponse): WallContext => {
  const present = options.presentation === 'present';
  const pageMode = options.presentation !== 'wall';
  const mode: BridgeMode = present ? 'present' : 'edit';
  const world = h('div', { class: 'dc-wall-world' });
  // The comment pins of a wall, over the drawings (feature-draw.ts puts its layer between the two). A page's pins stay in its board.
  const pinWorld = pageMode ? null : h('div', { class: 'dc-pin-world' });
  const labels = h('div', { class: 'dc-wall-labels' });
  const overlay = h('div', { class: 'dc-wall-overlay' });
  const surface = h(
    'div',
    {
      class: 'dc-wall',
      tabindex: '0',
      role: 'application',
      'aria-roledescription': present ? 'presentation' : pageMode ? 'page preview' : 'canvas wall',
      'aria-label': present ? 'Screen on show' : inputWords(currentDevice().form)[pageMode ? 'page' : 'wall'],
      'data-mode': mode,
      'data-presentation': options.presentation,
    },
    world,
    pinWorld,
    labels,
    overlay,
  );

  const ctx: WallContext = {
    options,
    pageMode,
    present,
    liveBudget: liveBudget(currentDevice().form),
    scope: createScope(),
    surface,
    world,
    pinWorld,
    labels,
    overlay,
    detail: initialDetail,
    mode,
    hidden: new Set<string>(),
    pageView: options.initialPageView ?? PAGE_FILL_VIEWPORT_ID,
    version: null,
    compare: false,
    showPins: true,
    editing: false,
    screensBusy: null,
    disposed: false,
    surfaceSize: { w: 0, h: 0 },
    drawn: () => [],

    readOnly: () => ctx.version !== null,
    covered: false,
    frameMode: (board) => frameModeOf(ctx.mode, ctx.readOnly(), ctx.covered || board?.away === true),
    comments: () => ctx.detail.design.comments,
    numbers: () => pinNumbers(ctx.comments()),
    // A page shows every comment in every view: the bridge re-finds each element in the current layout.
    // The stage shows a canvas screen's own pins at the size on show, like its artboard on the wall.
    commentsOf: (art) => (pageMode && art.screen === null ? pageComments(ctx.comments()) : commentsForArtboard(ctx.comments(), art.screen?.id ?? null, art.viewport.id)),
    screens: () => ctx.detail.design.screens,
    fileOf: (screenId) =>
      screenId === null ? (ctx.detail.design.entry ?? 'index.html') : (ctx.screens().find((s) => s.id === screenId)?.file ?? `screens/${screenId}.html`),
    pageViewport: () => {
      const id = present ? (options.present?.target().viewport ?? '') : ctx.pageView;
      return id === PAGE_FILL_VIEWPORT_ID ? null : (ctx.detail.design.viewports.find((viewport) => viewport.id === id) ?? null);
    },
    size: () => ({ width: ctx.surfaceSize.w, height: ctx.surfaceSize.h }),
    surfaceRect: () => surface.getBoundingClientRect(),
    local: (event) => {
      const rect = ctx.surfaceRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    },
    pinSize: () => (options.compact ? 18 : 24),
  };
  return ctx;
};

/** A hook for something built after the controller that needs it. Calling it before `bind` throws. */
export type Late<T> = { (): T; bind: (value: T) => void };

export const late = <T>(name: string): Late<T> => {
  let bound: { value: T } | null = null;
  const get = (): T => {
    if (!bound) throw new Error(`The wall used ${name} before it was wired up.`);
    return bound.value;
  };
  return Object.assign(get, {
    bind: (value: T): void => {
      bound = { value };
    },
  });
};

/** Tells a board's frame the mode it runs in now; the key set goes with present only. */
export const postMode = (ctx: Pick<WallContext, 'frameMode' | 'options'>, board: Pick<Board, 'away' | 'main'>): void => {
  const mode = ctx.frameMode(board);
  const keys = ctx.options.present?.keys;
  board.main.post(mode === 'present' && keys ? { type: 'set-mode', mode, keys } : { type: 'set-mode', mode });
};
