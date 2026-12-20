// Which wall of a canvas is open (Phase 4 WP-C3, AD-C4): the one place that knows. The design view makes it before the wall (the
// wall is built showing only the open wall's screens), feeds every new answer through `scoped`, and hands it to the walls feature
// (`feature-walls.ts`) in the view context. A switch keeps the camera of the wall being left and shows the camera kept for the
// one being opened (a wall nobody has looked at yet is fitted), so a wall opens as the user left it.
//
// What is kept is view state (`walls:<slug>` in host storage), never a design file: the open wall, a camera per wall, and
// whether Present goes on to the other walls. A page has no walls: its state is inert and `view` is null.

import type { Camera } from '../../guest/camera.ts';
import type { DesignDetailResponse } from '../../shared/api.ts';
import { debounce } from '../components/dom.ts';
import { host } from '../guest.ts';
import { createListeners } from '../model/listeners.ts';
import { cameraOf, readWallPrefs, rememberCamera, scopeDetail, wallPrefsKey, wallsViewOf, type WallPrefs, type WallsView } from '../model/walls-model.ts';
import type { WallHandle } from './wall.ts';

/** The camera is written this long after it settles, so a pan or a zoom is one write. */
const CAMERA_SAVE_MS = 500;

export type WallsState = {
  /** The walls of the design as last seen; null on a page. */
  view: () => WallsView | null;
  /** The open wall's id (the first wall when none is kept or the kept one is gone); null on a page. */
  open: () => string | null;
  /** The camera the wall starts with: the one kept for the open wall, else the design's older single camera. */
  initialCamera: (legacy: Camera | null) => Camera | null;
  /** The detail the wall is fed: only the open wall's screens. */
  scoped: (detail: DesignDetailResponse) => DesignDetailResponse;
  /** A new answer for the design: the walls are read again. True when the open wall changed because its wall is gone. */
  sync: (detail: DesignDetailResponse) => boolean;
  /** The wall is built (the state needs it for the camera). */
  bind: (wall: WallHandle, detail: () => DesignDetailResponse) => void;
  /** Open another wall: the camera of the wall left is kept, the wall shows the new one, the choice is remembered. */
  switchTo: (id: string) => void;
  /** The wall's camera settled: kept for the open wall. */
  cameraSettled: (camera: Camera) => void;
  /** Show the camera kept for the open wall (or fit it), after the wall was fed another wall's screens. */
  restoreCamera: () => void;
  includeOthers: () => boolean;
  setIncludeOthers: (on: boolean) => void;
  /** The open wall changed (a switch, or the wall was deleted), or the walls were read again. Returns the unsubscribe function. */
  onChange: (listener: () => void) => () => void;
};

export const createWallsState = (input: { slug: string; isPage: boolean; raw: unknown; first: DesignDetailResponse }): WallsState => {
  const { slug, isPage } = input;
  let prefs: WallPrefs = readWallPrefs(input.raw);
  const hadPrefs = input.raw !== null && input.raw !== undefined;
  let current: WallsView | null = isPage ? null : wallsViewOf(input.first, prefs.wall);
  let wall: WallHandle | null = null;
  let detail: (() => DesignDetailResponse) | null = null;
  const changed = createListeners();

  const save = (): void => {
    void host.storage.set(wallPrefsKey(slug), { wall: current?.open ?? prefs.wall, cameras: prefs.cameras, includeOthers: prefs.includeOthers });
  };
  const saveSoon = debounce(save, CAMERA_SAVE_MS);
  const ids = (): string[] => current?.walls.map((one) => one.id) ?? [];

  const restoreCamera = (): void => {
    if (wall === null || current === null) return;
    wall.setCamera(cameraOf(prefs, current.open));
  };

  return {
    view: () => current,
    open: () => current?.open ?? null,
    initialCamera: (legacy) => (current === null ? null : (cameraOf(prefs, current.open) ?? (hadPrefs ? null : legacy))),
    scoped: (next) => (current === null ? next : scopeDetail(next, current)),
    sync: (next) => {
      if (isPage) return false;
      const before = current?.open ?? null;
      current = wallsViewOf(next, before ?? prefs.wall);
      const moved = before !== null && current.open !== before;
      // A wall that is gone takes its camera with it.
      if (Object.keys(prefs.cameras).some((id) => !ids().includes(id))) prefs = rememberCamera(prefs, current.open, cameraOf(prefs, current.open), ids());
      if (moved) save();
      changed.emit();
      return moved;
    },
    bind: (next, read) => {
      wall = next;
      detail = read;
    },
    switchTo: (id) => {
      if (current === null || wall === null || detail === null || id === current.open) return;
      if (!current.walls.some((one) => one.id === id)) return;
      prefs = rememberCamera(prefs, current.open, wall.getCamera(), ids());
      const next = detail();
      current = wallsViewOf(next, id);
      save();
      wall.setDetail(scopeDetail(next, current));
      restoreCamera();
      changed.emit();
    },
    cameraSettled: (camera) => {
      if (current === null) return;
      prefs = rememberCamera(prefs, current.open, camera, ids());
      saveSoon();
    },
    restoreCamera,
    includeOthers: () => prefs.includeOthers,
    setIncludeOthers: (on) => {
      prefs = { ...prefs, includeOthers: on };
      save();
      changed.emit();
    },
    onChange: changed.add,
  };
};
