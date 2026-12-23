// Pictures and video on an open board (requirement spec "Pictures and video"; technical AD-12, AD-18 "Drops"): the
// upload tiles, the video player, the play buttons, and the pictures the canvas draws (media/pictures.ts).
//
// - Uploads: files go to the service through the shared upload queue (its own limit of open uploads; the rest wait).
//   Each file shows a tile on the board where it will land, with its progress, Cancel, and on a failure the service’s
//   sentence with Retry and Remove. Files added together become items in one undo step once all of them are through;
//   a file retried later is its own step. The tiles follow the camera, and uploads go on while the board is panned or
//   zoomed. Leaving the board cancels what is still going and says so.
// - Video: a poster on the canvas; a play button over each video in view (Enter or Space on a selected video too).
//   Up to 4 videos play at once (2 on a phone; starting another stops the oldest), each in a player placed over its
//   item from the camera and clipped to the board, muted first, with play and pause, sound, loop and a position slider
//   (44 px targets on touch). It pauses when it leaves the view or the frame is
//   hidden, never starts by itself, and says why when this device can’t play it.
// - Animated pictures (GIF, APNG, animated WebP): the canvas draws the still first frame; up to 4 in view get a moving
//   copy (an <img> of the held blob URL) between the board's canvas and its selection layer, so handles stay on top.
//   The copies go while the board pans or zooms or a pointer is down, come back once it rests, and never show under
//   reduced motion. Only the playing ones hold an image, so a board of many GIFs costs no more than four.
//
// Agent data reaches the DOM as text only (`h` children); a picture or video gets its bytes from the media cache as a
// typed blob URL, never a URL from the board file.

import type { MediaAsset } from '../../shared/api.ts';
import type { BoardItem, BoardOp } from '../../shared/board/schema.ts';
import { createMediaCache, createUploadQueue, isDecodablePicture, type MediaHandle, type UploadFile, type UploadQueue, type UploadTaskView } from '../../guest/whiteboard/media-cache.ts';
import type { ServiceClient } from '../../guest/service-client.ts';
import { BOARD_GUEST_MEDIA_BYTES_MAX, BOARD_GUEST_MEDIA_PHONE_BYTES_MAX, BOARD_VIDEOS_PLAYING_MAX, BOARD_VIDEOS_PLAYING_PHONE_MAX } from '../../shared/limits.ts';
import { mediaDisplayName } from '../../shared/board/media-sniff.ts';
import { pickAnimated, type AnimatedCandidate } from '../model/board/media/animated-plan.ts';
import { h } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import type { Box, Point } from '../model/board/geometry.ts';
import {
  fitMediaBox,
  guessKind,
  insertLabel,
  layoutMedia,
  MEDIA_DEFAULT,
  mediaItemOps,
  mediaLabel,
  percentOf,
  playerClock,
  progressLabel,
  tileBusy,
  tileStatus,
  VIDEO_CANT_PLAY,
  videoMissingSentence,
  type MediaKind,
} from '../model/board/media/insert-plan.ts';
import type { BoardView, PictureSource } from './render/board-view-types.ts';
import { createPictureStore, type PictureStore } from './media/pictures.ts';

export type MediaLayerDeps = {
  slug: string;
  client: Pick<ServiceClient, 'call' | 'uploadBinary'>;
  doc: Document;
  coarse: boolean;
  phone: boolean;
  /** Upload tiles came or went (the editor hides the empty board's hint while one shows). */
  onTiles?: () => void;
};

export type MediaBind = {
  view: BoardView;
  /** One undo step. */
  commit: (ops: BoardOp[], label: string) => void;
  taken: (id: string) => boolean;
  readOnly: () => boolean;
  say: (text: string, tone: 'info' | 'warning') => void;
};

export type MediaLayer = {
  /** What the canvas draws pictures and posters from (given to the board view). */
  pictures: PictureSource;
  /** Bind to the view once it exists (the view needs `pictures` first). */
  bind: (deps: MediaBind) => void;
  /** Upload files and add them around `at` (board units) on the page on show. */
  insert: (files: readonly UploadFile[], at: Point) => void;
  /** Upload a file and put it in place of a picture or video (keeps its width and middle). */
  replace: (id: string, file: UploadFile) => void;
  /** The camera moved: the tiles, the play buttons and the player follow. */
  follow: () => void;
  /** The page or its items changed. */
  sync: () => void;
  /** Items were held back or shown (watch the agent build): their play buttons and moving pictures go or come. */
  heldChanged: () => void;
  /** Files in the board’s folder changed (the agent, a restore): pictures read from them are read again. */
  filesChanged: (rels: readonly string[] | null) => void;
  /** A board file's bytes as a held blob URL (a crop shows the whole picture from it). */
  hold: (rel: string) => Promise<MediaHandle>;
  /** This board’s file at a path: its fingerprint when known (a copy names it), else null. */
  shaOf: (rel: string) => string | null;
  /** Whether this board has a file at a path (as far as the last list knows). */
  has: (rel: string) => boolean;
  /**
   * Brings files of another board into this one (a paste): the other board’s path to this board’s, and the names that
   * could not come with the service’s reason. Never throws: a failed call counts every file as not brought.
   */
  copyFrom: (fromSlug: string, rels: readonly string[]) => Promise<{ brought: Map<string, string>; missing: { rel: string; name: string }[] }>;
  /** Play a video item (Enter on it, or its play button). */
  play: (id: string) => void;
  /** Uploads still going (the leave notice). */
  busy: () => number;
  /** Upload tiles on the board now (any state). */
  tileCount: () => number;
  /** For the harness and tests: the queue, the pictures and the player. */
  parts: { queue: UploadQueue; store: PictureStore; playing: () => string | null; playingAll: () => string[]; animating: () => string[] };
  /** Leaving the board: stops uploads and the player; answers how many uploads were stopped. */
  dispose: () => number;
};

type Tile = {
  task: string;
  batch: number;
  page: string;
  box: Box;
  sized: boolean;
  kind: MediaKind;
  name: string;
  /** In place of this item (Replace file). */
  replaces: string | null;
  added: boolean;
  el: HTMLElement;
  status: HTMLElement;
  bar: HTMLElement;
  fill: HTMLElement;
  actions: HTMLElement;
  /** What the tile’s buttons and words show now, so a progress tick does not rebuild them. */
  shown: string;
};

/** On-screen width below which a tile shows only its bar and an icon button. */
const TILE_SMALL_PX = 150;
/** Play buttons drawn at most at once (the videos nearest the middle of the view). */
const PLAY_BUTTONS_MAX = 24;
/** A video smaller than this on screen gets no play button (select it and press Enter). */
const PLAY_MIN_PX = 56;

const isMediaRel = (value: unknown): value is string => typeof value === 'string' && value.startsWith('assets/');

type UploadSize = { w: number; h: number; sized: boolean };

/**
 * The size a file will take: from its pixels when the browser can read them quickly, else its kind’s default.
 * Nothing is decoded before its bytes were judged (`isDecodablePicture`).
 */
export const sizeUpload = async (file: UploadFile, decode: (file: UploadFile) => Promise<Pick<ImageBitmap, 'width' | 'height' | 'close'>>): Promise<UploadSize> => {
  const kind = guessKind(file.name, file.type);
  if (kind === 'picture' && file.type.startsWith('image/') && file.type !== 'image/svg+xml' && (await isDecodablePicture(file))) {
    try {
      const bitmap = await decode(file);
      const fit = fitMediaBox(bitmap.width, bitmap.height, 'picture');
      bitmap.close();
      return { ...fit, sized: true };
    } catch {
      // Not a picture this browser reads: the service still judges it, the tile takes the default.
    }
  }
  return { ...MEDIA_DEFAULT[kind], sized: false };
};

export const createMediaLayer = (deps: MediaLayerDeps): MediaLayer => {
  const { doc, slug, client } = deps;
  const win = doc.defaultView ?? window;
  const cache = createMediaCache(client, { budgetBytes: deps.phone ? BOARD_GUEST_MEDIA_PHONE_BYTES_MAX : BOARD_GUEST_MEDIA_BYTES_MAX });
  const store = createPictureStore({ slug, client, cache, phone: deps.phone, doc });
  const queue = createUploadQueue(client);
  let bound: MediaBind | null = null;
  let disposed = false;
  const tiles = new Map<string, Tile>();
  let batchSerial = 0;
  /** This board’s files and fingerprints, from the media list (read on open and after the files change). */
  const shas = new Map<string, string>();
  let listing = 0;
  const readList = (): void => {
    const serial = ++listing;
    void client.call('GET /whiteboards/:slug/media/list', { params: { slug } }).then(
      (answer) => {
        if (disposed || serial !== listing) return;
        shas.clear();
        for (const file of answer.files) shas.set(file.rel, file.sha);
      },
      () => undefined,
    );
  };

  const layer = h('div', { class: 'dc-wb-media-layer' });
  const tileLayer = h('div', { class: 'dc-wb-media-tiles', role: 'list', 'aria-label': 'Uploads' });
  const playLayer = h('div', { class: 'dc-wb-media-plays' });
  layer.append(playLayer, tileLayer);
  const animLayer = h('div', { class: 'dc-wb-anim-layer', 'aria-hidden': 'true' });

  const screenBox = (box: Box): Box | null => {
    if (bound === null) return null;
    const a = bound.view.toScreen({ x: box.x, y: box.y });
    const b = bound.view.toScreen({ x: box.x + box.w, y: box.y + box.h });
    return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
  };
  const viewSize = (): { w: number; h: number } => {
    // The view keeps its size from its own resize watch: asking costs no layout (this runs on every camera change).
    const kept = bound?.view.size?.();
    if (kept !== undefined) return { w: kept.width, h: kept.height };
    const rect = bound?.view.element.getBoundingClientRect();
    return { w: rect?.width ?? 0, h: rect?.height ?? 0 };
  };
  const inView = (box: Box): boolean => {
    const size = viewSize();
    return box.x + box.w > 0 && box.y + box.h > 0 && box.x < size.w && box.y < size.h;
  };
  const pageNow = (): string | null => bound?.view.page()?.id ?? null;

  // ---------------------------------------------------------------- upload tiles
  const placeTile = (tile: Tile): void => {
    const box = screenBox(tile.box);
    tile.el.hidden = box === null || tile.page !== pageNow();
    if (box === null) return;
    tile.el.style.left = `${Math.round(box.x)}px`;
    tile.el.style.top = `${Math.round(box.y)}px`;
    tile.el.style.width = `${Math.max(1, Math.round(box.w))}px`;
    tile.el.style.height = `${Math.max(1, Math.round(box.h))}px`;
    tile.el.dataset.small = String(box.w < TILE_SMALL_PX);
  };

  const removeTile = (tile: Tile): void => {
    tile.el.remove();
    tiles.delete(tile.task);
    deps.onTiles?.();
  };

  const smallButton = (label: string, glyph: 'close' | 'reset' | 'trash', onClick: () => void, text?: string): HTMLButtonElement => {
    const button = h('button', { type: 'button', class: 'oc-sdk oc-sdk-btn dc-wb-tile-btn', 'data-variant': 'outline', 'data-size': 'sm', 'aria-label': label, title: label }, icon(glyph, 14), h('span', { class: 'dc-wb-tile-btn-text' }, text ?? label));
    button.addEventListener('pointerdown', (event) => event.stopPropagation());
    button.addEventListener('click', onClick);
    return button;
  };

  const paintTile = (tile: Tile, task: UploadTaskView): void => {
    const percent = percentOf(task.progress);
    tile.el.dataset.state = task.state;
    tile.fill.style.transform = `scaleX(${task.state === 'checking' || task.state === 'done' ? 1 : task.progress})`;
    tile.bar.setAttribute('aria-valuenow', String(percent));
    tile.bar.setAttribute('aria-label', progressLabel(task.progress));
    tile.bar.hidden = !tileBusy(task.state);
    const words = tileStatus(task.state, task.progress, task.message);
    if (tile.status.textContent !== words) tile.status.textContent = words;
    const shown = `${task.state}`;
    if (tile.shown === shown) return;
    tile.shown = shown;
    const buttons: HTMLElement[] = [];
    if (tileBusy(task.state)) buttons.push(smallButton(`Cancel upload of ${tile.name}`, 'close', () => cancel(tile), 'Cancel'));
    else if (task.state === 'failed') {
      buttons.push(smallButton(`Retry upload of ${tile.name}`, 'reset', () => queue.retry(tile.task), 'Retry'));
      buttons.push(smallButton(`Remove ${tile.name}`, 'trash', () => removeTile(tile), 'Remove'));
    } else if (task.state === 'refused') buttons.push(smallButton(`Remove ${tile.name}`, 'trash', () => removeTile(tile), 'Remove'));
    tile.actions.replaceChildren(...buttons);
    // A failure is said once to screen readers, with its way out.
    tile.status.setAttribute('role', task.state === 'failed' || task.state === 'refused' ? 'alert' : 'status');
  };

  const cancel = (tile: Tile): void => {
    queue.cancel(tile.task);
    removeTile(tile);
    bound?.view.element.focus({ preventScroll: true });
  };

  /** Finished uploads become items: one undo step for the ones of a batch once none of it is still going. */
  const settle = (list: readonly UploadTaskView[]): void => {
    if (bound === null) return;
    const byTask = new Map(list.map((task) => [task.id, task]));
    const batches = new Map<number, Tile[]>();
    for (const tile of tiles.values()) {
      const group = batches.get(tile.batch);
      if (group) group.push(tile);
      else batches.set(tile.batch, [tile]);
    }
    for (const group of batches.values()) {
      if (group.some((tile) => tileBusy(byTask.get(tile.task)?.state ?? 'cancelled'))) continue;
      const ready = group.filter((tile) => !tile.added && byTask.get(tile.task)?.state === 'done');
      if (ready.length === 0) continue;
      const ops: BoardOp[] = [];
      const kinds: MediaKind[] = [];
      const made = new Set<string>();
      const taken = (id: string): boolean => made.has(id) || (bound?.taken(id) ?? false);
      let replaced: string | null = null;
      for (const tile of ready) {
        const asset = byTask.get(tile.task)?.asset;
        tile.added = true;
        if (asset === null || asset === undefined) continue;
        if (tile.replaces !== null) {
          const op = replaceOp(tile.replaces, asset, tile.sized ? tile.box : null);
          if (op !== null) {
            ops.push(op);
            replaced = tile.replaces;
          } else bound.say(asset.kind === 'video' ? 'A picture can only be replaced by another picture.' : 'A video can only be replaced by another video.', 'warning');
        } else {
          const added = mediaItemOps({ page: tile.page, asset, box: tile.box, sized: tile.sized, taken });
          made.add(added.id);
          ops.push(added.op);
        }
        kinds.push(asset.kind);
        if (asset.kind === 'video' && !asset.reused) void store.sendPoster(asset.rel, asset.sha);
      }
      for (const tile of ready) removeTile(tile);
      if (ops.length === 0) continue;
      if (bound.readOnly()) {
        bound.say("This board can’t be changed right now, so the uploaded files weren’t added. They’re kept in the board’s files.", 'warning');
        continue;
      }
      bound.commit(ops, replaced !== null ? 'Replace file' : insertLabel(kinds));
      const ids = ops.flatMap((op) => (op.op === 'add' && typeof op.item.id === 'string' ? [op.item.id] : []));
      if (ids.length > 0) selectWhenShown(ids);
    }
    // The queue forgets finished uploads once no tile needs them (a tile waiting for its batch still reads its asset).
    // Never while files are being handed to it: a file refused at once (empty, over its size) has no tile yet.
    if (tiles.size === 0 && !clearing && !adding && list.some((task) => !tileBusy(task.state))) {
      clearing = true;
      queue.clearFinished();
      clearing = false;
    }
  };
  let clearing = false;
  let adding = false;

  const selectWhenShown = (ids: readonly string[]): void => {
    const until = win.performance.now() + 3000;
    const step = (): void => {
      if (disposed || bound === null) return;
      const view = bound.view;
      if (ids.every((id) => view.item(id) !== undefined)) {
        view.setSelection(ids);
        return;
      }
      if (win.performance.now() < until) win.requestAnimationFrame(step);
    };
    step();
  };

  /**
   * The set that puts `asset` in place of a picture or video: its width and middle kept, its height from the new shape.
   * `shaped`: the box made from the file’s pixels as the browser shows them (a phone photo turned by its EXIF
   * orientation), which the stored size does not know; without it the asset’s own size gives the shape.
   */
  const replaceOp = (id: string, asset: MediaAsset, shaped: Box | null): BoardOp | null => {
    const view = bound?.view;
    const item = view?.item(id);
    const frame = view?.itemFrame(id);
    if (item === undefined || frame === undefined || (item.type !== 'image' && item.type !== 'video')) return null;
    // A picture takes a picture and a video a video: the item keeps its type.
    if ((asset.kind === 'video' ? 'video' : 'image') !== item.type) return null;
    const props: Record<string, string | number | null> = { src: asset.rel };
    if (shaped !== null && shaped.w > 0 && shaped.h > 0) {
      const h = Math.round((frame.w * shaped.h) / shaped.w);
      props.h = h;
      props.y = Math.round(frame.y + (frame.h - h) / 2);
    } else if (asset.width !== null && asset.height !== null && asset.width > 0 && asset.height > 0) {
      const h = Math.round((frame.w * asset.height) / asset.width);
      props.h = h;
      props.y = Math.round(frame.y + (frame.h - h) / 2);
    }
    // A crop made for the old file means nothing on the new one.
    if (item.crop !== undefined) props.crop = null;
    return { op: 'set', id, props };
  };

  const makeTile = (task: string, batch: number, page: string, box: Box, sized: boolean, kind: MediaKind, fileName: string, replaces: string | null): Tile => {
    // Shown without direction overrides or other hidden characters (a name can arrive spelled backwards otherwise).
    const name = mediaDisplayName(fileName);
    const status = h('span', { class: 'dc-wb-tile-status', role: 'status' });
    const fill = h('span', { class: 'dc-wb-tile-fill' });
    const bar = h('span', { class: 'dc-wb-tile-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0', 'aria-label': progressLabel(0) }, fill);
    const actions = h('span', { class: 'dc-wb-tile-actions' });
    const el = h(
      'div',
      { class: 'dc-wb-tile', role: 'listitem', 'aria-label': `${kind === 'video' ? 'Video' : 'Picture'} ${name}` },
      h('span', { class: 'dc-wb-tile-icon', 'aria-hidden': 'true' }, icon(kind === 'video' ? 'play' : 'image', 18)),
      h('span', { class: 'dc-wb-tile-name' }, name),
      status,
      bar,
      actions,
    );
    el.addEventListener('pointerdown', (event) => event.stopPropagation());
    const tile: Tile = { task, batch, page, box, sized, kind, name, replaces, added: false, el, status, bar, fill, actions, shown: '' };
    tileLayer.append(el);
    placeTile(tile);
    return tile;
  };

  /** One batch: a tile per file in its box, then the queue's answer painted (a file refused at once included). */
  const begin = (files: readonly UploadFile[], boxes: readonly Box[], sized: readonly boolean[], replaces: string | null): void => {
    const page = pageNow();
    if (page === null || bound === null) return;
    batchSerial += 1;
    adding = true;
    let ids: string[];
    try {
      ids = queue.add(slug, files);
    } finally {
      adding = false;
    }
    ids.forEach((task, n) => {
      const file = files[n];
      const box = boxes[n];
      if (file === undefined || box === undefined) return;
      tiles.set(task, makeTile(task, batchSerial, page, box, sized[n] ?? false, guessKind(file.name, file.type), file.name, replaces));
    });
    deps.onTiles?.();
    const list = queue.tasks();
    paintAll(list);
    settle(list);
  };

  const paintAll = (list: readonly UploadTaskView[]): void => {
    for (const task of list) {
      const tile = tiles.get(task.id);
      if (tile !== undefined) paintTile(tile, task);
    }
  };

  const unsubscribe = queue.subscribe((list) => {
    if (disposed) return;
    paintAll(list);
    settle(list);
  });

  const sizeOf = (file: UploadFile): Promise<UploadSize> => sizeUpload(file, (picture) => win.createImageBitmap(picture));

  const insert = (files: readonly UploadFile[], at: Point): void => {
    if (bound === null || files.length === 0 || disposed) return;
    void Promise.all(files.map(sizeOf)).then((sizes) => {
      if (disposed) return;
      // One batch: each file’s own box, sized when its pixels were read.
      begin(files, layoutMedia(sizes, at), sizes.map((size) => size.sized), null);
    });
  };

  const replace = (id: string, file: UploadFile): void => {
    if (bound?.view.itemFrame(id) === undefined || disposed) return;
    // Sized as Insert sizes it (the pixels as shown, turned by the photo’s orientation): the width and middle stay.
    void sizeOf(file).then((size) => {
      const frame = bound?.view.itemFrame(id);
      if (frame === undefined || disposed) return;
      const h = size.sized && size.w > 0 ? Math.round((frame.w * size.h) / size.w) : frame.h;
      begin([file], [{ x: frame.x, y: Math.round(frame.y + (frame.h - h) / 2), w: frame.w, h }], [size.sized], id);
    });
  };

  // ---------------------------------------------------------------- video
  type Player = {
    id: string;
    el: HTMLElement;
    video: HTMLVideoElement;
    handle: MediaHandle | null;
    message: HTMLElement;
    playButton: HTMLButtonElement;
    muteButton: HTMLButtonElement;
    loopButton: HTMLButtonElement;
    scrub: HTMLInputElement;
    time: HTMLElement;
    seeking: boolean;
  };
  /** Open players, oldest first. */
  const players = new Map<string, Player>();
  const playersMax = deps.phone ? BOARD_VIDEOS_PLAYING_PHONE_MAX : BOARD_VIDEOS_PLAYING_MAX;
  const isOpen = (open: Player): boolean => players.get(open.id) === open;

  const videoItem = (id: string): BoardItem | null => {
    const item = bound?.view.item(id);
    return item !== undefined && item.type === 'video' && isMediaRel(item.src) ? item : null;
  };

  /** Closes a player (`id`), or every one (null); the video goes back to its poster. */
  const stop = (id: string | null, refocus = true): void => {
    const gone = id === null ? [...players.values()] : [players.get(id)].filter((open): open is Player => open !== undefined);
    if (gone.length === 0) return;
    for (const open of gone) {
      players.delete(open.id);
      open.video.pause();
      open.video.removeAttribute('src');
      open.video.load();
      open.handle?.release();
      open.el.remove();
    }
    if (refocus) bound?.view.element.focus({ preventScroll: true });
    paintPlays();
  };

  const placePlayers = (): void => {
    if (bound === null) return;
    for (const open of [...players.values()]) {
      const frame = bound.view.itemFrame(open.id);
      const box = frame === undefined ? null : screenBox(frame);
      if (box === null || videoItem(open.id) === null) {
        stop(open.id, false);
        continue;
      }
      open.el.style.left = `${Math.round(box.x)}px`;
      open.el.style.top = `${Math.round(box.y)}px`;
      open.el.style.width = `${Math.max(1, Math.round(box.w))}px`;
      open.el.style.height = `${Math.max(1, Math.round(box.h))}px`;
      open.el.dataset.small = String(box.w < 240);
      // Out of view: it pauses (it never plays where it can’t be seen).
      if (!inView(box) && !open.video.paused) open.video.pause();
    }
  };

  const paintControls = (open: Player): void => {
    const playing = !open.video.paused && !open.video.ended;
    open.playButton.replaceChildren(icon(playing ? 'pause' : 'play', 16));
    open.playButton.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    open.playButton.title = playing ? 'Pause' : 'Play';
    open.muteButton.replaceChildren(icon(open.video.muted ? 'mute' : 'sound', 16));
    open.muteButton.setAttribute('aria-label', open.video.muted ? 'Turn sound on' : 'Mute');
    open.muteButton.title = open.video.muted ? 'Turn sound on' : 'Mute';
    open.loopButton.setAttribute('aria-pressed', String(open.video.loop));
    open.loopButton.title = open.video.loop ? 'Loop is on' : 'Loop';
    // A recording whose length is unknown (Infinity until it has played through, then durationchange brings it):
    // the time played only, and the bar held still with its reason (playerClock).
    const clock = playerClock(open.video.currentTime, open.video.duration);
    if (!open.seeking) {
      open.scrub.max = String(clock.max);
      open.scrub.value = String(clock.value);
    }
    open.scrub.disabled = clock.disabled;
    open.scrub.title = clock.title;
    open.scrub.setAttribute('aria-valuetext', clock.valuetext);
    open.time.textContent = clock.text;
  };

  const cantPlay = (open: Player, words: string): void => {
    open.el.dataset.state = 'error';
    open.message.textContent = words;
    open.message.hidden = false;
  };

  const play = (id: string): void => {
    const item = videoItem(id);
    const rel = item === null ? null : item.src;
    if (item === null || !isMediaRel(rel) || bound === null || disposed) return;
    // A video whose file is gone has nothing to play: say so instead of opening a player that can only fail.
    if (store.source.poster(rel).kind === 'missing') {
      bound.say(videoMissingSentence(rel), 'info');
      return;
    }
    const already = players.get(id);
    if (already !== undefined) {
      void already.video.play().catch(() => undefined);
      return;
    }
    // At most 4 at once (2 on a phone): the oldest stops to make room.
    while (players.size >= playersMax) {
      const oldest = players.keys().next().value;
      if (oldest === undefined) break;
      stop(oldest, false);
    }
    const name = rel.slice(rel.lastIndexOf('/') + 1);
    const video = h('video', { class: 'dc-wb-player-video', playsinline: '', preload: 'auto', 'aria-label': mediaLabel('video', item.src, item.alt) }) as HTMLVideoElement;
    video.controls = false;
    video.autoplay = false;
    // Muted first (AD-12): a board never makes a sound by itself; the sound button turns it on.
    video.defaultMuted = true;
    video.muted = true;
    // Loop as the video item says (`loop` in the board file); the Loop button turns it on or off for the board.
    video.loop = item.loop === true;
    const message = h('p', { class: 'dc-wb-player-message', role: 'status' }, 'Loading the video…');
    const button = (label: string, glyph: 'play' | 'sound' | 'close' | 'repeat', onClick: () => void): HTMLButtonElement => {
      const el = h('button', { type: 'button', class: 'oc-sdk dc-wb-player-btn', 'aria-label': label, title: label }, icon(glyph, 16));
      el.addEventListener('click', onClick);
      return el;
    };
    const playButton = button('Play', 'play', () => {
      if (video.paused || video.ended) void video.play().catch(() => undefined);
      else video.pause();
    });
    const muteButton = button('Mute', 'sound', () => {
      video.muted = !video.muted;
    });
    // A toggle: its name stays "Loop" and its state is pressed or not (read as "Loop, on").
    const loopButton = button('Loop', 'repeat', () => {
      const next = !video.loop;
      video.loop = next;
      paintControls(open);
      const now = videoItem(id);
      // Kept in the board file when it can change, as one undo step; on a read-only board it holds for this play only.
      if (now !== null && bound !== null && !bound.readOnly() && now.lock !== true && (now.loop === true) !== next) bound.commit([{ op: 'set', id, props: { loop: next ? true : null } }], next ? 'Loop video' : 'Stop looping video');
    });
    const scrub = h('input', { type: 'range', class: 'dc-wb-player-scrub', min: '0', max: '0', step: 'any', value: '0', 'aria-label': `Position in ${name}` }) as HTMLInputElement;
    const time = h('span', { class: 'dc-wb-player-time', 'aria-hidden': 'true' }, '0:00');
    const close = button('Stop the video', 'close', () => stop(id));
    const bar = h('div', { class: 'dc-wb-player-bar', role: 'group', 'aria-label': `Video controls, ${name}` }, playButton, muteButton, loopButton, scrub, time, close);
    const el = h('div', { class: 'dc-wb-player', 'data-state': 'loading' }, video, message, bar);
    const open: Player = { id, el, video, handle: null, message, playButton, muteButton, loopButton, scrub, time, seeking: false };
    players.set(id, open);
    el.addEventListener('pointerdown', (event) => event.stopPropagation());
    el.addEventListener('dblclick', (event) => event.stopPropagation());
    video.addEventListener('click', () => playButton.click());
    el.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        stop(id);
      }
    });
    scrub.addEventListener('input', () => {
      // Only along a known length (the bar is off while it is unknown, so this never seeks into Infinity).
      const to = Number(scrub.value);
      if (scrub.disabled || !Number.isFinite(to) || !Number.isFinite(video.duration)) return;
      open.seeking = true;
      video.currentTime = to;
    });
    scrub.addEventListener('change', () => {
      open.seeking = false;
    });
    for (const type of ['play', 'pause', 'ended', 'timeupdate', 'durationchange', 'volumechange', 'loadedmetadata']) video.addEventListener(type, () => isOpen(open) && paintControls(open));
    video.addEventListener('playing', () => {
      if (!isOpen(open)) return;
      el.dataset.state = 'playing';
      message.hidden = true;
    });
    video.addEventListener('error', () => {
      if (isOpen(open)) cantPlay(open, VIDEO_CANT_PLAY);
    });
    layer.append(el);
    placePlayers();
    paintPlays();
    paintControls(open);
    playButton.focus({ preventScroll: true });
    void cache.load(slug, rel).then(
      (handle) => {
        if (!isOpen(open)) {
          handle.release();
          return;
        }
        open.handle = handle;
        if (video.canPlayType(handle.mime) === '') {
          cantPlay(open, VIDEO_CANT_PLAY);
          return;
        }
        video.src = handle.url;
        el.dataset.state = 'ready';
        message.hidden = true;
        // Pressing play is what asked for it: start now, once (never by itself after that).
        void video.play().catch(() => {
          if (isOpen(open) && video.error !== null) cantPlay(open, VIDEO_CANT_PLAY);
        });
      },
      (error: unknown) => {
        if (!isOpen(open)) return;
        const gone = typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'not-found';
        const words = gone ? videoMissingSentence(rel) : error instanceof Error && error.message !== '' ? error.message : "The video couldn’t be read. Try again.";
        cantPlay(open, words);
      },
    );
  };

  // The play buttons over the videos in view: a click plays, and they are in the tab order with a name.
  const paintPlays = (): void => {
    const view = bound?.view;
    const page = view?.page();
    if (view === undefined || page === null || page === undefined) {
      playLayer.replaceChildren();
      return;
    }
    const size = viewSize();
    const middle = { x: size.w / 2, y: size.h / 2 };
    const found: { id: string; box: Box; label: string; d: number }[] = [];
    for (const item of page.items) {
      if (item.type !== 'video' || !isMediaRel(item.src) || players.has(item.id)) continue;
      // Its file is gone: the box says so, and there is nothing to play.
      if (store.source.poster(item.src).kind === 'missing') continue;
      const frame = view.itemFrame(item.id);
      // One the playback has not reached is not drawn, so there is nothing to press (its poster is asked for above).
      const box = frame === undefined || view.isHeld?.(item.id) === true ? null : screenBox(frame);
      if (box === null || !inView(box) || box.w < PLAY_MIN_PX || box.h < PLAY_MIN_PX) continue;
      const d = Math.hypot(box.x + box.w / 2 - middle.x, box.y + box.h / 2 - middle.y);
      found.push({ id: item.id, box, label: `Play ${mediaLabel('video', item.src, item.alt)}`, d });
    }
    found.sort((a, b) => a.d - b.d);
    const keep = found.slice(0, PLAY_BUTTONS_MAX);
    const existing = new Map<string, HTMLButtonElement>();
    for (const child of [...playLayer.children]) {
      const el = child as HTMLButtonElement;
      const id = el.dataset.item ?? '';
      if (keep.some((entry) => entry.id === id)) existing.set(id, el);
      else el.remove();
    }
    for (const entry of keep) {
      let button = existing.get(entry.id);
      if (button === undefined) {
        const made = h('button', { type: 'button', class: 'oc-sdk dc-wb-play', 'data-item': entry.id }, icon('play', 20));
        made.addEventListener('pointerdown', (event) => event.stopPropagation());
        made.addEventListener('click', () => play(entry.id));
        playLayer.append(made);
        button = made;
      }
      if (button.getAttribute('aria-label') !== entry.label) {
        button.setAttribute('aria-label', entry.label);
        button.title = 'Play';
      }
      button.style.left = `${Math.round(entry.box.x + entry.box.w / 2)}px`;
      button.style.top = `${Math.round(entry.box.y + entry.box.h / 2)}px`;
    }
  };

  // ---------------------------------------------------------------- animated pictures
  type Anim = { id: string; rel: string; el: HTMLElement; img: HTMLImageElement; handle: MediaHandle | null };
  const anims = new Map<string, Anim>();
  const reduced = win.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
  let animRest: ReturnType<typeof setTimeout> | null = null;
  let pressing = false;
  const ANIM_REST_MS = 200;

  const dropAnim = (anim: Anim): void => {
    anims.delete(anim.id);
    anim.img.removeAttribute('src');
    anim.handle?.release();
    anim.el.remove();
  };

  /** Places one moving copy over its item: the same crop, flip and corners the canvas draws. */
  const placeAnim = (anim: Anim, item: BoardItem, box: Box): void => {
    const crop = typeof item.crop === 'object' && item.crop !== null ? (item.crop as { x?: unknown; y?: unknown; w?: unknown; h?: unknown }) : null;
    const num = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
    const c = { x: num(crop?.x, 0), y: num(crop?.y, 0), w: num(crop?.w, 1), h: num(crop?.h, 1) };
    const fullW = c.w > 0 ? box.w / c.w : box.w;
    const fullH = c.h > 0 ? box.h / c.h : box.h;
    const scale = bound?.view.camera().scale ?? 1;
    anim.el.style.left = `${box.x}px`;
    anim.el.style.top = `${box.y}px`;
    anim.el.style.width = `${box.w}px`;
    anim.el.style.height = `${box.h}px`;
    anim.el.style.borderRadius = `${Math.max(0, num(item.radius, 6)) * scale}px`;
    anim.img.style.left = `${-c.x * fullW}px`;
    anim.img.style.top = `${-c.y * fullH}px`;
    anim.img.style.width = `${fullW}px`;
    anim.img.style.height = `${fullH}px`;
    anim.img.style.transform = item.flipX === true || item.flipY === true ? `scale(${item.flipX === true ? -1 : 1}, ${item.flipY === true ? -1 : 1})` : '';
  };

  /** The moving copies for the animated pictures to play now (none while moving, pressed or under reduced motion). */
  const paintAnims = (): void => {
    const view = bound?.view;
    const page = view?.page();
    if (view === undefined || page === null || page === undefined || disposed || reduced?.matches === true || pressing || doc.hidden) {
      for (const anim of [...anims.values()]) dropAnim(anim);
      return;
    }
    const candidates: AnimatedCandidate[] = [];
    for (const item of page.items) {
      const frame = view.itemFrame(item.id);
      const box = frame === undefined || view.isHeld?.(item.id) === true ? null : screenBox(frame);
      if (box === null) continue;
      const picture = item.type === 'image' && isMediaRel(item.src);
      candidates.push({ id: item.id, box, rotation: frame?.rotation ?? 0, animated: picture && store.animated(item.src as string) });
    }
    const keep = new Set(pickAnimated(candidates, viewSize(), BOARD_VIDEOS_PLAYING_MAX));
    for (const anim of [...anims.values()]) {
      const item = view.item(anim.id);
      if (!keep.has(anim.id) || item === undefined || item.type !== 'image' || item.src !== anim.rel) dropAnim(anim);
    }
    for (const id of keep) {
      const item = view.item(id);
      const frame = view.itemFrame(id);
      const box = frame === undefined ? null : screenBox(frame);
      if (item === undefined || item.type !== 'image' || !isMediaRel(item.src) || box === null) continue;
      let anim = anims.get(id);
      if (anim === undefined) {
        const img = h('img', { class: 'dc-wb-anim-img', alt: '', decoding: 'async', draggable: 'false' }) as HTMLImageElement;
        const made: Anim = { id, rel: item.src, el: h('div', { class: 'dc-wb-anim', 'data-item': id }, img), img, handle: null };
        anims.set(id, made);
        animLayer.append(made.el);
        // Its own hold on the bytes, so the copy plays even when the canvas lets the picture's levels go.
        void cache.load(slug, item.src).then(
          (handle) => {
            if (anims.get(id) !== made) {
              handle.release();
              return;
            }
            made.handle = handle;
            made.img.src = handle.url;
          },
          () => {
            if (anims.get(id) === made) dropAnim(made);
          },
        );
        anim = made;
      }
      placeAnim(anim, item, box);
    }
  };

  /** The board moved or was pressed: the copies go now and come back once it rests. */
  const restAnims = (): void => {
    if (animRest !== null) clearTimeout(animRest);
    if (anims.size > 0) animLayer.hidden = true;
    animRest = setTimeout(() => {
      animRest = null;
      paintAnims();
      animLayer.hidden = false;
    }, ANIM_REST_MS);
  };
  const onPress = (): void => {
    pressing = true;
    for (const anim of [...anims.values()]) dropAnim(anim);
  };
  const onRelease = (): void => {
    if (!pressing) return;
    pressing = false;
    restAnims();
  };
  const onMotionPref = (): void => paintAnims();
  reduced?.addEventListener?.('change', onMotionPref);

  // Enter or Space on one selected video plays it (Space is the board’s pan key otherwise).
  const onKey = (event: KeyboardEvent): void => {
    if (bound === null || event.defaultPrevented || event.target !== bound.view.element || event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const ids = bound.view.selection();
    const id = ids.length === 1 ? ids[0] : undefined;
    if (id === undefined || videoItem(id) === null) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    play(id);
  };

  const onVisibility = (): void => {
    if (doc.hidden) for (const open of players.values()) open.video.pause();
    paintAnims();
  };
  doc.addEventListener('visibilitychange', onVisibility);

  return {
    pictures: store.source,
    bind: (next) => {
      bound = next;
      next.view.domLayer.append(layer);
      // Between the board's canvas and its selection layer (handles and outlines stay over a moving picture).
      const base = next.view.element.querySelector('.dc-wb-canvas-base');
      if (base !== null) base.after(animLayer);
      else next.view.domLayer.prepend(animLayer);
      next.view.element.addEventListener('pointerdown', onPress, true);
      win.addEventListener('pointerup', onRelease, true);
      win.addEventListener('pointercancel', onRelease, true);
      store.onChange((rels) => {
        next.view.mediaChanged?.(rels);
        // A video found missing loses its play button; a picture read now may turn out to be animated.
        paintPlays();
        restAnims();
      });
      next.view.element.addEventListener('keydown', onKey, true);
      readList();
    },
    insert,
    replace,
    follow: () => {
      for (const tile of tiles.values()) placeTile(tile);
      placePlayers();
      paintPlays();
      restAnims();
    },
    sync: () => {
      for (const tile of tiles.values()) placeTile(tile);
      for (const open of [...players.values()]) {
        const item = videoItem(open.id);
        if (item === null) stop(open.id, false);
        // The agent or an undo turned looping on or off: the player follows the file.
        else if (open.video.loop !== (item.loop === true)) {
          open.video.loop = item.loop === true;
          paintControls(open);
        }
      }
      placePlayers();
      paintPlays();
      paintAnims();
    },
    heldChanged: () => {
      paintPlays();
      paintAnims();
    },
    filesChanged: (rels) => {
      // No list (a restore): any picture may have changed, so each is read again when it is next drawn.
      for (const rel of rels ?? store.rels()) if (rel.startsWith('assets/')) store.forget(rel);
      if (rels === null || rels.some((rel) => rel.startsWith('assets/'))) readList();
    },
    hold: (rel) => cache.load(slug, rel),
    shaOf: (rel) => shas.get(rel) ?? null,
    has: (rel) => shas.has(rel),
    copyFrom: async (fromSlug, rels) => {
      const wanted = [...new Set(rels)];
      const brought = new Map<string, string>();
      const missing: { rel: string; name: string }[] = [];
      const nameOf = (rel: string): string => mediaDisplayName(rel);
      if (wanted.length === 0) return { brought, missing };
      try {
        const answers = await client.call('POST /whiteboards/:slug/media/copy', { params: { slug }, body: { fromSlug, rels: wanted } });
        wanted.forEach((rel, n) => {
          const asset = answers[n]?.asset;
          if (asset !== null && asset !== undefined) {
            brought.set(rel, asset.rel);
            shas.set(asset.rel, asset.sha);
          } else missing.push({ rel, name: nameOf(rel) });
        });
      } catch {
        for (const rel of wanted) missing.push({ rel, name: nameOf(rel) });
      }
      return { brought, missing };
    },
    play,
    busy: () => queue.tasks().filter((task) => tileBusy(task.state)).length,
    tileCount: () => tiles.size,
    parts: {
      queue,
      store,
      // The video started last that is playing now, and every one playing (oldest first).
      playing: () => [...players.values()].filter((open) => !open.video.paused).map((open) => open.id).pop() ?? null,
      playingAll: () => [...players.values()].filter((open) => !open.video.paused).map((open) => open.id),
      animating: () => (animLayer.hidden ? [] : [...anims.keys()]),
    },
    dispose: () => {
      if (disposed) return 0;
      const stopped = queue.tasks().filter((task) => tileBusy(task.state));
      for (const task of stopped) queue.cancel(task.id);
      disposed = true;
      stop(null, false);
      if (animRest !== null) clearTimeout(animRest);
      for (const anim of [...anims.values()]) dropAnim(anim);
      animLayer.remove();
      reduced?.removeEventListener?.('change', onMotionPref);
      bound?.view.element.removeEventListener('pointerdown', onPress, true);
      win.removeEventListener('pointerup', onRelease, true);
      win.removeEventListener('pointercancel', onRelease, true);
      unsubscribe();
      doc.removeEventListener('visibilitychange', onVisibility);
      bound?.view.element.removeEventListener('keydown', onKey, true);
      store.dispose();
      cache.clear();
      layer.remove();
      return stopped.length;
    },
  };
};
