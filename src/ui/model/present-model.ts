// Present mode's decisions and words, pure (documentation/specs/phase-3-technical.md AD-10; requirement
// spec §15). The stage camera, the bar's labels and what it folds, when the page's bar hides, the live
// announcement, the ⋯ menu, and where the stage goes when the agent changes the screen list. The DOM
// side is `src/ui/present/**`; the sequence itself is `src/shared/present-sequence.ts` (AD-11).

import type { DesignDetailResponse } from '../../shared/api.ts';
import { PRESENT_SWIPE_MAX_MS, PRESENT_SWIPE_MIN_PX } from '../../shared/limits.ts';
import { presentSequence, type PresentChoice, type PresentSequence, type PresentStep, type PresentSurface } from '../../shared/present-sequence.ts';
import type { Comment, Viewport } from '../../shared/types.ts';
import type { MenuEntry } from '../components/kit.ts';
import type { CameraLike } from './wall-model.ts';

// ---------------------------------------------------------------- the sequence

/** Phase 4 AD-C4: the open wall, and whether Present goes on to the other walls. Null on a page and on a canvas with one wall. */
export type PresentWalls = NonNullable<Parameters<typeof presentSequence>[0]['walls']>;

/** The sequence for a design as the service describes it: a file counts as written when the service found it on disk. */
export const presentSequenceFor = (
  detail: Pick<DesignDetailResponse, 'design' | 'files'>,
  choice: Pick<PresentChoice, 'viewport' | 'includeDirections'>,
  walls?: PresentWalls | null,
): PresentSequence =>
  presentSequence({
    ...(walls ? { walls } : {}),
    kind: detail.design.kind,
    title: detail.design.title,
    screens: detail.design.screens,
    viewports: detail.design.viewports,
    viewport: choice.viewport,
    includeDirections: choice.includeDirections,
    isWritten: (file) =>
      detail.design.kind === 'page' ? detail.files.entry?.exists === true : detail.design.screens.some((screen) => screen.file === file && detail.files.screens[screen.id]?.exists === true),
  });

/** Why Present is off for this choice, or null when there is something to show. */
export const presentOffReason = (detail: Pick<DesignDetailResponse, 'design' | 'files'>, choice: Pick<PresentChoice, 'viewport' | 'includeDirections'> | null, walls?: PresentWalls | null): string | null =>
  choice === null || presentSequenceFor(detail, choice, walls).steps.length === 0 ? NOTHING_TO_PRESENT : null;

// ---------------------------------------------------------------- the stage

/** Space between the stage's edges and the screen, screen px (the rail has less room to give). */
export const PRESENT_GUTTER = 24;
export const PRESENT_GUTTER_COMPACT = 8;
const PRESENT_MIN_SCALE = 0.05;

/**
 * The stage camera (AD-10): the screen at its viewport's size, scaled to fit both ways with its aspect kept,
 * `min(stageW / vw, stageH / vh)` inside the gutters, centred. It may grow past 100 % on a big stage, as slides do.
 * The frame is the viewport's own size, so a screen taller than its viewport scrolls inside it like a real page.
 */
export const presentCamera = (input: { stageW: number; stageH: number; viewport: { width: number; height: number }; gutter: number }): { camera: CameraLike; frameW: number; frameH: number } => {
  const stageW = Math.max(1, Math.round(input.stageW));
  const stageH = Math.max(1, Math.round(input.stageH));
  const frameW = Math.max(1, input.viewport.width);
  const frameH = Math.max(1, input.viewport.height);
  const roomW = Math.max(1, stageW - 2 * input.gutter);
  const roomH = Math.max(1, stageH - 2 * input.gutter);
  const scale = Math.max(PRESENT_MIN_SCALE, Math.min(roomW / frameW, roomH / frameH));
  return { camera: { x: (stageW - frameW * scale) / 2, y: (stageH - frameH * scale) / 2, scale }, frameW, frameH };
};

// ---------------------------------------------------------------- moving between screens without a blank

/** The old screen fades out over the new one once the new one is ready (none under reduced motion). */
export const PRESENT_SWAP_FADE_MS = 120;
/** The old screen stays on stage at most this long while the new one loads; after it the new one's own loading state shows. */
export const PRESENT_HOLD_MS = 2_000;
/** A stage frame that has not said `ready` by now shows the error state with Try again. */
export const PRESENT_READY_TIMEOUT_MS = 10_000;
/** What the error state says when that happens. */
export const PRESENT_TIMEOUT_ERROR = 'This screen took too long to show.';
/** At most this many screens wait loaded beside the one on stage (the next and the previous). */
export const PRESENT_PRELOAD_MAX = 2;

/**
 * How many screens to keep loaded beside the one on stage: two, but never past the wall's own live-frame budget (the stage
 * itself takes one of it), so a budget of 2 keeps only the next screen ready (a phone has 4 since 2026-12-21, so it keeps both).
 */
export const presentPreloadCount = (liveBudget: number): number => Math.max(0, Math.min(PRESENT_PRELOAD_MAX, liveBudget - 1));

/**
 * The screens to keep loaded beside step `index`: the next first (the likely move), then the previous, without the screen on
 * stage itself and without repeats, cut to `count`.
 */
export const presentNeighbours = (screens: readonly (string | null)[], index: number, count: number): string[] => {
  const here = screens[index] ?? null;
  const out: string[] = [];
  for (const at of [index + 1, index - 1]) {
    const screen = screens[at];
    if (screen === undefined || screen === null || screen === here || out.includes(screen)) continue;
    out.push(screen);
  }
  return out.slice(0, Math.max(0, count));
};

// ---------------------------------------------------------------- the bar's words

/** "3 / 8". */
export const counterText = (index: number, total: number): string => `${Math.min(total, index + 1)} / ${total}`;

/** A step's name in the bar: a direction carries its letter, "Pricing (B)". */
export const stepTitle = (step: Pick<PresentStep, 'title' | 'letter'>): string => (step.letter === null ? step.title : `${step.title} (${step.letter})`);

/** What the bar names: the step, or a screen a link opened that is not in the sequence, "Shipping (linked)". */
export const shownTitle = (step: Pick<PresentStep, 'title' | 'letter'> | null, linked: string | null): string => (linked !== null ? `${linked} (linked)` : step === null ? '' : stepTitle(step));

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** "(2 screens aren't made at Phone)"; null when nothing was left out for its size. */
export const missingSizeNote = (count: number, viewportName: string): string | null =>
  count <= 0 ? null : count === 1 ? `(1 screen isn’t made at ${viewportName})` : `(${count} screens aren’t made at ${viewportName})`;

/** "Screen 3 of 8, Shipping, 2 comments": said on every move. A page design has one stage: "Pricing page, 1 comment". */
export const moveAnnouncement = (input: { index: number; total: number; title: string; comments: number; page: boolean }): string => {
  const comments = input.comments === 0 ? 'no comments' : plural(input.comments, 'comment', 'comments');
  return input.page ? `${input.title}, ${comments}` : `Screen ${Math.min(input.total, input.index + 1)} of ${input.total}, ${input.title}, ${comments}`;
};

/** Announced when H or the Pins button changes them. */
export const pinsAnnouncement = (shown: boolean): string => (shown ? 'Pins shown' : 'Pins hidden');

/** Enter after a number that is not a screen: said on the bar for a moment and read out. */
export const noScreenNotice = (number: number): string => `There is no screen ${number}.`;

/**
 * Which step the bar names while the picture catches up. A move changes the target at once, but the stage keeps the old
 * screen up until the new one is ready; the counter and the name follow the picture, not the key. `shown` is the screen
 * the stage shows (null for a page's own entry, undefined when it cannot say): when it is not a step, the target stands.
 */
export const shownStepIndex = (screens: readonly (string | null)[], target: number, shown: string | null | undefined): number => {
  if (shown === undefined || screens[target] === shown) return target;
  const at = screens.indexOf(shown);
  return at >= 0 ? at : target;
};

/** "Payment was removed.": the screen on stage left the sequence and the stage moved on. */
export const removedNotice = (title: string): string => `${title} was removed.`;

/** Present is off with this reason when there is nothing to show. */
export const NOTHING_TO_PRESENT = 'Nothing to present yet.';

/** The Comment button's hint while it waits for the one click. */
export const COMMENT_ARMED_HINT = 'Click what the comment is about. Esc cancels.';
/** The same on a touch screen, which has no Esc key: a tap off the screen disarms. */
export const COMMENT_ARMED_HINT_TOUCH = 'Tap what the comment is about. Tap outside the screen to cancel.';
export const commentArmedHint = (touch: boolean): string => (touch ? COMMENT_ARMED_HINT_TOUCH : COMMENT_ARMED_HINT);

/** The bar's "Show 2 comments at Laptop": the stage switches to the size those comments were made at. */
export const otherSizeAction = (text: string): string => `Show ${text}`;

/** Comments that show as pins on a stage: open and sent (resolved ones are hidden, as on the wall). */
const pinned = (comment: Comment): boolean => comment.status !== 'resolved';

/** The pins on stage: a canvas screen's at this size; a page's at every size (they re-anchor, as on the page viewer). */
export const stageComments = (comments: readonly Comment[], screen: string | null, viewport: string): Comment[] =>
  comments.filter((comment) => pinned(comment) && comment.screen === screen && (screen === null || comment.viewport === viewport));

/** The Pins button: "Pins" or "Pins · 2" with the open comments on stage. */
export const pinsLabel = (openOnStage: number): string => (openOnStage > 0 ? `Pins · ${openOnStage}` : 'Pins');

/**
 * Comments on this canvas screen made at another size, as "2 comments at Phone" with the size to switch to: the size
 * with the most (ties keep the design's order). Null on a page design, or when there are none.
 */
export const otherSizeComments = (comments: readonly Comment[], screen: string | null, viewport: string, viewports: readonly Viewport[]): { viewport: Viewport; text: string } | null => {
  if (screen === null) return null;
  let best: { viewport: Viewport; count: number } | null = null;
  for (const candidate of viewports) {
    if (candidate.id === viewport) continue;
    const count = comments.filter((comment) => pinned(comment) && comment.screen === screen && comment.viewport === candidate.id).length;
    if (count > 0 && (best === null || count > best.count)) best = { viewport: candidate, count };
  }
  return best === null ? null : { viewport: best.viewport, text: `${plural(best.count, 'comment', 'comments')} at ${best.viewport.label}` };
};

// ---------------------------------------------------------------- the bar's layout

/** The rail's host minimum is 320 px; under it Pins folds into the ⋯ menu so Previous, the counter, Next and Exit keep their room. */
export const PRESENT_FOLD_WIDTH = 320;

export const foldsPins = (surface: PresentSurface, width: number): boolean => surface === 'rail' && width > 0 && width < PRESENT_FOLD_WIDTH;

/**
 * The bar hides after `PRESENT_BAR_IDLE_MS` without activity (AD-10), on the page and in the rail of a computer or tablet,
 * never while something in it is in use: focus inside it, a menu open from it, the comment card open, Comment armed, or
 * the pointer over it. A phone never hides its bar.
 */
export const barHides = (input: { phone: boolean; idle: boolean; focusInside: boolean; menuOpen: boolean; cardOpen: boolean; armed: boolean; hovered: boolean }): boolean =>
  !input.phone && input.idle && !input.focusInside && !input.menuOpen && !input.cardOpen && !input.armed && !input.hovered;

export const RAIL_FULLSCREEN_OFF = 'Open the full-screen page to present full screen.';

/** Why Full screen is offered off in the rail (the host's frame refuses it); null: not the rail's case, offer it as usual. */
export const fullscreenOffReason = (input: { surface: PresentSurface; phone: boolean; allowed: boolean }): string | null =>
  input.surface === 'rail' && !input.phone && !input.allowed ? RAIL_FULLSCREEN_OFF : null;

// ---------------------------------------------------------------- the ⋯ menu

export type PresentMenuInput = {
  surface: PresentSurface;
  /** The design's sizes, and the one shown. */
  viewports: readonly Viewport[];
  viewport: string;
  /** A canvas has directions to include; a page design has none and no sequence. */
  canvas: boolean;
  hasDirections: boolean;
  includeDirections: boolean;
  /** Pins live in the menu (rail under 320 px). */
  pinsFolded: boolean;
  pinsShown: boolean;
  /** Comment is offered (not while a version is on show). */
  comment: boolean;
  /** `document.fullscreenEnabled`, and whether the stage is full screen now. */
  fullscreen: boolean;
  inFullscreen: boolean;
  /** Full screen is listed but off, with this reason (`fullscreenOffReason`). */
  fullscreenOff?: string | null;
};

/** Menu ids: `size:<viewport id>`, `directions`, `pins`, `comment`, `fullscreen`. */
export const presentMenuEntries = (input: PresentMenuInput): MenuEntry[] => {
  const entries: MenuEntry[] = [];
  if (input.pinsFolded) entries.push({ id: 'pins', label: input.pinsShown ? 'Hide pins' : 'Show pins', hint: 'H' });
  // On the page the size picker sits in the bar; the rail has room only for the menu.
  if (input.surface === 'rail' && input.viewports.length > 1) {
    for (const viewport of input.viewports) entries.push({ id: `size:${viewport.id}`, label: `Present at ${viewport.label}`, hint: viewport.id === input.viewport ? 'Shown' : undefined });
  }
  if (input.canvas && input.hasDirections) entries.push({ id: 'directions', label: input.includeDirections ? 'Current directions only' : 'Include directions' });
  if (input.surface === 'rail' && input.comment) entries.push({ id: 'comment', label: 'Comment' });
  if (input.fullscreenOff) entries.push({ id: 'fullscreen', label: 'Full screen', disabled: true, reason: input.fullscreenOff });
  else if (input.fullscreen) entries.push({ id: 'fullscreen', label: input.inFullscreen ? 'Leave full screen' : 'Full screen' });
  return entries;
};

/** The toolbar chevron's menu on the wall (page and rail): Present at each size, and Include directions as a switch. */
export const presentStartEntries = (input: { viewports: readonly Viewport[]; viewport: string; canvas: boolean; hasDirections: boolean; includeDirections: boolean }): MenuEntry[] => [
  ...input.viewports.map((viewport): MenuEntry => ({ id: `size:${viewport.id}`, label: `Present at ${viewport.label}`, hint: viewport.id === input.viewport ? 'Last used' : undefined })),
  ...(input.canvas && input.hasDirections ? [{ separator: true } as const, { id: 'directions', label: input.includeDirections ? 'Include directions: on' : 'Include directions: off' } satisfies MenuEntry] : []),
];

// ---------------------------------------------------------------- following the agent

/**
 * Where the stage stands after the sequence changed (the agent added, removed or reordered screens): the same
 * screen at its new place; when it left the sequence, the step that took its place (the next one, or the last),
 * with `removed` set so the bar can say so; `empty` when nothing is left to show.
 */
export const reconcileIndex = (previous: { screen: string | null; index: number }, next: PresentSequence): { index: number; removed: boolean; empty: boolean } => {
  if (next.steps.length === 0) return { index: 0, removed: true, empty: true };
  const at = next.steps.findIndex((step) => step.screen === previous.screen);
  if (at >= 0) return { index: at, removed: false, empty: false };
  return { index: Math.min(Math.max(0, previous.index), next.steps.length - 1), removed: true, empty: false };
};

/** A finished press as a swipe: far enough, mostly sideways, quick enough (the bridge's rule for the frame). */
export const swipeOf = (dx: number, dy: number, ms: number): 'next' | 'previous' | null =>
  Math.abs(dx) >= PRESENT_SWIPE_MIN_PX && Math.abs(dy) < Math.abs(dx) / 2 && ms <= PRESENT_SWIPE_MAX_MS ? (dx < 0 ? 'next' : 'previous') : null;

/**
 * Paint Present's bar without losing the keys. A button that is turned off or hidden while it holds the focus drops the
 * focus to the page, where Present hears nothing (Next pressed to the last step, Pins once no comment is open), so the focus
 * goes to Present's own box instead.
 */
export const paintKeepingKeys = (bar: { contains: (node: Node | null) => boolean }, home: HTMLElement, paint: () => void): void => {
  const held = home.ownerDocument.activeElement as HTMLButtonElement | null;
  paint();
  if (held !== null && bar.contains(held) && (held.disabled === true || held.closest('[hidden]') !== null)) home.focus({ preventScroll: true });
};
