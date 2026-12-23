// Walls on the canvas (Phase 4 WP-C3, documentation/features/canvas-walls.md, technical AD-C4): what the wall strip and the
// rail's Wall select show, which screens the open wall holds, what each action asks for and why one is off. Pure: the DOM side
// is `src/ui/wall/{wall-strip,feature-walls,walls-state}.ts`. The rules themselves (names, caps, which wall a screen is on) are
// `src/shared/walls.ts`; the service checks every request again, so a sentence here is only the user's first answer.

import type { Camera } from '../../guest/camera.ts';
import type { DesignDetailResponse, EditRequest, WallAction } from '../../shared/api.ts';
import { CAMERA_FIT_SCALE_MIN } from '../../guest/camera.ts';
import { CAMERA_SCALE_MAX, SCREEN_ID_PATTERN, SCREENS_MAX, SCREENS_PER_WALL_MAX, WALL_NAME_MAX, WALLS_MAX } from '../../shared/limits.ts';
import { NO_DESIGN_JSON_MESSAGE, SCREENS_CAP_MESSAGE } from '../../shared/screen-ops.ts';
import { unitsOf } from '../../shared/wall-place.ts';
import { NO_CHOICES, planWall, rowScreenIdsOf } from '../../shared/wall-rows.ts';
import { findWall, parseWallName, resolveWalls, screensOfWall, wallMembers, wallNameTaken, type WallsResolution } from '../../shared/walls.ts';
import type { MenuEntry } from '../components/kit.ts';
import { curlyApostrophes, plural, wallWords } from './format.ts';

export type WallsDetail = Pick<DesignDetailResponse, 'design' | 'layout'>;

/** One wall as the strip draws it. `shown` screens are on its wall; `total` counts the ones past the cap too. */
export type WallTab = { id: string; name: string; shown: number; total: number };

export type WallsView = {
  resolution: WallsResolution;
  walls: WallTab[];
  /** The open wall's id: the one asked for when it is still there, else the first. */
  open: string;
  /** More than one wall: the strip's tabs, the rail's select, the choice in Present, export and check mean something. */
  several: boolean;
};

/** The walls of a canvas as the user's arrangement left them, and which one is open. A page has none (the caller does not ask). */
export const wallsViewOf = (detail: WallsDetail, wanted: string | null): WallsView => {
  const resolution = resolveWalls(detail.design, detail.layout?.layout ?? null);
  const walls = resolution.walls.map((wall) => ({
    id: wall.id,
    name: wall.name,
    shown: screensOfWall(detail.design.screens, resolution, wall.id).length,
    total: wallMembers(detail.design.screens, resolution, wall.id).length,
  }));
  return { resolution, walls, open: findWall(resolution, wanted).id, several: walls.length > 1 };
};

export const openTab = (view: WallsView): WallTab => view.walls.find((wall) => wall.id === view.open) ?? view.walls[0] ?? { id: view.open, name: 'Main', shown: 0, total: 0 };

/**
 * The detail the wall is fed: the same design with only the open wall's screens (the ones it shows, in list order). A group
 * never spans walls, so every row on it is whole. Everything else (comments, files, layout) is the full answer.
 */
export const scopeDetail = (detail: DesignDetailResponse, view: WallsView): DesignDetailResponse => {
  const screens = screensOfWall(detail.design.screens, view.resolution, view.open);
  return screens.length === detail.design.screens.length ? detail : { ...detail, design: { ...detail.design, screens } };
};

// ---------------------------------------------------------------- what is remembered per design

/** What the view remembers about walls (host storage `walls:<slug>`, view state, never a design file). */
export type WallPrefs = { wall: string | null; cameras: Record<string, Camera>; includeOthers: boolean };

export const wallPrefsKey = (slug: string): string => `walls:${slug}`;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Storage is a boundary: anything may be there. Own keys, wall-id-shaped, finite numbers, a scale the wall allows, at most `WALLS_MAX`. */
export const readWallPrefs = (raw: unknown): WallPrefs => {
  const none: WallPrefs = { wall: null, cameras: {}, includeOthers: false };
  if (!isRecord(raw)) return none;
  const cameras: Record<string, Camera> = {};
  if (isRecord(raw.cameras)) {
    for (const id of Object.keys(raw.cameras).slice(0, WALLS_MAX)) {
      const camera = raw.cameras[id];
      if (!SCREEN_ID_PATTERN.test(id) || !isRecord(camera) || !finite(camera.x) || !finite(camera.y) || !finite(camera.scale)) continue;
      if (camera.scale < CAMERA_FIT_SCALE_MIN || camera.scale > CAMERA_SCALE_MAX) continue;
      Object.defineProperty(cameras, id, { value: { x: camera.x, y: camera.y, scale: camera.scale }, enumerable: true, writable: true, configurable: true });
    }
  }
  return { wall: typeof raw.wall === 'string' && SCREEN_ID_PATTERN.test(raw.wall) ? raw.wall : null, cameras, includeOthers: raw.includeOthers === true };
};

/** The cameras kept after `id`'s changed; a camera for a wall that is gone is dropped, and `null` forgets this one. */
export const rememberCamera = (prefs: WallPrefs, id: string, camera: Camera | null, wallIds: readonly string[]): WallPrefs => {
  const cameras: Record<string, Camera> = {};
  for (const key of wallIds) {
    const kept = key === id ? camera : Object.hasOwn(prefs.cameras, key) ? prefs.cameras[key] : null;
    if (kept !== null && kept !== undefined) Object.defineProperty(cameras, key, { value: kept, enumerable: true, writable: true, configurable: true });
  }
  return { ...prefs, cameras };
};

/** The camera kept for a wall, or null (the wall is fitted). */
export const cameraOf = (prefs: WallPrefs, id: string): Camera | null => (Object.hasOwn(prefs.cameras, id) ? (prefs.cameras[id] ?? null) : null);

// ---------------------------------------------------------------- requests

export type WallRequest = Extract<EditRequest, { op: 'wall' }>;

/** The edit for an action: the screen-list stamp and the layout.json hash the surface last saw. Null when the list has no stamp (no design.json). */
export const wallRequest = (detail: Pick<DesignDetailResponse, 'screensStamp' | 'layout'>, action: WallAction): WallRequest | null =>
  detail.screensStamp === null ? null : { op: 'wall', screens: detail.screensStamp, base: detail.layout?.sha ?? null, action };

// ---------------------------------------------------------------- why an action is off

export const WALLS_VIEWING = 'Back to the current design to change the walls.';
export const WALLS_UNREADABLE = 'Your arrangement couldn’t be read, so the walls can’t be changed. Start a new arrangement first.';
export const WALL_CAP_SENTENCE = `A canvas holds up to ${WALLS_MAX} walls.`;

/** The open wall was removed by someone else (the agent rewrote the arrangement): the wall that shows now. */
export const wallGoneSentence = (gone: string, showing: string): string => `The ${wallWords(gone)} was removed. Showing ${showing}.`;
export const WALL_LAST_SENTENCE = 'A canvas keeps at least one wall, so this one can’t be deleted.';
export const WALL_NAME_SENTENCE = `A wall name is 1 to ${WALL_NAME_MAX} characters on one line.`;
export const WALL_FULL_COPY = `A wall holds up to ${SCREENS_PER_WALL_MAX} screens, so this wall can’t be copied whole. Move some screens to another wall first.`;

/** Why no wall can change right now, or null: an old version on show, no design.json, an unreadable layout.json. */
export const wallsOffReason = (input: { viewing: boolean; detail: Pick<DesignDetailResponse, 'designJson' | 'layout' | 'screensStamp'> }): string | null => {
  if (input.viewing) return WALLS_VIEWING;
  if (input.detail.designJson !== 'ok' || input.detail.screensStamp === null) return curlyApostrophes(NO_DESIGN_JSON_MESSAGE.replace('its screens', 'its walls'));
  if (input.detail.layout?.state === 'unreadable') return WALLS_UNREADABLE;
  return null;
};

export const addOffReason = (view: WallsView): string | null => (view.walls.length >= WALLS_MAX ? WALL_CAP_SENTENCE : null);

export const deleteOffReason = (view: WallsView): string | null => (view.walls.length <= 1 ? WALL_LAST_SENTENCE : null);

/** Copying a wall is all or nothing: the caps are checked first and the sentence says which one stops it. */
export const duplicateOffReason = (view: WallsView, designScreens: number, id: string): string | null => {
  if (view.walls.length >= WALLS_MAX) return WALL_CAP_SENTENCE;
  const members = view.walls.find((wall) => wall.id === id)?.total ?? 0;
  if (members > SCREENS_PER_WALL_MAX) return WALL_FULL_COPY;
  if (designScreens + members > SCREENS_MAX) return SCREENS_CAP_MESSAGE;
  return null;
};

// ---------------------------------------------------------------- names

/** "Wall 2", "Wall 3"…: the first one nobody has. */
export const suggestedWallName = (view: WallsView): string => {
  for (let n = view.walls.length + 1; ; n += 1) {
    const name = `Wall ${n}`;
    if (!wallNameTaken(view.resolution, name)) return name;
  }
};

/** What is wrong with a typed name, said next to the field; null when it can go. `except` is the wall being renamed (its own name is fine). */
export const nameProblem = (typed: string, view: WallsView, except: string | null): string | null => {
  const name = parseWallName(typed.trim());
  if (name === null) return WALL_NAME_SENTENCE;
  return wallNameTaken(view.resolution, name, except) ? `There’s already a wall called "${name}". Choose another name.` : null;
};

/** The name as it will be sent (trimmed, checked by the shared rules), or null when it is not valid. */
export const cleanWallName = (typed: string): string | null => parseWallName(typed.trim());

// ---------------------------------------------------------------- order

/** The wall ids after moving `id` one place; null at the end it cannot go past. */
export const movedOrder = (view: WallsView, id: string, direction: -1 | 1): string[] | null => {
  const ids = view.walls.map((wall) => wall.id);
  const at = ids.indexOf(id);
  const to = at + direction;
  if (at < 0 || to < 0 || to >= ids.length) return null;
  const next = [...ids];
  next.splice(at, 1);
  next.splice(to, 0, id);
  return next;
};

/** The ids after dropping `id` into slot `to` (0 is first); the same order comes back as null (nothing to save). */
export const droppedOrder = (view: WallsView, id: string, to: number): string[] | null => {
  const ids = view.walls.map((wall) => wall.id);
  const at = ids.indexOf(id);
  if (at < 0) return null;
  const next = ids.filter((one) => one !== id);
  next.splice(Math.max(0, Math.min(next.length, to)), 0, id);
  return next.every((one, index) => ids[index] === one) ? null : next;
};

// ---------------------------------------------------------------- the menu of one wall

export type WallMenuInput = {
  view: WallsView;
  id: string;
  /** Whole-wall off reason (an old version, no design.json…): every change entry is off with it. */
  off: string | null;
  designScreens: number;
  /** "Move left, Move right" on the strip, "Move up, Move down" in the list. */
  axis: 'horizontal' | 'vertical';
};

/** Ids: `rename`, `duplicate`, `earlier`, `later`, `delete`. A row that cannot act stays, with its reason. */
export const wallMenuEntries = (input: WallMenuInput): MenuEntry[] => {
  const { view, id, off } = input;
  const at = view.walls.findIndex((wall) => wall.id === id);
  const entry = (key: string, label: string, reason: string | null, extra: { destructive?: boolean } = {}): MenuEntry => ({ id: key, label, ...extra, ...(reason !== null ? { disabled: true, reason } : {}) });
  const [before, after] = input.axis === 'horizontal' ? ['Move left', 'Move right'] : ['Move up', 'Move down'];
  return [
    entry('rename', 'Rename', off),
    entry('duplicate', 'Duplicate…', off ?? duplicateOffReason(view, input.designScreens, id)),
    { separator: true },
    entry('earlier', before ?? 'Move left', off ?? (at <= 0 ? 'It is already first.' : null)),
    entry('later', after ?? 'Move right', off ?? (at < 0 || at >= view.walls.length - 1 ? 'It is already last.' : null)),
    { separator: true },
    entry('delete', 'Delete…', off ?? deleteOffReason(view), { destructive: true }),
  ];
};

// ---------------------------------------------------------------- move screens

/** The screen ids behind selected board keys (`a:<screen>@<size>`, `r:<row's first screen>`), once each, in order. */
export const screensOfKeys = (keys: readonly string[]): string[] => {
  const ids: string[] = [];
  for (const key of keys) {
    const body = key.slice(2);
    const id = key.startsWith('a:') ? body.slice(0, Math.max(0, body.lastIndexOf('@'))) : key.startsWith('r:') ? body : '';
    if (id !== '' && !ids.includes(id)) ids.push(id);
  }
  return ids;
};

/**
 * The screens that actually move: a flow, a row or a direction group goes whole (the service's `planMove`), so one selected
 * step moves its whole flow. Each id once, selection order first.
 */
export const movingScreens = (design: Pick<DesignDetailResponse['design'], 'screens' | 'viewports'>, selected: readonly string[]): string[] => {
  const plan = planWall(design.screens, design.viewports, NO_CHOICES);
  const units = unitsOf(plan);
  const ids = new Set<string>();
  for (const id of selected) for (const one of rowScreenIdsOf(plan, units.get(id) ?? id)) ids.add(one);
  return [...ids];
};

export type MoveTarget = { id: string; name: string; count: string; off: string | null };

/** Why moving `count` screens onto a wall that holds `total` is refused; the service's own sentence. */
export const moveFullSentence = (wall: string, count: number): string =>
  `${wall} holds up to ${SCREENS_PER_WALL_MAX} screens, so ${count === 1 ? 'this screen' : `these ${count} screens`} can’t move there.`;

/** The walls the moving screens (`movingScreens`) can go to: every wall but the open one, each with its screen count and, when it has no room, why not. */
export const moveTargets = (view: WallsView, moving: readonly string[]): MoveTarget[] =>
  view.walls
    .filter((wall) => wall.id !== view.open)
    .map((wall) => {
      // Only the screens not on that wall already would land on it.
      const incoming = moving.filter((id) => view.resolution.wallOf.get(id) !== wall.id).length;
      return { id: wall.id, name: wall.name, count: plural(wall.total, 'screen'), off: wall.total + incoming > SCREENS_PER_WALL_MAX ? moveFullSentence(wall.name, incoming) : null };
    });

/** The selection toolbar's "Move to wall": off with a reason until there is a selection and another wall. */
export const moveOffReason = (view: WallsView, selected: number, off: string | null): string | null => {
  if (off !== null) return off;
  if (!view.several) return 'Add another wall first, then move screens to it.';
  return selected === 0 ? 'Select a screen first.' : null;
};

// ---------------------------------------------------------------- delete

export type DeleteChoice = 'move' | 'trash';

/** The words of the delete sheet for a wall with `count` screens and `first` as the wall they would move to. */
export const deleteWords = (name: string, count: number, first: string): { title: string; body: string; move: string; trash: string; confirm: string } => ({
  title: `Delete ${name}?`,
  body: `${name} has ${plural(count, 'screen')}. Choose what happens to ${count === 1 ? 'it' : 'them'}. You can undo this afterwards.`,
  move: `Move ${count === 1 ? 'it' : 'them'} to ${first}`,
  trash: 'Move to trash',
  confirm: 'Delete wall',
});

/** The wall the screens go to on "Move": the first wall that is not the one deleted. */
export const deleteDestination = (view: WallsView, id: string): WallTab | null => view.walls.find((wall) => wall.id !== id) ?? null;

/** Why "Move them to <wall>" is off in the delete sheet: that wall has no room for the screens (the service refuses the same move). */
export const deleteMoveOffReason = (view: WallsView, id: string): string | null => {
  const target = view.walls.find((wall) => wall.id === id);
  const destination = deleteDestination(view, id);
  if (target === undefined || destination === null || target.total === 0) return null;
  return destination.total + target.total > SCREENS_PER_WALL_MAX ? moveFullSentence(destination.name, target.total) : null;
};

/** How long Undo stays on the notice after a delete that sent screens to the trash. */
export const TRASH_UNDO_MS = 30_000;

// ---------------------------------------------------------------- empty and full walls

export const emptyWallLine = (name: string): string => `${name} has no screens yet.`;
export const ASK_FOR_SCREEN_LABEL = 'Ask for a screen';
export const askForScreenText = (name: string): string => `Add a screen to the wall "${name}".`;

/** A wall past its cap: the screens beyond it are not shown. Null when none are hidden. */
export const hiddenLine = (tab: Pick<WallTab, 'name' | 'shown' | 'total'>): string | null => {
  const hidden = tab.total - tab.shown;
  return hidden <= 0 ? null : (`${tab.name} shows its first ${tab.shown} screens. ${plural(hidden, 'more screen')} ${hidden === 1 ? 'isn’t' : 'aren’t'} shown until some move to another wall.`);
};

/** "4 screens" for a tab or a row; the count past the cap is said too. */
export const countText = (tab: Pick<WallTab, 'shown' | 'total'>): string => (tab.total > tab.shown ? `${tab.shown} of ${tab.total} screens` : plural(tab.total, 'screen'));

// ---------------------------------------------------------------- other surfaces

/** Present's scope: the open wall, or every wall in order. Absent on a page and when the canvas has one wall. */
export const presentScope = (view: WallsView, includeOthers: boolean): { resolution: WallsResolution; open: string; includeOthers: boolean } | null =>
  view.several ? { resolution: view.resolution, open: view.open, includeOthers } : null;

/** The Present menu's switch. */
export const includeWallsEntry = (view: WallsView, includeOthers: boolean): MenuEntry[] =>
  view.several ? [{ separator: true }, { id: 'walls', label: includeOthers ? 'Include other walls: on' : 'Include other walls: off', hint: includeOthers ? undefined : openTab(view).name }] : [];

/** The Present button's title: names the wall it will show. */
export const presentTitle = (view: WallsView | null, includeOthers: boolean): string =>
  view === null || !view.several ? 'Present one screen at a time (P)' : includeOthers ? 'Present every wall, one screen at a time (P)' : `Present ${openTab(view).name}, one screen at a time (P)`;

/** A step's wall for the bar: only said when the run spans several walls. */
export const stepWallName = (resolution: WallsResolution, screen: string | null): string | null => {
  if (screen === null) return null;
  const id = resolution.wallOf.get(screen);
  return resolution.walls.find((wall) => wall.id === id)?.name ?? null;
};
