// What the user has open (documentation/specs/use-the-project-and-native-agent.md §2.4): the one
// small record the rail and the page report to `PUT /view`, which the service writes to `view.json`
// beside settings.json and the agent's `dc read` reads. Pure and free of Node imports, so the
// service, the guest reporter and the CLI agree on the shape, the caps and the freshness rule.
//
// No file content and no comment text ever goes in: a design's slug and title, the screen and
// viewport ids, the mode, and the one element the user has selected (a selector and a short text).

import { CHROME_COLOUR_TOKENS, CHROME_SYNTAX_TOKENS, parseChromeTokens, type ChromeTokens } from './data/chrome-tokens.ts';
import { DATA_CHECK_THEME_BYTES_MAX } from './limits.ts';

/** `view.json`, beside `settings.json` in Design Chamber's app-data folder (not in the designs root, which may be synced). */
export const VIEW_FILE = 'view.json';

export const VIEW_FILE_VERSION = 1;

/** `selection.selector` and `selection.text` caps (the same sizes as a check finding's selector and an anchor's text). */
export const VIEW_SELECTOR_MAX = 300;
export const VIEW_SELECTION_TEXT_MAX = 120;

/** The guest waits this long after the last change before it reports (a quick click through screens sends one). */
export const VIEW_REPORT_DEBOUNCE_MS = 500;
/** While the surface is visible the guest repeats the last report this often, so the file stays fresh. */
export const VIEW_HEARTBEAT_MS = 60_000;
/** The reader treats a file older than this as "nothing open". */
export const VIEW_STALE_MS = 180_000;

/** The service writes a changed report at most this often; a faster one is held and written once the gap has passed. */
export const VIEW_WRITE_MIN_GAP_MS = 250;
/** An unchanged report only refreshes `at`, and at most this often (the heartbeat is 60 s, the stale limit 180 s). */
export const VIEW_AT_REFRESH_MS = 10_000;

export type ViewSurface = 'rail' | 'page';
export type ViewMode = 'edit' | 'play';
export type ViewSelection = { selector: string; text: string };

/** One report, as the service stores it. `slug` null is the list, a system page or nothing open; every other field is then null. */
export type ViewFile = {
  v: typeof VIEW_FILE_VERSION;
  /** ISO time of the last report the service accepted. */
  at: string;
  surface: ViewSurface;
  slug: string | null;
  /** The design's title when the report was written. */
  title: string | null;
  /** Canvas screen id; null for a page and when none is focused. */
  screen: string | null;
  /** A viewport id or `PAGE_FILL_VIEWPORT_ID`. */
  viewport: string | null;
  mode: ViewMode | null;
  selection: ViewSelection | null;
  /**
   * Phase 4 Data (AD-D24 item 3): the host theme's chrome colours and sizes per scheme, as the window last reported
   * them, so `dc check` can draw a data page in the user's theme with no window open. Kept across reports (a report
   * of one scheme keeps the other's); `last` is the scheme the user last had. Colours and px numbers only.
   */
  themes?: ViewThemes;
  /**
   * Phase 4 Data (QA WP-D1g round 1): the locale the window writes numbers and dates in (`viewLocaleOf`), as last
   * reported, so `dc check` plans a data page in the same locale with no window open. Kept across reports.
   */
  locale?: string;
};

export type ViewScheme = 'light' | 'dark';
export type ViewThemes = { light?: Partial<ChromeTokens>; dark?: Partial<ChromeTokens>; last?: ViewScheme };

/** What the window sends with a report: the scheme it shows and the host theme's tokens, as the SDK gives them. */
export type ViewThemeReport = { scheme: ViewScheme; tokens: Record<string, string> };

/** The host token names a theme report may carry: the chrome colours, the syntax colours, the root size and radius. */
export const VIEW_THEME_TOKEN_NAMES: readonly string[] = Object.freeze([...CHROME_COLOUR_TOKENS, ...CHROME_SYNTAX_TOKENS, 'fontSize', 'radius']);
/** A theme report's tokens, as JSON, are at most this many bytes (`DATA_CHECK_THEME_BYTES_MAX`). */
export const VIEW_THEME_BYTES_MAX = DATA_CHECK_THEME_BYTES_MAX;
/** One token's text is at most this long (a colour or a length). */
export const VIEW_THEME_VALUE_MAX = 64;

const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** UTF-8 bytes of a string, without Node (the guest bundles this file). */
const utf8Bytes = (text: string): number => new TextEncoder().encode(text).length;

/**
 * The host tokens a report may send, or null when they can't be sent: only the known names, string values up to
 * `VIEW_THEME_VALUE_MAX` each, at most `VIEW_THEME_BYTES_MAX` as JSON. The guest builds its report with this and the
 * service refuses anything this would not make.
 */
export const viewThemeTokensOf = (tokens: unknown): Record<string, string> | null => {
  if (!isPlainObject(tokens)) return null;
  const out: Record<string, string> = {};
  for (const name of VIEW_THEME_TOKEN_NAMES) {
    const value = Object.hasOwn(tokens, name) ? tokens[name] : undefined;
    if (typeof value === 'string' && value.length > 0 && value.length <= VIEW_THEME_VALUE_MAX) out[name] = value;
  }
  return utf8Bytes(JSON.stringify(out)) <= VIEW_THEME_BYTES_MAX ? out : null;
};

/** Saved themes as read back from `view.json` (untrusted): each scheme's set checked token by token; the rest dropped. */
export const parseViewThemes = (raw: unknown): ViewThemes => {
  if (!isPlainObject(raw)) return {};
  const out: ViewThemes = {};
  for (const scheme of ['light', 'dark'] as const) {
    const set = parseChromeTokens(raw[scheme]);
    if (Object.keys(set).length > 0) out[scheme] = set;
  }
  if (raw.last === 'light' || raw.last === 'dark') out.last = raw.last;
  return out;
};

const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;

/** One line: control characters and whitespace runs become one space, then trimmed. */
export const flattenViewText = (text: string): string => text.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim();

/** `flattenViewText`, cut to at most `max` characters (the guest clips before it reports; the service refuses what is still over). */
export const clipViewText = (text: string, max: number): string => {
  const flat = flattenViewText(text);
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
};

/** Whether `view` is recent enough to say what the user has open (a clock far in the future counts as stale too). */
export const isViewFresh = (view: Pick<ViewFile, 'at'>, nowMs: number): boolean => {
  const at = Date.parse(view.at);
  return Number.isFinite(at) && Math.abs(nowMs - at) <= VIEW_STALE_MS;
};

/** A reported locale tag is at most this many characters; a longer one is refused. */
export const VIEW_LOCALE_MAX = 35;

/**
 * A BCP 47 locale tag as `Intl.getCanonicalLocales` writes it, or null: not a string, empty, over `VIEW_LOCALE_MAX`
 * as sent or as Intl writes it, a character no tag has, or not exactly one well-formed tag (`__proto__`, `en-US-u-nu-`
 * and the like). A Unicode extension that is well formed (`ar-u-nu-arab`) is kept: the window formats with it too. Pure.
 */
export const viewLocaleOf = (value: unknown): string | null => {
  if (typeof value !== 'string' || value === '' || value.length > VIEW_LOCALE_MAX || !/^[A-Za-z0-9-]+$/.test(value)) return null;
  try {
    const tags = Intl.getCanonicalLocales(value);
    // The cap holds for the form we keep too: Intl writes some keys longer (islamicc is islamic-civil).
    return tags.length === 1 && tags[0] !== undefined && tags[0].length <= VIEW_LOCALE_MAX ? tags[0] : null;
  } catch {
    return null;
  }
};
