// How files reach a design's references without opening the drawer (documentation/specs/phase-3-technical.md AD-15):
// a drag with files raises one layer over the viewer ("Drop to add as references to <design>"), and a pasted picture is
// added under a dated name. A drag over a design's own frame never reaches this document, so the bridge's `drag-files`
// message raises the layer too (`DESIGN-VIEW` hands it in as `onFramesDrag`). Nothing here sends anything to the chat.

import { createScope, h } from '../components/dom.ts';
import { icon } from '../components/icons.ts';
import { pastedName } from '../model/attach-model.ts';
import { DROP_LAYER_FIRST_MS, DROP_LAYER_IDLE_MS, dragHasFiles, EMPTY_DROP, pastedPictures, REFS_COPY } from '../model/references-model.ts';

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
  const hide = (): void => {
    clearTimeout(timer);
    layer.hidden = true;
    layer.dataset.off = 'false';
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
    show(DROP_LAYER_IDLE_MS);
  };
  const onOver = (event: DragEvent): void => {
    if (!dragHasFiles([...(event.dataTransfer?.types ?? [])])) return;
    event.preventDefault();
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
  scope.add(() => {
    document.removeEventListener('dragenter', onEnter, true);
    document.removeEventListener('dragover', onOver, true);
    document.removeEventListener('dragleave', onLeave, true);
    document.removeEventListener('drop', onDrop, true);
    window.removeEventListener('dragend', hide);
    clearTimeout(timer);
  });

  // A pasted picture is a reference. Text is never ours: a paste with no picture in it does nothing here.
  const onPaste = (event: ClipboardEvent): void => {
    if (event.defaultPrevented || options.off() !== null) return;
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
    raise: () => show(DROP_LAYER_FIRST_MS),
    dispose: scope.dispose,
  };
};
