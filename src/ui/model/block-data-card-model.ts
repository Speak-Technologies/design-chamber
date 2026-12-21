// The DataCard chat block as data (documentation/specs/phase-4-data.md BD-4, phase-4-data-technical.md AD-D18): what
// each read of a part becomes on screen. Pure: no DOM, no host or service calls.
//
// The picture is the service's own SVG for the part (the same route the whiteboard and the embeds use). It reaches an
// `<img>` only as a checked `data:` URL, so it can draw but never run anything. Its accessible name is read from the
// `<title>` and `<desc>` the picture already carries (the part's title and its chart summary), never from anything
// the agent typed.

import type { DataPictureResponse, PartResult } from '../../shared/api.ts';
import { isServiceError } from '../../guest/service-client.ts';
import type { ChangeKind } from '../../shared/types.ts';
import { clipText } from './block-args.ts';
import { curlyApostrophes } from './format.ts';

// ---------------------------------------------------------------- what a read found

export type PartRead =
  /** `stale` and `message` come from the part's own result; both are unknown (`null`) when that read failed. */
  | { state: 'ready'; picture: DataPictureResponse; stale: boolean | null; message: string | null }
  /** The data page is there, the part is not. */
  | { state: 'part-gone' }
  /** No data page by that name. */
  | { state: 'page-gone' }
  /** A folder of another type or of a newer build: the service's own sentence. */
  | { state: 'unavailable'; text: string }
  /** The part has no picture (a text part): the service's own sentence. */
  | { state: 'no-picture'; text: string }
  /** The service did not answer; `paused` when the extension is turned off. */
  | { state: 'error'; paused: boolean };

export const PART_GONE_TEXT = 'This part isn’t there any more.';
export const PAGE_GONE_TEXT = 'This data page isn’t here any more.';
export const BAD_ARGS_TEXT = 'This card doesn’t point to a part of a data page.';
export const STALE_TEXT = 'These numbers may be out of date.';
export const NO_PICTURE_TEXT = 'The picture couldn’t be drawn.';
export const REFRESH_FAILED_TEXT = 'Couldn’t update just now. This is the last picture.';

const SENTENCE_MAX = 200;

/** What a failed picture read means. `not-found` is either the page or the part: the caller asks the page to tell. */
export const pictureFailure = (error: unknown): 'missing' | Extract<PartRead, { state: 'unavailable' | 'no-picture' | 'error' }> => {
  if (isServiceError(error, 'not-found')) return 'missing';
  if (isServiceError(error, 'conflict')) return { state: 'unavailable', text: sentenceOf(error.message, PAGE_GONE_TEXT) };
  if (isServiceError(error, 'invalid')) return { state: 'no-picture', text: sentenceOf(error.message, 'This part has no picture.') };
  return { state: 'error', paused: isServiceError(error, 'DISABLED') };
};

const sentenceOf = (text: string, fallback: string): string => {
  const clipped = clipText(typeof text === 'string' ? text : '', SENTENCE_MAX);
  return clipped === '' ? fallback : curlyApostrophes(clipped);
};

// ---------------------------------------------------------------- the picture

/** The most a part's picture may weigh, as the embeds' cap (AD-D18). */
export const PICTURE_SVG_MAX = 512 * 1024;

const SVG_START = /^\s*<svg[\s>]/;
const ACTIVE_ELEMENT = /<\s*(script|foreignObject|iframe|object|embed)\b/i;
/** One tag, with its quoted values kept whole so a `>` or an `=` inside a value does not end or start anything. */
const TAG = /<[^<>"']*(?:(?:"[^"]*"|'[^']*')[^<>"']*)*>/g;
/** An event-handler attribute: `on...=` right after whitespace, a slash or the quote that closed the last value. */
const HANDLER = /[\s/"']on[a-z]+\s*=/i;

/**
 * Whether the picture holds anything active: a script-bearing element, or an event-handler attribute inside a tag.
 * Only tags are looked at for handlers, so a part titled "Users online = 42" is text, not a handler. A raw `<` that
 * is not part of a complete tag is not valid SVG text either (it would be `&lt;`), so it is refused as well.
 */
const hasActiveContent = (svg: string): boolean => {
  if (ACTIVE_ELEMENT.test(svg)) return true;
  let handler = false;
  const rest = svg.replace(TAG, (tag) => {
    if (HANDLER.test(tag.replace(/"[^"]*"|'[^']*'/g, '""'))) handler = true;
    return '';
  });
  return handler || rest.includes('<');
};

/**
 * The `data:` URL of a part's picture, or null. Only a plain SVG document within `PICTURE_SVG_MAX` reaches an
 * `<img src>`; an image never runs script, and a document that carries any is refused as well.
 */
export const pictureSrc = (svg: unknown): string | null => {
  if (typeof svg !== 'string' || svg.length === 0 || svg.length > PICTURE_SVG_MAX || !SVG_START.test(svg) || hasActiveContent(svg)) return null;
  const bytes = new TextEncoder().encode(svg);
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return `data:image/svg+xml;base64,${btoa(binary)}`;
};

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (text: string): string => text.replace(/&(amp|lt|gt|quot|apos);/g, (_, name: string) => ENTITIES[name] ?? '');

const textOf = (svg: string, tag: 'title' | 'desc'): string => {
  const found = new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(svg.slice(0, 6000));
  return found?.[1] === undefined ? '' : unescapeXml(found[1]);
};

/** The picture's accessible name: the part's title and what the picture says about it (a chart's summary, a number's value). */
export const pictureAlt = (svg: string, title: string): string => {
  const label = clipText(textOf(svg, 'title'), SENTENCE_MAX) || clipText(title, SENTENCE_MAX);
  const description = clipText(textOf(svg, 'desc'), SENTENCE_MAX * 2);
  if (description === '' || description.startsWith(label)) return description || label;
  return label === '' ? description : `${label}. ${description}`;
};

// ---------------------------------------------------------------- the size

export const PICTURE_WIDTH_MIN = 240;
export const PICTURE_WIDTH_MAX = 520;
export const PICTURE_HEIGHT_MAX = 200;
const WIDTH_STEP = 40;
const HEIGHT_STEP = 20;

export type PictureSize = { width: number; height: number };

/** The picture to ask for in a box `inner` px wide: steps of 40 px (so a resize asks again rarely), at most 520 by 200 (so it never outgrows the chat). */
export const pictureSizeFor = (inner: number): PictureSize => {
  const wanted = Number.isFinite(inner) ? inner : PICTURE_WIDTH_MIN;
  const width = Math.min(PICTURE_WIDTH_MAX, Math.max(PICTURE_WIDTH_MIN, Math.round(wanted / WIDTH_STEP) * WIDTH_STEP));
  return { width, height: Math.min(PICTURE_HEIGHT_MAX, Math.round(width / 2 / HEIGHT_STEP) * HEIGHT_STEP) };
};

// ---------------------------------------------------------------- when

export type TimeOptions = { locale: string; timeZone: string };

/** `As of <date, time>` as the data page's own header writes it (src/shared/data/view-plan.ts `asOfText`): 19 Dec 2026, 09:40. */
export const asOfLine = (iso: string | null, options: TimeOptions): string | null => {
  const at = iso === null ? Number.NaN : Date.parse(iso);
  if (!Number.isFinite(at)) return null;
  const parts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  const make = (locale: string, timeZone: string): Intl.DateTimeFormat => new Intl.DateTimeFormat(locale, { ...parts, timeZone });
  let format: Intl.DateTimeFormat;
  try {
    format = make(options.locale || 'en-US', options.timeZone || 'UTC');
  } catch {
    format = make('en-GB', 'UTC');
  }
  return `As of ${format.format(at).replace(/[  ]/gu, ' ')}`;
};

// ---------------------------------------------------------------- the card

const PART_NOTES: Partial<Record<PartResult['state'], string>> = {
  empty: 'This part has nothing to show yet.',
  'no-rows': 'There are no rows to show.',
  'too-many': 'This part is too big to show here. Open the data page to see it.',
};

/** The one sentence under the picture when the part is not simply fine; null when it is. */
export const partNote = (read: Extract<PartRead, { state: 'ready' }>): string | null => {
  const { state } = read.picture;
  if (state === 'ok') return read.stale === true ? STALE_TEXT : null;
  const fixed = PART_NOTES[state];
  if (fixed !== undefined) return fixed;
  return read.message !== null && read.message !== '' ? sentenceOf(read.message, 'This part couldn’t be worked out.') : 'This part couldn’t be worked out. Try again in a moment.';
};

export type CardIcon = 'chart' | 'alert' | 'folder';

export type DataCardView =
  | { kind: 'ready'; title: string; alt: string; src: string | null; ratio: PictureSize; asOf: string | null; note: string | null }
  /** One sentence. `action` is the only button there may be: Open is in `ready` and `quiet`; none at all when the part or page is gone. */
  | { kind: 'notice'; icon: CardIcon; text: string; detail?: string; action: 'retry' | 'open' | null; title?: string };

const down = (paused: boolean, phone: boolean): DataCardView =>
  paused
    ? { kind: 'notice', icon: 'alert', text: 'Design Chamber is paused.', detail: 'Turn it back on in Settings → Extensions, then try again.', action: 'retry' }
    : phone
      ? { kind: 'notice', icon: 'alert', text: 'Design Chamber isn’t responding on your computer. Try again in a moment.', action: 'retry' }
      : { kind: 'notice', icon: 'alert', text: 'Design Chamber isn’t responding.', detail: 'It may still be starting.', action: 'retry' };

/** What a read shows. `size` is what the picture was asked at, so its box keeps that shape before and after it arrives. */
export const dataCardView = (read: PartRead, size: PictureSize, time: TimeOptions, phone: boolean): DataCardView => {
  switch (read.state) {
    case 'ready': {
      const title = clipText(read.picture.title, SENTENCE_MAX);
      const src = pictureSrc(read.picture.svg);
      return {
        kind: 'ready',
        title: title === '' ? 'Data part' : title,
        alt: pictureAlt(typeof read.picture.svg === 'string' ? read.picture.svg : '', title),
        src,
        ratio: size,
        asOf: asOfLine(read.picture.asOf, time),
        note: src === null ? NO_PICTURE_TEXT : partNote(read),
      };
    }
    case 'part-gone':
      return { kind: 'notice', icon: 'chart', text: PART_GONE_TEXT, action: null };
    case 'page-gone':
      return { kind: 'notice', icon: 'folder', text: PAGE_GONE_TEXT, detail: 'It may have been renamed or moved to the trash.', action: null };
    case 'unavailable':
      return { kind: 'notice', icon: 'folder', text: read.text, action: null };
    case 'no-picture':
      return { kind: 'notice', icon: 'chart', text: read.text, action: 'open' };
    case 'error':
      return down(read.paused, phone);
  }
};

// ---------------------------------------------------------------- following the page

/** What on the change feed can change a part's picture: the page's own data, files, title or folder. */
const FOLLOWED: ReadonlySet<ChangeKind> = new Set<ChangeKind>(['data', 'files', 'design', 'added', 'removed']);

/**
 * Whether a batch from the change feed means the card should read again: the service started over (`reset`), the whole
 * folder changed (`root`), or the page itself did. Other pages, thumbnails, checks and comments never do.
 */
export const dataChangeTouches = (batch: { reset: boolean; events: readonly { slug: string | null; kind: ChangeKind }[] }, slug: string): boolean =>
  batch.reset || batch.events.some((event) => event.kind === 'root' || (event.slug === slug && FOLLOWED.has(event.kind)));
