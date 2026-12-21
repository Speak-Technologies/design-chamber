// Phase 4 WP-C4 sizes in the visual harness and the guest tests: op `size` (Add size, Change size, Save as
// a size) on the in-memory fake, with the service's shared rules and sentences (src/shared/sizes.ts). It
// mirrors what the UI sees from `src/service/edits/ops-sizes.ts`: the labels, the ledger line, the
// refusals a user can reach, which screens gain or move to a size. It does not re-implement the raw
// design.json merge or the undo steps (the fake keeps whole snapshots, sizes included).

import { VIEWPORT_LABEL_MAX, VIEWPORTS_MAX } from '../../shared/limits.ts';
import { SCREEN_LIST_STALE_MESSAGE } from '../../shared/screen-ops.ts';
import {
  BAD_SIZE_REQUEST_MESSAGE,
  isResponsiveWidth,
  isViewportHeight,
  isViewportWidth,
  NO_RESPONSIVE_MESSAGE,
  NO_SIZE_ID_MESSAGE,
  newViewportId,
  PAPER_MESSAGE,
  paperOf,
  parseSizeLabel,
  RESPONSIVE_BOUNDS_MESSAGE,
  sameSize,
  SIZE_ALREADY_MESSAGE,
  SIZE_BOUNDS_MESSAGE,
  SIZE_LABEL_MESSAGE,
  SIZE_SAME_MESSAGE,
  SIZE_STALE_MESSAGE,
  SIZES_CAP_MESSAGE,
  SIZES_NOT_CANVAS_MESSAGE,
} from '../../shared/sizes.ts';
import type { DesignJson, HandEdit, HandEditBase, Screen, Viewport } from '../../shared/types.ts';
import { unitsOf } from '../../shared/wall-place.ts';
import { NO_CHOICES, planWall, rowScreenIdsOf } from '../../shared/wall-rows.ts';
import type { FakeDesign } from '../fake-services.ts';
import type { FakeLane } from './lane.ts';

type Body = HandEdit extends infer T ? (T extends HandEdit ? Omit<T, keyof HandEditBase> : never) : never;

export type FakeSizePlan = { label: string; ledger: Body; files: Record<string, string | null>; screens: Screen[]; viewports: Viewport[]; touched: string[]; stamps: { screens?: string } };

type Obj = Record<string, unknown>;
type Shape = Omit<Viewport, 'id'>;
const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);

const shownIds = (screen: Pick<Screen, 'viewports'>, design: DesignJson): string[] =>
  design.viewports.filter((viewport) => screen.viewports === undefined || screen.viewports.includes(viewport.id)).map((viewport) => viewport.id);

const sizeText = (width: number, height: number): string => `${width}×${height}`;
const newLabelOf = (label: string, width: number, height: number): string => {
  const size = ` ${sizeText(width, height)}`;
  return `${label.slice(0, Math.max(1, VIEWPORT_LABEL_MAX - size.length)).trimEnd()}${size}`;
};

/**
 * Plan op `size` on the fake. `screensStamp` is the fake's own stamp of the screen list; `stampOf` stamps
 * the screen list after the change (what the response's `stamps.screens` carries).
 */
export const planFakeSize = (entry: FakeDesign, body: Obj, fail: FakeLane['fail'], screensStamp: string, stampOf: (screens: Screen[]) => string): FakeSizePlan => {
  const { design } = entry;
  if (design.kind !== 'canvas') return fail('invalid', SIZES_NOT_CANVAS_MESSAGE);
  const action = body.action;
  if (!isObj(action) || typeof action.kind !== 'string') return fail('bad-request', BAD_SIZE_REQUEST_MESSAGE);
  if (String(body.screens ?? '') !== screensStamp) return fail('stale', SCREEN_LIST_STALE_MESSAGE);
  const screen = design.screens.find((one) => one.id === body.screen) ?? fail('bad-request', BAD_SIZE_REQUEST_MESSAGE);
  const title = screen.title;

  const dims = (width: unknown, height: unknown): { width: number; height: number } =>
    isViewportWidth(width) && isViewportHeight(height) ? { width, height } : fail('bad-request', SIZE_BOUNDS_MESSAGE);

  const viewports = design.viewports.map((viewport) => ({ ...viewport }));
  const subsets = new Map<string, string[]>();
  /** A new size: every screen that showed all sizes keeps exactly what it showed. */
  const pinOthers = (): void => {
    for (const one of design.screens) if (one.viewports === undefined) subsets.set(one.id, shownIds(one, design));
  };
  const findOrMake = (shape: Shape): { viewport: Viewport; isNew: boolean } => {
    const existing = design.viewports.find((viewport) => sameSize(viewport, shape));
    if (existing !== undefined) return { viewport: existing, isNew: false };
    if (design.viewports.length >= VIEWPORTS_MAX) return fail('invalid', SIZES_CAP_MESSAGE);
    const id = newViewportId(shape.label, new Set(design.viewports.map((viewport) => viewport.id))) ?? fail('conflict', NO_SIZE_ID_MESSAGE);
    return { viewport: { id, ...shape }, isNew: true };
  };
  const addToScreen = (shape: Shape): Viewport => {
    const shown = shownIds(screen, design);
    const { viewport, isNew } = findOrMake(shape);
    if (shown.includes(viewport.id)) return fail('invalid', SIZE_ALREADY_MESSAGE);
    if (isNew) {
      pinOthers();
      viewports.push(viewport);
    }
    subsets.set(screen.id, viewports.map((one) => one.id).filter((id) => id === viewport.id || shown.includes(id)));
    return viewport;
  };

  let label: string;
  let ledger: Body;
  if (action.kind === 'add') {
    const raw = isObj(action.viewport) ? action.viewport : fail('bad-request', BAD_SIZE_REQUEST_MESSAGE);
    const name = parseSizeLabel(raw.label) ?? fail('bad-request', SIZE_LABEL_MESSAGE);
    const { width, height } = dims(raw.width, raw.height);
    const kind = raw.kind === undefined || raw.kind === 'fixed' ? 'fixed' : raw.kind === 'responsive' || raw.kind === 'print' ? raw.kind : fail('bad-request', BAD_SIZE_REQUEST_MESSAGE);
    if (kind === 'responsive' && !isResponsiveWidth(width)) return fail('bad-request', RESPONSIVE_BOUNDS_MESSAGE);
    let shape: Shape = { label: name, width, height, ...(kind === 'fixed' ? {} : { kind }) };
    if (raw.paper !== undefined || raw.orientation !== undefined) {
      const paper = kind === 'print' ? paperOf(width, height) : null;
      if (paper === null || raw.paper !== paper.paper || (raw.orientation !== undefined && raw.orientation !== paper.orientation)) return fail('bad-request', PAPER_MESSAGE);
      shape = { ...shape, ...paper };
    }
    const added = addToScreen(shape);
    label = `Added the size ${added.label} to ${title}`;
    ledger = { kind: 'size', screen: title, action: 'add', label: added.label };
  } else if (action.kind === 'save-width') {
    if (!isResponsiveWidth(action.width)) return fail('bad-request', RESPONSIVE_BOUNDS_MESSAGE);
    const width = action.width;
    const name = parseSizeLabel(action.label) ?? fail('bad-request', SIZE_LABEL_MESSAGE);
    const responsive = design.viewports.find((viewport) => viewport.kind === 'responsive' && shownIds(screen, design).includes(viewport.id)) ?? fail('invalid', NO_RESPONSIVE_MESSAGE);
    const added = addToScreen({ label: name, width, height: responsive.height });
    label = `Saved ${title} at ${width.toLocaleString('en-US')} wide as the size ${added.label}`;
    ledger = { kind: 'size', screen: title, action: 'save-width', label: String(width) };
  } else if (action.kind === 'change') {
    const { width, height } = dims(action.width, action.height);
    const from = design.viewports.find((viewport) => viewport.id === action.viewport);
    if (from === undefined || !shownIds(screen, design).includes(from.id)) return fail('stale', SIZE_STALE_MESSAGE);
    const kind = from.kind ?? 'fixed';
    if (kind === 'responsive' && !isResponsiveWidth(width)) return fail('bad-request', RESPONSIVE_BOUNDS_MESSAGE);
    let shape: Shape = { label: from.label, width, height, ...(kind === 'fixed' ? {} : { kind }) };
    if (kind === 'print' && from.paper !== undefined) shape = { ...shape, ...(paperOf(width, height) ?? fail('bad-request', PAPER_MESSAGE)) };
    if (sameSize(from, shape)) return fail('invalid', SIZE_SAME_MESSAGE);
    // The screen's flow, row or direction group moves with it, as on the service.
    const plan = planWall(design.screens, design.viewports, NO_CHOICES);
    const ids = new Set([screen.id, ...rowScreenIdsOf(plan, unitsOf(plan).get(screen.id) ?? screen.id)]);
    const group = design.screens.filter((one) => ids.has(one.id) && shownIds(one, design).includes(from.id));
    const users = design.screens.filter((one) => shownIds(one, design).includes(from.id));
    const more = group.length - 1;
    label = `Changed ${more > 0 ? `${title} and ${more} more` : title} at ${from.label} to ${sizeText(width, height)}`;
    ledger = { kind: 'size', screen: title, action: 'change', label: sizeText(width, height) };
    const identical = design.viewports.find((viewport) => viewport.id !== from.id && sameSize(viewport, shape));
    if (identical === undefined && users.every((one) => group.includes(one))) {
      const at = viewports.findIndex((viewport) => viewport.id === from.id);
      viewports[at] = { ...from, width, height, ...(shape.paper !== undefined && shape.orientation !== undefined ? { paper: shape.paper, orientation: shape.orientation } : {}) };
    } else {
      const target = identical ?? findOrMake({ ...shape, label: newLabelOf(from.label, width, height) }).viewport;
      if (identical === undefined) {
        pinOthers();
        viewports.push(target);
      }
      for (const one of group) subsets.set(one.id, [...new Set(shownIds(one, design).map((id) => (id === from.id ? target.id : id)))]);
    }
  } else {
    return fail('bad-request', BAD_SIZE_REQUEST_MESSAGE);
  }

  const screens = design.screens.map((one) => {
    const subset = subsets.get(one.id);
    return subset === undefined ? one : { ...one, viewports: subset };
  });
  return { label, ledger, files: {}, screens, viewports, touched: ['design.json'], stamps: { screens: stampOf(screens) } };
};
