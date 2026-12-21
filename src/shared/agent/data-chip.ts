// The `/data` chip text (documentation/specs/phase-4-data-technical.md §12.5, owner accepted `/data`): what a new data
// page attaches to the chat, so the agent reads the guide, asks a few short questions and builds the page.
//
// Pure: no filesystem, no Node imports. The title is the user's words (cut from the brief) and the folder is the one the
// service made; both are printed on one line and cleaned the way a board's chip cleans its title, so a title that
// carries a quote, a line break or an invisible control cannot change what the chip says. The text names no secret and
// no token: it tells the agent never to ask for one.
//
// The wording follows the source kinds this build ships (`DATA_SOURCE_KINDS_SHIPPED`), as `reference/data.md` does:
// until web addresses ship the source list reads "(a file you have, or rows I type)", and until sources through the
// agent ship the text has no query or approval clause. First person, because the chip is sent as the user's. Plain
// words, no em dashes.

import { stripInvisible } from '../display-text.ts';
import { BRIEF_MAX, CHIP_TEXT_HARD_MAX, TITLE_MAX } from '../limits.ts';
import type { SourceKind } from '../data/types.ts';
import { clip, joinFolder, oneLine } from './context.ts';

/** The data guide, as the chip names it (the skill's reference folder). */
export const DATA_COMMAND_DOC = 'reference/data.md';

export type DataChipInput = {
  /** The page's title, as the library shows it. */
  title: string;
  /** Absolute folder of the page, inside the designs folder. */
  folder: string;
  /** The folder name, the argument of `dc check`. */
  slug: string;
  /** The source kinds this build ships (`DATA_SOURCE_KINDS_SHIPPED`); the chip names only what it can run. */
  sources: readonly SourceKind[];
  /** The skill's absolute `reference/` folder when it is installed; named so an agent without the skill finds the guide. */
  referenceDir?: string | null;
  /** What the user typed after `/data` or in the New dialog; the user's words, clipped to `BRIEF_MAX`. */
  brief?: string;
};

const PATH_MAX = 260;

/** Text from the user or the disk as one line: no control, no invisible character, no double quote that could close the one around it. */
const safe = (text: string, max: number): string => clip(oneLine(stripInvisible(text.replace(/﻿/g, '').replace(/\s+/g, ' '))), max).replace(/"/g, "'");

const sourceWords = (sources: readonly SourceKind[]): string => {
  const web = sources.includes('web');
  const agent = sources.includes('agent');
  if (web && agent) return 'a file, a table or tool you can see, a public address';
  if (agent) return 'a file, a table or tool you can see, or rows I type';
  if (web) return 'a file you have, a public address, or rows I type';
  return 'a file you have, or rows I type';
};

/**
 * The chip of a new data page. With no brief the text is exactly the one the owner accepted; with one, the user's
 * words come first, as the other chips carry them.
 */
export const buildDataChipText = (input: DataChipInput): string => {
  const web = input.sources.includes('web');
  const agent = input.sources.includes('agent');
  const reference = input.referenceDir === undefined || input.referenceDir === null ? '' : ` (also at ${clip(oneLine(joinFolder(input.referenceDir, 'data.md')), PATH_MAX)})`;
  const slug = safe(input.slug, 80);
  const build = agent ? `Build it, run your read-only queries in this chat, write the rows to incoming/, run dc check ${slug} and look at the pictures` : `Build it, run dc check ${slug} and look at the pictures`;
  const approval = agent ? ', then tell me which queries need my approval in Design Chamber' : web ? ', then tell me which web addresses need my approval in Design Chamber' : '';
  const words = (input.brief ?? '').trim();
  const text = [
    ...(words === '' ? [] : ["Brief (the user's words):", clip(words, BRIEF_MAX)]),
    `Design Chamber data page "${safe(input.title, TITLE_MAX)}" in ${clip(oneLine(input.folder), PATH_MAX)}. Read ${DATA_COMMAND_DOC} in the design-chamber skill before writing${reference}. Ask me briefly, with defaults: what question the page answers, which source (${sourceWords(input.sources)}), the time range, and whether it should refresh. Never ask for a password or key. ${build}${approval}.`,
  ].join('\n');
  return clip(text, CHIP_TEXT_HARD_MAX);
};
