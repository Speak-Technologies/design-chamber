// interactions.md for the handoff bundle (documentation/specs/phase-3-technical.md AD-13, amendment A6):
// a mechanical map read from the screens' HTML without a browser (every `a[href]` and
// `[data-dc-goto]`, with the element's own text), the design's tweak knobs, then the design agent's own
// `INTERACTIONS.md` under "Notes from the design agent". Pure: the caller reads the files.
//
// Everything here comes from agent-written files, so every string goes through `mdText` (one line, no
// controls, no home folder, no secret shape, Markdown escaped) and the lists are capped.

import { classifyGoto, classifyLink } from '../../guest/bridge/links.ts';
import { handoffText, mdText } from '../../shared/agent/handoff-prompt.ts';
import { decodeText, normalizeText, scanHtml, type ScanElement } from '../../shared/source-edit.ts';
import type { Tweak } from '../../shared/types.ts';

/** Links listed per screen, and in the whole file. */
export const INTERACTIONS_PER_SCREEN_MAX = 200;
export const INTERACTIONS_LINES_MAX = 2000;
/** The design agent's notes file: lines and characters kept. */
export const NOTES_LINES_MAX = 400;
export const NOTES_LINE_MAX = 500;
const LABEL_MAX = 80;

export type ScreenLink = { label: string; target: { kind: 'screen'; title: string } | { kind: 'web'; url: string } | { kind: 'missing'; file: string } };

export type InteractionsScreen = {
  title: string;
  /** Design-relative file (`screens/cart.html`, `index.html`). */
  file: string;
  html: string;
};

const ATTRIBUTE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

/** The attributes of a start tag the scan found, names lower-cased, first one of a name kept, values decoded. */
const attributesOf = (text: string, element: ScanElement): Map<string, string> => {
  const tag = text.slice(element.startTag[0], element.startTag[1]);
  const afterName = tag.replace(/^<[A-Za-z][^\s/>]*/, '');
  const out = new Map<string, string>();
  for (const match of afterName.matchAll(ATTRIBUTE)) {
    const name = (match[1] ?? '').toLowerCase();
    if (name === '' || out.has(name)) continue;
    const raw = match[2] ?? match[3] ?? match[4] ?? '';
    out.set(name, decodeText(raw, 0, raw.length)?.text ?? raw);
  }
  return out;
};

const labelOf = (text: string, element: ScanElement, attributes: Map<string, string>): string => {
  const own = decodeText(text, element.inner[0], element.inner[1]);
  const inner = own === null ? '' : normalizeText(own.text);
  const label = inner !== '' ? inner : (attributes.get('aria-label') ?? attributes.get('title') ?? attributes.get('alt') ?? '');
  return handoffText(label, LABEL_MAX);
};

/**
 * Every link and `data-dc-goto` of one screen's HTML, in document order: to another screen of the
 * handoff (by its title), to a web address, or to a file of this design that is not in the handoff.
 * Fragments, same-page links and blocked schemes (`javascript:`, `mailto:`) are not interactions here.
 */
export const screenLinks = (screen: InteractionsScreen, titleOfFile: (file: string) => string | null): ScreenLink[] => {
  const tree = scanHtml(screen.html);
  const out: ScreenLink[] = [];
  for (const element of tree.elements) {
    if (out.length >= INTERACTIONS_PER_SCREEN_MAX) break;
    if (element.inert || element.foreign) continue;
    const attributes = attributesOf(tree.text, element);
    const goto = attributes.get('data-dc-goto');
    const href = element.tag === 'a' ? attributes.get('href') : undefined;
    const action = goto !== undefined ? classifyGoto(goto.trim()) : href !== undefined ? classifyLink(href, screen.file) : null;
    if (action === null) continue;
    const label = labelOf(tree.text, element, attributes);
    if (action.kind === 'navigate') {
      const title = titleOfFile(action.href);
      out.push({ label, target: title === null ? { kind: 'missing', file: handoffText(action.href, 200) } : { kind: 'screen', title } });
    } else if (action.kind === 'external') {
      out.push({ label, target: { kind: 'web', url: handoffText(action.url, 300) } });
    }
  }
  return out;
};

const quoted = (label: string): string => (label === '' ? 'a link' : `"${mdText(label, LABEL_MAX).replace(/"/g, "'")}"`);

const linkLine = (screen: string, link: ScreenLink): string => {
  const on = `On ${mdText(screen, 120)}, ${quoted(link.label)}`;
  if (link.target.kind === 'screen') return `- ${on} goes to ${mdText(link.target.title, 120)}.`;
  if (link.target.kind === 'web') return `- ${on} opens ${mdText(link.target.url, 300)}.`;
  return `- ${on} goes to ${mdText(link.target.file, 200)}, which isn't in this handoff.`;
};

const tweakLine = (tweak: Tweak): string => {
  const what = tweak.kind === 'number'
    ? `from ${tweak.min}${handoffText(tweak.unit, 10)} to ${tweak.max}${handoffText(tweak.unit, 10)}`
    : `one of ${tweak.options.map((option) => mdText(option.label, 40)).join(', ')}`;
  return `- ${mdText(tweak.label, 80)} sets \`${handoffText(tweak.var, 80).replace(/`/g, "'")}\` (${what}).`;
};

export type InteractionsInput = {
  screens: readonly { title: string; links: readonly ScreenLink[] }[];
  tweaks: readonly Tweak[];
  /** The design's `INTERACTIONS.md` text, or null when it has none. */
  notes: string | null;
};

/** The whole file. Untrusted lines are cleaned one by one; the notes keep their line breaks, nothing else. */
export const interactionsMd = (input: InteractionsInput): string => {
  const lines: string[] = ['# Interactions', '', 'Read from the design files. The design agent may have added notes at the end.', ''];
  let listed = 0;
  for (const screen of input.screens) {
    if (screen.links.length === 0) continue;
    lines.push(`## ${mdText(screen.title, 120)}`, '');
    for (const link of screen.links) {
      if (listed >= INTERACTIONS_LINES_MAX) break;
      lines.push(linkLine(screen.title, link));
      listed += 1;
    }
    lines.push('');
  }
  if (listed === 0) lines.push('No links between screens were found.', '');
  if (input.tweaks.length > 0) {
    lines.push('## Tweaks', '', 'Knobs the designer could change while reviewing. Each one sets a token in tokens.css.', '');
    for (const tweak of input.tweaks) lines.push(tweakLine(tweak));
    lines.push('');
  }
  if (input.notes !== null && input.notes.trim() !== '') {
    lines.push('## Notes from the design agent', '');
    const noteLines = input.notes.split(/\r\n|\r|\n/).slice(0, NOTES_LINES_MAX);
    for (const line of noteLines) lines.push(line.trim() === '' ? '' : `> ${mdText(line, NOTES_LINE_MAX)}`);
    lines.push('');
  }
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
};
