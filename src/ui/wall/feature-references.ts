// Phase 3 feature mount (seam S9, AD-15): a design's references in its viewer. The full-screen page gets a References
// button (with the file count) in its toolbar, the rail gets the entry in its ⋯ menu; both open the References drawer.
// A drag with files over the viewer, and a pasted picture, add references without opening anything: a quiet notice says
// how it went and offers "Tell the agent", which only writes in the ask bar (it never sends).

import type { ChangeEvent } from '../../shared/types.ts';
import { captureStartedFor, mountCapture } from '../capture/capture-sheet.ts';
import { toast } from '../components/actions.ts';
import { h } from '../components/dom.ts';
import { bannerWithActions, btn, type BtnHandle, type SheetHandle } from '../components/kit.ts';
import { client, feed, host, store } from '../guest.ts';
import { captureLine, captureOffReason } from '../model/capture-model.ts';
import { cancelExport, markSeen, watchExports } from '../export/export-jobs.ts';
import { REFS_COPY, referencesIconLabel, referencesLabel, tellAgentText } from '../model/references-model.ts';
import { mountReferencesDrawer, type DrawerHandle } from '../references/references-drawer.ts';
import { createReferencesController } from '../references/references-controller.ts';
import { createIntake } from '../references/intake.ts';
import { askBarFor } from './feature-ask-bar.ts';
import type { DrawerContent, FeatureMount } from './view-context.ts';

/** How long the quiet notice stays when nothing is pressed (it keeps still while the pointer or focus is on it). */
const NOTICE_MS = 14_000;

const touchesReferences = (event: ChangeEvent, slug: string): boolean => event.kind === 'references' && event.slug === slug;

export const mount: FeatureMount = (ctx) => {
  const { slug } = ctx;
  const locale = host.snapshot()?.locale ?? 'en';
  const controller = createReferencesController({ slug, client });
  // Settings (the browser) are loaded by the picture exports (createPictureExports) and read here when the drawer opens. Nothing is asked of the
  // store while the view mounts: its subscribers run at once, and one of them builds the view again.

  const browser = (): boolean | null => {
    const settings = store.getState().settings.data;
    return settings ? settings.chrome.path !== null : null;
  };
  const count = (): number => {
    const load = controller.state().load;
    const ready = load.kind === 'ready' ? load : load.kind === 'error' ? load.previous : null;
    return ready === null ? 0 : ready.references.length + ready.more;
  };

  // ---------------------------------------------------------------- the toolbar button (full-screen page)
  const button = ctx.surface === 'page' ? btn({ label: referencesLabel(0), variant: 'outline', size: 'sm', icon: 'image', pressed: false, onClick: () => ctx.drawers.toggle('references') }) : null;
  if (button) ctx.slots.referencesSlot.append(button.el);
  const paintButton = (): void => {
    if (!button) return;
    button.set({ label: referencesLabel(count()), pressed: ctx.drawers.active() === 'references' });
    button.el.setAttribute('aria-label', referencesIconLabel(count()));
  };

  // ---------------------------------------------------------------- Tell the agent
  const tell = (text: string): boolean => {
    const bar = askBarFor(ctx.wall);
    if (!bar) return false;
    bar.setText(text);
    bar.focus();
    return true;
  };
  const tellFromList = (): boolean => {
    const load = controller.state().load;
    const references = load.kind === 'ready' ? load.references : load.kind === 'error' ? (load.previous?.references ?? []) : [];
    const text = tellAgentText(references, controller.recent());
    return text !== null && tell(text);
  };

  // A capture saved its pictures: the first name now (the service reports that one), then every one it made once the folder is read.
  const noteCapture = (since: string, first: string | null): void => {
    if (first !== null) controller.noteAdded([first]);
    void controller.noteCaptured(since);
  };

  // ---------------------------------------------------------------- the drawer
  let drawer: DrawerHandle | null = null;
  const fill = (sheet: SheetHandle): DrawerContent => {
    const capture = mountCapture({
      slug,
      viewports: () => ctx.detail().design.viewports,
      onAdded: (since, first) => noteCapture(since, first),
      onShowList: () => capture.close(),
      onChange: () => drawer?.paint(),
    });
    const content = mountReferencesDrawer({
      controller,
      locale,
      capture,
      captureOff: () => captureOffReason({ browser: browser(), atLimit: count() >= 50 }),
      onTell: tell,
      addOff: () => null,
    });
    drawer = content;
    sheet.body.append(content.el);
    sheet.foot.append(content.foot);
    return {
      dispose: () => {
        drawer = null;
        content.dispose();
        capture.dispose();
      },
    };
  };
  const unregister = ctx.drawers.register('references', fill);

  // ---------------------------------------------------------------- the quiet notice (drawer closed)
  let noticedCapture: string | null = null;
  // An add's result is said once and then dismissed from the controller; a capture running for this design must not
  // paint over it at once (the capture notice shares the slot and repaints with every poll), so it waits until the result's time is up.
  let holdResultUntil = 0;
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  const openList = (): void => {
    if (ctx.drawers.active() !== 'references') ctx.drawers.toggle('references');
  };
  // The running-capture notice, kept between polls: a keyboard user on its Cancel capture keeps focus while the words move.
  let live: { id: string; shape: string; root: HTMLElement; title: HTMLElement | null; body: HTMLElement | null; cancel: BtnHandle } | null = null;
  const showNotice = (node: HTMLElement | null, ttl?: number): void => {
    live = null;
    ctx.notices.setTransient('references', node, ttl);
  };

  const paintNotice = (): void => {
    if (ctx.drawers.active() === 'references') {
      showNotice(null);
      return;
    }
    const state = controller.state();
    if (state.adding !== null) {
      const stop = btn({ label: state.adding.stopping ? 'Stopping…' : 'Stop', variant: 'outline', size: 'xs', disabled: state.adding.stopping, onClick: () => controller.stop() });
      const done = state.adding.files.filter((file) => file.state === 'added').length;
      showNotice(h('div', { class: 'dc-banner' }, ...bannerWithActions('info', `Adding ${Math.min(state.adding.of, done + 1)} of ${state.adding.of}…`, [], [stop.el])));
      return;
    }
    if (state.result !== null) {
      const { notice } = state.result;
      const buttons: HTMLElement[] = [];
      if (state.result.names.length > 0) buttons.push(btn({ label: REFS_COPY.tell, variant: 'outline', size: 'xs', onClick: () => void (tellFromList() || toast('info', 'There is no message box to write in.')) }).el);
      buttons.push(btn({ label: 'Open references', variant: 'ghost', size: 'xs', onClick: () => openList() }).el);
      const body = notice.lines.length > 0 ? [h('ul', { class: 'dc-refs-lines' }, ...notice.lines.map((line) => h('li', null, line)))] : [];
      showNotice(h('div', { class: 'dc-banner' }, ...bannerWithActions(notice.tone, notice.title, body, buttons)), notice.tone === 'error' ? undefined : NOTICE_MS);
      holdResultUntil = Date.now() + NOTICE_MS;
      clearTimeout(holdTimer);
      holdTimer = setTimeout(paintNotice, NOTICE_MS);
      // Said once: the drawer would show it again when opened.
      controller.dismissResult();
      return;
    }
    if (Date.now() < holdResultUntil) return;
    const started = captureStartedFor(slug);
    if (started !== null) {
      const line = captureLine(started.tracked, started.address);
      const running = started.tracked.job.state === 'running' || started.tracked.job.state === 'queued';
      if (!running && noticedCapture === started.id) return;
      const buttons: HTMLElement[] = [];
      const shape = `${line.tone}|${line.body === null}`;
      if (running && live !== null && live.id === started.id && live.shape === shape && live.root.isConnected) {
        // Same capture, same shape: the title, the body and Cancel's state move in place.
        const { title, body, cancel } = live;
        if (title && title.textContent !== line.title) title.textContent = line.title;
        if (body && line.body !== null && body.textContent !== line.body) body.textContent = line.body;
        cancel.set({ label: 'Cancel capture', disabled: started.tracked.cancelling });
        return;
      }
      let cancel: BtnHandle | null = null;
      if (running) {
        cancel = btn({ label: 'Cancel capture', variant: 'outline', size: 'xs', disabled: started.tracked.cancelling, onClick: () => void cancelExport(started.id).catch(() => undefined) });
        buttons.push(cancel.el);
      } else {
        if (started.tracked.job.state === 'done') buttons.push(btn({ label: REFS_COPY.tell, variant: 'outline', size: 'xs', onClick: () => void (tellFromList() || toast('info', 'There is no message box to write in.')) }).el);
        buttons.push(btn({ label: 'Open references', variant: 'ghost', size: 'xs', onClick: () => openList() }).el);
      }
      if (!running) {
        noticedCapture = started.id;
        markSeen(started.id);
        if (started.tracked.job.state === 'done') noteCapture(started.tracked.job.started, started.tracked.job.result?.path ?? null);
      }
      const root = h('div', { class: 'dc-banner' }, ...bannerWithActions(line.tone === 'info' ? 'info' : line.tone, line.title, line.body === null ? [] : [line.body], buttons));
      showNotice(root, running || line.tone === 'error' ? undefined : NOTICE_MS);
      if (running && cancel !== null) live = { id: started.id, shape, root, title: root.querySelector<HTMLElement>('.oc-sdk-banner-title'), body: root.querySelector<HTMLElement>('.oc-sdk-banner-body'), cancel };
    }
  };

  // ---------------------------------------------------------------- drops and paste
  const intake = createIntake({
    host: ctx.actions.host,
    title: () => ctx.detail().design.title,
    off: () => (ctx.actions.host.querySelector('.dc-present') !== null ? REFS_COPY.dropWhilePresenting : null),
    onFiles: (files) => {
      void controller.add(files).then((took) => {
        if (!took) toast('info', 'Files are still being added. Drop these again when that finishes.');
      });
    },
    onNotice: (message) => toast('info', message),
  });
  const offDrag = ctx.onDragFiles(() => intake.raise());

  // ---------------------------------------------------------------- wiring
  const offController = controller.subscribe(() => {
    paintButton();
    paintNotice();
  });
  // The page's drawer is a non-modal dock, which gives no focus back when it closes: the References button does. (The rail's
  // is a modal sheet that returns focus to what opened it.)
  let wasOpen = false;
  const offDrawer = ctx.drawers.onChange(() => {
    paintButton();
    paintNotice();
    const open = ctx.drawers.active() === 'references';
    if (wasOpen && !open && button && (document.activeElement === document.body || document.activeElement === null)) button.el.focus({ preventScroll: true });
    wasOpen = open;
  });
  const offJobs = watchExports(slug, paintNotice);
  const offFeed = feed.subscribe((batch) => {
    if (batch.reset || batch.events.some((event) => touchesReferences(event, slug))) void controller.refresh(true);
  });
  void controller.refresh(true);
  paintButton();

  return () => {
    offFeed();
    offJobs();
    offDrawer();
    offController();
    offDrag();
    clearTimeout(holdTimer);
    intake.dispose();
    unregister();
    showNotice(null);
    button?.el.remove();
    controller.dispose();
  };
};
