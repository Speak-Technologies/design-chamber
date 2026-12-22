// One open design: the canvas wall (P2), the page viewer (P6) and the compact rail viewer
// (R2) are the same view with a different toolbar. It owns the toolbar, the wall, the comments
// and versions drawers, and the notices (remote files, saved export, viewing an old version).

import { mountSelect, mountTabs } from '@openchamber/sdk/ui';

import type { DesignDetailResponse } from '../../shared/api.ts';
import { HOST_CLIPBOARD_MAX, PAGE_FILL_VIEWPORT_ID } from '../../shared/limits.ts';
import { confirmDelete, continueInChat, copyHtml, copyPath, exportDesign, renameDesign, renameDialog, reveal, revealDesign, toast, type ActionContext } from '../components/actions.ts';
import { mountComments, type CommentsHandle } from '../components/comments-drawer.ts';
import { currentDevice } from '../components/device.ts';
import { openHelp } from '../model/device-model.ts';
import { mountDrawerDock, type DrawerSize } from '../components/drawer-dock.ts';
import { railDocksDrawers } from '../model/surface-model.ts';
import { createScope, debounce, errorText, h, replace } from '../components/dom.ts';
import { openAddToFolder } from '../components/folder-actions.ts';
import { mountDesignWarnings } from '../components/design-warnings.ts';
import { createNotices } from '../components/notices.ts';
import { sendOneComment } from '../components/send-comments.ts';
import { trackBottomSheet } from '../components/bottom-sheet.ts';
import { attachMenu, banner, bannerWithActions, btn, confirmDialog, iconBtn, loadingRow, openMenu, openSheet, type BtnHandle, type MenuEntry, type SheetHandle, type SheetVariant } from '../components/kit.ts';
import { createRestoreFlow } from '../components/restore-flow.ts';
import { mountVersions, type VersionsHandle } from '../components/versions-drawer.ts';
import type { Camera } from '../../guest/camera.ts';
import { renderSourceKey } from '../../guest/store.ts';
import { askSelfContained, client, guestHost, host, isServiceError, store } from '../guest.ts';
import { openInRail } from '../../guest/flows.ts';
import { createPartOpener, partOpenNotice } from '../../guest/open-part.ts';
import { inputWords } from '../model/input-words.ts';
import { askRequestToast } from '../model/ask-bar-model.ts';
import { viewportLabel, viewportSize, zoomPercent } from '../model/format.ts';
import { readDirectionViewports } from '../model/directions-model.ts';
import { createListeners } from '../model/listeners.ts';
import { ASK_FOR_TWEAKS_TEXT, TWEAKS_SUBTITLE, TWEAKS_TITLE, tweaksSheetVariant } from '../model/tweaks-model.ts';
import { NARROW_RAIL_QUERY, RAIL_WORDS_QUERY, viewerMenuEntries } from '../model/viewer-menu.ts';
import { viewingBanner } from '../model/versions-model.ts';
import { pageViewOptions, remoteBannerHidden, remoteNotice, resolvePageView, shortUrl } from '../model/wall-model.ts';
import * as arrangeFeature from './feature-arrange.ts';
import * as askBar from './feature-ask-bar.ts';
import * as drawFeature from './feature-draw.ts';
import { drawingSeamFor } from './drawing-seam.ts';
import * as linkCardsFeature from './feature-link-cards.ts';
import * as sizesFeature from './feature-sizes.ts';
import * as wallsFeature from './feature-walls.ts';
import { createWallsState } from './walls-state.ts';
import { includeWallsEntry, openTab, presentScope, presentTitle, wallPrefsKey } from '../model/walls-model.ts';
import { askBarFor } from './feature-ask-bar.ts';
import * as references from './feature-references.ts';
import * as buildStrip from './feature-build-strip.ts';
import { easeShift } from './shift-ease.ts';
import * as checks from './feature-checks.ts';
import * as checkMarkers from './feature-check-markers.ts';
import * as directions from './feature-directions.ts';
import * as editText from './feature-edit-text.ts';
import * as findability from './feature-findability.ts';
import { createPageData } from './feature-page-state.ts';
import * as screens from './feature-screens.ts';
import * as system from './feature-system.ts';
import * as tweaks from './feature-tweaks.ts';
import * as find from './feature-find.ts';
import * as layers from './feature-layers.ts';
import * as links from './feature-links.ts';
import * as guides from './feature-guides.ts';
import * as measure from './feature-measure.ts';
import * as properties from './feature-properties.ts';
import type { DrawerContent, DrawerKind, FeatureMount, FilledDrawerKind, ViewContext } from './view-context.ts';
import type { DirectionKeepPress } from './wall-types.ts';
import { createWall, type WallHandle, type WallOptions } from './wall.ts';
import { presentStorageKey, presentSurfaceOf, readPresentChoice, type PresentChoice } from '../../shared/present-sequence.ts';
import { NOTHING_TO_PRESENT, presentOffReason, presentStartEntries } from '../model/present-model.ts';
import { mountPresent, type PresentHandle } from '../present/present-view.ts';
import { createPictureExports, type PictureExports } from '../export/picture-exports.ts';
import { createDesignHandoff, type DesignHandoff } from '../handoff/design-handoff.ts';
import { wallShowAt } from '../model/export-sheet-model.ts';
import { REFS_COPY } from '../model/references-model.ts';

export type DesignViewOptions = {
  slug: string;
  surface: 'panel' | 'page';
  actions: ActionContext;
  onBack: () => void;
  /**
   * How the design opens. `comment` (a Work Status "Comment" or a chat block) starts in Edit with
   * Comment pressed, so the next click pins a comment; `present` (B15-1) starts Present once the design is
   * there; `view` keeps the default (pages open in Play, canvases in Edit).
   */
  startIn?: 'view' | 'comment' | 'present';
  /** The compact viewer's footer line (where the full-screen page is); null or absent shows none. */
  hint?: string | null;
};

export type DesignViewHandle = {
  el: HTMLElement;
  /** Switch to Edit with Comment pressed: the design is already open and a "Comment" request arrived for it. */
  startComment: () => void;
  /** Start Present (Phase 3 AD-10): the design is already open and a "Present" request arrived for it. */
  startPresent: () => void;
  /**
   * The user is about to leave this design (back to the list, or another design). Resolves false when a guard keeps them
   * here (unsaved tweaks: "Save your tweaks?" and they chose Keep editing). Nothing is disposed either way.
   */
  beforeLeave: () => Promise<boolean>;
  dispose: () => void;
};

/**
 * Per-design view settings in `host.storage` `view:<slug>`; `pageView` is checked against the design's viewports when it is used.
 * `directionViewport` is the size each direction row is shown at, by its original's screen id (an unknown id shows the first size);
 * `flowViewport` the same for each flow row, by the flow's key (a renamed flow has a new key and shows its default); `rowViewport`
 * the same for each row group, by the row's key, kept apart so a "Home" row and a "Home" flow never share a size.
 */
type Prefs = { hidden: string[]; camera: Camera | null; pageView: unknown; directionViewport: Record<string, string>; flowViewport: Record<string, string>; rowViewport: Record<string, string> };
type Drawer = { kind: DrawerKind; sheet: SheetHandle; handle: CommentsHandle | VersionsHandle | DrawerContent; stop: (() => void) | null };

/** How long the "Export saved" notice stays (it holds while the pointer or focus is on it). */
const EXPORT_NOTICE_MS = 15_000;

/**
 * Remote-files banners the user hid, by design slug: the blocked URLs on screen at the time.
 * Module scope, so it lasts while the extension runs (closing and reopening the design keeps it).
 */
const hiddenRemote = new Map<string, readonly string[]>();

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const readPrefs = (raw: unknown): Prefs => {
  if (!isRecord(raw)) return { hidden: [], camera: null, pageView: null, directionViewport: {}, flowViewport: {}, rowViewport: {} };
  const hidden = Array.isArray(raw.hidden) ? raw.hidden.filter((entry): entry is string => typeof entry === 'string') : [];
  const camera = isRecord(raw.camera) && typeof raw.camera.x === 'number' && typeof raw.camera.y === 'number' && typeof raw.camera.scale === 'number' ? { x: raw.camera.x, y: raw.camera.y, scale: raw.camera.scale } : null;
  return { hidden, camera, pageView: raw.pageView, directionViewport: readDirectionViewports(raw.directionViewport), flowViewport: readDirectionViewports(raw.flowViewport), rowViewport: readDirectionViewports(raw.rowViewport) };
};

/** A saved choice by its key, own keys only: a flow named "constructor" or "__proto__" reads as unset, never as the prototype's. */
const savedChoice = (saved: Record<string, string>, key: string): string | undefined => (Object.hasOwn(saved, key) ? saved[key] : undefined);

export const mountDesignView = (options: DesignViewOptions): DesignViewHandle => {
  const { slug } = options;
  const compact = options.surface === 'panel';
  /** The rail of a computer or tablet: its drawers dock under the wall and its header has everything the page's has. */
  const fullRail = railDocksDrawers(currentDevice().form, options.surface);
  const scope = createScope();
  const el = h('div', { class: 'dc-design', 'data-surface': options.surface, 'data-docks': fullRail ? 'true' : null });
  let disposed = false;
  let built: Built | null = null;
  let building = false;

  type Built = { apply: (data: DesignDetailResponse) => void; startComment: () => void; startPresent: () => void; beforeLeave: () => Promise<boolean>; dispose: () => void };
  // Set by `startIn: 'comment'`, or by `startComment` while the design is still loading.
  let wantComment = options.startIn === 'comment';
  // The same for Present (B15-1): started once the wall is built.
  let wantPresent = options.startIn === 'present';
  /** Where Present runs from this view: the rail's layout on the rail and on a phone, the page's otherwise (AD-10). */
  const presentSurface = presentSurfaceOf(options.surface, currentDevice().form);

  const stateOf = () => {
    const open = store.getState().open;
    return open?.slug === slug ? open : null;
  };

  const backButton = (label: string): HTMLElement => btn({ label, variant: 'ghost', icon: 'back', onClick: options.onBack }).el;

  const showMessage = (...children: Array<Node | null>): void => {
    el.replaceChildren(h('div', { class: 'dc-design-state' }, h('div', { class: 'dc-state-bar' }, backButton(compact ? 'Designs' : 'Library')), h('div', { class: 'dc-state-body' }, ...children)));
  };

  const build = async (first: DesignDetailResponse): Promise<void> => {
    building = true;
    const [rawPrefs, rawPresent, rawWalls] = await Promise.all([host.storage.get(`view:${slug}`), host.storage.get(presentStorageKey(presentSurface, slug)), host.storage.get(wallPrefsKey(slug))]);
    const prefs = readPrefs(rawPrefs);
    building = false;
    if (disposed) return;
    const bscope = createScope();
    let data = first;
    const design = (): DesignDetailResponse['design'] => data.design;
    const isPage = first.design.kind === 'page';
    // Which wall is open and the camera of each (Phase 4 AD-C4); inert on a page.
    const walls = createWallsState({ slug, isPage, raw: rawWalls, first });

    let mode: 'edit' | 'play' = isPage && !wantComment ? 'play' : 'edit';
    let hidden = new Set(prefs.hidden.filter((id) => first.design.viewports.some((viewport) => viewport.id === id)));
    if (hidden.size >= first.design.viewports.length) hidden = new Set();
    // A page opens the way it was last viewed; Full width when that view is gone.
    let pageView: string = resolvePageView(prefs.pageView, first.design.viewports);
    let showPins = false;
    let viewing: { id: string; compare: boolean } | null = null;
    let drawer: Drawer | null = null;
    // Seam S9: feature mounts hear about these.
    const detailListeners = createListeners();
    const viewingListeners = createListeners();
    const drawerListeners = createListeners();
    let htmlChars: number | null = null;

    let directionViewport = prefs.directionViewport;
    let flowViewport = prefs.flowViewport;
    let rowViewport = prefs.rowViewport;
    const savePrefs = debounce((camera: Camera | null) => {
      void host.storage.set(`view:${slug}`, { hidden: [...hidden], camera, pageView, directionViewport, flowViewport, rowViewport });
    }, 500);
    // "Keep this one" presses from the wall's direction rows go to the directions feature (seam S9).
    const keepListeners = createListeners<[DirectionKeepPress]>();
    const dragFilesListeners = createListeners();

    const zoomLabel = btn({ label: '100%', variant: 'ghost', size: 'xs', title: 'Reset zoom to 100%', onClick: () => wall.zoomReset() });
    zoomLabel.el.classList.add('dc-zoom-label');

    // ---------------------------------------------------------------- wall
    const stage = h('div', { class: 'dc-stage' });
    // Seams S1 to S3 and S8: empty slots the Phase 1 features fill (styles.css keeps them out of the layout while empty).
    const slots = {
      statusSlot: h('div', { class: 'dc-status-slot' }),
      overlay: h('div', { class: 'dc-stage-overlay' }),
      bottomDock: h('div', { class: 'dc-bottom-dock' }),
      compactActions: h('div', { class: 'dc-compact-actions' }),
      tweaksSlot: h('span', { class: 'dc-tweaks-slot' }),
      railTools: h('span', { class: 'dc-rail-tools' }),
      referencesSlot: h('span', { class: 'dc-references-slot' }),
      wallBar: h('div', { class: 'dc-wall-bar' }),
      railRowSlot: h('span', { class: 'dc-rail-row-slot' }),
    };
    // Set once the drawers exist; on a narrow page the dock is laid over the wall (styles.css).
    let dockEl: HTMLElement | null = null;
    // Saved page data (feature 19) is registered before the wall exists, so no live frame is made before its data is read.
    const pageData = createPageData({ slug, wall: () => wall, dialogHost: options.actions.host, title: () => design().title, viewing: () => viewing !== null });
    // What a comment card does, on the wall and on the Present stage alike.
    let present: PresentHandle | null = null;
    // A click on an embedded data part (AD-D18): one opener per view, so its one-at-a-time rule holds across frames.
    const openPart = createPartOpener({ client, open: (target) => openInRail({ client, host: guestHost.client }, target, 'view') });
    const commentHandlers: Pick<WallOptions, 'createComment' | 'updateComment' | 'deleteComment' | 'onExternal' | 'onNotice' | 'onOpenPart'> = {
      createComment: async (body) => {
        await store.addComment(slug, body);
      },
      updateComment: async (id, patch) => {
        await store.updateComment(slug, id, patch);
      },
      deleteComment: async (id) => {
        await store.deleteComment(slug, id);
      },
      onExternal: (url) =>
        confirmDialog(options.actions.host, {
          title: 'Open this link in your browser?',
          body: h('p', null, h('code', { class: 'dc-path' }, url)),
          confirmLabel: 'Open in browser',
          onConfirm: async () => {
            await host.openUrl(url);
          },
        }),
      onNotice: (message) => toast('info', message),
      onOpenPart: (ref) => {
        openPart(ref).then(
          (outcome) => {
            const notice = partOpenNotice(outcome, openHelp(currentDevice(), false).notHere);
            if (notice !== null) toast('info', notice);
          },
          (error: unknown) => toast('error', `Couldn’t open that data page. ${errorText(error)}`),
        );
      },
    };
    /** Px the canvas's bottom row covers. The wall asks while it is being made, before there is a row. */
    let rowHeight = (): number => 0;
    const wall: WallHandle = createWall(
      {
        slug,
        compact,
        presentation: isPage ? 'page' : 'wall',
        initialPageView: pageView,
        coveredRight: () => (!fullRail && dockEl && !dockEl.hidden && getComputedStyle(dockEl).position === 'absolute' ? dockEl.offsetWidth : 0),
        // The rail's Tweaks sheet sits over the bottom of the view; what it covers of the wall is where the sheet's top meets the stage.
        coveredBottom: () => {
          const row = rowHeight();
          if (drawer?.sheet.el.dataset.variant !== 'bottom') return row;
          const panel = drawer.sheet.el.querySelector('.dc-sheet-panel');
          return panel ? Math.max(row, stage.getBoundingClientRect().bottom - panel.getBoundingClientRect().top) : row;
        },
        initialCamera: isPage ? null : walls.initialCamera(prefs.camera),
        openWall: () => walls.open(),
        screenCounts: () => {
          const current = walls.view();
          return current === null ? null : { all: data.design.screens.length, open: openTab(current).total };
        },
        directionViewport: (of) => savedChoice(directionViewport, of),
        onDirectionViewport: (of, viewportId) => {
          directionViewport = { ...directionViewport, [of]: viewportId };
          savePrefs(wall.getCamera());
        },
        flowViewport: (key) => savedChoice(flowViewport, key),
        onFlowViewport: (key, viewportId) => {
          flowViewport = { ...flowViewport, [key]: viewportId };
          savePrefs(wall.getCamera());
        },
        rowViewport: (key) => savedChoice(rowViewport, key),
        onRowViewport: (key, viewportId) => {
          rowViewport = { ...rowViewport, [key]: viewportId };
          savePrefs(wall.getCamera());
        },
        onKeepDirection: keepListeners.emit,
        onDragFiles: dragFilesListeners.emit,
        onScale: (next) => zoomLabel.set({ label: zoomPercent(next) }),
        onCameraSettled: (camera) => {
          savePrefs(camera);
          walls.cameraSettled(camera);
        },
        ...commentHandlers,
        // Seam S6: "Send this" on a thread card (checks the comment is still open, saves an edited text, sends it alone).
        onSendComment: (id, body) => sendOneComment(slug, id, body, wall.anchorStates()),
        // P on the wall starts Present (AD-10).
        onPresentKey: () => startPresent(),
        onStatus: () => {
          paintNotices();
          if (drawer?.kind === 'comments') (drawer.handle as CommentsHandle).refresh();
        },
      },
      walls.scoped(first),
    );
    walls.bind(wall, () => data);
    rowHeight = () => drawingSeamFor(wall)?.rowHeight() ?? 0;
    stage.append(wall.el, slots.overlay);
    wall.setMode(mode);
    wall.setShowPins(showPins);
    if (!isPage) wall.setHiddenViewports([...hidden]);

    // ---------------------------------------------------------------- toolbar controls
    const zoomOut = iconBtn({ icon: 'minus', label: 'Zoom out', size: 'sm', onClick: () => wall.zoomStep(1 / 1.25) });
    const zoomIn = iconBtn({ icon: 'plus', label: 'Zoom in', size: 'sm', onClick: () => wall.zoomStep(1.25) });
    const fit = btn({ label: 'Fit', variant: 'ghost', size: 'xs', icon: 'fit', title: inputWords(currentDevice().form).fit, onClick: () => wall.fit() });
    const zoomGroup = h('div', { class: 'dc-group', role: 'group', 'aria-label': 'Zoom' }, zoomOut, zoomLabel.el, zoomIn, fit.el);

    const modeHost = h('div', { class: 'dc-mode' });
    const modeTabs = mountTabs(modeHost, {
      items: [
        { id: 'edit', label: 'Edit' },
        { id: 'play', label: 'Play' },
      ],
      activeId: mode,
      trackBackground: true,
      onChange: (id) => setMode(id === 'play' ? 'play' : 'edit'),
    });
    modeHost.title = 'Edit: click an element to comment. Play: use the design like a prototype.';
    bscope.add(() => modeTabs.dispose());

    const togglePins = (): void => {
      showPins = !showPins;
      pinsToggle.set({ pressed: showPins });
      wall.setShowPins(showPins);
    };
    const pinsToggle = btn({ label: 'Pins', variant: 'ghost', size: 'xs', icon: 'comment', pressed: showPins, title: 'Show comment pins while playing', onClick: togglePins });
    pinsToggle.el.hidden = mode !== 'play' || isPage;

    const commentMode = btn({ label: 'Comment', variant: 'outline', size: 'sm', icon: 'cursor', pressed: false, title: 'Click an element to pin a comment to it', onClick: () => setMode(mode === 'edit' ? 'play' : 'edit') });

    const setMode = (next: 'edit' | 'play'): void => {
      if (viewing) return;
      mode = next;
      wall.setMode(next);
      modeTabs.update({ activeId: next });
      commentMode.set({ pressed: next === 'edit' });
      pinsToggle.el.hidden = next !== 'play' || isPage;
    };

    // ---------------------------------------------------------------- Present (Phase 3 AD-10, B15-1, B15-5)
    /** What this surface remembers for Present on this design (`present:<surface>:<slug>`), read against the sizes it has now. */
    let presentRaw: unknown = rawPresent;
    const presentChoice = (): PresentChoice | null => readPresentChoice(presentRaw, design().viewports, presentSurface);
    const savePresentChoice = (choice: PresentChoice): void => {
      presentRaw = choice;
      void host.storage.set(presentStorageKey(presentSurface, slug), choice);
    };
    const presentWalls = () => {
      const current = walls.view();
      return current === null ? null : presentScope(current, walls.includeOthers());
    };
    const presentReason = (): string | null => presentOffReason(data, presentChoice(), presentWalls());
    const presentTitleNow = (): string => presentTitle(walls.view(), walls.includeOthers());
    // The full-screen page: Present with a chevron for the size and Include directions. The rail: an icon in the tools row
    // (the ⋯ menu carries it under 360 px and on a phone, viewer-menu.ts).
    const presentButton = btn({ label: 'Present', variant: 'outline', size: 'sm', icon: 'present', title: presentTitleNow(), onClick: () => startPresent() });
    const presentChevron = iconBtn({ icon: 'chevron', label: 'Present options', size: 'sm', onClick: () => undefined });
    const presentEntries = (): MenuEntry[] => {
      const choice = presentChoice();
      const current = walls.view();
      return [
        ...presentStartEntries({ viewports: design().viewports, viewport: choice?.viewport ?? '', canvas: !isPage, hasDirections: design().screens.some((screen) => screen.direction !== undefined), includeDirections: choice?.includeDirections ?? false }),
        ...(current === null ? [] : includeWallsEntry(current, walls.includeOthers())),
      ];
    };
    const pickPresent = (id: string): void => {
      const choice = presentChoice();
      if (!choice) return toast('info', NOTHING_TO_PRESENT);
      if (id === 'directions') {
        savePresentChoice({ ...choice, includeDirections: !choice.includeDirections });
        toast('info', choice.includeDirections ? 'Present will show Current only.' : 'Present will include directions.');
        return;
      }
      if (id === 'walls') {
        walls.setIncludeOthers(!walls.includeOthers());
        toast('info', walls.includeOthers() ? 'Present will go through every wall.' : 'Present will show the open wall only.');
        return;
      }
      if (id.startsWith('size:')) startPresent({ viewport: id.slice('size:'.length) });
    };
    attachMenu(presentChevron, presentEntries, pickPresent);
    const presentGroup = h('div', { class: 'dc-present-entry dc-split', role: 'group', 'aria-label': 'Present' }, presentButton.el, presentChevron);
    const railPresent = iconBtn({ icon: 'present', label: 'Present', size: 'sm', onClick: () => startPresent() });
    // From 400 px the rail's Present is the page's split button: its chevron holds the size and direction choices.
    const railChevron = iconBtn({ icon: 'chevron', label: 'Present options', size: 'sm', onClick: () => undefined });
    railChevron.setAttribute('aria-haspopup', 'menu');
    attachMenu(railChevron, presentEntries, pickPresent);
    const railPresentGroup = fullRail ? h('div', { class: 'dc-present-entry dc-rail-present', role: 'group', 'aria-label': 'Present' }, railPresent, railChevron) : railPresent;
    if (!fullRail) railPresent.classList.add('dc-present-entry');
    // Hand off (Phase 3 item 16) sits beside Present on the full-screen page; the button is made with the notices below.
    const handoffSlot = h('span', { class: 'dc-handoff-slot' });
    const paintPresentEntry = (): void => {
      const reason = presentReason();
      presentButton.set({ disabled: reason !== null, title: reason ?? presentTitleNow() });
      railPresent.disabled = reason !== null;
      railPresent.title = reason ?? presentTitleNow();
      railPresent.setAttribute('aria-label', reason === null ? 'Present' : `Present. ${reason}`);
    };

    bscope.add(walls.onChange(paintPresentEntry));

    /** The view's own parts that Present covers; inert while it is up, so Tab never reaches behind the stage. */
    let coveredByPresent: HTMLElement[] = [];
    const startPresent = (override: Partial<PresentChoice> = {}): void => {
      if (present) return;
      const base = presentChoice();
      if (base === null) return toast('info', NOTHING_TO_PRESENT);
      const choice: PresentChoice = { ...base, ...override };
      // A drawer or an empty card would sit under the stage: they go (a card's words stay as its draft).
      if (drawer) closeDrawer();
      wall.closeCard();
      const handle = mountPresent({
        slug,
        surface: presentSurface,
        compact,
        detail: () => data,
        onDetail: detailListeners.add,
        viewing: viewing ? { id: viewing.id } : null,
        choice,
        walls: presentWalls,
        startScreen: wall.selectedScreen(),
        comments: { ...commentHandlers, onSendComment: (id, body) => sendOneComment(slug, id, body, present?.anchorStates() ?? {}) },
        build: buildStrip.buildActivityFor(wall),
        attachPageData: pageData.attachWall,
        onChoice: savePresentChoice,
        onMessage: (text) => toast('info', text),
        onExit: () => {
          present = null;
          for (const part of coveredByPresent) part.inert = false;
          coveredByPresent = [];
          delete el.dataset.presenting;
          wall.setCovered(false);
          paintPresentEntry();
          wall.focus();
        },
      });
      if (!handle) return;
      present = handle;
      if (Object.keys(override).length > 0) savePresentChoice(choice);
      coveredByPresent = [...el.children].filter((child): child is HTMLElement => child instanceof HTMLElement && !child.inert);
      for (const part of coveredByPresent) part.inert = true;
      el.dataset.presenting = 'true';
      wall.setCovered(true);
      el.append(handle.el);
    };

    const chipHost = h('div', { class: 'dc-chips', role: 'group', 'aria-label': 'Device sizes shown' });
    const toggleSize = (id: string): void => {
      const next = new Set(hidden);
      if (!next.delete(id)) {
        if (design().viewports.length - next.size <= 1) {
          toast('info', 'Keep at least one device size visible.');
          return;
        }
        next.add(id);
      }
      hidden = next;
      wall.setHiddenViewports([...hidden]);
      savePrefs(wall.getCamera());
      paintChips();
    };
    const paintChips = (): void => {
      chipHost.replaceChildren();
      for (const viewport of design().viewports) {
        const on = !hidden.has(viewport.id);
        const chip = btn({
          label: viewport.label,
          variant: 'outline',
          size: 'xs',
          pressed: on,
          title: `${viewportLabel(viewport)}. ${on ? 'Click to hide' : 'Click to show'}`,
          onClick: () => toggleSize(viewport.id),
        });
        chip.el.dataset.chip = on ? 'on' : 'off';
        chipHost.append(chip.el, h('span', { class: 'dc-chip-size' }, viewportSize(viewport)));
      }
    };
    // The rail has one Sizes button with the same choices in its menu.
    const railSizes = fullRail && !isPage ? btn({ label: 'Sizes', variant: 'ghost', size: 'xs', chevron: true, title: 'Device sizes shown', onClick: () => undefined }) : null;
    if (railSizes !== null) {
      railSizes.el.classList.add('dc-rail-sizes');
      railSizes.el.setAttribute('aria-haspopup', 'menu');
      attachMenu(railSizes.el, () => design().viewports.map((viewport): MenuEntry => ({ id: viewport.id, label: viewport.label, hint: viewportSize(viewport), checked: !hidden.has(viewport.id) })), toggleSize);
    }

    // Page "View": Full width like a browser tab, or one of the design's viewports at its width.
    const viewportHost = h('div', { class: 'dc-viewport-select', title: 'Full width fills the viewer. A device size shows the page at that width.' });
    const showPageView = (id: string): void => {
      pageView = id;
      wall.setPageView(id);
      viewportSelect.update({ value: id });
    };
    const viewportSelect = mountSelect(viewportHost, {
      label: 'View',
      value: pageView,
      options: pageViewOptions(first.design.viewports),
      onChange: (id) => {
        showPageView(id);
        savePrefs(null);
      },
    });
    bscope.add(() => viewportSelect.dispose());
    const paintViewportOptions = (): void => {
      viewportSelect.update({ options: pageViewOptions(design().viewports), value: pageView });
    };

    const commentsButton = btn({ label: 'Comments', variant: 'outline', size: 'sm', icon: 'comment', onClick: () => toggleDrawer('comments') });
    const versionsButton = btn({ label: 'Versions', variant: 'outline', size: 'sm', icon: 'history', onClick: () => toggleDrawer('versions') });
    const chatButton = btn({ label: 'Continue in chat', variant: 'default', size: 'sm', icon: 'chat', onClick: () => void continueInChat(slug) });

    const exportMenu = btn({ label: 'Export', variant: 'outline', size: 'sm', icon: 'download', chevron: true, onClick: () => undefined });
    const copyMenu = btn({ label: 'Copy', variant: 'outline', size: 'sm', icon: 'copy', chevron: true, onClick: () => undefined });
    const moreButton = iconBtn({ icon: 'more', label: 'More actions', onClick: () => undefined });

    const doExport = async (format: 'zip' | 'html', screen?: string): Promise<void> => {
      const done = await exportDesign(slug, format, screen);
      if (!done) return;
      const { path } = done;
      notices.setTransient('export', banner({ tone: 'success', title: 'Export saved', body: path, action: { label: 'Show in folder', onClick: () => void reveal(path) } }), EXPORT_NOTICE_MS);
    };

    const pickScreenThenExport = (anchor: HTMLElement): void => {
      const screens = design().screens;
      if (screens.length <= 1) {
        void doExport('html', screens[0]?.id);
        return;
      }
      openMenu(anchor, screens.map((screen) => ({ id: screen.id, label: screen.title })), (id) => void doExport('html', id));
    };

    const ref = () => ({ slug, title: design().title, kind: design().kind, sessionId: design().sessionId });
    const rename = (): void => renameDialog(options.actions.host, ref());

    /** The Tweaks icon button's own name ("Tweaks" or "Tweaks, unsaved changes") while the rail is too narrow to show it; null otherwise. */
    const railTweaksLabel = (): string | null => {
      if (!compact || !window.matchMedia(NARROW_RAIL_QUERY).matches) return null;
      const button = slots.compactActions.querySelector<HTMLElement>('.dc-tweaks-btn');
      return button && !button.hidden ? (button.getAttribute('aria-label') ?? 'Tweaks') : null;
    };

    const menuFeatures: Array<{ entries: () => readonly MenuEntry[]; select: (id: string) => void }> = [];
    /** Features' entries go before the menu's first divider (or first, with a divider after, when there is none). */
    const withFeatureEntries = (base: MenuEntry[]): MenuEntry[] => {
      const extra = menuFeatures.flatMap((feature) => feature.entries());
      if (extra.length === 0) return base;
      const at = base.findIndex((entry) => 'separator' in entry);
      return at < 0 ? [...extra, { separator: true }, ...base] : [...base.slice(0, at), ...extra, ...base.slice(at)];
    };
    const moreEntries = (): MenuEntry[] =>
      withFeatureEntries(viewerMenuEntries({
        compact,
        isPage,
        copyHtmlTooLarge: htmlChars !== null && htmlChars > HOST_CLIPBOARD_MAX,
        askForTweaks: design().tweaks.length === 0 && viewing === null,
        railTweaks: railTweaksLabel(),
        pageData: pageData.entry(),
        phone: currentDevice().form === 'phone',
        // Present is in the rail's menu at every width (the header adds its icon from 360 px, a phone has only this).
        present: compact ? { reason: presentReason() } : null,
        presentChoices: fullRail && presentReason() === null && window.matchMedia(RAIL_WORDS_QUERY).matches === false ? presentEntries() : [],
        pins: fullRail && !isPage && mode === 'play' ? { on: showPins } : null,
        pictures: compact ? pictures.railEntries() : undefined,
        handoff: compact ? handoff.entry() : undefined,
        layers: currentDevice().form === 'phone',
      }));

    const onMore = (id: string): void => {
      for (const feature of menuFeatures) {
        if (feature.entries().some((entry) => 'id' in entry && entry.id === id)) {
          feature.select(id);
          return;
        }
      }
      if (id.startsWith('size:')) return pickPresent(id);
      switch (id) {
        case 'chat':
          void continueInChat(slug);
          return;
        case 'present':
          startPresent();
          return;
        case 'pins':
          togglePins();
          return;
        case 'directions':
        case 'walls':
          pickPresent(id);
          return;
        case 'tweaks':
          toggleDrawer('tweaks');
          return;
        case 'references':
          toggleDrawer('references');
          return;
        case 'layers':
          toggleDrawer('layers');
          return;
        case 'ask-tweaks': {
          // Words for the ask bar, not sent: the user adds what they want and presses Send.
          const bar = askBarFor(wall);
          bar?.setText(ASK_FOR_TWEAKS_TEXT);
          bar?.focus();
          return;
        }
        case 'zip':
          void doExport('zip');
          return;
        case 'html':
          if (isPage) void doExport('html');
          else pickScreenThenExport(moreButton);
          return;
        case 'png':
        case 'pdf':
        case 'pptx':
          pictures.pick(id);
          return;
        case 'handoff':
          handoff.open();
          return;
        case 'copy-html':
          void copyHtml(slug);
          return;
        case 'page-data':
          pageData.confirmClear();
          return;
        case 'path':
          void copyPath(slug);
          return;
        case 'add-to-folder':
          openAddToFolder(options.actions.host, ref());
          return;
        case 'reveal':
          void revealDesign(slug);
          return;
        case 'rename':
          rename();
          return;
        case 'delete':
          confirmDelete(options.actions, ref());
          return;
      }
    };
    attachMenu(moreButton, moreEntries, onMore);
    // The page's Export button, and the rail's from 440 px: one menu.
    const exportEntries = (): MenuEntry[] => [...pictures.menu(), { separator: true }, handoff.entry()];
    const pickExport = (anchor: HTMLElement) => (id: string): void => {
      if (id === 'zip') void doExport('zip');
      else if (id === 'html') {
        if (isPage) void doExport('html');
        else pickScreenThenExport(anchor);
      } else if (id === 'png' || id === 'pdf' || id === 'pptx') pictures.pick(id);
      else if (id === 'handoff') handoff.open();
    };
    attachMenu(exportMenu.el, exportEntries, pickExport(exportMenu.el));
    attachMenu(
      copyMenu.el,
      () => {
        const tooBig = htmlChars !== null && htmlChars > HOST_CLIPBOARD_MAX;
        return [
          { id: 'html', label: 'Copy HTML', disabled: tooBig, hint: tooBig ? 'too large to copy' : undefined },
          { id: 'path', label: 'Copy path' },
        ];
      },
      (id) => void (id === 'html' ? copyHtml(slug) : copyPath(slug)),
    );

    // ---------------------------------------------------------------- title
    const titleInput = h('input', { class: 'dc-title-input', type: 'text', 'aria-label': 'Design name', spellcheck: 'false', maxlength: '120' });
    titleInput.value = first.design.title;
    const commitTitle = async (): Promise<void> => {
      const next = titleInput.value.trim();
      if (next === design().title) return;
      try {
        await renameDesign(slug, next);
      } catch (error) {
        toast('error', `Couldn’t rename. ${errorText(error)}`);
        titleInput.value = design().title;
      }
    };
    titleInput.addEventListener('blur', () => {
      void commitTitle();
      endRename();
    });
    titleInput.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== 'Escape') return;
      event.preventDefault();
      if (event.key === 'Escape') titleInput.value = design().title;
      const inRail = titleButton !== null;
      titleInput.blur();
      if (inRail) titleButton.focus();
    });

    // The rail has no room for a field beside its title: pressing the title opens the same field across the header row.
    const titleButton = fullRail ? h('button', { type: 'button', class: 'dc-title-btn', title: 'Rename this design' }, first.design.title) : null;
    const titleText = h('h1', { class: 'dc-title-text', title: first.design.title }, titleButton ?? first.design.title);
    const endRename = (): void => {
      if (titleButton === null) return;
      delete titleText.parentElement?.dataset.renaming;
      titleInput.remove();
    };
    titleButton?.addEventListener('click', () => {
      titleInput.value = design().title;
      titleText.after(titleInput);
      if (titleText.parentElement) titleText.parentElement.dataset.renaming = 'true';
      titleInput.focus();
      titleInput.select();
    });

    // ---------------------------------------------------------------- toolbar layout
    const back = btn({ label: compact ? 'Designs' : 'Library', variant: 'ghost', size: 'sm', icon: 'back', onClick: options.onBack });
    let toolbar: HTMLElement;
    if (compact) {
      toolbar = h(
        'header',
        { class: 'dc-toolbar dc-toolbar-compact' },
        h('div', { class: 'dc-toolbar-row' }, iconBtn({ icon: 'back', label: 'Back to designs', onClick: options.onBack }), titleText, slots.compactActions, moreButton),
        // A page never pans or zooms, so its second row has no zoom group.
        isPage
          ? h('div', { class: 'dc-toolbar-row dc-toolbar-tools' }, viewportHost, commentMode.el, slots.railTools, railPresentGroup)
          : h('div', { class: 'dc-toolbar-row dc-toolbar-tools' }, modeHost, slots.railTools, zoomGroup, railSizes?.el ?? null, railPresentGroup),
      );
    } else if (isPage) {
      toolbar = h(
        'header',
        { class: 'dc-toolbar' },
        h('div', { class: 'dc-toolbar-group' }, back.el, titleInput),
        h('div', { class: 'dc-toolbar-group' }, viewportHost, commentMode.el, presentGroup, handoffSlot),
        slots.statusSlot,
        h('div', { class: 'dc-toolbar-group' }, commentsButton.el, slots.referencesSlot, slots.tweaksSlot, versionsButton.el, exportMenu.el, copyMenu.el, chatButton.el, moreButton),
      );
    } else {
      toolbar = h(
        'header',
        { class: 'dc-toolbar' },
        h('div', { class: 'dc-toolbar-group' }, back.el, titleInput),
        // Pins is last: it shows only in Play, and switching modes must not move the rest.
        h('div', { class: 'dc-toolbar-group' }, modeHost, chipHost, zoomGroup, presentGroup, handoffSlot, pinsToggle.el),
        slots.statusSlot,
        h('div', { class: 'dc-toolbar-group' }, commentsButton.el, slots.referencesSlot, slots.tweaksSlot, versionsButton.el, exportMenu.el, chatButton.el, moreButton),
      );
    }

    // ---------------------------------------------------------------- notices
    const notices = createNotices({ still: true });
    // Problems the service found in what the agent wrote (a folder or design system it could not apply); fed by `apply`.
    const warningsBand = mountDesignWarnings();
    bscope.add(() => warningsBand.dispose());
    // Pictures and PDF (Phase 3 §14): the Export menu's entries, the rail's ⋯, a board's ⋯, the Versions drawer, and the notice.
    const pictures: PictureExports = createPictureExports(wall, {
      slug,
      compact,
      host: options.actions.host,
      notices,
      detail: () => data,
      viewing: () => viewing !== null,
      selectedScreen: () => wall.selectedScreen(),
      // The whole-wall picture is laid out with the Show at sizes this wall is showing.
      showAt: () => wallShowAt({ directionViewport, flowViewport, rowViewport }),
      // Only a size the person chose for Present: the rail's own default (a phone size) is not a choice to follow.
      presentViewport: () => (presentRaw === undefined || presentRaw === null ? null : (presentChoice()?.viewport ?? null)),
      // "Run check" after nothing could be rendered opens the Checks badge, where the check runs.
      onRunCheck: () => el.querySelector<HTMLElement>('.dc-checks-badge')?.click(),
      focusWall: () => wall.focus(),
      openWall: () => {
        const current = walls.view();
        const tab = current?.walls.find((one) => one.id === current.open);
        return current !== null && current.several && tab ? { id: tab.id, name: tab.name } : null;
      },
    });
    // Hand off to a coding chat (Phase 3 item 16): the toolbar button, the Export menu and the rail's ⋯, the sheet, and its notice.
    const handoff: DesignHandoff = createDesignHandoff({
      slug,
      compact,
      phone: currentDevice().form === 'phone',
      host: options.actions.host,
      notices,
      detail: () => data,
      viewingVersion: () => (viewing ? Number(viewing.id.slice(1)) : null),
      // "Keep one first": the original of that direction row, shown on the current design.
      onKeepOne: (screenTitle) => {
        const screens = design().screens;
        const screen = screens.find((one) => one.title === screenTitle && one.direction === undefined) ?? screens.find((one) => one.title === screenTitle);
        if (!screen) return;
        if (viewing) leaveVersion();
        wall.revealScreen(screen.id);
      },
      focusWall: () => wall.focus(),
    });
    handoffSlot.append(handoff.button.el);

    // "Ask the agent to fix it": one request at a time; the button is busy until it finishes,
    // also when the banner was repainted meanwhile.
    let asking = false;
    let askButton: BtnHandle | null = null;
    const setAsking = (busy: boolean): void => {
      asking = busy;
      askButton?.set({ loading: busy });
    };
    const askOffline = async (): Promise<void> => {
      if (asking) return;
      setAsking(true);
      try {
        const said = askRequestToast(await askSelfContained(slug));
        if (said !== null) toast('success', said);
      } catch (error) {
        toast('error', `Couldn’t ask the agent. ${errorText(error)}`);
      } finally {
        setAsking(false);
      }
    };

    /** Remote files the frames tried to load: the first few by host and path, the full URL on hover. */
    const remoteBanner = (urls: readonly string[]): HTMLElement => {
      const notice = remoteNotice(urls, isPage ? 'page' : 'canvas');
      askButton = btn({ label: 'Ask the agent to fix it', variant: 'outline', size: 'xs', loading: asking, onClick: () => void askOffline() });
      const hide = btn({ label: 'Hide', variant: 'ghost', size: 'xs', title: 'Hide until another file is blocked', onClick: () => hideRemote(urls) });
      const list = h(
        'ul',
        { class: 'dc-remote-list' },
        ...notice.urls.map((url) => h('li', null, h('code', { class: 'dc-path', title: url }, shortUrl(url)))),
        notice.more > 0 ? h('li', { class: 'dc-remote-more' }, `+ ${notice.more} more`) : null,
      );
      // data-actions="stack": in the rail both buttons get their own row under the list (styles.css).
      const wrap = h('div', { class: 'dc-banner dc-remote', 'data-actions': 'stack', 'data-notice': 'remote' });
      wrap.append(...bannerWithActions('warning', notice.title, ['They’re blocked here because designs run offline:', list], [askButton.el, hide.el]));
      return wrap;
    };

    /** Hide the banner for this design until a file it did not list is blocked; focus goes back to the wall. */
    const hideRemote = (urls: readonly string[]): void => {
      hiddenRemote.set(slug, [...urls]);
      paintNotices();
      wall.focus();
    };

    /** The comments drawer says the blocked files travel with the request (the service adds them). */
    const paintCommentsNote = (blocked: boolean): void => {
      if (drawer?.kind !== 'comments') return;
      const foot = drawer.sheet.foot;
      const note = foot.querySelector('.dc-foot-note');
      if (!blocked) note?.remove();
      else if (!note) foot.append(h('p', { class: 'dc-foot-note' }, 'The blocked files are listed in the request too.'));
    };

    // Frames report status often; the notices repaint only when what they show changed, so a
    // screen reader hears a warning once and a hovered button stays put.
    let noticesKey = '';
    const paintNotices = (): void => {
      const remote = wall.externalRefs();
      paintCommentsNote(remote.length > 0);
      const showRemote = remote.length > 0 && !viewing && !remoteBannerHidden(remote, hiddenRemote.get(slug) ?? null);
      const key = JSON.stringify([viewing, showRemote ? remote : [], restoreFlow.busyId()]);
      if (key === noticesKey) return;
      noticesKey = key;
      askButton = null;
      notices.setStatic([...(viewing ? [versionsRow(viewing)] : []), ...(showRemote ? [remoteBanner(remote)] : [])]);
    };

    const versionsRow = (current: { id: string; compare: boolean }): HTMLElement => {
      const number = Number(current.id.slice(1));
      const compareBtn = btn({ label: current.compare ? `View v${number} only` : 'Compare with current', variant: 'outline', size: 'xs', icon: 'compare', onClick: () => viewVersion(current.id, !current.compare) });
      const restoring = restoreFlow.busyId();
      const restoreBtn = btn({ label: 'Restore', variant: 'outline', size: 'xs', loading: restoring === current.id, disabled: restoring !== null && restoring !== current.id, onClick: () => void restoreVersion({ id: current.id, n: number }) });
      restoreBtn.el.dataset.restore = current.id;
      const backBtn = btn({ label: 'Back to current', variant: 'default', size: 'xs', onClick: () => leaveVersion() });
      const listBtn = compact ? btn({ label: 'Versions', variant: 'ghost', size: 'xs', onClick: () => toggleDrawer('versions') }) : null;
      return h('div', { class: 'dc-viewing', role: 'status', 'data-notice': 'viewing' }, icon_(), h('span', { class: 'dc-viewing-text' }, viewingBanner(number, current.compare)), h('span', { class: 'dc-viewing-actions' }, compareBtn.el, restoreBtn.el, listBtn?.el ?? null, backBtn.el));
    };

    const icon_ = (): HTMLElement => h('span', { class: 'dc-viewing-dot', 'aria-hidden': 'true' });

    /**
     * Seam S10: where a restore starts, for the Versions list and the "Viewing" bar. It restores at
     * once and offers Undo in the notices (components/restore-flow.ts); it reports its own errors and never rejects.
     */
    const restoreFlow = createRestoreFlow({
      slug,
      notices,
      onRestored: () => {
        if (viewing) leaveVersion();
        // A Versions sheet that covers the notice closes, so the Undo shows.
        if (covering() && drawer?.kind === 'versions') closeDrawer();
      },
      onBusy: () => {
        (drawer?.kind === 'versions' ? (drawer.handle as VersionsHandle) : null)?.refresh();
        paintNotices();
      },
      focusWall: () => wall.focus(),
      // A failed restore repainted the button that had focus. In the rail the open Versions sheet is modal,
      // so focus goes back to that sheet's button, never to the wall behind it.
      onFailed: (version) => {
        if (drawer?.kind === 'versions') (drawer.handle as VersionsHandle).focusRestore(version.id);
        else el.querySelector<HTMLElement>(`.dc-viewing [data-restore="${CSS.escape(version.id)}"]`)?.focus();
      },
    });
    const restoreVersion = restoreFlow.restore;

    const viewVersion = (id: string, compare: boolean): void => {
      viewing = { id, compare };
      wall.setVersion(id, compare);
      modeTabs.update({ activeId: 'play' });
      modeHost.dataset.disabled = 'true';
      commentMode.el.disabled = true;
      paintNotices();
      (drawer?.kind === 'versions' ? (drawer.handle as VersionsHandle) : null)?.refresh();
      viewingListeners.emit();
    };

    const leaveVersion = (): void => {
      viewing = null;
      wall.setVersion(null, false);
      modeTabs.update({ activeId: mode });
      delete modeHost.dataset.disabled;
      commentMode.el.disabled = false;
      paintNotices();
      (drawer?.kind === 'versions' ? (drawer.handle as VersionsHandle) : null)?.refresh();
      viewingListeners.emit();
    };

    // ---------------------------------------------------------------- drawers
    const dock = h('aside', { class: 'dc-dock', hidden: true });
    dockEl = dock;
    /** What the open drawer holds goes with it: its content, and the bottom sheet's height watch. */
    const release = (current: Drawer): void => {
      current.handle.dispose();
      current.stop?.();
    };
    // Tweaks fills its own sheet (feature-tweaks.ts registers the filler); the view only opens it.
    const fills: Partial<Record<FilledDrawerKind, (sheet: SheetHandle) => DrawerContent>> = {};
    /** A drawer that hides the wall: a sheet in the rail (a phone), or a docked one at full height. The page's dock never does. */
    const covering = (): boolean => compact && (!fullRail || main.dataset.drawer === 'full');
    const drawerSize: DrawerSize = { wanted: null };
    const closeDrawer = (): void => {
      const current = drawer;
      drawer = null;
      // The sheet goes first, so what shrinks away still has its content in it.
      current?.sheet.close();
      if (current) release(current);
      commentsButton.set({ pressed: false });
      versionsButton.set({ pressed: false });
      dock.hidden = true;
      wall.refit();
      drawerListeners.emit();
    };

    const toggleDrawer = (kind: DrawerKind): void => {
      if (drawer?.kind === kind) {
        closeDrawer();
        return;
      }
      if ((kind === 'tweaks' || kind === 'references' || kind === 'properties' || kind === 'layers') && !fills[kind]) return;
      if (drawer) {
        const previous = drawer;
        drawer = null;
        // A docked drawer is copied for its way out at the size it has, so it goes before its height is let go.
        if (fullRail) previous.sheet.close();
        release(previous);
        if (!fullRail) previous.sheet.close();
      }
      const title = kind === 'comments' ? 'Comments' : kind === 'versions' ? 'Versions' : kind === 'references' ? REFS_COPY.title : kind === 'properties' ? 'Properties' : kind === 'layers' ? 'Layers' : TWEAKS_TITLE;
      // The rail's Tweaks is a bottom sheet with the wall live above it when the rail is tall enough; Comments and Versions stay full height.
      // The rail of a computer or tablet docks every drawer under the wall, as the page docks it beside.
      const variant: SheetVariant = !compact ? 'dock' : fullRail ? 'bottom' : kind === 'tweaks' || kind === 'properties' || kind === 'layers' ? tweaksSheetVariant(options.actions.host.clientHeight) : 'full';
      const sheet = openSheet(compact && !fullRail ? options.actions.host : dock, {
        title,
        variant,
        docked: fullRail,
        ...(kind === 'tweaks' ? { subtitle: TWEAKS_SUBTITLE } : {}),
        onClose: () => {
          if (drawer?.sheet === sheet) {
            release(drawer);
            drawer = null;
            commentsButton.set({ pressed: false });
            versionsButton.set({ pressed: false });
            dock.hidden = true;
            wall.refit();
            drawerListeners.emit();
          }
        },
      });
      let handle: CommentsHandle | VersionsHandle | DrawerContent;
      if (kind === 'tweaks') {
        handle = (fills.tweaks ?? ((): DrawerContent => ({ dispose: () => undefined })))(sheet);
      } else if (kind === 'references') {
        handle = (fills.references ?? ((): DrawerContent => ({ dispose: () => undefined })))(sheet);
      } else if (kind === 'properties') {
        handle = (fills.properties ?? ((): DrawerContent => ({ dispose: () => undefined })))(sheet);
      } else if (kind === 'layers') {
        handle = (fills.layers ?? ((): DrawerContent => ({ dispose: () => undefined })))(sheet);
      } else if (kind === 'comments') {
        const comments = mountComments({
          slug,
          detached: () => wall.detachedIds(),
          anchorStates: () => wall.anchorStates(),
          onLocate: (id) => {
            if (covering()) closeDrawer();
            if (viewing) leaveVersion();
            if (isPage && mode !== 'edit') setMode('edit');
            wall.focusComment(id);
          },
        });
        sheet.body.append(comments.el);
        handle = comments;
        void store.refreshOpenDesign();
      } else {
        const versions = mountVersions({
          slug,
          viewing: () => viewing,
          onView: (id) => {
            viewVersion(id, false);
            if (covering()) closeDrawer();
          },
          onCompare: (id) => {
            viewVersion(id, true);
            if (covering()) closeDrawer();
          },
          onBackToCurrent: () => leaveVersion(),
          restoring: restoreFlow.busyId,
          onRestore: restoreVersion,
          // B14-3: a version's pictures and PDF save on the computer, so a phone does not offer them.
          onExport:
            currentDevice().form === 'phone'
              ? null
              : (kind, version) =>
                  // Once it starts, the rail's Versions sheet goes: it covers the notice that shows the progress.
                  pictures.openForVersion(kind, version, () => {
                    if (covering() && drawer?.kind === 'versions') closeDrawer();
                  }),
        });
        sheet.body.append(versions.el);
        handle = versions;
        void store.loadVersions(slug);
      }
      // The bottom sheet lives in the rail's own host and leaves the wall live above it: an empty dock beside the wall would squeeze it.
      dock.hidden = !fullRail && variant === 'bottom';
      const stop = fullRail
        ? mountDrawerDock({ sheet, main, wallCol, dock, view: el, size: drawerSize, onResize: () => wall.refit() })
        : variant === 'bottom' ? trackBottomSheet(options.actions.host, sheet, () => wall.refit()) : null;
      drawer = { kind, sheet, handle, stop };
      paintCommentsNote(wall.externalRefs().length > 0);
      wall.refit();
      commentsButton.set({ pressed: kind === 'comments' });
      versionsButton.set({ pressed: kind === 'versions' });
      drawerListeners.emit();
    };

    // ---------------------------------------------------------------- data flow
    const openCount = (): number => design().comments.filter((comment) => comment.status === 'open').length;

    const refreshHtmlSize = (): void => {
      if (!isPage) return;
      void store.loadSource(slug).then(
        (source) => void (htmlChars = source.text.length),
        () => void (htmlChars = null),
      );
    };
    const refreshHtmlSizeSoon = debounce(refreshHtmlSize, 600);

    const apply = (next: DesignDetailResponse): void => {
      data = next;
      // A wall deleted while it was open: the first wall opens, with the camera kept for it.
      const reopened = walls.sync(next);
      wall.setDetail(walls.scoped(next));
      if (reopened) walls.restoreCamera();
      if (document.activeElement !== titleInput) titleInput.value = next.design.title;
      (titleButton ?? titleText).textContent = next.design.title;
      titleText.title = next.design.title;
      const count = openCount();
      commentsButton.set({ label: count > 0 ? `Comments · ${count}` : 'Comments' });
      paintChips();
      paintViewportOptions();
      paintNotices();
      warningsBand.set(next.warnings);
      paintPresentEntry();
      handoff.refresh();
      // The agent removed the viewport this page was shown at: back to Full width.
      if (isPage && resolvePageView(pageView, next.design.viewports) !== pageView) showPageView(PAGE_FILL_VIEWPORT_ID);
      detailListeners.emit();
    };

    // The store bumps a source's render revision when the agent changes its files.
    let revs = store.getState().renderRevs;
    bscope.add(
      store.subscribe((state) => {
        if (state.renderRevs === revs) return;
        const previous = revs;
        revs = state.renderRevs;
        const sources = isPage ? [null] : design().screens.map((screen) => screen.id);
        const changed = new Set(sources.filter((source) => revs[renderSourceKey(slug, source)] !== previous[renderSourceKey(slug, source)]));
        if (changed.size === 0) return;
        wall.reload(changed);
        present?.reload(changed);
        refreshHtmlSizeSoon();
      }),
    );

    const wallCol = h('div', { class: 'dc-wall-col' }, slots.wallBar, stage, slots.bottomDock);
    const main = h('div', { class: 'dc-design-main' }, wallCol, dock);
    replace(el, toolbar, warningsBand.el, notices.el, main, compact && options.hint ? h('footer', { class: 'dc-hint' }, options.hint) : null);
    bscope.add(easeShift([warningsBand.el, notices.el], wall.el, [dock], [slots.wallBar]));
    apply(first);
    refreshHtmlSize();
    if (isPage) {
      commentMode.set({ pressed: mode === 'edit' });
      paintViewportOptions();
    }
    wall.fit();
    queueMicrotask(() => wall.focus());

    // Features that must be asked before the user leaves this design (unsaved tweaks).
    const leaveGuards: Array<() => Promise<boolean>> = [];
    // Seam S9: the Phase 1 features mount once the wall exists, and unmount with the view.
    const viewContext: ViewContext = {
      slug,
      surface: options.surface,
      isPage,
      detail: () => data,
      onDetail: detailListeners.add,
      viewing: () => viewing,
      onViewing: viewingListeners.add,
      wall,
      walls,
      slots,
      drawers: {
        toggle: toggleDrawer,
        active: () => drawer?.kind ?? null,
        onChange: drawerListeners.add,
        register: (kind, fill) => {
          fills[kind] = fill;
          return () => {
            if (fills[kind] !== fill) return;
            delete fills[kind];
            if (drawer?.kind === kind) closeDrawer();
          };
        },
        close: closeDrawer,
        isBottomSheet: () => drawer?.sheet.el.dataset.variant === 'bottom',
        hidesNotices: () => (fullRail ? main.dataset.drawer === 'full' : drawer?.sheet.el.dataset.variant === 'full'),
      },
      menu: {
        register: (entries, select) => {
          const feature = { entries, select };
          menuFeatures.push(feature);
          return () => {
            const at = menuFeatures.indexOf(feature);
            if (at >= 0) menuFeatures.splice(at, 1);
          };
        },
      },
      play: (screenId, viewport) => {
        setMode('play');
        wall.focusScreen(screenId, viewport);
        wall.focus();
      },
      onKeepDirection: keepListeners.add,
      onDragFiles: dragFilesListeners.add,
      onBeforeLeave: (guard) => {
        leaveGuards.push(guard);
        return () => {
          const at = leaveGuards.indexOf(guard);
          if (at >= 0) leaveGuards.splice(at, 1);
        };
      },
      notices,
      actions: options.actions,
      scope: bscope,
    };
    // One feature failing to mount or unmount must not take the viewer, or the others, down with it.
    const mountFeature = (name: string, mount: FeatureMount): (() => void) => {
      try {
        const unmount = mount(viewContext);
        return () => {
          try {
            unmount();
          } catch (error) {
            console.error(`design chamber: ${name} unmount failed`, error);
          }
        };
      } catch (error) {
        console.error(`design chamber: ${name} mount failed`, error);
        return () => undefined;
      }
    };
    const unmounts = [
      mountFeature('build strip', buildStrip.mount),
      mountFeature('ask bar', askBar.mount),
      mountFeature('findability', findability.mount),
      mountFeature('checks badge', checks.mount),
      mountFeature('design system', system.mount),
      // After the build strip and the ask bar: it reads the strip's phase and hands the ask bar an element.
      mountFeature('edit text', editText.mount),
      // Also after the build strip (it reads the strip's phase for the menu's hint) and after Edit text (they share one undo slot).
      mountFeature('screens', screens.mount),
      // Also after Edit text (one undo slot), and after the screens feature: both write through the same notices.
      mountFeature('directions', directions.mount),
      // After the build strip (its phase is the panel's agent-working hint), the ask bar (Send goes quiet while the panel is open) and Edit text (they share one undo slot).
      mountFeature('tweaks', tweaks.mount),
      // Before references: a file dropped on a picture is taken by Replace first (its capture listener runs before the references layer's); after Edit text (one undo slot).
      mountFeature('layers', layers.mount),
      mountFeature('references', references.mount),
      // After Layers (its button sits beside Layers) and Edit text (the replace notice shares the one undo slot).
      mountFeature('find', find.mount),
      // Edit text's toolbar asks for the Links seam when a part is picked, so the order against it doesn't matter.
      mountFeature('links', links.mount),
      mountFeature('guides', guides.mount),
      // After Edit text (its toolbar opens the panel; one undo slot) and the ask bar (Ask the agent fills it).
      mountFeature('properties', properties.mount),
      mountFeature('free canvas', arrangeFeature.mount),
      // After Edit text (it reads the picked part) and the free canvas (its board gaps show when no part is picked).
      mountFeature('measure', measure.mount),
      // Link cards are notes, and their entry is in the row's + menu.
      mountFeature('link cards', linkCardsFeature.mount),
      // After the free canvas (the notes the row adds leave through its one pipeline), the ask bar (the row has its button) and Edit text (one undo slot).
      mountFeature('drawing', drawFeature.mount),
      // After the free canvas: its Move to wall button joins the arrange bar, and the edit notices share the one undo slot.
      mountFeature('walls', wallsFeature.mount),
      // After the free canvas (its width and height edits leave through the one pipeline) and the screens feature (its ⋯ menu opens ours).
      mountFeature('sizes', sizesFeature.mount),
      // After the checks badge (it reads its answer) and Layers (a marker selects its part the same way).
      mountFeature('check markers', checkMarkers.mount),
      // Last: the notices it shows land after the ones the other features raise (their order is fixed by the notices region).
      mountFeature('saved page data', pageData.mount),
    ];

    // The rail's two most used actions come out of ⋯: Versions (findability) and, from 440 px, Export right after it.
    if (fullRail) {
      const railExport = iconBtn({ icon: 'download', label: 'Export', size: 'sm', onClick: () => undefined });
      railExport.classList.add('dc-rail-export');
      railExport.setAttribute('aria-haspopup', 'menu');
      attachMenu(railExport, exportEntries, pickExport(railExport));
      slots.compactActions.querySelector('.dc-versions-btn')?.after(railExport);
    }

    if (wantPresent) {
      wantPresent = false;
      // After the features: the build strip's watcher feeds the stage's live line.
      queueMicrotask(() => {
        if (!disposed) startPresent();
      });
    }

    built = {
      apply,
      startComment: () => setMode('edit'),
      startPresent: () => startPresent(),
      beforeLeave: async () => {
        for (const guard of [...leaveGuards]) if (!(await guard())) return false;
        return true;
      },
      dispose: () => {
        present?.dispose();
        present = null;
        for (const unmount of [...unmounts].reverse()) unmount();
        pageData.dispose();
        restoreFlow.dispose();
        pictures.dispose();
        handoff.dispose();
        closeDrawer();
        notices.dispose();
        bscope.dispose();
        wall.dispose();
      },
    };
  };

  let lastApplied: DesignDetailResponse | null = null;
  const update = (): void => {
    if (disposed) return;
    const state = stateOf();
    if (built) {
      if (state?.data) {
        // The store notifies for every slot it loads; only a new answer for this design needs the wall.
        if (state.data !== lastApplied) {
          lastApplied = state.data;
          built.apply(state.data);
        }
      }
      else if (!state || (state.status === 'error' && isServiceError(state.error, 'not-found'))) {
        built.dispose();
        built = null;
        lastApplied = null;
        showMessage(h('p', { class: 'dc-empty-title' }, 'This design is gone'), h('p', { class: 'dc-empty-body' }, 'Its folder was moved or deleted. Pick another design from the list.'));
      }
      return;
    }
    if (building) return;
    if (!state || state.status === 'idle' || (state.status === 'loading' && !state.data)) {
      showMessage(loadingRow('Opening design…'));
      return;
    }
    if (state.data) {
      void build(state.data);
      return;
    }
    showMessage(banner({ tone: 'error', title: 'This design didn’t open', body: state.error?.message ?? 'The local service didn’t answer.', action: { label: 'Try again', onClick: () => void store.openDesign(slug) } }));
  };

  scope.add(store.subscribe(update));
  void store.openDesign(slug);
  update();

  return {
    el,
    startComment: () => {
      if (built) built.startComment();
      else wantComment = true;
    },
    startPresent: () => {
      if (built) built.startPresent();
      else wantPresent = true;
    },
    beforeLeave: () => (built ? built.beforeLeave() : Promise.resolve(true)),
    dispose: () => {
      disposed = true;
      scope.dispose();
      built?.dispose();
      if (store.getState().open?.slug === slug) store.closeDesign();
      el.remove();
    },
  };
};
