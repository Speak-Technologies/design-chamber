// "Ask about this" on the design system page (Phase 4 S3): a row, a tile, a group or a section puts one line in the ask
// bar, "About mark.svg in Acme: ", and the user finishes it and sends it to the system's chat like any other message. Pure:
// no DOM, no host. Names are agent written, so each goes through `shownText` (display controls out, one line, capped), and
// the line is never longer than a name and a system name allow.

import { stripInvisible } from '../../shared/display-text.ts';
import { shownText } from './system-files-model.ts';

// The line goes to the agent as the user's own words, so a character nobody can see (a tag or zero width character in a
// file name) is dropped as well, not only the display controls.
const plain = (raw: string, max: number): string => shownText(stripInvisible(raw), max);

export const ASK_ABOUT_LABEL = 'Ask about this';
/** The longest subject and system name the line carries: a long name is cut with an ellipsis, never sent whole. */
export const ASK_SUBJECT_MAX = 60;
export const ASK_SYSTEM_MAX = 40;

/** Asking is off while an old version is on show: the agent edits the current files. */
export const ASK_OFF_VIEWING = 'You’re viewing an old version. Go back to the current one to ask about it.';

/** The line the ask bar starts with. The trailing space is where the user goes on typing. */
export const askAboutText = (subject: string, systemName: string): string => {
  const name = plain(subject, ASK_SUBJECT_MAX);
  const system = plain(systemName, ASK_SYSTEM_MAX);
  return `About ${name === '' ? 'this' : name} in ${system === '' ? 'this design system' : system}: `;
};

/** The subject of an asset group, a component group or a section, said as a person would. */
export const groupSubject = (name: string): string => `the ${plain(name, ASK_SUBJECT_MAX - 10)} group`;
export const sectionSubject = (label: string): string => `the ${plain(label, ASK_SUBJECT_MAX - 12)} section`;

/**
 * What the box holds once the line is added. An empty box takes the line; a box that already holds this line keeps what the
 * user typed after it; anything else the user typed stays, and the new line goes under it, so nothing is lost.
 */
export const mergedAsk = (current: string, line: string): string => {
  if (current.trim() === '') return line;
  if (current.startsWith(line)) return current;
  return `${current.replace(/\s+$/, '')}\n${line}`;
};

/** Said when an eleventh entry is added: one message carries ten. */
export const ASK_CHIPS_FULL = 'One message can carry up to 10 entries. Send this one first, then ask about the rest.';

/** The last line of a message about several entries: the first goes in the route's entry, the rest are named here by key. */
export const moreEntriesLine = (keys: readonly string[]): string => `Also about these entries: ${keys.join(', ')}`;

/** Said when the agent changed the system and entries the user had attached are not in it any more. */
export const attachedGone = (count: number): string =>
  count === 1 ? 'An entry you attached is no longer in this design system, so it was taken off your message.' : `${count} entries you attached are no longer in this design system, so they were taken off your message.`;
