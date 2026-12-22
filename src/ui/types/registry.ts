// The UI side of the type registry (Phase 4 library and canvas technical §A.6): for each type, how a new one is
// started and how one item opens. The page and the rail open every item through one dispatcher (`mountItem`, with
// `itemTypeOfSlug` for the type): canvases and pages mount `design-view.ts`, systems keep their own stack (`system-page.ts`, behind the systems
// list), and a type that ships later registers its own view here (`registerTypeView`). Which types exist, their
// names and what they support come from `ARTIFACT_TYPES`, never from this file.

import { artifactTypeOf, type ArtifactTypeId, type Surface } from '../../shared/artifact-types.ts';
import type { ActionContext } from '../components/actions.ts';
import { currentDevice } from '../components/device.ts';
import { openNewDialog } from '../components/new-dialog.ts';
import { noteOpened } from '../components/opened-store.ts';
import { store } from '../guest.ts';
import type { Device } from '../model/device-model.ts';
import { BLANK_WHITEBOARD, type NewId } from '../model/new-model.ts';
import { typeOfSlugIn } from '../model/item-type-model.ts';
import { openNewSystemSheet } from '../systems/new-system-sheet.ts';
import { mountDesignView } from '../wall/design-view.ts';
import { makeBlankBoard } from '../whiteboard/blank-board.ts';
import { whiteboardTypeView } from '../whiteboard/type-view.ts';
import { dataTypeView } from '../data/type-view.ts';

/** What a New flow needs from the surface that started it. */
export type NewContext = {
  /** Where sheets and dialogs mount. */
  host: HTMLElement;
  /** A design was made: open it. */
  onCreated: (slug: string) => void;
  /** Open the design systems list (the New dialog's "Make one"). */
  onSystems: () => void;
  /** Open one system's page (a system the New design system sheet made). */
  onOpenSystem: (id: string) => void;
  /** Where the flow was started: the full-screen page, or the rail (and the phone, as the rail). Absent reads as the page. */
  surface?: 'page' | 'panel';
};

/** What a New flow starts with: a brief, from a later "describe it" field, or a file dropped on a type's tile (Data). */
export type NewPrefill = { brief?: string; file?: File };

export type ItemContext = {
  slug: string;
  /** `panel`: the rail (and the phone, as the rail with `device.form` phone). */
  surface: 'page' | 'panel';
  device: Device;
  /** From the type's `capabilities.surfaces` for this surface: a `view` mount shows no editing controls. */
  mode: Surface;
  actions: ActionContext;
  onBack: () => void;
  startIn?: 'view' | 'comment' | 'present';
  /** The compact viewer's footer line, or null. */
  hint?: string | null;
};

export type ItemView = {
  el: HTMLElement;
  /** Resolves false when the view keeps the user (unsaved tweaks they chose to keep editing). */
  beforeLeave: () => Promise<boolean>;
  dispose: () => void;
  startComment?: () => void;
  startPresent?: () => void;
};

export type TypeView = {
  id: ArtifactTypeId;
  newFlow: (ctx: NewContext, prefill?: NewPrefill) => void;
  /** Null for a type that opens through its own stack (design systems). */
  mount: ((ctx: ItemContext) => ItemView) | null;
};

const designView = (id: 'canvas' | 'page'): TypeView => ({
  id,
  newFlow: (ctx) => openNewDialog(ctx.host, { kind: id, onCreated: ctx.onCreated, onSystems: ctx.onSystems }),
  mount: (ctx) => mountDesignView({ slug: ctx.slug, surface: ctx.surface, actions: ctx.actions, onBack: ctx.onBack, ...(ctx.startIn ? { startIn: ctx.startIn } : {}), ...(ctx.hint === undefined ? {} : { hint: ctx.hint }) }),
});

const views = new Map<ArtifactTypeId, TypeView>([
  ['canvas', designView('canvas')],
  ['page', designView('page')],
  ['system', { id: 'system', newFlow: (ctx) => openNewSystemSheet(ctx.host, { onMade: (result) => ctx.onOpenSystem(result.id) }), mount: null }],
  // Inert while the type is `shipped: false`: `typeViewOf` skips an unshipped type.
  ['whiteboard', whiteboardTypeView],
  ['data', dataTypeView],
]);

/** A view registered at run time (a test swapping a type's view). */
export const registerTypeView = (view: TypeView): void => {
  views.set(view.id, view);
};

/** The view of a type this build ships, else undefined (an unshipped or unknown type has none). */
export const typeViewOf = (id: string): TypeView | undefined => {
  const spec = artifactTypeOf(id);
  return spec?.shipped ? views.get(spec.id) : undefined;
};

/** Start a new item from a tile, New ▾ or an empty state: a type's own flow, a blank whiteboard, or Something else (the New dialog with no type). */
export const startNew = (id: NewId, ctx: NewContext, prefill?: NewPrefill): void => {
  if (id === 'any') {
    openNewDialog(ctx.host, { kind: 'any', onCreated: ctx.onCreated, onSystems: ctx.onSystems });
    return;
  }
  if (id === BLANK_WHITEBOARD) {
    void makeBlankBoard((slug) => {
      noteMadeType(slug, 'whiteboard');
      ctx.onCreated(slug);
    });
    return;
  }
  typeViewOf(id)?.newFlow(ctx, prefill);
};

/** Items this frame made, by type, until the list holds them (a New flow opens its item before the list is read again). */
const madeTypes = new Map<string, ArtifactTypeId>();

/** A New flow made `slug` as `type`: open it as that, even while the list is stale. */
export const noteMadeType = (slug: string, type: ArtifactTypeId): void => {
  madeTypes.set(slug, type);
};

/**
 * The type of the item a slug names, from the list the library holds, else from what this frame just made. Null for
 * an item of a type this build can't open (the unknown-type card); undefined when nothing knows yet, never a guess:
 * `resolveItemType` waits for the list.
 */
export const itemTypeOfSlug = (slug: string): ArtifactTypeId | null | undefined => typeOfSlugIn(store.getState().designs.data, madeTypes, slug);

/** How long an open waits for the list to hold a slug it doesn't know yet. */
const ITEM_TYPE_WAIT_MS = 4000;

/**
 * The type of `slug`, reading the list again when it doesn't hold it yet and waiting for it a little. A slug still
 * unknown after that (an agent still writing a design, an open request that came first) opens as a design: designs
 * are the one kind the agent writes without the service, and the design view says when the folder isn't there.
 */
export const resolveItemType = async (slug: string): Promise<ArtifactTypeId | null> => {
  const now = itemTypeOfSlug(slug);
  if (now !== undefined) return now;
  await store.refreshDesigns().catch(() => undefined);
  const read = itemTypeOfSlug(slug);
  if (read !== undefined) return read;
  return new Promise((resolve) => {
    let stop = (): void => undefined;
    const timer = setTimeout(() => {
      stop();
      resolve(itemTypeOfSlug(slug) ?? 'canvas');
    }, ITEM_TYPE_WAIT_MS);
    stop = store.subscribe(() => {
      const known = itemTypeOfSlug(slug);
      if (known === undefined) return;
      clearTimeout(timer);
      stop();
      resolve(known);
    });
  });
};

/** The surface mode a type opens in on this device (phone, rail or page). */
export const modeOf = (type: ArtifactTypeId, surface: 'page' | 'panel', device: Device = currentDevice()): Surface => {
  const spec = artifactTypeOf(type);
  if (spec === undefined) return 'none';
  if (device.form === 'phone') return spec.capabilities.surfaces.phone;
  return surface === 'page' ? spec.capabilities.surfaces.page : spec.capabilities.surfaces.rail;
};

/**
 * Mount one item's view, and remember that it was opened (Sort Opened). Undefined when this build has no view for
 * the type or the type does not open on this surface; the caller says so.
 */
export const mountItem = (type: ArtifactTypeId, ctx: Omit<ItemContext, 'mode' | 'device'>): ItemView | undefined => {
  const device = currentDevice();
  const mode = modeOf(type, ctx.surface, device);
  const view = typeViewOf(type);
  if (view?.mount == null || mode === 'none') return undefined;
  const mounted = view.mount({ ...ctx, device, mode });
  noteOpened(ctx.slug);
  return mounted;
};

/** A system's page opened: it counts for Sort Opened like any item. */
export const noteSystemOpened = (id: string): void => noteOpened(`system:${id}`);
