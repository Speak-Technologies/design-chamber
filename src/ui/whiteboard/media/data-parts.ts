// The data parts of the open board (documentation/specs/phase-4-data-technical.md AD-D18): each part's picture from the
// service, the line saying how old its numbers are, and Open.
//
// - A picture is asked for when the canvas first draws its item, three at a time, at the item's own size. While an item
//   is resized the picture it has is stretched; the right size is asked for once the size has settled.
// - At most `BOARD_PARTS_DRAWN_MAX` pictures are kept, those of the page on show; a part past them says so.
// - When a data page's files or rows change, the pictures of its parts are read again and the old ones stay until then.
//   Reading never refreshes a live source.
// - A picture reaches the canvas only as a checked SVG in an `<img>` (`pictureSrc`), which runs nothing and loads nothing.

import type { ChangeBatch } from '../../../guest/changes.ts';
import type { ServiceClient } from '../../../guest/service-client.ts';
import { BOARD_PART_GONE, BOARD_PART_NOT_DRAWN, BOARD_PART_TOO_MANY, BOARD_PARTS_DRAWN_MAX, partAskOf, partNameFor, type PartAsk, type PartShown } from '../../../shared/board/data-part.ts';
import type { BoardItem } from '../../../shared/board/schema.ts';
import { asOfLine, type TimeOptions } from '../../../shared/data/as-of.ts';
import { partTargetOf } from '../../../shared/data/part-ref.ts';
import { dataChangeTouches, pictureFailure, pictureSrc } from '../../model/block-data-card-model.ts';
import type { ExtraControl } from '../chrome/port.ts';
import type { BoardView, PictureDraw } from '../render/board-view-types.ts';

const READS_AT_ONCE = 3;
/** A size that has not settled for this long is not asked for. */
const SETTLE_MS = 250;
/** Changes that come together (an agent writing several files) are one read. */
const CHANGE_MS = 200;

type Entry = {
  ask: PartAsk;
  image: HTMLImageElement | null;
  asOf: string | null;
  /** The picture is larger than asked: a table whose rows or columns the board cuts at the edge. */
  cut: boolean;
  /** A sentence instead of the picture. */
  message: string | null;
  state: 'waiting' | 'queued' | 'reading' | 'settled';
  /** It changed while it was being read: read it once more. */
  again: boolean;
};

export type DataPartsDeps = {
  client: Pick<ServiceClient, 'call'>;
  view: () => Pick<BoardView, 'page' | 'itemFrame' | 'scheme' | 'refresh'> | null;
  /** Opens the data page a ref names, and says so when it can't. */
  open: (ref: unknown) => void;
  time: () => TimeOptions;
  /** Makes an `<img>` that has loaded `src` (tests give their own). */
  load?: (src: string) => Promise<HTMLImageElement>;
};

export type DataParts = {
  /** For the scene: what a part's picture is now. Never starts a read. */
  shown: (name: string) => PartShown;
  /** For the canvas: the picture by its name, or null when the name is not a part's. The first ask starts the read. */
  picture: (name: string) => PictureDraw | null;
  changed: (batch: Pick<ChangeBatch, 'reset' | 'events'>) => void;
  /** The board's items changed: there may be room for the parts that were refused. */
  itemsChanged: () => void;
  /** Open, on the toolbar of one selected data part. */
  controls: (items: readonly BoardItem[]) => ExtraControl[];
  /** A double click, Enter, or a tap on the selected item: true when it is a data part. */
  activate: (item: BoardItem | undefined) => boolean;
  dispose: () => void;
};

const loadImage = async (src: string): Promise<HTMLImageElement> => {
  const img = new Image();
  img.decoding = 'async';
  img.src = src;
  await img.decode();
  return img;
};

export const createDataParts = (deps: DataPartsDeps): DataParts => {
  const load = deps.load ?? loadImage;
  const entries = new Map<string, Entry>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const queue: string[] = [];
  /** Names past the most a page draws. */
  const refused = new Set<string>();
  let running = 0;
  let disposed = false;

  const later = (ms: number, run: () => void): void => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!disposed) run();
    }, ms);
    timers.add(timer);
  };

  const partsOnPage = (): { id: string; ref: unknown; name: string }[] => {
    const view = deps.view();
    const out: { id: string; ref: unknown; name: string }[] = [];
    if (view === null) return out;
    for (const item of view.page()?.items ?? []) {
      const frame = item.type === 'data-part' ? view.itemFrame(item.id) : undefined;
      const name = frame === undefined ? null : partNameFor(item.ref, frame, view.scheme());
      if (name !== null) out.push({ id: item.id, ref: item.ref, name });
    }
    return out;
  };

  /** Draw the items of one part again (their box and words are built from what is known here). */
  const redraw = (ref: string): void => {
    const ids = partsOnPage().flatMap((one) => (one.ref === ref ? [one.id] : []));
    if (ids.length > 0) deps.view()?.refresh?.(ids);
  };

  /** Forget the pictures no item on the page shows, so the ones kept are the page's own. */
  const sweep = (): void => {
    const used = new Set(partsOnPage().map((one) => one.name));
    for (const [name, entry] of entries) if (!used.has(name) && entry.state !== 'reading') entries.delete(name);
    if (refused.size === 0 || entries.size >= BOARD_PARTS_DRAWN_MAX) return;
    // There is room again: the ones that were refused are drawn, and ask, once more.
    const waiting = new Set([...refused].map((name) => partAskOf(name)?.ref ?? ''));
    refused.clear();
    for (const ref of waiting) redraw(ref);
  };

  const read = async (name: string, entry: Entry): Promise<void> => {
    const { slug, part, width, height, scheme, ref } = entry.ask;
    entry.state = 'reading';
    entry.again = false;
    const words = (message: string): Pick<Entry, 'image' | 'asOf' | 'cut' | 'message'> => ({ image: null, asOf: null, cut: false, message });
    let next: Pick<Entry, 'image' | 'asOf' | 'cut' | 'message'>;
    try {
      const picture = await deps.client.call('GET /data/:slug/parts/:part/picture', { params: { slug, part }, query: { scheme, width: String(width), height: String(height) } });
      const src = pictureSrc(picture.svg);
      const image = src === null ? null : await load(src);
      next = image === null ? words(BOARD_PART_NOT_DRAWN) : { image, asOf: picture.asOf, cut: image.naturalWidth > width || image.naturalHeight > height, message: null };
    } catch (error) {
      const failure = pictureFailure(error);
      if (failure === 'missing' || failure.state === 'unavailable') next = words(BOARD_PART_GONE);
      else if (failure.state === 'no-picture') next = words(failure.text);
      // The service did not answer: what is on the board stays. The change feed starting over reads it again.
      else next = entry.image !== null ? { image: entry.image, asOf: entry.asOf, cut: entry.cut, message: null } : words(BOARD_PART_NOT_DRAWN);
    }
    if (disposed || entries.get(name) !== entry) return;
    Object.assign(entry, next);
    entry.state = 'settled';
    if (entry.again) enqueue(name, entry);
    redraw(ref);
    sweep();
  };

  const pump = (): void => {
    while (!disposed && running < READS_AT_ONCE) {
      const name = queue.shift();
      if (name === undefined) return;
      const entry = entries.get(name);
      if (entry === undefined || entry.state !== 'queued') continue;
      running += 1;
      void read(name, entry).finally(() => {
        running -= 1;
        pump();
      });
    }
  };

  const enqueue = (name: string, entry: Entry): void => {
    if (entry.state === 'reading') {
      entry.again = true;
      return;
    }
    if (entry.state === 'queued') return;
    entry.state = 'queued';
    queue.push(name);
    pump();
  };

  /** The picture of the same part at another size, stretched until the right one is here. */
  const stand = (ask: PartAsk): Entry | null => {
    for (const entry of entries.values()) if (entry.ask.ref === ask.ref && entry.ask.scheme === ask.scheme && entry.image !== null) return entry;
    return null;
  };

  const full = (): boolean => {
    if (entries.size < BOARD_PARTS_DRAWN_MAX) return false;
    sweep();
    return entries.size >= BOARD_PARTS_DRAWN_MAX;
  };

  const ensure = (name: string, ask: PartAsk): void => {
    if (entries.has(name)) return;
    const resized = stand(ask) !== null;
    if (full()) {
      if (refused.has(name)) return;
      refused.add(name);
      // Not while the canvas is drawing: the item is built again with its sentence.
      later(0, () => redraw(ask.ref));
      return;
    }
    const entry: Entry = { ask, image: null, asOf: null, cut: false, message: null, state: 'waiting', again: false };
    entries.set(name, entry);
    if (!resized) {
      enqueue(name, entry);
      return;
    }
    later(SETTLE_MS, () => {
      if (entries.get(name) !== entry) return;
      // A size a drag only passed through is not asked for.
      if (partsOnPage().some((one) => one.name === name)) enqueue(name, entry);
      else entries.delete(name);
    });
  };

  const shown = (name: string): PartShown => {
    const ask = partAskOf(name);
    if (ask === null) return { kind: 'message', text: BOARD_PART_GONE };
    const own = entries.get(name);
    if (own !== undefined && own.message !== null) return { kind: 'message', text: own.message };
    if (own === undefined && refused.has(name)) return { kind: 'message', text: BOARD_PART_TOO_MANY };
    const best = own !== undefined && own.image !== null ? own : stand(ask);
    return { kind: 'picture', asOf: asOfLine(best?.asOf ?? null, deps.time()), ...(best?.cut === true ? { cut: true } : {}) };
  };

  const picture = (name: string): PictureDraw | null => {
    const ask = partAskOf(name);
    if (ask === null) return null;
    if (!disposed) ensure(name, ask);
    const own = entries.get(name);
    const best = own !== undefined && own.image !== null ? own : stand(ask);
    if (best === null || best.image === null) return { kind: 'loading' };
    return { kind: 'image', image: best.image, width: best.ask.width, height: best.ask.height };
  };

  /** Pages that changed and are not read again yet. */
  const stale = new Set<string>();
  const changed = (batch: Pick<ChangeBatch, 'reset' | 'events'>): void => {
    if (disposed) return;
    const waiting = stale.size > 0;
    for (const { ask } of entries.values()) if (dataChangeTouches(batch, ask.slug)) stale.add(ask.slug);
    if (waiting || stale.size === 0) return;
    later(CHANGE_MS, () => {
      sweep();
      for (const [name, entry] of entries) if (stale.has(entry.ask.slug)) enqueue(name, entry);
      stale.clear();
    });
  };

  let sweeping = false;
  const itemsChanged = (): void => {
    if (disposed || sweeping || refused.size === 0) return;
    sweeping = true;
    later(SETTLE_MS, () => {
      sweeping = false;
      sweep();
    });
  };

  const isPart = (item: BoardItem | undefined): item is BoardItem => item?.type === 'data-part';

  return {
    shown,
    picture,
    changed,
    itemsChanged,
    controls: (items) => {
      const [item] = items;
      if (items.length !== 1 || !isPart(item)) return [];
      const target = partTargetOf(item.ref);
      return [{ key: 'data-part-open', text: 'Open', aria: 'Open the data page', icon: 'external', disabled: target === null ? BOARD_PART_GONE : null, run: () => deps.open(item.ref) }];
    },
    activate: (item) => {
      if (!isPart(item)) return false;
      deps.open(item.ref);
      return true;
    },
    dispose: () => {
      disposed = true;
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      queue.length = 0;
      entries.clear();
      refused.clear();
    },
  };
};
