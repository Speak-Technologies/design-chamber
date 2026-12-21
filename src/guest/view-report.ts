// Tells the service what this surface has open, so the agent can know (documentation/specs/
// use-the-project-and-native-agent.md §2.4). The rail and the page each make one reporter and call
// `report` wherever the open design, screen, viewport, mode or selected element changes; this module
// owns the timing: one request 500 ms after the last change, a repeat every 60 s while the surface is
// visible (the service treats a record older than 3 minutes as "nothing open"), and `slug: null` when
// the surface goes away. It carries ids, a selector and a short text, never file content or comments.
//
// A report is a hint, so a failed request is dropped: the next change or heartbeat sends the state
// again, and nothing in the UI waits for it.
//
// Phase 4 Data (AD-D24 item 3): every report also carries the host theme the surface shows (`theme`, the scheme and
// the chrome token names `viewThemeTokensOf` keeps, colours and two lengths, never file content), so `dc check` can
// draw a data page in the user's theme with no window open; `themeChanged` sends it again when the theme switches.
// The window's locale rides along the same way (`locale`, checked by `viewLocaleOf`), so the check writes numbers
// and dates as the window does.

import type { ViewBody } from '../shared/api.ts';
import {
  clipViewText,
  VIEW_HEARTBEAT_MS,
  VIEW_REPORT_DEBOUNCE_MS,
  VIEW_SELECTION_TEXT_MAX,
  VIEW_SELECTOR_MAX,
  viewLocaleOf,
  viewThemeTokensOf,
  type ViewMode,
  type ViewSurface,
  type ViewThemeReport,
} from '../shared/view.ts';

/** What a caller reports; the surface is the reporter's. `slug` null is the list, a system page or nothing open. */
export type ViewState = {
  slug: string | null;
  screen?: string | null;
  viewport?: string | null;
  mode?: ViewMode | null;
  selection?: { selector: string; text: string } | null;
};

export type ViewReporterTimers = {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
};

export type ViewReporterOptions = {
  surface: ViewSurface;
  /** `(body) => client.call('PUT /view', { body })`. */
  send: (body: ViewBody) => Promise<unknown>;
  /** The heartbeat only runs while this says the surface can be seen. */
  isVisible: () => boolean;
  /** The host theme the surface shows now (`ready.theme`: its mode and tokens), or null. Read for every report. */
  theme?: () => { mode?: unknown; tokens?: unknown } | null | undefined;
  /** The locale the surface writes numbers and dates in (the data window's own), or null. Read for every report. */
  locale?: () => unknown;
  /** Test seam; defaults to the page's own timers. */
  timers?: ViewReporterTimers;
};

export type ViewReporter = {
  /** The open design changed: send it after the debounce. The same state again sends nothing. */
  report(state: ViewState): void;
  /** The surface is going away (`pagehide`): send `slug: null` now. */
  leave(): void;
  /** The surface can be seen again: send the last state now. */
  resume(): void;
  /** The host theme switched: send the last state again with the new theme (after the debounce). */
  themeChanged(): void;
  /** Stop the timers; nothing more is sent. */
  dispose(): void;
};

const pageTimers: ViewReporterTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};

/** A host theme as a report carries it, or null when it has no usable tokens (none, or over the cap). */
export const viewThemeOf = (theme: { mode?: unknown; tokens?: unknown } | null | undefined): ViewThemeReport | null => {
  if (theme === null || theme === undefined) return null;
  const tokens = viewThemeTokensOf(theme.tokens);
  return tokens === null || Object.keys(tokens).length === 0 ? null : { scheme: theme.mode === 'dark' ? 'dark' : 'light', tokens };
};

/** The body for a state: a null slug carries nothing else, and the selection is made one line within its caps. */
export const viewBodyOf = (surface: ViewSurface, state: ViewState, theme: ViewThemeReport | null = null, locale: string | null = null): ViewBody => {
  const withTheme = { ...(theme === null ? {} : { theme }), ...(locale === null ? {} : { locale }) };
  if (state.slug === null) return { surface, slug: null, ...withTheme };
  const selector = state.selection ? clipViewText(state.selection.selector, VIEW_SELECTOR_MAX) : '';
  return {
    surface,
    slug: state.slug,
    screen: state.screen ?? null,
    viewport: state.viewport ?? null,
    mode: state.mode ?? null,
    selection: state.selection && selector !== '' ? { selector, text: clipViewText(state.selection.text, VIEW_SELECTION_TEXT_MAX) } : null,
    ...withTheme,
  };
};

export const createViewReporter = (options: ViewReporterOptions): ViewReporter => {
  const timers = options.timers ?? pageTimers;
  /** The state to keep reporting; null until the first `report`. */
  let current: ViewBody | null = null;
  let currentState: ViewState | null = null;
  const themeNow = (): ViewThemeReport | null => {
    try {
      return viewThemeOf(options.theme?.());
    } catch {
      return null;
    }
  };
  const localeNow = (): string | null => {
    try {
      return viewLocaleOf(options.locale?.());
    } catch {
      return null;
    }
  };
  /** The body last sent (or on its way), to skip a repeat of the same state. */
  let sent: string | null = null;
  let debounce: unknown = null;
  let disposed = false;

  const cancelDebounce = (): void => {
    if (debounce !== null) timers.clearTimeout(debounce);
    debounce = null;
  };

  const transmit = (body: ViewBody): void => {
    if (disposed) return;
    sent = JSON.stringify(body);
    // Dropped on failure on purpose: see the header.
    options.send(body).catch(() => undefined);
  };

  // A null slug is sent once, on change. Repeating it would let an idle surface on the list overwrite the
  // design another surface has open; the reader's stale rule already reads a missing report as nothing open.
  const heartbeat = timers.setInterval(() => {
    if (current !== null && current.slug !== null && debounce === null && options.isVisible()) transmit(current);
  }, VIEW_HEARTBEAT_MS);

  const report = (state: ViewState): void => {
    if (disposed) return;
    currentState = state;
    const body = viewBodyOf(options.surface, state, themeNow(), localeNow());
    current = body;
    cancelDebounce();
    if (JSON.stringify(body) === sent) return;
    debounce = timers.setTimeout(() => {
      debounce = null;
      transmit(body);
    }, VIEW_REPORT_DEBOUNCE_MS);
  };

  return {
    report,
    leave() {
      if (disposed) return;
      cancelDebounce();
      transmit(viewBodyOf(options.surface, { slug: null }, themeNow(), localeNow()));
    },
    resume() {
      if (disposed || current === null) return;
      cancelDebounce();
      transmit(current);
    },
    themeChanged() {
      if (disposed || currentState === null) return;
      report(currentState);
    },
    dispose() {
      disposed = true;
      cancelDebounce();
      timers.clearInterval(heartbeat);
    },
  };
};

/** The page events a surface wires its reporter to: `pagehide` leaves, becoming visible again resumes. */
export type ViewReporterWindow = {
  addEventListener(type: 'pagehide' | 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'pagehide' | 'visibilitychange', listener: () => void): void;
  document: { visibilityState: string };
};

/** Wire a reporter to the window; returns the undo. */
export const attachViewReporter = (reporter: ViewReporter, win: ViewReporterWindow): (() => void) => {
  const onPageHide = (): void => reporter.leave();
  const onVisibility = (): void => {
    if (win.document.visibilityState === 'visible') reporter.resume();
  };
  win.addEventListener('pagehide', onPageHide);
  win.addEventListener('visibilitychange', onVisibility);
  return () => {
    win.removeEventListener('pagehide', onPageHide);
    win.removeEventListener('visibilitychange', onVisibility);
  };
};
