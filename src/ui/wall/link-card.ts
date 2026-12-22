// What a link card shows (documentation/features/free-canvas.md "Link cards", technical AD-C8). The notes layer places the
// card like a note (select, move, resize, lock, remove, arrows); this file fills it: a title bar above it, and the target
// in its body.
//
// A page target runs in the wall's own artboard frame (`createFrameSlot`: `sandbox="allow-scripts"`, never
// `allow-same-origin`, the render route's self-contained document), in Play mode, and all but two things it says are
// dropped: no navigation, no links out, no saved page data, no comments. Ctrl+wheel and the wall's keys are heard
// (`linkFrameInput`). A canvas target shows its picture only, and a page's HTML holds no cards, so a card can never draw a
// card inside itself (A shows B, B shows A: one level). A card whose target is gone, is no page or canvas, or isn't
// written yet says so in words. Target names and titles are agent text: `textContent` only.
// Under a running frame's place the target's picture (`mountThumb`) stays until the frame is ready.

import { wheelZoom } from '../../guest/camera.ts';
import { client, feed, isServiceError } from '../guest.ts';
import type { DesignListResponse } from '../../shared/api.ts';
import { h } from '../components/dom.ts';
import { icon, type IconName } from '../components/icons.ts';
import { btn } from '../components/kit.ts';
import { mountThumb, type ThumbHandle } from '../components/thumb.ts';
import type { Rect } from '../model/arrange-model.ts';
import { createListeners } from '../model/listeners.ts';
import { frameToScreen } from '../model/wall-model.ts';
import { KIND_LABEL, LINK_COPY, linkFrameInput, linkFrameLayout, linkLiveBudget, linkLiveKeys, linkName, linkRuns, linkTargetOf, linkTitle, linkViewport, type LinkTarget } from '../model/link-card-model.ts';
import type { CameraController } from './camera-controller.ts';
import { createFrameSlot, type FrameSlot } from './frame-slot.ts';
import type { WallContext } from './wall-context.ts';

/** What the notes layer tells a card about itself. */
export type LinkCardFacts = {
  box: Rect;
  locked: boolean;
  /** Take the card off the wall; null where cards can't be changed (the rail, a phone, Play, a saved version). */
  remove: (() => void) | null;
};

export type LinkCards = {
  /** Fill the card `key`'s element. Called once per element; `update` keeps it current. */
  mount: (key: string, body: HTMLElement, target: string) => void;
  update: (key: string, facts: LinkCardFacts) => void;
  drop: (key: string) => void;
  /** After the camera or the layout moved: run the cards that should run, stop the rest. */
  sync: () => void;
  /** Open the card's design; false when there is nothing to open. */
  open: (key: string) => boolean;
  canOpen: (key: string) => boolean;
  nameOf: (key: string) => string;
  /** The view says how a design opens (the rail or the full page, as today). */
  setOpener: (open: (slug: string) => void) => void;
  /** A card's name or what can be done with it changed. */
  onChange: (listener: () => void) => () => void;
  dispose: () => void;
};

type Card = {
  key: string;
  target: string;
  body: HTMLElement;
  head: HTMLElement;
  view: HTMLElement;
  media: HTMLElement;
  plate: HTMLElement;
  box: Rect | null;
  locked: boolean;
  remove: (() => void) | null;
  thumb: ThumbHandle | null;
  slot: FrameSlot | null;
  /** The running frame has been ready once: it stays on show while it reloads. */
  seen: boolean;
  /** What the head and the plate were last built from, so a repaint never replaces a button the user is on. */
  headSig: string;
  plateSig: string;
};

type Plate = { kind: 'none' } | { kind: 'loading' } | { kind: 'missing' } | { kind: 'unsupported' } | { kind: 'waiting' } | { kind: 'failed'; message: string } | { kind: 'list-failed' };

/** Change events that can change what a card shows. */
const LIST_EVENTS: ReadonlySet<string> = new Set(['added', 'removed', 'design', 'files', 'root', 'thumb']);
const SOURCE_EVENTS: ReadonlySet<string> = new Set(['added', 'design', 'files']);
/** A burst of agent writes reads the library once. */
const RELIST_MS = 300;
const READY_TIMEOUT = { ms: 12_000, recover: true, message: LINK_COPY.frameFailed };

/** The card's buttons keep their own presses and keys: the wall neither drags, pans, comments nor zooms under them. */
const own = (button: HTMLElement): HTMLElement => {
  for (const type of ['pointerdown', 'dblclick'] as const) button.addEventListener(type, (event) => event.stopPropagation());
  button.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
  });
  return button;
};

export const createLinkCards = (ctx: WallContext, camera: CameraController, shortcut: (key: string, shift: boolean) => void): LinkCards => {
  const cards = new Map<string, Card>();
  const changed = createListeners();
  let list: DesignListResponse | null = null;
  let listFailed = false;
  let reading = false;
  let again = false;
  let relist: ReturnType<typeof setTimeout> | null = null;
  let frame = 0;
  let opener: ((slug: string) => void) | null = null;
  let disposed = false;

  const found = (card: Card): LinkTarget => linkTargetOf(list, card.target);
  const openable = (card: Card): boolean => opener !== null && found(card).state === 'ok';

  // ---------------------------------------------------------------- the library

  const read = (): void => {
    if (reading) {
      again = true;
      return;
    }
    reading = true;
    client.call('GET /designs', { query: {} }).then(
      (answer) => {
        list = answer;
        listFailed = false;
      },
      (error: unknown) => {
        // The last good list stays; only a first read that fails shows as one.
        listFailed = list === null;
        if (!isServiceError(error)) console.warn('Design Chamber: the designs list for link cards failed', error);
      },
    ).finally(() => {
      reading = false;
      if (disposed) return;
      for (const card of cards.values()) paint(card);
      changed.emit();
      queue();
      if (again) {
        again = false;
        read();
      }
    });
  };

  const readSoon = (): void => {
    if (relist !== null) clearTimeout(relist);
    relist = setTimeout(() => {
      relist = null;
      read();
    }, RELIST_MS);
  };

  ctx.scope.add(
    feed.subscribe((batch) => {
      if (cards.size === 0) {
        // Nothing to show: the next card reads the library afresh.
        list = null;
        return;
      }
      const touched = new Set(batch.events.flatMap((event) => (event.slug !== null && SOURCE_EVENTS.has(event.kind) ? [event.slug] : [])));
      if (batch.reset || batch.events.some((event) => LIST_EVENTS.has(event.kind))) readSoon();
      for (const card of cards.values()) {
        if (card.slot !== null && (batch.reset || touched.has(card.target))) void card.slot.load(null, null, 'index.html');
      }
    }),
  );

  // ---------------------------------------------------------------- drawing

  const paintHead = (card: Card): void => {
    const target = found(card);
    const title = linkTitle(card.target, target);
    const sig = JSON.stringify([title, target.state === 'ok' ? target.kind : target.state, card.locked, openable(card)]);
    if (sig === card.headSig) return;
    card.headSig = sig;
    const parts: Node[] = [
      h('span', { class: 'dc-linkcard-mark', 'aria-hidden': 'true' }, icon(target.state === 'ok' ? (target.kind === 'canvas' ? 'canvas' : 'page') : 'link', 14)),
      h('span', { class: 'dc-linkcard-title', title }, title),
    ];
    if (target.state === 'ok') parts.push(h('span', { class: 'dc-linkcard-kind' }, KIND_LABEL[target.kind]));
    if (card.locked) parts.push(h('span', { class: 'dc-note-chip', title: 'Locked' }, icon('lock', 12), h('span', { class: 'dc-sr-only' }, 'Locked')));
    if (openable(card)) {
      const open = btn({ label: LINK_COPY.open, variant: 'outline', size: 'xs', title: `Open ${title}`, onClick: () => void openCard(card) });
      open.el.setAttribute('aria-label', `Open ${title}`);
      open.el.classList.add('dc-linkcard-open');
      parts.push(own(open.el));
    }
    card.head.replaceChildren(...parts);
  };

  const plateOf = (card: Card): Plate => {
    const target = found(card);
    if (target.state === 'loading') return listFailed ? { kind: 'list-failed' } : { kind: 'loading' };
    if (target.state === 'missing') return { kind: 'missing' };
    if (target.state === 'unsupported') return { kind: 'unsupported' };
    if (target.design.pending) return { kind: 'waiting' };
    const state = card.slot?.state();
    if (state === 'missing') return { kind: 'waiting' };
    if (state === 'error') return { kind: 'failed', message: card.slot?.error() ?? LINK_COPY.frameFailed };
    return { kind: 'none' };
  };

  const paintPlate = (card: Card): void => {
    const plate = plateOf(card);
    const sig = JSON.stringify([plate, card.remove !== null]);
    card.view.dataset.plate = plate.kind;
    if (sig === card.plateSig) return;
    card.plateSig = sig;
    card.plate.hidden = plate.kind === 'none';
    if (plate.kind === 'none') {
      card.plate.replaceChildren();
      return;
    }
    const say = (text: string, glyph: IconName | null, action: HTMLElement | null): void => {
      card.plate.replaceChildren(
        ...(glyph === null ? [h('span', { class: 'oc-sdk-spinner-ring', 'aria-hidden': 'true' })] : [h('span', { class: 'dc-linkcard-glyph', 'aria-hidden': 'true' }, icon(glyph, 20))]),
        h('p', { class: 'dc-linkcard-say' }, text),
        ...(action === null ? [] : [action]),
      );
    };
    const action = (label: string, onClick: () => void): HTMLElement => own(btn({ label, variant: 'outline', size: 'xs', onClick }).el);
    const remove = card.remove;
    if (plate.kind === 'loading') say('Loading…', null, null);
    else if (plate.kind === 'waiting') say(LINK_COPY.waiting, 'page', null);
    else if (plate.kind === 'missing') say(LINK_COPY.missing, 'alert', remove === null ? null : action(LINK_COPY.remove, () => card.remove?.()));
    else if (plate.kind === 'unsupported') say(LINK_COPY.unsupported, 'alert', remove === null ? null : action(LINK_COPY.remove, () => card.remove?.()));
    else if (plate.kind === 'list-failed') say(LINK_COPY.listFailed, 'alert', action(LINK_COPY.retry, () => {
      listFailed = false;
      for (const one of cards.values()) paint(one);
      read();
    }));
    else say(plate.message, 'alert', action(LINK_COPY.retry, () => void card.slot?.load(null, null, 'index.html')));
  };

  const dropThumb = (card: Card): void => {
    card.thumb?.dispose();
    card.thumb = null;
  };
  const dropSlot = (card: Card): void => {
    card.slot?.dispose();
    card.slot = null;
    card.seen = false;
  };

  /** The frame fills the card at the design's own width, scaled to fit. */
  const sizeFrame = (card: Card): void => {
    const target = found(card);
    if (card.slot === null || card.box === null || target.state !== 'ok') return;
    const layout = linkFrameLayout(card.box, linkViewport(target.design.viewports));
    const { style } = card.slot.iframe;
    style.width = `${layout.width}px`;
    style.height = `${layout.height}px`;
    style.transform = `scale(${layout.scale})`;
  };

  /** The picture of a card that is not running (yet), kept current. */
  const paintMedia = (card: Card): void => {
    const target = found(card);
    if (target.state !== 'ok' || target.design.pending) {
      dropSlot(card);
      dropThumb(card);
      card.view.dataset.live = 'false';
      return;
    }
    const running = card.slot !== null && card.seen;
    card.view.dataset.live = running ? 'true' : 'false';
    if (running) {
      dropThumb(card);
      return;
    }
    if (card.thumb === null) {
      card.thumb = mountThumb(target.design, 'card');
      card.media.append(card.thumb.el);
    } else card.thumb.update(target.design);
  };

  const paint = (card: Card): void => {
    paintMedia(card);
    sizeFrame(card);
    paintHead(card);
    paintPlate(card);
  };

  // ---------------------------------------------------------------- running frames

  const start = (card: Card): void => {
    const target = found(card);
    if (card.slot !== null || target.state !== 'ok') return;
    const slug = card.target;
    const slot = createFrameSlot({
      // Its own key, so the frame is seeded with no Tweaks preview and no saved page data of the design it shows.
      slug: `link:${card.key}`,
      loadDoc: () => client.loadRender(slug, null, null),
      artboardId: `link-${card.key.slice(2)}`,
      title: `${target.design.title} (link card)`,
      mode: () => 'play',
      scroll: () => ({ x: 0, y: 0 }),
      readyTimeout: READY_TIMEOUT,
      onState: (state) => {
        if (disposed || card.slot !== slot) return;
        if (state === 'ready') card.seen = true;
        paintMedia(card);
        paintPlate(card);
      },
    });
    card.slot = slot;
    slot.channel.subscribe((message) => {
      const target = found(card);
      if (card.slot !== slot || card.box === null || target.state !== 'ok') return;
      const heard = linkFrameInput(message, { input: ctx.mode === 'play' || ctx.readOnly(), focused: document.activeElement === slot.iframe });
      if (heard === null) return;
      if (heard.type === 'key') shortcut(heard.key, heard.shift);
      else {
        const { scale } = linkFrameLayout(card.box, linkViewport(target.design.viewports));
        camera.set(wheelZoom(camera.get(), heard.deltaY, frameToScreen(camera.get(), card.box, { x: heard.x * scale, y: heard.y * scale })), true);
      }
    });
    card.media.append(slot.iframe);
    sizeFrame(card);
    void slot.load(null, null, 'index.html');
  };

  const stop = (card: Card): void => {
    if (card.slot === null) return;
    dropSlot(card);
    paintMedia(card);
    paintPlate(card);
  };

  const run = (): void => {
    frame = 0;
    if (disposed || ctx.disposed) return;
    const scale = camera.get().scale;
    const pages: { key: string; box: Rect }[] = [];
    for (const card of cards.values()) {
      if (card.box === null) continue;
      const screen = card.box.w * scale;
      card.body.dataset.size = screen < 96 ? 'tiny' : screen < 240 ? 'small' : 'full';
      if (linkRuns(found(card))) pages.push({ key: card.key, box: card.box });
    }
    // Under Present nothing here is in sight, so nothing runs (a video the user started stops with its frame).
    const live = ctx.covered ? new Set<string>() : linkLiveKeys(pages, camera.get(), ctx.surfaceSize, linkLiveBudget(ctx.liveBudget));
    for (const card of cards.values()) {
      if (live.has(card.key)) start(card);
      else stop(card);
    }
  };
  const queue = (): void => {
    if (frame === 0 && !disposed) frame = requestAnimationFrame(run);
  };

  const openCard = (card: Card): boolean => {
    if (!openable(card)) return false;
    opener?.(card.target);
    return true;
  };

  const drop = (key: string): void => {
    const card = cards.get(key);
    if (card === undefined) return;
    cards.delete(key);
    dropSlot(card);
    dropThumb(card);
    card.body.replaceChildren();
    queue();
  };

  return {
    mount: (key, body, target) => {
      drop(key);
      const head = h('div', { class: 'dc-linkcard-head' });
      const media = h('div', { class: 'dc-linkcard-media' });
      const plate = h('div', { class: 'dc-linkcard-plate', role: 'status', hidden: true });
      const view = h('div', { class: 'dc-linkcard-view' }, media, plate);
      body.classList.add('dc-linkcard');
      body.replaceChildren(head, view);
      const card: Card = { key, target, body, head, view, media, plate, box: null, locked: false, remove: null, thumb: null, slot: null, seen: false, headSig: '', plateSig: '' };
      cards.set(key, card);
      if (list === null && !reading) read();
      paint(card);
      queue();
    },
    update: (key, facts) => {
      const card = cards.get(key);
      if (card === undefined) return;
      card.box = facts.box;
      card.locked = facts.locked;
      card.remove = facts.remove;
      sizeFrame(card);
      paintHead(card);
      paintPlate(card);
      queue();
    },
    drop,
    sync: queue,
    open: (key) => {
      const card = cards.get(key);
      return card === undefined ? false : openCard(card);
    },
    canOpen: (key) => {
      const card = cards.get(key);
      return card !== undefined && openable(card);
    },
    nameOf: (key) => {
      const card = cards.get(key);
      return card === undefined ? 'Link card' : linkName(card.target, found(card));
    },
    setOpener: (open) => {
      opener = open;
      for (const card of cards.values()) paintHead(card);
      changed.emit();
    },
    onChange: changed.add,
    dispose: () => {
      disposed = true;
      if (frame !== 0) cancelAnimationFrame(frame);
      if (relist !== null) clearTimeout(relist);
      for (const key of [...cards.keys()]) drop(key);
    },
  };
};
