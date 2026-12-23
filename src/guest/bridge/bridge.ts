// The script injected at the start of every design document (docs/SPEC.md §8.3), built to a
// minified IIFE string (`__DC_BRIDGE__`) and placed by `frame-doc.ts` right after `<head>`.
//
// It runs inside the untrusted design frame, in the same realm as the design's own scripts:
// it holds no secret and can do nothing the design could not do itself. It only answers the
// page's questions (hit-test, anchors, edit probe), reports sizes and scroll, scrolls on
// request, and turns link clicks into navigate / open-external requests. Phase 2: before
// anything else it installs the storage stand-in (`storage-shim.ts`), and it applies the tweak
// preview as inline custom properties on `<html>`. It posts to `window.parent` only, and
// accepts only messages from `window.parent` that pass `parsePageMessage` with its own
// artboard id and nonce. Phase 3 (§9): present mode is Play plus the present keys, the `activity`
// and `swipe` reports, and in every mode a bare `drag-files` notice; the rules are pure, in
// `present.ts`. Phase 4 Data (AD-D18): a click on an embedded part in Play or Present asks the page to open
// its data page (`open-part`, the ref only, throttled; rules in `parts.ts`).

import {
  BRIDGE_PROTOCOL_VERSION,
  parsePageMessage,
  type AnchorResult,
  type BridgeInit,
  type BridgeMode,
  type FrameToPageMessage,
  type HitElement,
  type PageToFrameMessage,
  type PresentKeys,
  type TokenVar,
} from '../../shared/bridge-protocol.ts';
import { BRIDGE_COORD_MAX, BRIDGE_SIZE_THROTTLE_MS, BRIDGE_TITLE_MAX, PRESENT_ACTIVITY_THROTTLE_MS } from '../../shared/limits.ts';
import { isBoardEntryKey } from '../../shared/system-board.ts';
import type { Rect } from '../../shared/types.ts';
import { elementText, openingTag, resolveAnchor } from './anchor.ts';
import { editProbeOf, elementTargetOf } from './edit-probe.ts';
import { createStylePreview, inspectReportOf, type InspectEnv, type SheetRule } from './inspect.ts';
import { paintEnvOf } from './inspect-dom.ts';
import { readInit } from './init.ts';
import { classifyGoto, classifyLink, type LinkAction } from './links.ts';
import { PART_OPEN_INTERVAL_MS, routeClick } from './parts.ts';
import { createDigitWatch, createThrottle, dragHasFiles, keyDecision, presentTouchMove, scrollsSideways, swipeOf, type PresentTouch, type TouchPoint } from './present.ts';
import { buildSelector, tagNameOf } from './selector.ts';
import { installStorage } from './storage-shim.ts';
import { createVideoControls } from './video-controls.ts';

type FrameMessageBody = FrameToPageMessage extends infer M ? (M extends unknown ? Omit<M, 'dc' | 'artboardId' | 'nonce'> : never) : never;

/** Lines → px for `WheelEvent.deltaMode === 1`, pages → px for `2`. */
const LINE_PX = 16;
const READY_RESENDS = 5;
const READY_RESEND_MS = 300;

const EDITABLE = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';

/**
 * The event's real target (inside an open shadow root too, where `event.target` is retargeted to
 * the host) is a text field, a select or an editable element: its keys are the user's typing.
 */
const isEditable = (event: Event): boolean => {
  const origin = event.composedPath()[0] ?? event.target;
  if (!(origin instanceof Element)) return false;
  if (origin instanceof HTMLElement && origin.isContentEditable) return true;
  return origin.closest(EDITABLE) !== null;
};

/**
 * What Enter activates natively, or by ARIA promise: Present leaves Enter on these to the design.
 * Every `input` (button, submit, checkbox and radio types included) is already `EDITABLE`, so its keys never leave the frame.
 */
const ACTIVATABLE = 'a[href], area[href], button, summary, [role="button"], [role="link"], [role="menuitem"], [role="tab"]';

/** The event's real target (through an open shadow root, as `isEditable`) is something Enter activates. */
const isActivatable = (event: Event): boolean => {
  const origin = event.composedPath()[0] ?? event.target;
  return origin instanceof Element && origin.closest(ACTIVATABLE) !== null;
};

const start = (init: BridgeInit): void => {
  let mode: BridgeMode = init.mode;
  /** Present only (the validator refuses `keys` with Edit or Play). */
  let keys: PresentKeys | undefined = init.keys;
  let acknowledged = false;
  const parentWindow = window.parent;
  const framed = parentWindow !== window;

  const post = (body: FrameMessageBody): void => {
    parentWindow.postMessage({ ...body, dc: BRIDGE_PROTOCOL_VERSION, artboardId: init.artboardId, nonce: init.nonce }, '*');
  };

  // ---- Storage stand-in: first, so it is in place before any design script runs ----
  const storage = installStorage(window, framed ? init.storage : undefined, (batch) => post({ type: 'storage-batch', ...batch }));

  // ---- Tweak preview: inline custom properties on <html>, which beat every normal :root rule ----
  let previewed: readonly string[] = [];
  const setTokens = (vars: readonly TokenVar[]): void => {
    const style = document.documentElement.style;
    const names = new Set(vars.map((entry) => entry.name));
    for (const name of previewed) if (!names.has(name)) style.removeProperty(name);
    for (const entry of vars) style.setProperty(entry.name, entry.value);
    previewed = [...names];
  };
  // The bridge runs first in <head>, so the preview is there before the first paint.
  if (init.tokens) setTokens(init.tokens);

  if (!framed) return;

  // ---- Videos: the player's controls while the frame plays, never in Edit and never in the file ----
  const videoControls = createVideoControls(document);
  videoControls.set(mode !== 'edit');

  const docSize = (): { docWidth: number; docHeight: number } => {
    const root = document.documentElement;
    const body = document.body;
    return {
      docWidth: Math.max(root.scrollWidth, body ? body.scrollWidth : 0),
      docHeight: Math.max(root.scrollHeight, body ? body.scrollHeight : 0),
    };
  };

  /** Element rect in document px (viewport rect + scroll). */
  const docRect = (element: Element): Rect => {
    const box = element.getBoundingClientRect();
    return { x: box.left + window.scrollX, y: box.top + window.scrollY, w: Math.max(0, box.width), h: Math.max(0, box.height) };
  };

  /** Hit-test and edit-probe targets: not the document itself, not our overlay. */
  const usableAt = (x: number, y: number): Element | null => {
    const element = document.elementFromPoint(x, y);
    return element && element !== document.documentElement && element !== document.body && !element.hasAttribute('data-dc-overlay') ? element : null;
  };

  /** Phase 2.5 §4.2: the closest `data-dc-entry` when it is a board entry key (advisory; the page looks it up). */
  const entryOf = (element: Element): string | null => {
    const value = element.closest('[data-dc-entry]')?.getAttribute('data-dc-entry') ?? null;
    return value !== null && isBoardEntryKey(value) ? value : null;
  };

  /** The parent's box, for the gaps shown while Alt is held. `<body>` and `<html>` are no useful container; a box too big for the page to accept is left out, so the rest of the hit still arrives. */
  const containerOf = (element: Element): Rect | null => {
    const parent = element.parentElement;
    if (!parent || parent === document.body || parent === document.documentElement) return null;
    const box = docRect(parent);
    return [box.x, box.y, box.w, box.h].every((n) => Number.isFinite(n) && Math.abs(n) <= BRIDGE_COORD_MAX) ? box : null;
  };

  const describe = (element: Element): HitElement => ({
    entry: entryOf(element),
    selector: buildSelector(element, document),
    text: elementText(element),
    // Saved with a comment and sent to the chat agent: what the design wrote, not the controls we lend a video.
    html: openingTag(element, videoControls.added(element) ? 'controls' : null),
    rect: docRect(element),
    container: containerOf(element),
    tag: tagNameOf(element).slice(0, 64) || 'element',
  });

  // ---- Highlight overlay (drawn in document coordinates, never intercepts input) ----
  let overlay: HTMLDivElement | null = null;
  let highlighted: string | null = null;
  const highlight = (selector: string | null): void => {
    highlighted = selector;
    let target: Element | null = null;
    if (selector) {
      try {
        target = document.querySelector(selector);
      } catch {
        target = null;
      }
    }
    if (!target) {
      overlay?.remove();
      overlay = null;
      return;
    }
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.setAttribute('data-dc-overlay', '');
      overlay.setAttribute('aria-hidden', 'true');
    }
    const rect = docRect(target);
    overlay.setAttribute(
      'style',
      `position:absolute;left:${rect.x}px;top:${rect.y}px;width:${rect.w}px;height:${rect.h}px;` +
        'outline:2px solid Highlight;outline-offset:1px;pointer-events:none;z-index:2147483647;margin:0;padding:0;border:0;background:transparent;',
    );
    if (!overlay.isConnected) document.documentElement.append(overlay);
  };
  // The box is in px: a narrower frame moves what it marks, and a stale box would make the page scroll sideways.
  window.addEventListener('resize', () => {
    if (overlay) highlight(highlighted);
  });

  // ---- Properties panel: inspect and the live preview (AD-H3, AD-H4) ----
  const preview = createStylePreview();
  const hasInlineStyle = (element: Element): element is Element & ElementCSSInlineStyle =>
    'style' in element && typeof (element as Partial<ElementCSSInlineStyle>).style?.setProperty === 'function';

  /** Every style rule of the frame's sheets in order, out of grouping rules; a sheet that can't be read is skipped. */
  function* sheetRules(): Generator<SheetRule> {
    const walk = function* (list: CSSRuleList, src: string | null): Generator<SheetRule> {
      for (let at = 0; at < list.length; at += 1) {
        const rule = list[at];
        if (rule instanceof CSSStyleRule) yield { selectorText: rule.selectorText, cssText: rule.style.cssText, src };
        else if (rule instanceof CSSGroupingRule) yield* walk(rule.cssRules, src);
      }
    };
    for (let at = 0; at < document.styleSheets.length; at += 1) {
      const sheet = document.styleSheets[at];
      if (!sheet) continue;
      const owner = sheet.ownerNode;
      const src = owner instanceof Element ? owner.getAttribute('data-dc-src') : null;
      let list: CSSRuleList;
      try {
        list = sheet.cssRules;
      } catch {
        continue;
      }
      yield* walk(list, src);
    }
  }

  const sourceKind = (url: string): 'file' | 'data' | 'remote' | 'none' =>
    url === '' ? 'none' : /^data:/i.test(url) ? 'data' : /^(?:https?:)?\/\//i.test(url) ? 'remote' : 'file';

  const inspectEnv: InspectEnv<Element> = {
    computed: (element, prop) => getComputedStyle(element).getPropertyValue(prop),
    parentDisplay: (element) => (element.parentElement ? getComputedStyle(element.parentElement).display : ''),
    rules: sheetRules,
    matches: (element, selector) => {
      try {
        return element.matches(selector);
      } catch {
        return false;
      }
    },
    count: (selector) => {
      try {
        return document.querySelectorAll(selector).length;
      } catch {
        return 0;
      }
    },
    media: (element) => {
      if (element instanceof HTMLImageElement) return { tag: 'img', source: sourceKind(element.currentSrc), width: element.naturalWidth, height: element.naturalHeight };
      if (element instanceof HTMLVideoElement) return { tag: 'video', source: sourceKind(element.currentSrc), width: element.videoWidth, height: element.videoHeight };
      return null;
    },
    parent: (element) => element.parentElement,
    rect: docRect,
    ...paintEnvOf(document),
  };

  // ---- Page → frame ----
  const handle = (message: PageToFrameMessage): void => {
    switch (message.type) {
      case 'init-ack':
        acknowledged = true;
        return;
      case 'set-mode':
        mode = message.mode;
        keys = message.mode === 'present' ? message.keys : undefined;
        videoControls.set(mode !== 'edit');
        return;
      case 'hit-test': {
        const element = usableAt(message.x, message.y);
        post({ type: 'hit', x: message.x, y: message.y, element: element ? describe(element) : null });
        return;
      }
      case 'edit-probe': {
        const element = usableAt(message.x, message.y);
        const counts = element ? editProbeOf(element, document) : null;
        const probe = element && counts ? { ...counts, dir: getComputedStyle(element).direction === 'rtl' ? ('rtl' as const) : ('ltr' as const), rect: docRect(element) } : null;
        // Phase 4 AD-H1: the element's path for style and element edits, beside a probe only.
        const target = element && probe ? elementTargetOf(element) : null;
        post({ type: 'edit-probe-result', x: message.x, y: message.y, probe, ...(target ? { target } : {}) });
        return;
      }
      case 'set-tokens':
        setTokens(message.vars);
        return;
      case 'storage-sync':
        storage.sync(message.clear, message.changes);
        return;
      case 'resolve-anchors': {
        const results: AnchorResult[] = message.anchors.map((anchor) => {
          const match = resolveAnchor(document, anchor);
          return { id: anchor.id, found: match.found, exact: match.exact, rect: match.element ? docRect(match.element) : null };
        });
        post({ type: 'anchors', results });
        return;
      }
      case 'scroll-by':
        window.scrollBy(message.dx, message.dy);
        return;
      case 'scroll-to':
        window.scrollTo(message.x, message.y);
        return;
      case 'highlight':
        highlight(message.selector);
        return;
      // Phase 4 (library and canvas AD-H3, AD-H4): the selected element's report, and its live preview.
      case 'inspect': {
        const element = usableAt(message.x, message.y);
        preview.select(element && hasInlineStyle(element) ? element : null);
        const report = element ? inspectReportOf(element, inspectEnv, element.getAttribute('style') ?? '') : null;
        post({ type: 'inspect-result', x: message.x, y: message.y, report });
        return;
      }
      case 'preview-style':
        if ('clear' in message) preview.clear();
        else preview.show(message.decls);
        return;
    }
  };

  window.addEventListener('message', (event) => {
    if (event.source !== parentWindow) return;
    const message = parsePageMessage(event.data);
    if (!message || message.artboardId !== init.artboardId || message.nonce !== init.nonce) return;
    handle(message);
  });

  // ---- Frame → page: ready, size, scroll ----
  const sendReady = (): void => post({ type: 'ready', ...docSize(), title: document.title.slice(0, BRIDGE_TITLE_MAX) });

  let sizeTimer: ReturnType<typeof setTimeout> | null = null;
  let lastSize = '';
  const reportSize = (): void => {
    if (sizeTimer !== null) return;
    sizeTimer = setTimeout(() => {
      sizeTimer = null;
      const size = docSize();
      const key = `${size.docWidth}x${size.docHeight}`;
      if (key === lastSize) return;
      lastSize = key;
      post({ type: 'size', ...size });
    }, BRIDGE_SIZE_THROTTLE_MS);
  };

  let scrollQueued = false;
  window.addEventListener(
    'scroll',
    () => {
      if (scrollQueued) return;
      scrollQueued = true;
      requestAnimationFrame(() => {
        scrollQueued = false;
        post({ type: 'scroll', x: window.scrollX, y: window.scrollY });
      });
    },
    { passive: true },
  );

  const onDomReady = (): void => {
    if (init.scroll.x !== 0 || init.scroll.y !== 0) window.scrollTo(init.scroll.x, init.scroll.y);
    sendReady();
    let resends = 0;
    const resend = setInterval(() => {
      resends += 1;
      if (acknowledged || resends > READY_RESENDS) clearInterval(resend);
      else sendReady();
    }, READY_RESEND_MS);
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(reportSize);
      observer.observe(document.documentElement);
      if (document.body) observer.observe(document.body);
    }
    // Absolutely positioned or overflowing content changes the scroll size without resizing
    // <html>/<body>, which ResizeObserver cannot see; reportSize is throttled and deduped.
    if (typeof MutationObserver === 'function') {
      new MutationObserver(reportSize).observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
    }
    reportSize();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', onDomReady, { once: true });
  else onDomReady();
  window.addEventListener('load', () => {
    // Images and fonts change the height after DOMContentLoaded; restore scroll once laid out.
    if (init.scroll.x !== 0 || init.scroll.y !== 0) window.scrollTo(init.scroll.x, init.scroll.y);
    reportSize();
  });

  // ---- Links, forms, wheel, keys ----
  const act = (action: LinkAction): void => {
    switch (action.kind) {
      case 'fragment': {
        if (action.id === '') {
          window.scrollTo(0, 0);
          return;
        }
        const target = document.getElementById(action.id) ?? document.getElementsByName(action.id)[0] ?? null;
        target?.scrollIntoView();
        return;
      }
      case 'navigate':
        post({ type: 'navigate', href: action.href, hash: action.hash });
        return;
      case 'external':
        post({ type: 'open-external', url: action.url });
        return;
      case 'blocked':
        return;
    }
  };

  const partAllowed = createThrottle(PART_OPEN_INTERVAL_MS, () => Date.now());
  document.addEventListener(
    'click',
    (event) => {
      const origin = event.target instanceof Element ? event.target : null;
      const route = routeClick(origin, mode, partAllowed);
      if (route.kind === 'none') return;
      event.preventDefault();
      if (route.kind === 'part') {
        if (route.action === 'send') post({ type: 'open-part', ref: route.ref });
        return;
      }
      const target = route.target;
      const goto = target.getAttribute('data-dc-goto');
      if (goto !== null) {
        act(classifyGoto(goto));
        return;
      }
      act(classifyLink(target.getAttribute('href') ?? '', init.file));
    },
    true,
  );

  // CSP `form-action 'none'` blocks submissions anyway; preventing keeps the document in place.
  document.addEventListener('submit', (event) => event.preventDefault(), true);

  window.addEventListener(
    'wheel',
    (event) => {
      const ctrl = event.ctrlKey || event.metaKey;
      if (!ctrl && mode !== 'edit') return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? LINE_PX : event.deltaMode === 2 ? window.innerHeight : 1;
      post({ type: 'wheel', deltaX: event.deltaX * unit, deltaY: event.deltaY * unit, x: event.clientX, y: event.clientY, ctrl });
    },
    { passive: false, capture: true },
  );

  const digits = createDigitWatch(() => Date.now());
  const decide = (event: KeyboardEvent): ReturnType<typeof keyDecision> =>
    keyDecision({
      key: event.key,
      mode,
      keys,
      editable: isEditable(event),
      activatable: isActivatable(event),
      digitsPending: digits.pending(),
      ctrl: event.ctrlKey,
      meta: event.metaKey,
      alt: event.altKey,
      composing: event.isComposing,
    });

  // ---- Present: activity, so the page shows its auto-hidden bar (§9) ----
  const activityAllowed = createThrottle(PRESENT_ACTIVITY_THROTTLE_MS, () => Date.now());
  const activity = (): void => {
    if (mode === 'present' && activityAllowed()) post({ type: 'activity' });
  };
  for (const type of ['pointermove', 'pointerdown', 'wheel', 'touchstart'] as const) window.addEventListener(type, activity, { passive: true, capture: true });

  window.addEventListener(
    'keydown',
    (event) => {
      activity();
      const decision = decide(event);
      digits.note(decision);
      if (decision.action !== 'forward') return;
      if (decision.prevent) event.preventDefault();
      post({ type: 'key', key: decision.key, ctrl: event.ctrlKey, meta: event.metaKey, shift: event.shiftKey });
    },
    true,
  );
  // Present, Esc in a field: leave the field once the design has had the key (a design that used
  // Esc itself, to close its own menu, prevents it and keeps its focus).
  window.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || decide(event).action !== 'leave-field') return;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement) focused.blur();
  });

  // ---- Present: a one-finger sideways swipe moves the stage (canvas only, AD-10) ----
  /** Walks from the touch target up: does anything on the way scroll sideways (the touch is then the design's)? */
  const startsOnSidewaysScroller = (target: EventTarget | null): boolean => {
    for (let element = target instanceof Element ? target : null; element; element = element.parentElement) {
      const root = element === document.documentElement;
      if (scrollsSideways({ scrollWidth: element.scrollWidth, clientWidth: element.clientWidth, overflowX: getComputedStyle(element).overflowX, root })) return true;
    }
    return false;
  };
  // Every present touch is tracked (a page design's too, `keys: 'scroll'`): its sideways overscroll
  // would navigate the host page's history just the same. Only `sequence` turns it into a swipe.
  let touchStart: (TouchPoint & PresentTouch) | null = null;
  window.addEventListener(
    'touchstart',
    (event) => {
      const touch = event.touches[0];
      // A second finger (a pinch) cancels the swipe.
      if (mode !== 'present' || event.touches.length !== 1 || !touch) {
        touchStart = null;
        return;
      }
      touchStart = { x: touch.clientX, y: touch.clientY, t: event.timeStamp, sideways: startsOnSidewaysScroller(event.target), axis: null };
    },
    { passive: true, capture: true },
  );
  // Not passive: a sideways present touch with nothing of the design's to scroll is prevented, so its
  // overscroll never reaches the host page (rule in `presentTouchMove`). The design's listeners still get the event.
  window.addEventListener(
    'touchmove',
    (event) => {
      const start = touchStart;
      const touch = event.touches[0];
      if (!start || !touch || mode !== 'present') return;
      if (event.touches.length !== 1) {
        touchStart = null;
        return;
      }
      const move = presentTouchMove(start, { x: touch.clientX, y: touch.clientY });
      start.axis = move.axis;
      // Once a scroll has started the browser marks later moves uncancelable; preventing those only logs a warning.
      if (move.prevent && event.cancelable) event.preventDefault();
    },
    { passive: false, capture: true },
  );
  window.addEventListener(
    'touchend',
    (event) => {
      const start = touchStart;
      touchStart = null;
      const touch = event.changedTouches[0];
      if (!start || !touch || event.touches.length !== 0 || mode !== 'present' || keys === 'scroll') return;
      const direction = swipeOf(start, { x: touch.clientX, y: touch.clientY, t: event.timeStamp }, start.sideways);
      if (direction) post({ type: 'swipe', direction });
    },
    { passive: true, capture: true },
  );
  window.addEventListener('touchcancel', () => (touchStart = null), { passive: true, capture: true });

  // ---- A drag with files over the frame: the page raises its drop layer (every mode; no file data) ----
  const dragAllowed = createThrottle(PRESENT_ACTIVITY_THROTTLE_MS, () => Date.now());
  document.addEventListener(
    'dragenter',
    (event) => {
      if (dragHasFiles(event.dataTransfer?.types) && dragAllowed()) post({ type: 'drag-files' });
    },
    true,
  );
};

const init = readInit((window as Window & { __DC?: unknown }).__DC);
// Without a valid init the design still gets working (empty, unsaved) storage instead of throws.
if (init) start(init);
else installStorage(window, undefined, () => undefined);
