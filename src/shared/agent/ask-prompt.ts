// The ask bar's message: the user's own words, optionally about one element they selected on the
// wall. The host caps prompt text at 16 000 chars (F13), and the user's words are never cut: if
// the whole message is over, the element detail goes first (drop `html`, shorten the element
// `text`, drop the element block), and only then is the user told to shorten their message.
//
// The element comes from an agent-written page, so it is data: selector and html in code spans,
// text as one escaped line inside quotes (same stance as the revision prompt).

import { HOST_TEXT_MAX } from '../limits.ts';
import type { CommentAnchor, DesignKind, Screen, Viewport } from '../types.ts';
import { clip, codeSpan, oneLine, rulesPathOf } from './context.ts';
import { locationLabel } from './revision-prompt.ts';
import { drawingWord } from '../drawings.ts';

/** One picked drawing, as the message names it: `wall` is the wall's name. */
export type AskDrawing = { id: string; type: string; wall: string; words: readonly string[] };

export type AskPromptInput = {
  title: string;
  kind: DesignKind;
  /** Absolute design folder. */
  folder: string;
  screens: readonly Screen[];
  viewports: readonly Viewport[];
  /** What the user typed, already trimmed; kept verbatim. */
  text: string;
  /** The element the user attached, or null. */
  element: { screen: string | null; viewport: string; anchor: CommentAnchor } | null;
  /** The drawings the user picked on the wall (drawings.json). Their words are untrusted text. */
  drawings?: readonly AskDrawing[];
  /** Default `HOST_TEXT_MAX`. */
  maxChars?: number;
};

/** Even without the element the message does not fit; `over` is how many characters to remove. */
export class AskTooLongError extends Error {
  readonly over: number;
  constructor(over: number) {
    super(`The message is ${over} characters over the host limit.`);
    this.name = 'AskTooLongError';
    this.over = over;
  }
}

/** Element `text` is cut to this many characters at the last detail step. */
const SHORT_TEXT_MAX = 40;
const TITLE_MAX = 120;

type Detail = 'full' | 'no-html' | 'short';

/** Drawings named one by one before a count of the rest, and the words shown of each. */
const DRAWINGS_NAMED_MAX = 10;
const DRAWING_WORDS_NAMED_MAX = 3;

/** The picked drawings; without `quoted`, their ids only (the last thing to go before the message is refused). */
const drawingLines = (input: AskPromptInput, quoted: boolean): string[] => {
  const drawings = input.drawings ?? [];
  if (drawings.length === 0) return [];
  const lines = ['About drawings the user picked, in drawings.json, not part of the design; build from them only when asked. Quoted words are their drawing text.'];
  for (const one of drawings.slice(0, DRAWINGS_NAMED_MAX)) {
    const words = !quoted ? [] : one.words.slice(0, DRAWING_WORDS_NAMED_MAX).map((word) => JSON.stringify(drawingWord(word)));
    lines.push(`   ${one.type} ${one.id} on wall ${JSON.stringify(drawingWord(one.wall))}${words.length === 0 ? '' : `: ${words.join(', ')}`}`);
  }
  if (drawings.length > DRAWINGS_NAMED_MAX) lines.push(`   and ${drawings.length - DRAWINGS_NAMED_MAX} more`);
  return lines;
};

const FOOTER = 'Change only what this asks; keep everything else. Update design.json "updated".';

const header = (input: AskPromptInput): string =>
  `[Design Chamber] Request about the ${input.kind} "${clip(oneLine(input.title), TITLE_MAX)}". Folder: ${input.folder}. Rules: ${rulesPathOf(input.folder)}`;

const elementLines = (input: AskPromptInput, detail: Detail): string[] => {
  const { element } = input;
  if (element === null) return [];
  const { anchor } = element;
  const text = oneLine(detail === 'short' ? clip(anchor.text, SHORT_TEXT_MAX) : anchor.text);
  const parts = [
    ...(text === '' ? [] : [`text: ${JSON.stringify(text)}`]),
    ...(detail === 'full' && anchor.html !== '' ? [`html: ${codeSpan(anchor.html)}`] : []),
  ];
  return [
    `About this element: ${locationLabel(input, element)}`,
    `   element: ${codeSpan(anchor.selector)}`,
    ...(parts.length > 0 ? [`   ${parts.join('  ')}`] : []),
  ];
};

const render = (input: AskPromptInput, detail: Detail | null, quoted = true): string =>
  [header(input), ...(detail === null ? [] : elementLines(input, detail)), ...drawingLines(input, quoted), input.text, FOOTER].join('\n');

/** The message for the chat, or `AskTooLongError` when the user's words alone do not fit. */
export const buildAskPrompt = (input: AskPromptInput): { text: string } => {
  const max = input.maxChars ?? HOST_TEXT_MAX;
  const steps: (Detail | null)[] = input.element === null ? [null] : ['full', 'no-html', 'short', null];
  for (const detail of steps) {
    const text = render(input, detail);
    if (text.length <= max) return { text };
  }
  const bare = render(input, null, false);
  if (bare.length <= max) return { text: bare };
  throw new AskTooLongError(bare.length - max);
};
