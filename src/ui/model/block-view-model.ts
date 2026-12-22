// Chat blocks as data (documentation/specs/phase-1-5-sdk-2-7.md §U7, §U8): what a card says, what a
// preview shows, which tile an answer marks. Pure: no DOM, no host or service calls. The check line
// is the viewer's own badge (`badgeOf`), so a design reads the same in the chat and in the rail.

import type { ChecksSummary, DesignDetailResponse, KnownArtifactSummary, OpenIntent, ThumbnailResponse, UnknownArtifactSummary } from '../../shared/api.ts';
import { artifactTypeOf } from '../../shared/artifact-types.ts';
import { BLOCK_SCREEN_TITLE_MAX, BLOCK_SCREENS_SHOWN, BLOCK_TITLE_MAX, THUMB_DATA_TEXT_MAX, THUMB_RETRY_DELAYS_MS } from '../../shared/limits.ts';
import type { SystemDetail } from '../../shared/types.ts';
import { GUEST_BLOCK_ANSWER_MAX } from '@openchamber/sdk';
import { isServiceError } from '../../guest/service-client.ts';
import { clipText, OPTION_LETTERS, type DirectionOption } from './block-args.ts';
import { badgeOf, type BadgeView } from './checks-model.ts';
import { openHelp, type Device } from './device-model.ts';
import { curlyApostrophes, plural } from './format.ts';
import { unknownSentence, unknownTypeName } from './list-model.ts';

// ---------------------------------------------------------------- answers

/** What a tile hands the agent: `B: Editorial (pricing-b)`. */
export const answerText = (option: DirectionOption): string => clipText(`${option.letter}: ${option.label} (${option.slug})`, GUEST_BLOCK_ANSWER_MAX);

const ANSWER_PREFIX = /^([A-D]): /;

/**
 * Which tile an answer (replayed by the host after a reload) marks: the index of the option whose
 * letter starts it with our own `<letter>: ` prefix, or `note` for anything else (the user typed a
 * note, or a letter past the last option). Only the prefix is compared: a clipped label or text the
 * host kept around the answer still marks the tile. `null` = not answered yet.
 */
export const answeredOption = (answered: string | null, count: number): number | 'note' | null => {
  if (answered === null) return null;
  const letter = ANSWER_PREFIX.exec(answered)?.[1];
  const index = letter === undefined ? -1 : OPTION_LETTERS.indexOf(letter as (typeof OPTION_LETTERS)[number]);
  return index >= 0 && index < count ? index : 'note';
};

// ---------------------------------------------------------------- previews

const BASE64 = /^[A-Za-z0-9+/=]+$/;

/**
 * The `data:` URL for a ready thumbnail, or null. Only base64 text within `THUMB_DATA_TEXT_MAX`
 * reaches an `<img src>`: anything else from the service (or a fake) is never put in a URL.
 */
export const thumbSrc = (answer: ThumbnailResponse): string | null => {
  if (answer.state !== 'ready') return null;
  const png: unknown = answer.png;
  if (typeof png !== 'string' || png.length === 0 || png.length > THUMB_DATA_TEXT_MAX || !BASE64.test(png)) return null;
  return `data:image/png;base64,${png}`;
};

export type PreviewNoteReason = 'not-ready' | 'no-chrome' | 'failed' | 'missing' | 'error';

export type PreviewView =
  | { state: 'image'; src: string }
  /** Still being made: ask again in `retryInMs`. */
  | { state: 'waiting'; retryInMs: number }
  | { state: 'note'; reason: PreviewNoteReason; text: string };

const NOTES: Record<PreviewNoteReason, string> = {
  'not-ready': 'Preview not ready yet',
  'no-chrome': 'No preview without Chrome',
  failed: 'The preview couldn’t be made',
  missing: 'Not found',
  error: 'The preview didn’t load',
};

const note = (reason: PreviewNoteReason): PreviewView => ({ state: 'note', reason, text: NOTES[reason] });

/**
 * What a preview shows after `attempt` reads (1 after the first). A pending thumbnail is asked for
 * again at each `THUMB_RETRY_DELAYS_MS` step, then the preview says it is not ready.
 */
export const previewOf = (result: { answer: ThumbnailResponse } | { error: unknown }, attempt: number): PreviewView => {
  if ('error' in result) return note(isServiceError(result.error, 'not-found') ? 'missing' : 'error');
  const { answer } = result;
  switch (answer.state) {
    case 'ready': {
      const src = thumbSrc(answer);
      return src === null ? note('failed') : { state: 'image', src };
    }
    case 'pending': {
      const delay = THUMB_RETRY_DELAYS_MS[attempt - 1];
      return delay === undefined ? note('not-ready') : { state: 'waiting', retryInMs: delay };
    }
    case 'unavailable':
      return note('no-chrome');
    case 'failed':
      return note('failed');
  }
};

// ---------------------------------------------------------------- the card

export type CardView = {
  title: string;
  /** The name in full, for the tooltip of a clipped title. */
  fullTitle: string;
  /** The type's mark (`src/ui/components/icons.ts` `markIcon`), for a preview with no picture. */
  mark: string;
  kindLabel: string;
  /** `Screens: Welcome, Plans, Checkout` (canvas), `Viewports: Laptop, Phone` (page), `2 board pages, 31 items`. */
  detailLine: string;
  /** The viewer's Checks badge; null when the checks could not be read (hidden, not guessed). */
  badge: BadgeView | null;
  /** The buttons the card offers, in order: only what the rail can carry out for this type. */
  intents: readonly OpenIntent[];
};

const listLine = (lead: string, names: readonly string[]): string => {
  const shown = names.slice(0, BLOCK_SCREENS_SHOWN).map((name) => clipText(name, BLOCK_SCREEN_TITLE_MAX));
  const more = names.length - shown.length;
  return `${lead}: ${[...shown, ...(more > 0 ? [`+${more} more`] : [])].join(', ')}`;
};

export const cardView = (detail: DesignDetailResponse, checks: ChecksSummary | null): CardView => {
  const { design } = detail;
  const canvas = design.kind === 'canvas';
  const detailLine = canvas
    ? design.screens.length === 0
      ? 'No screens yet'
      : listLine('Screens', design.screens.map((screen) => screen.title))
    : listLine('Viewports', design.viewports.map((viewport) => viewport.label));
  return {
    title: cardTitle(design.title, detail.slug),
    fullTitle: design.title,
    mark: design.kind,
    kindLabel: canvas ? 'Canvas' : 'Page',
    detailLine,
    badge: checks === null ? null : badgeOf(checks, null, false),
    intents: ['view', 'comment', 'present'],
  };
};

/** The name on the card, or the folder's when the title is empty. */
const cardTitle = (title: string, slug: string): string => {
  const clipped = clipText(title, BLOCK_TITLE_MAX);
  return clipped === '' ? slug : clipped;
};

/** A whiteboard or a data page, from its library entry. Its comments start from a place on it, so the card has no Comment. */
export const itemCardView = (item: KnownArtifactSummary, checks: ChecksSummary | null): CardView => {
  const spec = artifactTypeOf(item.type);
  const warning = item.facts.warnings[0]?.message;
  const counts = item.facts.counts.map((count) => `${count.n} ${count.label}`).join(', ');
  return {
    title: cardTitle(item.title, item.slug),
    fullTitle: item.title,
    mark: spec?.mark ?? 'unknown',
    kindLabel: spec?.name.one ?? 'Item',
    detailLine: item.pending ? 'Nothing on it yet' : warning !== undefined ? curlyApostrophes(warning) : counts,
    badge: checks === null || item.pending ? null : badgeOf(checks, null, false),
    intents: spec?.capabilities.present === true ? ['view', 'present'] : ['view'],
  };
};

/** A design system: the rail opens its page. */
export const systemCardView = (system: Pick<SystemDetail, 'id' | 'name' | 'status' | 'revision' | 'components'>): CardView => ({
  title: cardTitle(system.name, system.id),
  fullTitle: system.name,
  mark: 'system',
  kindLabel: 'Design system',
  detailLine: [system.status === 'ready' ? 'Ready' : 'Draft', `revision ${system.revision}`, ...(system.components.length > 0 ? [plural(system.components.length, 'component')] : [])].join(' · '),
  badge: null,
  intents: ['view'],
});

/** An item this build can't open: its name and the library card's own sentence, and nothing to press. */
export const unknownCardView = (item: UnknownArtifactSummary): CardView => ({
  title: cardTitle(item.title ?? '', item.slug),
  fullTitle: item.title ?? item.slug,
  mark: 'unknown',
  kindLabel: unknownTypeName(item),
  detailLine: unknownSentence(item.reason),
  badge: null,
  intents: [],
});

export type CardError = {
  /** `down`: no answer came · `paused`: the extension is off · `problem`: the service answered, and `message` is what it said. */
  reason: 'down' | 'paused' | 'problem';
  message: string;
};

/** What the card says when it can't show the item. On a phone the service runs on the computer, and the sentence says so. */
export const cardErrorView = (error: CardError, device: Device, panelOnPhone: boolean): { text: string; detail?: string } => {
  if (error.reason === 'paused') return { text: 'Design Chamber is paused.', detail: 'Turn it back on in Settings → Extensions, then try again.' };
  if (error.reason === 'problem') return { text: 'This card couldn’t load.', detail: error.message };
  return device.form === 'phone' ? { text: openHelp(device, panelOnPhone).serviceDown } : { text: 'Design Chamber isn’t responding.', detail: 'It may still be starting.' };
};

/** Comment opens the rail on the design, so a phone without the panel has nowhere to put it. */
export const commentOffered = (device: Device, panelOnPhone: boolean): boolean => device.form !== 'phone' || panelOnPhone;

// ---------------------------------------------------------------- the picker

export type PickerState = {
  phase: 'open' | 'sending' | 'answered';
  /** The marked tile once answered; null for a note. */
  picked: number | null;
  /** The tile whose answer is on its way. */
  sending: number | null;
};

export type TileView = { pressed: boolean; disabled: boolean; dimmed: boolean; busy: boolean };

export type PickerView = { caption: string; tiles: TileView[] };

export const pickerView = (state: PickerState, options: readonly DirectionOption[]): PickerView => {
  const answered = state.phase === 'answered';
  const tiles = options.map(
    (_, index): TileView => ({
      pressed: answered && state.picked === index,
      disabled: state.phase !== 'open',
      dimmed: answered && state.picked !== null && state.picked !== index,
      busy: state.phase === 'sending' && state.sending === index,
    }),
  );
  const pickedLetter = state.picked === null ? undefined : options[state.picked]?.letter;
  const caption =
    state.phase === 'open'
      ? 'Pick one, or answer with a note below.'
      : state.phase === 'sending'
        ? 'Sending your choice…'
        : pickedLetter === undefined
          ? 'You answered with a note.'
          : `You picked ${pickedLetter}.`;
  return { caption, tiles };
};
