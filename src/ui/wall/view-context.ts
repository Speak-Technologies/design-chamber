// Seam S9: what a Phase 1 feature gets when the design view mounts it. Each `feature-*.ts` file
// exports `mount(ctx)`, called once after the wall is built, and returns a disposer that runs
// when the view closes. A feature fills a slot, listens, and calls the wall; it never edits
// `design-view.ts` or `wall.ts`.

import type { DesignDetailResponse } from '../../shared/api.ts';
import type { ActionContext } from '../components/actions.ts';
import type { Scope } from '../components/dom.ts';
import type { MenuEntry, SheetHandle } from '../components/kit.ts';
import type { NoticesHandle } from '../components/notices.ts';
import type { WallHandle } from './wall.ts';
import type { DirectionKeepPress } from './wall-types.ts';
import type { WallsState } from './walls-state.ts';

/** Empty, always-present elements the view lays out for features to fill. */
export type ViewSlots = {
  /** Full-screen toolbar, between the mode controls and the right-hand buttons (grows, may shrink to nothing). */
  statusSlot: HTMLElement;
  /** Over the wall inside the stage (`pointer-events: none`; children opt in), below popovers and sheets. */
  overlay: HTMLElement;
  /** A layout row under the wall, above the page edge; the wall shrinks and refits when it has content. */
  bottomDock: HTMLElement;
  /** Rail header row one, between the title and the menu. Detached on the full-screen page, which has room for full buttons. */
  compactActions: HTMLElement;
  /** Full-screen toolbar, between Comments and Versions: the Tweaks button goes here (empty and out of the layout while it has no content). */
  tweaksSlot: HTMLElement;
  /** Rail header row two, after the mode controls (it takes the free room, so a button here costs the title nothing). Detached on the full-screen page. */
  railTools: HTMLElement;
  /** Full-screen toolbar, after Comments: the References button goes here (out of the layout while empty). */
  referencesSlot: HTMLElement;
  /** The rail's Wall row, after Manage (the Layers button): room the tools row above does not have at 320 px. Detached on the full-screen page. */
  railRowSlot: HTMLElement;
  /** A row between the toolbar and the wall (inside the wall's column): the walls strip on the page, the Wall select on the rail. Out of the layout while empty. */
  wallBar: HTMLElement;
};

export type DrawerKind = 'comments' | 'versions' | 'tweaks' | 'references' | 'properties' | 'layers';
/** The drawers a feature fills (the view builds the sheet). */
export type FilledDrawerKind = 'tweaks' | 'references' | 'properties' | 'layers';

/** What a feature puts in a drawer's sheet: the view opens the sheet, the feature fills it and tears it down. */
export type DrawerContent = { dispose: () => void };

export type ViewContext = {
  slug: string;
  surface: 'panel' | 'page';
  isPage: boolean;
  /** The design as last loaded. */
  detail: () => DesignDetailResponse;
  /** Called after every new answer for this design has reached the view. Returns the unsubscribe function. */
  onDetail: (listener: () => void) => () => void;
  /** The saved version on show (read only), or null for the current design. */
  viewing: () => { id: string; compare: boolean } | null;
  onViewing: (listener: () => void) => () => void;
  wall: WallHandle;
  /** Which wall of a canvas is open, and the walls it has (Phase 4 C3). Inert on a page. */
  walls: WallsState;
  slots: ViewSlots;
  /**
   * The Comments, Versions and Tweaks drawers (a full-screen sheet in the rail; Tweaks is a bottom sheet there, the wall live above it).
   * `toggle` opens one, or closes it when it is the open one. `register` gives the Tweaks drawer its content (the view builds the sheet).
   */
  drawers: {
    toggle: (kind: DrawerKind) => void;
    active: () => DrawerKind | null;
    onChange: (listener: () => void) => () => void;
    register: (kind: FilledDrawerKind, fill: (sheet: SheetHandle) => DrawerContent) => () => void;
    /** Close whichever drawer is open. */
    close: () => void;
    /** The open drawer is the rail's bottom sheet (wall visible above it). */
    isBottomSheet: () => boolean;
    /** The open drawer covers the notices: a full-height sheet, or the rail's docked drawer at full height. */
    hidesNotices: () => boolean;
  };
  /**
   * Leaving the design (back, another design): each guard may answer false to keep the user here (Tweaks asks "Save your tweaks?").
   * Returns the function that removes the guard.
   */
  onBeforeLeave: (guard: () => Promise<boolean>) => () => void;
  /** A file drag is over a design frame (which never sees it in this document). Returns the unsubscribe function. */
  onDragFiles: (listener: () => void) => () => void;
  /** "Keep this one" was pressed on a direction row's board (Phase 2 §6.3). Returns the unsubscribe function. */
  onKeepDirection: (listener: (press: DirectionKeepPress) => void) => () => void;
  /**
   * A feature's entries in the viewer's ⋯ menu (Find on a phone, Show links, Play from here). `entries` is asked each time the menu opens;
   * the entries show before the menu's first divider, and a press on one of them reaches `select` with its id. Returns the remover.
   */
  menu: { register: (entries: () => readonly MenuEntry[], select: (id: string) => void) => () => void };
  /** Play from here (WP-C6): the view goes to Play and the camera to that screen (at `viewport` when it has a board there). */
  play: (screenId: string, viewport?: string) => void;
  /** The aria-live notices region (also a seam: transient notices, S7). */
  notices: NoticesHandle;
  actions: ActionContext;
  /** Disposed with the view. */
  scope: Scope;
};

/** A Phase 1 feature's entry point. The returned function undoes everything the mount did. */
export type FeatureMount = (ctx: ViewContext) => () => void;
