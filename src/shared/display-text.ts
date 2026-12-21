// Untrusted text that is about to be shown: file names, tool targets, design titles. All of it can
// come from an agent, so none of it may carry a character that breaks the line or reorders what the
// user reads. Pure, and safe in the guest, the service and the CLI.

/**
 * C0, DEL and C1; the line and paragraph separators; and every bidi control (the marks, embeddings,
 * overrides and isolates). Written as escapes on purpose: a raw one here would be invisible in review.
 */
const DISPLAY_CONTROLS = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

/**
 * `text` without those characters. Nothing else changes, and nothing is trimmed or cut. Tabs and
 * newlines are C0, so they are removed, not turned into spaces: flatten multi-line text first.
 */
export const stripDisplayControls = (text: string): string => text.replace(DISPLAY_CONTROLS, '');

/**
 * Characters that draw as nothing, which `stripDisplayControls` leaves in because the screen has a use for some of
 * them (a joiner in a family emoji or a Persian word, the tags that spell a flag): the soft hyphen, the grapheme
 * joiner, the Hangul fillers, the Mongolian vowel separator, the zero-width space and joiners, the word joiner and
 * invisible operators (U+2060 to U+2064), the deprecated format characters (U+206A to U+206F), both blocks of
 * variation selectors, the BOM, the interlinear annotation marks and the whole tag block (U+E0000 to U+E007F).
 * Written as escapes on purpose. And every other code point Unicode marks as default-ignorable (drawn as nothing by
 * design, assigned or not: the rest of plane 14, the Mongolian selectors, the musical format marks), by property, so
 * the list above cannot fall behind it.
 */
const INVISIBLE_SOURCE = '[\\u00ad\\u034f\\u115f\\u1160\\u180e\\u200b-\\u200d\\u2060-\\u2064\\u206a-\\u206f\\u3164\\ufe00-\\ufe0f\\ufeff\\uffa0\\ufff9-\\ufffb\\u{e0000}-\\u{e007f}\\u{e0100}-\\u{e01ef}\\p{Default_Ignorable_Code_Point}]';
const INVISIBLE = new RegExp(INVISIBLE_SOURCE, 'gu');
/** One character `stripInvisible` removes (a display control included). Not global: safe to `test` again and again. */
export const INVISIBLE_PATTERN = new RegExp(`${INVISIBLE_SOURCE}|${DISPLAY_CONTROLS.source}`, 'u');

/**
 * `text` without display controls and without any character nobody can see. For board text an agent reads (a chat
 * message, a check finding, `dc` output): a sentence written in tag characters or hidden behind variation selectors
 * shows as nothing on the board, so the user who reads the same board would never know the agent was told it. Not for
 * text on screen: there a joined emoji would fall apart, and `stripDisplayControls` is the cleaner.
 */
export const stripInvisible = (text: string): string => text.replace(DISPLAY_CONTROLS, '').replace(INVISIBLE, '');
