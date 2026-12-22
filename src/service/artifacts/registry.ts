// The service half of the artifact type contract (documentation/specs/phase-4-library-and-canvas-technical.md
// §A.4): one adapter per `artifact-json` type, and the registry the store, the routes, the check engine and
// the `dc` CLI look a type up in. Canvas and page keep the design store; systems keep the systems store.
//
// This build ships two `artifact-json` types, Data (Phase 4 PR 4) and Whiteboard (PR 3): `productionAdapters()` holds
// their adapters. Any other `artifact.json` folder is an unknown-type card. A test builds a registry with the types it
// needs and fake adapters, or one from before a release (that type not shipped, no adapter).

import {
  ARTIFACT_TYPES,
  artifactTypeOf,
  type ArtifactFacts,
  type ArtifactState,
  type ArtifactTypeId,
  type ArtifactTypeSpec,
  type FolderClass,
  type LookPart,
  type UnknownReason,
} from '../../shared/artifact-types.ts';
import type { DesignFileClass } from '../../shared/design-files.ts';
import type { ArtboardCheck, CheckFindingData, CheckReport, IsoDate, JsonObject } from '../../shared/types.ts';
import type { InspectPage, InspectResult } from '../check/render.ts';
import type { BoardLookIndex } from '../look/board-plan.ts';
import { darkLook, lightLook } from '../../shared/board/scene/look.ts';
import { ApiError } from '../http.ts';
import { createDataAdapter } from '../data/adapter.ts';
import { createWhiteboardAdapter } from '../whiteboard/adapter.ts';

/** A type's check (§A.4, Whiteboard AD-26, Data AD-D24), run by the generic engine shell in the CLI and the service. */
export type CheckAdapter = {
  /** Files only, no browser; bounded by `CHECK_STATIC_BUDGET_MS`. Runs also when Chrome is missing. */
  static: (dir: string, signal: AbortSignal) => Promise<{ findings: CheckFindingData[] }>;
  /**
   * The parts to picture, plus what caps left out. `only` = the names given with `dc check --screen` (null = all);
   * a type that has no such names, or does not know one, answers `refused` with its sentence (exit 2).
   */
  plan: (dir: string, signal: AbortSignal, only: readonly string[] | null) => Promise<{ parts: LookPart[]; skipped: number; notes: CheckFindingData[] } | { refused: string }>;
  /** Optional measure step per part on the loaded trusted document. Absent = one capture of the part. */
  inspect?: (part: LookPart, page: InspectPage, signal: AbortSignal) => Promise<InspectResult>;
  /** Optional: how many parts one run draws (default `CHECK_ARTBOARDS_MAX`; a whiteboard's `BOARD_CHECK_PNGS_MAX`). */
  partsMax?: number;
  /**
   * Optional: what the report records of the drawn parts, in plan order, instead of one artboard each (a whiteboard
   * keeps `artboards` empty and lists `board.pictures`, AD-26). Absent: the artboards as drawn.
   */
  record?: (drawn: readonly { part: LookPart; artboard: ArtboardCheck }[]) => Pick<NonNullable<CheckReport['render']>, 'artboards' | 'board'>;
  /**
   * Optional, after a run that drew (Data AD-D24): the static and render findings once the parts are measured, so a
   * measured finding can replace the estimate the static pass made for the same view and width. Absent: both kept.
   */
  reconcile?: (input: { static: readonly CheckFindingData[]; render: readonly CheckFindingData[]; drawn: readonly { part: LookPart; artboard: ArtboardCheck }[] }) => {
    static: CheckFindingData[];
    render: CheckFindingData[];
  };
};

/**
 * A trusted render: the document, its size in CSS px, and optionally the device pixels per CSS px (1 or 2; absent 1)
 * and the colour scheme the browser emulates (absent light). Data AD-D24 draws beside-chat pictures at scale 2.
 */
export type TrustedRender = { html: string; width: number; height: number; scale?: 1 | 2; scheme?: 'light' | 'dark'; /** Data pages whose parts it shows (a whiteboard), so a thumbnail is drawn again when one changes. */ dataPages?: string[] };

/** One `artifact-json` type's service side (§A.4). Every read is bounded; nothing here may follow a link out. */
export type ArtifactAdapter = {
  spec: Readonly<ArtifactTypeSpec>;
  /** Extra file classes inside the folder. Default: `designFileClass`. */
  fileClass?: (rel: string, foldsCase: boolean) => DesignFileClass;
  /** Summary facts from the type's own files, bounded reads only (≤ `ARTIFACT_SUMMARY_READ_BYTES`). Never throws. */
  summarize: (dir: string, state: ArtifactState, signal: AbortSignal) => Promise<ArtifactFacts>;
  /** The file the agent writes the item's content in, relative to the folder: its time counts as the item's last update. */
  contentFile?: string;
  /** Files to write for a new item (paths relative to the folder), after artifact.json and the state. */
  scaffold: (input: { title: string; brief: string; now: IsoDate }) => { rel: string; bytes: Uint8Array }[];
  /** Validates one stored comment anchor; null drops the comment. */
  parseAnchor?: (raw: unknown) => JsonObject | null;
  /**
   * A new comment's anchor as a request sends it (`POST /designs/:slug/comments`): strict, known keys only, every
   * length capped; null refuses it. Answers the anchor as it is stored. Absent: the type takes no new comments.
   */
  parseAnchorInput?: (raw: unknown) => JsonObject | null;
  /**
   * Trusted render for thumbnails, check pictures and `dc look`: no agent markup and no script; pictures, media
   * and fonts only as `data:` URLs. Served with `TRUSTED_DOCUMENT_CSP`, unchanged. Width and height in CSS px.
   */
  renderTrusted?: (dir: string, signal: AbortSignal, part?: LookPart) => Promise<TrustedRender>;
  /** What `dc look` can name for this type (playbook PB-0). */
  lookParts?: (dir: string, signal: AbortSignal) => Promise<LookPart[]>;
  /** A whiteboard's boxes by id, for the targets of `dc look` (whiteboard technical AD-26, playbook PB-4a). */
  lookIndex?: (dir: string, signal: AbortSignal) => Promise<BoardLookIndex | null>;
  /** Present when `checks: 'type'`. */
  check?: CheckAdapter;
  /** Opt into media sharing in versions (Whiteboard AD-11, honoured by its W2). */
  versions?: { mediaRule?: 'link' };
};

/** What the service knows about types: the specs (this build's registry) and the adapter of each shipped `artifact-json` type. */
export type ArtifactRegistry = {
  readonly types: readonly Readonly<ArtifactTypeSpec>[];
  /** The adapter of a shipped `artifact-json` type, or undefined (a design type, a type not shipped, an unknown id). */
  adapterOf(type: string): ArtifactAdapter | undefined;
};

/**
 * A registry over `types` with these adapters. Every shipped `artifact-json` type must have exactly one adapter
 * (a missing one is a build defect, refused at start-up, never a runtime surprise), and an adapter only ever
 * serves a shipped `artifact-json` type.
 */
export const createArtifactRegistry = (types: readonly Readonly<ArtifactTypeSpec>[] = ARTIFACT_TYPES, adapters: readonly ArtifactAdapter[] = []): ArtifactRegistry => {
  const byId = new Map<ArtifactTypeId, ArtifactAdapter>();
  for (const adapter of adapters) {
    const spec = types.find((one) => one.id === adapter.spec.id);
    if (spec === undefined || spec.contract !== 'artifact-json') throw new Error(`The adapter for "${adapter.spec.id}" names no artifact-json type.`);
    if (byId.has(spec.id)) throw new Error(`Two adapters for "${spec.id}".`);
    if (spec.capabilities.checks === 'type' && adapter.check === undefined) throw new Error(`The type "${spec.id}" has checks: 'type' but its adapter has no check.`);
    byId.set(spec.id, adapter);
  }
  for (const spec of types) {
    if (spec.contract === 'artifact-json' && spec.shipped && !byId.has(spec.id)) throw new Error(`The type "${spec.id}" is shipped but has no service adapter.`);
  }
  return {
    types,
    adapterOf: (type) => {
      const spec = types.find((one) => one.id === type);
      if (spec === undefined || spec.contract !== 'artifact-json' || !spec.shipped) return undefined;
      return byId.get(spec.id);
    },
  };
};

/**
 * This build's adapters. A type's slice adds its adapter here in the commit that flips it to shipped. Made on first
 * use, never as this module loads: the whiteboard and data adapters' imports reach back to this module, so building
 * them at load time would depend on which module an entry happened to load first.
 */
let production: readonly ArtifactAdapter[] | null = null;
export const productionAdapters = (): readonly ArtifactAdapter[] => {
  // The light and dark renderings the board check draws with; the fonts are found beside the bundle (`dist/panel/fonts`).
  // The data page's check reads the window's saved themes and locale from view.json beside settings.json.
  production ??= Object.freeze([createDataAdapter(), createWhiteboardAdapter({ looks: { light: lightLook, dark: darkLook } })]);
  return production;
};

// ---- the sentences every route and the CLI share ----

/** §A.4 Unknown type: every mutation of a later type's item answers this, before any read beyond classifying it. */
export const NEWER_TYPE_MESSAGE = 'This item was made with a newer Design Chamber. Update to open it.';
/** An `artifact.json` this build can't read: nothing is changed until it can. */
export const UNREADABLE_ITEM_MESSAGE = "Design Chamber can't read this item's artifact.json, so it won't change anything in it. Ask the agent to fix the file.";
/** A design.json whose kind is not a design, never reconciled by this build (the §A.1 hardening row). */
export const CONFLICT_ITEM_MESSAGE = 'This folder\'s design.json says it is not a canvas or a page, so Design Chamber leaves it alone. Ask the agent to fix the "kind".';

/** A known type asked for something its capabilities don't offer, or a route that is only for pages and canvases. */
export const unsupportedMessage = (spec: Readonly<ArtifactTypeSpec>): string => `${spec.name.many} can't do that in this version of Design Chamber.`;

/** A type that is not shipped in this build (POST /artifacts, POST /chip). */
export const notShippedMessage = (spec: Readonly<ArtifactTypeSpec>): string => `${spec.name.many} aren't available in this version of Design Chamber yet.`;

/** The sentence of an unknown-type card's refusal, by why it is unknown. */
export const unknownItemMessage = (reason: UnknownReason): string =>
  reason === 'newer' ? NEWER_TYPE_MESSAGE : reason === 'unreadable' ? UNREADABLE_ITEM_MESSAGE : CONFLICT_ITEM_MESSAGE;

/**
 * The 409 for a folder that is an item but not a design. Its own class so background work (folder requests, system
 * choices) can pass over such a folder quietly, as it does a removed one, while any other 409 still logs.
 */
export class NotADesignError extends ApiError {}

/** What a design is not: 404 for a folder that is no item, 409 for an item of another type (§A.4 Unknown type). */
export const notADesignError = (folder: Exclude<FolderClass, { as: 'design' }>, types: readonly Readonly<ArtifactTypeSpec>[]): ApiError => {
  if (folder.as === 'none') return new ApiError('not-found', 'That design does not exist.');
  if (folder.as === 'unknown') return new NotADesignError('conflict', unknownItemMessage(folder.reason));
  const spec = artifactTypeOf(folder.type, types);
  // A classified artifact always names a spec of `types`; the fallback sentence is the newer-type one.
  return new NotADesignError('conflict', spec === undefined ? NEWER_TYPE_MESSAGE : unsupportedMessage(spec));
};

/** A design removed meanwhile, or a folder that is no longer (or never was) a design: normal for background work. */
export const isGoneOrNotADesign = (error: unknown): boolean =>
  error instanceof NotADesignError || (error instanceof ApiError && error.code === 'not-found');
