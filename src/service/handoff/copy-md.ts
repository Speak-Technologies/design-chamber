// copy.md for the handoff bundle (documentation/specs/phase-3-technical.md AD-13; requirement spec
// item 16): every visible string of each screen, in reading order (the DOM order the export probe
// answered, already checked by `sanitizeExportProbe`), once per screen. A string shown at every size the
// screen was rendered at is written plain; one shown only at some is marked `(Phone only)`. Pure.

import { handoffText } from '../../shared/agent/handoff-prompt.ts';

const STRING_MAX = 2000;
const TITLE_MAX = 120;

export type CopyScreen = {
  title: string;
  /** The sizes the screen was rendered at, in design order, each with the probe's strings. */
  sizes: readonly { label: string; copy: readonly string[] }[];
};

/** One screen's strings: the reading order of the first size that has each, and where it shows when not everywhere. */
export const mergeCopy = (sizes: CopyScreen['sizes']): { text: string; only: string[] | null }[] => {
  const order: string[] = [];
  const where = new Map<string, string[]>();
  for (const size of sizes) {
    for (const raw of size.copy) {
      const text = handoffText(raw, STRING_MAX);
      if (text === '') continue;
      const seen = where.get(text);
      if (seen === undefined) {
        order.push(text);
        where.set(text, [size.label]);
      } else if (!seen.includes(size.label)) seen.push(size.label);
    }
  }
  return order.map((text) => {
    const shown = where.get(text) ?? [];
    return { text, only: shown.length < sizes.length ? shown : null };
  });
};

/** A string as a Markdown list item: JSON-quoted, so it reads as data and never as Markdown. */
const item = (text: string, only: readonly string[] | null): string => `- ${JSON.stringify(text)}${only === null ? '' : ` (${only.map((label) => handoffText(label, 40)).join(', ')} only)`}`;

export const copyMd = (screens: readonly CopyScreen[]): string => {
  const lines: string[] = ['# Copy', '', 'Every visible string per screen, in reading order. Use this text exactly.', ''];
  for (const screen of screens) {
    lines.push(`## ${JSON.stringify(handoffText(screen.title, TITLE_MAX))}`, '');
    const merged = mergeCopy(screen.sizes);
    if (merged.length === 0) lines.push('No text was found on this screen.');
    for (const entry of merged) lines.push(item(entry.text, entry.only));
    lines.push('');
  }
  return `${lines.join('\n').trimEnd()}\n`;
};
