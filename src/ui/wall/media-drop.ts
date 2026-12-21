// Replace a picture or video (WP-C5b UI, AD-H6): a file from the picker or dropped on the part, uploaded with progress and a Cancel,
// then ONE `media` edit that sets the part's `src` (or a video's `poster`) and keeps its size, alt text and every other attribute. The
// element checks run before the upload is taken, so a refusal for the part (a script made it, it isn't a picture) lets the same
// upload go again; a refusal for the file (type, size, pixels) says so in the service's own words. Every write starts from the user's
// own pick, press or drop: no frame message reaches it.
//
// A file dragged over a design's frame raises the references layer (it never reaches this document otherwise). While the layer is up
// this file listens first (capture, registered before references') and, when the pointer is over a picture or video in Edit mode,
// outlines it and takes the drop for Replace; anywhere else the drop is the references' as it was.

import { client, store } from '../guest.ts';
import type { EditResponse } from '../../shared/api.ts';
import { h } from '../components/dom.ts';
import { btn } from '../components/kit.ts';
import { dragHasFiles } from '../model/references-model.ts';
import { describeError } from '../model/layers-model.ts';
import { MEDIA_ACCEPT, MEDIA_COPY, createRunGate, mediaRefusalOf, mediaRequestOf, mediaTargetOf, preCheckFile, progressWords, type Crop } from '../model/media-model.ts';
import { hitAt } from './frame-probe.ts';
import { readPart, type Part } from './part-source.ts';
import { rectToBox } from './popover-layer.ts';
import type { WallHandle, WallPick } from './wall.ts';
import type { Board } from './wall-types.ts';

export type MediaFlowDeps = {
  wall: WallHandle;
  slug: string;
  /** Hand edits are off here (a phone, an old version on show): the reason, or null. */
  off: () => string | null;
  /** The part is locked (its path selector on that screen). */
  isLocked: (screen: string | null, part: Part) => boolean;
  /** An edit went through: show its notice with Undo and remember it for Ctrl/⌘+Z. */
  saved: (response: EditResponse) => void;
};

export type MediaFlow = {
  /** Open the file picker for this pick's part. */
  choose: (pick: WallPick) => void;
  /** Send this file into the pick's part. */
  replace: (pick: WallPick, file: File) => Promise<void>;
  /** The Crop write: one `media` edit with only a crop. Resolves to the refusal sentence, or null when it was written. */
  crop: (pick: WallPick, crop: Crop) => Promise<{ text: string; stale: boolean } | null>;
  dispose: () => void;
};

type Tile = { el: HTMLElement; title: HTMLElement; bar: HTMLElement; fill: HTMLElement; note: HTMLElement; cancel: ReturnType<typeof btn>; dismiss: ReturnType<typeof btn>; again: ReturnType<typeof btn>; another: ReturnType<typeof btn>; off: () => void };

export const createMediaFlow = (deps: MediaFlowDeps): MediaFlow => {
  const { wall, slug } = deps;
  const input = h('input', { type: 'file', class: 'dc-media-input', accept: MEDIA_ACCEPT, hidden: true, tabindex: '-1', 'aria-hidden': 'true' });
  document.body.append(input);
  let tile: Tile | null = null;
  const gate = createRunGate();
  let disposed = false;

  const closeTile = (): void => {
    tile?.off();
    tile?.el.remove();
    tile = null;
  };

  const openTile = (pick: WallPick, name: string): Tile => {
    closeTile();
    const title = h('p', { class: 'dc-mediatile-title' }, progressWords(name, 0));
    const fill = h('span', { class: 'dc-mediatile-fill' });
    const bar = h('div', { class: 'dc-mediatile-bar', role: 'progressbar', 'aria-label': MEDIA_COPY.uploading(name), 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' }, fill);
    const note = h('p', { class: 'dc-mediatile-note', role: 'alert', hidden: true });
    const cancel = btn({ label: MEDIA_COPY.cancel, variant: 'outline', size: 'xs', onClick: () => cancelRun() });
    const dismiss = btn({ label: MEDIA_COPY.dismiss, variant: 'outline', size: 'xs', onClick: () => closeTile() });
    const again = btn({ label: MEDIA_COPY.tryAgain, variant: 'default', size: 'xs', onClick: () => retry() });
    const another = btn({ label: MEDIA_COPY.another, variant: 'outline', size: 'xs', onClick: () => chooseAgain() });
    dismiss.el.hidden = true;
    again.el.hidden = true;
    another.el.hidden = true;
    const el = h('div', { class: 'dc-mediatile', role: 'group', 'aria-label': 'Replace picture' }, title, bar, note, h('div', { class: 'dc-mediatile-buttons' }, cancel.el, another.el, dismiss.el, again.el));
    // The wall below takes a press, a double press and the wheel as its own (pick, pan, zoom): not the ones on the tile.
    for (const type of ['pointerdown', 'dblclick', 'wheel'] as const) el.addEventListener(type, (event) => event.stopPropagation());
    wall.overlay.append(el);
    const place = (): void => {
      const box = wall.pickBox(pick);
      const room = wall.overlay.clientWidth || 320;
      const width = el.offsetWidth || 240;
      el.style.left = `${Math.max(8, Math.min(room - width - 8, box.x))}px`;
      el.style.top = `${Math.max(8, box.y + 8)}px`;
    };
    place();
    const off = wall.onMoved(place);
    tile = { el, title, bar, fill, note, cancel, dismiss, again, another, off };
    return tile;
  };

  /** The file and part of the last refusal that keeps the user's choice (the design is too big to keep versions of): Try again sends the same file. */
  let kept: { pick: WallPick; file: File } | null = null;
  const retry = (): void => {
    const again = kept;
    if (again !== null) void replace(again.pick, again.file);
  };
  const chooseAgain = (): void => {
    const again = kept;
    closeTile();
    if (again !== null) choose(again.pick);
  };

  const fail = (current: Tile, text: string, keep: { pick: WallPick; file: File } | null = null): void => {
    kept = keep;
    current.note.hidden = false;
    current.note.textContent = text;
    current.bar.hidden = true;
    // The chosen file stays named on the tile, so the user sees what was refused.
    current.title.hidden = keep === null;
    if (keep !== null) current.title.textContent = keep.file.name;
    current.cancel.el.hidden = true;
    current.dismiss.el.hidden = false;
    current.again.el.hidden = keep === null;
    current.another.el.hidden = keep === null;
    (keep === null ? current.dismiss : current.again).el.focus({ preventScroll: true });
  };

  const cancelRun = (): void => {
    gate.cancel();
    if (tile !== null) fail(tile, MEDIA_COPY.cancelled);
  };

  /** The part the edit is for, or why not (sentence). */
  const partFor = async (pick: WallPick): Promise<{ part: Part } | { text: string }> => {
    const off = deps.off();
    if (off !== null) return { text: off };
    const read = await readPart(wall, slug, pick);
    if (!read.ok) return { text: read.sentence };
    if (deps.isLocked(pick.screen, read.part)) return { text: MEDIA_COPY.locked };
    const tag = read.part.report.target.steps.at(-1)?.tag ?? '';
    if (mediaTargetOf(tag, null) === null) return { text: MEDIA_COPY.notMedia };
    return { part: read.part };
  };

  const replace = async (pick: WallPick, file: File): Promise<void> => {
    if (disposed) return;
    const mine = gate.begin();
    if (mine === null) return;
    const early = preCheckFile({ name: file.name, size: file.size, type: file.type });
    kept = null;
    const current = openTile(pick, file.name);
    try {
      if (early !== null) {
        fail(current, early);
        return;
      }
      const found = await partFor(pick);
      if (gate.stale(mine) || disposed) return;
      if ('text' in found) {
        fail(current, found.text);
        return;
      }
      let uploadId: string;
      try {
        uploadId = await client.uploadBinary(file, (fraction) => {
          if (tile !== current) return;
          current.title.textContent = progressWords(file.name, fraction);
          current.fill.style.setProperty('--dc-progress', `${Math.round(fraction * 100)}%`);
          current.bar.setAttribute('aria-valuenow', String(Math.round(fraction * 100)));
        });
      } catch (error) {
        if (!gate.stale(mine)) fail(current, describeError(error).message === '' ? MEDIA_COPY.noAnswer : mediaRefusalOf(describeError(error)).text);
        return;
      }
      if (gate.stale(mine) || disposed) {
        // The user stopped it while the last chunk was on its way: give the service's slot back.
        await client.call('DELETE /uploads/:id', { params: { id: uploadId } }).catch(() => undefined);
        return;
      }
      current.title.textContent = MEDIA_COPY.saving;
      current.cancel.el.hidden = true;
      try {
        const response = await store.applyEdit(slug, mediaRequestOf({ screen: pick.screen, base: found.part.check.base, target: found.part.report.target, upload: { uploadId, name: file.name } }));
        if (disposed) return;
        deps.saved(response);
        closeTile();
        wall.focus();
      } catch (error) {
        if (disposed) return;
        const refusal = mediaRefusalOf(describeError(error));
        fail(current, refusal.text, refusal.keepFile ? { pick, file } : null);
        // The upload is spent unless the refusal came before it was taken; the service frees what it keeps after 10 minutes.
        // Not awaited: Try again must work the moment the sentence is on the tile.
        if (!refusal.resend) void client.call('DELETE /uploads/:id', { params: { id: uploadId } }).catch(() => undefined);
      }
    } finally {
      gate.end(mine);
    }
  };

  const crop = async (pick: WallPick, value: Crop): Promise<{ text: string; stale: boolean } | null> => {
    const found = await partFor(pick);
    if ('text' in found) return { text: found.text, stale: false };
    try {
      const response = await store.applyEdit(slug, mediaRequestOf({ screen: pick.screen, base: found.part.check.base, target: found.part.report.target, upload: null, crop: value }));
      if (disposed) return null;
      deps.saved(response);
      return null;
    } catch (error) {
      const refusal = mediaRefusalOf(describeError(error));
      return { text: refusal.text, stale: refusal.stale };
    }
  };

  // ONE change listener for the file picker's life, and the part it is for: pressing Replace on a picture, cancelling the dialog
  // (which fires nothing) and pressing Replace on another must send the file to the second, never the first.
  let pending: WallPick | null = null;
  const onChange = (): void => {
    const pick = pending;
    pending = null;
    const file = input.files?.[0];
    if (pick !== null && file !== undefined) void replace(pick, file);
  };
  input.addEventListener('change', onChange);
  const choose = (pick: WallPick): void => {
    input.value = '';
    pending = pick;
    input.click();
  };

  // ---------------------------------------------------------------- drop on a picture

  let target: { board: Board; selector: string } | null = null;
  let outlined: Board | null = null;
  let asking = false;
  let lastAsk = 0;
  const outlineDrop = (board: Board | null, rect: { x: number; y: number; w: number; h: number } | null): void => {
    if (outlined !== null && outlined !== board) {
      outlined.hover.hidden = true;
      delete outlined.hover.dataset.drop;
    }
    outlined = board;
    if (board === null || rect === null) {
      if (board !== null) {
        board.hover.hidden = true;
        delete board.hover.dataset.drop;
      }
      return;
    }
    rectToBox(board, board.hover, rect);
    board.hoverTag.textContent = 'Drop to replace';
    board.hover.dataset.drop = 'true';
    board.hover.hidden = false;
  };
  const onOver = (event: DragEvent): void => {
    if (!dragHasFiles([...(event.dataTransfer?.types ?? [])]) || deps.off() !== null || wall.el.dataset.mode !== 'edit') return;
    const now = Date.now();
    if (asking || now - lastAsk < 60) return;
    const at = wall.frameAt({ clientX: event.clientX, clientY: event.clientY });
    if (at === null) {
      target = null;
      outlineDrop(null, null);
      return;
    }
    asking = true;
    lastAsk = now;
    void hitAt(at.board, at.frame).then((element) => {
      asking = false;
      if (element === null || mediaTargetOf(element.tag, null) === null) {
        target = null;
        outlineDrop(null, null);
        return;
      }
      target = { board: at.board, selector: element.selector };
      outlineDrop(at.board, element.rect);
    });
  };
  /** A drop on a picture: the part is picked as a click would pick it, then the file goes in. */
  const onDrop = (event: DragEvent): void => {
    const files = [...(event.dataTransfer?.files ?? [])];
    const wanted = target;
    target = null;
    outlineDrop(null, null);
    if (wanted === null || files.length === 0 || deps.off() !== null) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const at = wall.frameAt({ clientX: event.clientX, clientY: event.clientY });
    if (at === null) return;
    const file = files[0];
    if (file === undefined) return;
    // Pick the part (the same press the wall would make), then replace into it once the pick exists.
    const off = wall.onPick((pick) => {
      off();
      void replace(pick, file);
    });
    wall.clickAt(at.board, at.frame);
    window.setTimeout(off, 3000);
  };
  const onLeave = (): void => {
    target = null;
    outlineDrop(null, null);
  };
  document.addEventListener('dragover', onOver, true);
  document.addEventListener('drop', onDrop, true);
  document.addEventListener('dragend', onLeave, true);

  return {
    choose,
    replace,
    crop,
    dispose: () => {
      disposed = true;
      document.removeEventListener('dragover', onOver, true);
      document.removeEventListener('drop', onDrop, true);
      document.removeEventListener('dragend', onLeave, true);
      closeTile();
      input.remove();
    },
  };
};

