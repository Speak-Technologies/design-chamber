// What the "kept yours" list says (documentation/specs/phase-5-watch.md, part 5): the button under the watch bar and
// the lines of its drawer, from one `KeptResponse`. Pure: no DOM, no clock.

import type { KeptResponse } from '../../shared/api.ts';
import { stripDisplayControls } from '../../shared/display-text.ts';
import type { KeptEntry } from '../../shared/types.ts';
import { plural } from './format.ts';

export const KEPT_STOPPED_TEXT = 'The agent keeps saving over your changes, so Design Chamber stopped putting them back for now. Your earlier versions are in Versions.';
export const KEPT_DROPPED_TEXT = 'Some earlier changes are no longer protected.';
/** The service keeps no Undo for "Use the agent’s", so the list says so before it is pressed. */
export const KEPT_NO_UNDO_TEXT = "Use the agent’s replaces your change. Undo won’t bring it back, but earlier copies are in Versions.";
export const KEPT_SWAPPED_TEXT = "Now using the agent’s. Undo won’t bring yours back; look in Versions.";

export type KeptLine = {
  id: string;
  state: KeptEntry['state'];
  text: string;
  /** Said under a kept line that can’t be swapped back. */
  note: string | null;
  canUseAgents: boolean;
};

export type KeptView = {
  /** The button under the bar; null while there is nothing to say. */
  button: string | null;
  /** `warning` when something of the user's is lost or no longer protected. */
  tone: 'info' | 'warning';
  /** The turn's messages, then what "Use the agent’s" does. */
  notes: readonly string[];
  lines: readonly KeptLine[];
  more: string | null;
};

const clean = (value: string): string => stripDisplayControls(value.replace(/\s+/g, ' ')).trim();

/** "your change to “Buy milk” on Plan", with whichever of the two is known. */
const subject = (what: KeptEntry['what']): string => {
  const words = clean(what.words);
  const where = clean(what.where);
  const to = words === '' ? '' : ` to “${words}”`;
  const on = where === '' || where === words ? '' : ` on ${where}`;
  return `your change${to}${on}`;
};

/** "You removed “Buy milk” on Plan, so it stays removed." */
const removal = (what: KeptEntry['what'], lost: boolean): string => {
  const words = clean(what.words);
  const where = clean(what.where);
  const on = where === '' || where === words ? '' : ` on ${where}`;
  return `You removed ${words === '' ? 'something' : `“${words}”`}${on}, ${lost ? 'but it couldn’t stay removed' : 'so it stays removed'}.`;
};

const lineOf = (entry: KeptEntry): KeptLine => {
  const said = subject(entry.what);
  const lost = entry.state === 'lost';
  return {
    id: entry.id,
    state: entry.state,
    text: entry.what.removed === true ? removal(entry.what, lost) : lost ? `Y${said.slice(1)} couldn’t be kept: that part was rewritten or removed.` : `Kept ${said}.`,
    note: !lost && !entry.canUseAgents ? "The agent’s version can’t be swapped in from here." : null,
    canUseAgents: !lost && entry.canUseAgents,
  };
};

const buttonOf = ({ entries, more, stopped, dropped }: KeptResponse): string | null => {
  // The service counts the ones it left out without saying which kind they were.
  if (more > 0) return `${entries.length + more} of your changes to check`;
  const kept = entries.filter((entry) => entry.state === 'kept').length;
  const lost = entries.length - kept;
  if (kept > 0) return `Kept ${kept} of your changes${lost > 0 ? `, couldn’t keep ${lost}` : ''}`;
  if (lost > 0) return `Couldn’t keep ${lost} of your changes`;
  return stopped || dropped ? "Some of your changes aren’t protected" : null;
};

export const keptView = (response: KeptResponse): KeptView => {
  const lines = response.entries.map(lineOf);
  const notes = [
    ...(response.stopped ? [KEPT_STOPPED_TEXT] : []),
    ...(response.dropped ? [KEPT_DROPPED_TEXT] : []),
    ...(lines.some((line) => line.canUseAgents) ? [KEPT_NO_UNDO_TEXT] : []),
  ];
  return {
    button: buttonOf(response),
    tone: response.stopped || response.dropped || lines.some((line) => line.state === 'lost') ? 'warning' : 'info',
    notes,
    lines,
    more: response.more > 0 ? `${plural(response.more, 'more change')} ${response.more === 1 ? "isn’t" : "aren’t"} shown here.` : null,
  };
};
