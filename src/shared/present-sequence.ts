// The Present sequence and its starting size (documentation/specs/phase-3-technical.md AD-10,
// AD-11; requirement spec §15 "What is in the sequence"). Pure and shared: the Present UI walks
// these steps, and the PPTX job (WP-D) imports the same function, so the stage and the deck always
// agree.
//
// Order is the wall's: `planWall` rows top to bottom with no saved Show at choice; a flow's steps
// in step order; a row group's members in order; a direction row as Current, then A, B, C, D only
// when Include directions is on. Unwritten screens and screens not made at the chosen size are
// skipped and named, never guessed at. On a canvas with walls (Phase 4 AD-C4) the sequence is the
// open wall's screens, then, with Include other walls, each other wall's in the walls' order.

import { ENTRY_FILE } from './design-json.ts';
import type { DesignKind, DirectionLetter, Screen, Viewport } from './types.ts';
import { NO_CHOICES, planWall, wallRowPlans } from './wall-rows.ts';
import { screensOfWall, type WallsResolution } from './walls.ts';

/** Where Present runs. The phone lays out as the rail and remembers its choice under `rail` (AD-10). */
export type PresentSurface = 'page' | 'rail';

/** One stage of the sequence. `screen` is null for a page design (its one `index.html`). */
export type PresentStep = {
  screen: string | null;
  file: string;
  title: string;
  /** The direction's letter when this step is a direction of another screen; null for Current and plain screens. */
  letter: DirectionLetter | null;
};

export type PresentSequence = {
  steps: PresentStep[];
  /** The size everything is shown at; null only for a design with no viewport (cannot happen after a parse). */
  viewport: Viewport | null;
  /** Screen ids left out, in wall order: not written yet, or not made at `viewport`. */
  skipped: { unwritten: string[]; missingSize: string[] };
};

export type PresentSequenceInput = {
  kind: DesignKind;
  /** The page design's title (its one step's title). Canvas steps use their screen titles. */
  title: string;
  screens: readonly Screen[];
  viewports: readonly Viewport[];
  /** The chosen viewport id; unknown or absent falls back to the first viewport. */
  viewport?: string;
  includeDirections: boolean;
  /** Whether a design-relative file exists on disk (the wall's own written state). */
  isWritten: (file: string) => boolean;
  /**
   * Phase 4 B-C7 "Present in arranged order": screen ids in the order the user arranged them (left to
   * right, top to bottom; `arrangedOrder` in wall-place.ts). Screens it names come first in its order;
   * the rest keep the wall's order after them. Absent: the wall's order.
   */
  order?: readonly string[];
  /**
   * Phase 4 AD-C4: the canvas's walls, the open wall's id and Include other walls (off by default).
   * Absent: every screen, as before walls.
   */
  walls?: { resolution: WallsResolution; open: string; includeOthers: boolean };
};

const madeAt = (screen: Screen, viewport: Viewport): boolean => screen.viewports === undefined || screen.viewports.includes(viewport.id);

/** The sequence for one Present run (AD-11). */
export const presentSequence = (input: PresentSequenceInput): PresentSequence => {
  const viewport = input.viewports.find((entry) => entry.id === input.viewport) ?? input.viewports[0] ?? null;
  const skipped: PresentSequence['skipped'] = { unwritten: [], missingSize: [] };
  if (viewport === null) return { steps: [], viewport, skipped };

  if (input.kind === 'page') {
    const steps: PresentStep[] = input.isWritten(ENTRY_FILE) ? [{ screen: null, file: ENTRY_FILE, title: input.title, letter: null }] : [];
    return { steps, viewport, skipped };
  }

  // Wall order with the default choices: the per-row Show at size does not matter here, every
  // step is judged at the one Present size.
  const wallOrdered = (screens: readonly Screen[]): Screen[] => {
    const out: Screen[] = [];
    for (const row of wallRowPlans(screens, planWall(screens, input.viewports, NO_CHOICES))) {
      switch (row.kind) {
        case 'screen':
          out.push(row.screen);
          break;
        case 'flow':
          out.push(...row.row.steps);
          break;
        case 'row':
          out.push(...row.row.members);
          break;
        case 'directions':
          out.push(row.row.root);
          if (input.includeDirections) out.push(...row.row.members);
          break;
      }
    }
    return out;
  };
  // A group never spans two walls, so each wall is ordered on its own (AD-C4).
  const walls = input.walls;
  const ordered: Screen[] =
    walls === undefined
      ? wallOrdered(input.screens)
      : [walls.open, ...(walls.includeOthers ? walls.resolution.walls.map((wall) => wall.id).filter((id) => id !== walls.open) : [])].flatMap((id) =>
          wallOrdered(screensOfWall(input.screens, walls.resolution, id)),
        );

  if (input.order !== undefined) {
    const rank = new Map(input.order.map((id, index) => [id, index] as const));
    const at = (screen: Screen): number => rank.get(screen.id) ?? input.order?.length ?? 0;
    // A stable sort: screens the order does not name keep the wall's order after the ones it does.
    ordered.splice(0, ordered.length, ...ordered.map((screen, index) => ({ screen, index })).sort((a, b) => at(a.screen) - at(b.screen) || a.index - b.index).map(({ screen }) => screen));
  }

  const steps: PresentStep[] = [];
  for (const screen of ordered) {
    if (!input.isWritten(screen.file)) skipped.unwritten.push(screen.id);
    else if (!madeAt(screen, viewport)) skipped.missingSize.push(screen.id);
    else steps.push({ screen: screen.id, file: screen.file, title: screen.title, letter: screen.direction?.letter ?? null });
  }
  return { steps, viewport, skipped };
};

/**
 * The size Present starts at with no remembered choice (R2-4): the narrowest viewport on the rail
 * and the phone (a tall phone screen fills a tall, narrow rail), the first on the full-screen page.
 * Ties keep the design's order. Null only for an empty list.
 */
export const defaultPresentViewport = (viewports: readonly Viewport[], surface: PresentSurface): Viewport | null => {
  if (surface === 'page') return viewports[0] ?? null;
  let narrowest: Viewport | null = null;
  for (const viewport of viewports) if (narrowest === null || viewport.width < narrowest.width) narrowest = viewport;
  return narrowest;
};

/** The rail and a phone (either surface) present as the rail; the full-screen page on a computer as the page. */
export const presentSurfaceOf = (surface: 'page' | 'panel', formFactor: 'phone' | 'tablet' | 'desktop'): PresentSurface =>
  surface === 'panel' || formFactor === 'phone' ? 'rail' : 'page';

/** What each surface remembers per design (AD-10). */
export type PresentChoice = { viewport: string; pins: boolean; includeDirections: boolean };

/** Host storage key: `present:<surface>:<slug>`. */
export const presentStorageKey = (surface: PresentSurface, slug: string): string => `present:${surface}:${slug}`;

/**
 * The remembered choice, read from host storage (a boundary: anything may be there). A viewport the
 * design no longer has, or no record at all, falls back to the surface's default; pins default to
 * shown and directions to Current only. Null only when the design has no viewport.
 */
export const readPresentChoice = (raw: unknown, viewports: readonly Viewport[], surface: PresentSurface): PresentChoice | null => {
  const fallback = defaultPresentViewport(viewports, surface);
  if (fallback === null) return null;
  const record = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const remembered = typeof record.viewport === 'string' ? viewports.find((viewport) => viewport.id === record.viewport) : undefined;
  return {
    viewport: (remembered ?? fallback).id,
    pins: typeof record.pins === 'boolean' ? record.pins : true,
    includeDirections: record.includeDirections === true,
  };
};

/**
 * Where a run starts (requirement spec §15 Entry): the selected screen's step; a direction that is
 * not in the sequence starts at its Current; anything else (nothing selected, skipped) at the first.
 */
export const presentStartIndex = (sequence: PresentSequence, screens: readonly Screen[], selected: string | null): number => {
  if (selected === null) return 0;
  const at = sequence.steps.findIndex((step) => step.screen === selected);
  if (at >= 0) return at;
  const of = screens.find((screen) => screen.id === selected)?.direction?.of;
  const root = of === undefined ? -1 : sequence.steps.findIndex((step) => step.screen === of);
  return root >= 0 ? root : 0;
};

/**
 * A link or `data-dc-goto` inside the stage frame named `file` (the bridge's `navigate`): the step
 * it moves to, or -1 when that file is not in the sequence (the stage shows it as "(linked)").
 */
export const presentIndexOfFile = (sequence: PresentSequence, file: string): number => sequence.steps.findIndex((step) => step.file === file);
