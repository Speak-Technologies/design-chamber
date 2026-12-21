// The Present stage (Phase 3 AD-10): the wall in its `present` presentation (one screen at one size, scaled to fit
// both ways and centred, a fixed camera, the wall's own pins, card, drafts and hit tests), Comment's capture layer
// over it, and the stage's margins: a swipe there moves between screens, a tap there closes the card and
// disarms Comment. Inside the frame the bridge reports swipes itself (`swipe`), so both halves agree.

import type { DesignDetailResponse } from '../../shared/api.ts';
import type { FrameToPageMessage, PresentKeys } from '../../shared/bridge-protocol.ts';
import { PRESENT_SWIPE_MAX_MS, PRESENT_SWIPE_MIN_PX } from '../../shared/limits.ts';
import { h } from '../components/dom.ts';
import { createWall, type WallHandle, type WallOptions } from '../wall/wall.ts';
import { createPresentComment, type PresentComment } from './present-comment.ts';

export type PresentStageOptions = {
  slug: string;
  compact: boolean;
  detail: DesignDetailResponse;
  target: () => { screen: string | null; viewport: string };
  /** Screens to keep loaded beside the one on show, the likeliest move first. */
  neighbours: () => readonly string[];
  keys: PresentKeys;
  /** What the stage's comment card does: the same handlers the wall's card has. */
  comments: Pick<WallOptions, 'createComment' | 'updateComment' | 'deleteComment' | 'onSendComment' | 'onExternal' | 'onNotice' | 'onOpenPart'>;
  onMessage: (message: FrameToPageMessage) => boolean;
  onCluster: (ids: readonly string[], anchor: HTMLElement) => void;
  /** A frame changed state or its pins resolved: the bar's counts may have changed. */
  onStatus: () => void;
  onSwipe: (direction: 'next' | 'previous') => void;
  /** A tap or click on the stage around the screen. */
  onMarginTap: () => void;
  onArmed: (armed: boolean) => void;
};

export type PresentStage = {
  el: HTMLElement;
  wall: WallHandle;
  comment: PresentComment;
  dispose: () => void;
};

/** A press that moved less than this is a tap. */
const TAP_SLOP_PX = 8;

/** A finished press on the margins as a swipe: far enough, mostly sideways, quick enough (the bridge's rule for the frame). */
const swipeOf = (dx: number, dy: number, ms: number): 'next' | 'previous' | null =>
  Math.abs(dx) >= PRESENT_SWIPE_MIN_PX && Math.abs(dy) < Math.abs(dx) / 2 && ms <= PRESENT_SWIPE_MAX_MS ? (dx < 0 ? 'next' : 'previous') : null;

export const createPresentStage = (options: PresentStageOptions): PresentStage => {
  const wall = createWall(
    {
      slug: options.slug,
      compact: options.compact,
      presentation: 'present',
      present: { target: options.target, neighbours: options.neighbours, keys: options.keys, onMessage: options.onMessage, onCluster: options.onCluster },
      initialCamera: null,
      onScale: () => undefined,
      onCameraSettled: () => undefined,
      onStatus: options.onStatus,
      ...options.comments,
    },
    options.detail,
  );

  const comment = createPresentComment({ onPick: (client) => wall.commentAt(client), onChange: options.onArmed });
  const el = h('div', { class: 'dc-present-stage' }, wall.el, comment.el);

  // The margins: the wall's own surface is what is under the pointer around the screen (the frame takes presses on the screen).
  let down: { id: number; x: number; y: number; at: number } | null = null;
  const onDown = (event: PointerEvent): void => {
    down = event.target === wall.el && event.isPrimary ? { id: event.pointerId, x: event.clientX, y: event.clientY, at: event.timeStamp } : null;
  };
  const onUp = (event: PointerEvent): void => {
    const start = down;
    down = null;
    if (!start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    const swipe = swipeOf(dx, dy, event.timeStamp - start.at);
    if (swipe) options.onSwipe(swipe);
    else if (Math.hypot(dx, dy) < TAP_SLOP_PX) options.onMarginTap();
  };
  const onCancel = (): void => {
    down = null;
  };
  wall.el.addEventListener('pointerdown', onDown);
  wall.el.addEventListener('pointerup', onUp);
  wall.el.addEventListener('pointercancel', onCancel);

  return {
    el,
    wall,
    comment,
    dispose: () => {
      wall.el.removeEventListener('pointerdown', onDown);
      wall.el.removeEventListener('pointerup', onUp);
      wall.el.removeEventListener('pointercancel', onCancel);
      comment.dispose();
      wall.dispose();
      el.remove();
    },
  };
};
