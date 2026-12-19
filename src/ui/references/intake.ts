// How files reach a design's references without opening the drawer (documentation/specs/phase-3-technical.md AD-15):
// a drag with files raises one layer over the viewer ("Drop to add as references to <design>"), and a pasted picture is
// added under a dated name. A drag over a design's own frame never reaches this document, so the bridge's `drag-files`
// message raises the layer too (`DESIGN-VIEW` hands it in as `onFramesDrag`). A design can post that message with no
// drag at all, so a layer it raised has to be proven by this document's own drag events within a second, goes away on
// the first pointer move, a press or Esc, and a layer that was never proven shuts frame messages out for a few seconds.
// Nothing here sends anything to the chat.

import { createScope, h } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import { pastedName } from '../model/attach-model.ts';
import { DROP_LAYER_COOLDOWN_MS, DROP_LAYER_FIRST_MS, DROP_LAYER_IDLE_MS, dragHasFiles, EMPTY_DROP, pastedPictures, REFS_COPY } from '../model/references-model.ts';

export type IntakeOptions = {
  /** Where the layer lives: the viewer's root, which it covers. */
  host: HTMLElement;
  /** The design's title for the layer's words. */
  title: () => string;
  /** Why dropping is off right now (Present is showing, an old version is on show); null when it is on. */
  off: () => string | null;
  /** Files to add (a drop, or pasted pictures renamed). */
  onFiles: (files: File[]) => void;
  /** A short quiet message (a dropped folder). */
  onNotice: (message: string) => void;
};

/** Whether a node takes typed text: a paste into it is the person's own, whatever else the clipboard holds. */
const takesText = (node: EventTarget | null): boolean =>
  node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement || node instanceof HTMLSelectElement || (node instanceof HTMLElement && node.isContentEditable);

/** The focused element, looked for inside open shadow roots too (a field in a component's shadow DOM is `document.activeElement`'s host). */
const deepActive = (): Element | null => {
  let active: Element | null = document.activeElement;
  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
  return active;
};

export type Intake = {
  /** A drag with files is over a design frame: raise the layer. */
  raise: () => void;
  dispose: () => void;
};

export const createIntake = (options: IntakeOptions): Intake => {
  const { host } = options;
  const scope = createScope();
  const heading = h('p', { class: 'dc-refdrop-title' });
  const help = h('p', { class: 'dc-refdrop-help' });
  const layer = h('div', { class: 'dc-refdrop', hidden: true, role: 'presentation' }, h('div', { class: 'dc-refdrop-card' }, h('span', { class: 'dc-refdrop-icon', 'aria-hidden': 'true' }, icon('image', 24)), heading, help));
  host.append(layer);
  scope.add(() => layer.remove());

  let timer: ReturnType<typeof setTimeout> | undefined;
  // This document's own drag events are the proof of a real drag; a layer raised by a design's message has none until they come.
  let proven = false;
  let blockedUntil = 0;
  const hide = (): void => {
    // A layer a design raised that no real drag ever confirmed: shut such messages out for a while.
    if (!layer.hidden && !proven) blockedUntil = Date.now() + DROP_LAYER_COOLDOWN_MS;
    clearTimeout(timer);
    layer.hidden = true;
    layer.dataset.off = 'false';
    proven = false;
  };
  const show = (waitMs: number): void => {
    const reason = options.off();
    heading.textContent = reason ?? REFS_COPY.dropTitle(options.title());
    help.textContent = reason === null ? REFS_COPY.dropHelp : '';
    layer.dataset.off = reason === null ? 'false' : 'true';
    layer.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(hide, waitMs);
  };

  const onEnter = (event: DragEvent): void => {
    if (!dragHasFiles([...(event.dataTransfer?.types ?? [])])) return;
    event.preventDefault();
    proven = true;
    show(DROP_LAYER_IDLE_MS);
  };
  const onOver = (event: DragEvent): void => {
    if (!dragHasFiles([...(event.dataTransfer?.types ?? [])])) return;
    event.preventDefault();
    proven = true;
    if (event.dataTransfer) event.dataTransfer.dropEffect = options.off() === null ? 'copy' : 'none';
    if (layer.hidden) show(DROP_LAYER_IDLE_MS);
    else {
      clearTimeout(timer);
      timer = setTimeout(hide, DROP_LAYER_IDLE_MS);
    }
  };
  const onLeave = (event: DragEvent): void => {
    // A drag that left the window altogether has no related target.
    if (event.relatedTarget === null) hide();
  };
  const onDrop = (event: DragEvent): void => {
    if (layer.hidden) return;
    event.preventDefault();
    const reason = options.off();
    hide();
    if (reason !== null) return;
    const files = [...(event.dataTransfer?.files ?? [])];
    if (files.length === 0) options.onNotice(EMPTY_DROP);
    else options.onFiles(files);
  };
  document.addEventListener('dragenter', onEnter, true);
  document.addEventListener('dragover', onOver, true);
  document.addEventListener('dragleave', onLeave, true);
  document.addEventListener('drop', onDrop, true);
  window.addEventListener('dragend', hide);
  // No pointer event reaches this document during a real drag, so one while the layer is up means there is no drag; Esc
  // always ends it. Neither needs the layer to be proven: a person must always be able to get rid of it.
  const onGone = (): void => {
    if (!layer.hidden) hide();
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || layer.hidden) return;
    // Esc closes the topmost thing: the layer, not the sheet under it.
    event.stopPropagation();
    hide();
  };
  document.addEventListener('pointermove', onGone, true);
  document.addEventListener('pointerdown', onGone, true);
  document.addEventListener('keydown', onKey, true);
  scope.add(() => {
    document.removeEventListener('pointermove', onGone, true);
    document.removeEventListener('pointerdown', onGone, true);
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('dragenter', onEnter, true);
    document.removeEventListener('dragover', onOver, true);
    document.removeEventListener('dragleave', onLeave, true);
    document.removeEventListener('drop', onDrop, true);
    window.removeEventListener('dragend', hide);
    clearTimeout(timer);
  });

  // A pasted picture is a reference. Text is never ours: a paste with no picture in it does nothing here, and a paste into
  // a field (the ask bar, a note, a comment) is the person's text even when the clipboard also holds a picture (cells copied from a sheet do).
  const onPaste = (event: ClipboardEvent): void => {
    if (event.defaultPrevented || options.off() !== null) return;
    // In a field, any text on the clipboard is the field's. A picture alone has nowhere to go in a field, so it is still a reference.
    const inField = takesText(event.composedPath()[0] ?? event.target) || takesText(deepActive());
    if (inField && (event.clipboardData?.getData('text/plain') ?? '') !== '') return;
    const pictures = pastedPictures([...(event.clipboardData?.files ?? [])]);
    if (pictures.length === 0) return;
    const at = new Date();
    const named = pictures.flatMap((file, index) => {
      const name = pastedName(file.type, new Date(at.getTime() + index * 1000));
      return name === null ? [] : [new File([file], name, { type: file.type })];
    });
    if (named.length === 0) return;
    event.preventDefault();
    options.onFiles(named);
  };
  document.addEventListener('paste', onPaste);
  scope.add(() => document.removeEventListener('paste', onPaste));

  return {
    raise: () => {
      // Already up (a real drag's, or one waiting for its proof) or shut out after one that was never proven: a message changes nothing.
      if (!layer.hidden || Date.now() < blockedUntil) return;
      proven = false;
      show(DROP_LAYER_FIRST_MS);
    },
    dispose: scope.dispose,
  };
};
