// What the notices band says and offers (WB AD-9, requirement spec "Keeping the user's edits and the agent's edits
// apart"): one `ChromeNotice` in, a `NoticeView` out (the sentence, its tone, its buttons and the clash rows).
// Pure. Every name, title, reason and item label in a notice is agent-written data: the view puts it in with
// `textContent` and never reads it as markup; here it is only trimmed and cut to a length.

import { stripDisplayControls } from '../../../shared/display-text.ts';
import { plural } from '../../model/format.ts';
import type { BoardLayout, ChromeActions, ChromeNotice, ClashEntry, ClashField, PageEntry, SaveState } from './port.ts';

/** How many notices show at once on the page; older ones wait behind them until the newer ones are dismissed. */
export const NOTICES_VISIBLE_MAX = 3;
/** On the rail and the phone the band keeps to about a third of the board: two notices. */
const NOTICES_COMPACT_MAX = 2;
/** The one notice that holds every waiting "removed while you were editing" notice once two or more wait. */
export const REMOVED_GROUP_ID = 'removed-editing-all';
/** The start of the typed words in a waiting notice. */
const WORDS_MAX = 32;
/** A page title or item label inside a sentence. */
const NAME_MAX = 40;
/** A reason from the service or the parser. */
const REASON_MAX = 160;

export type NoticeTone = 'info' | 'warning' | 'error';
export type NoticeActionId = 'show' | 'undo' | 'use-mine' | 'try-again' | 'ask-to-fix' | 'restore-last-good' | 'put-back' | 'discard-typed' | 'put-all-back' | 'discard-all' | 'redo-agent';

export type NoticeAction = { id: NoticeActionId; label: string; /** What a screen reader hears when the label alone is not enough. */ describe?: string };

/** One row of a notice's list: a clash with Use mine, or a waiting item with Put back and Discard (`extra`). */
export type ClashRow = { id: string; label: string; what: string; action: NoticeAction; extra?: NoticeAction };

export type NoticeView = {
  id: string;
  tone: NoticeTone;
  /** The first sentence (what happened). */
  text: string;
  /** A second line: what the clash list is about, or the undo sentence. */
  detail: string | null;
  actions: readonly NoticeAction[];
  clashes: readonly ClashRow[];
  /** A live-region sentence for a notice that appeared; same as `text` unless a longer one reads better. */
  announce: string;
};

/** Text cut to `max` characters with an ellipsis, control and bidi characters gone, on one line. */
export const shortText = (text: string, max = NAME_MAX): string => {
  const flat = stripDisplayControls(text.replace(/\s+/g, ' ')).trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

/** The parser's "board.json isn't valid JSON (line 20)." in a reason: the file is damaged, and where. */
const DAMAGED = /board\.json (?:isn['’]t|is not) valid JSON(?: \(line (\d+)\))?/i;
export const damagedFile = (reason: string): { line: string | null } | null => {
  const found = DAMAGED.exec(reason);
  return found === null ? null : { line: found[1] ?? null };
};

const reasonText = (reason: string): string => shortText(reason, REASON_MAX).replace(/[.\s]+$/, '');

const FIELD_WORDS: Readonly<Record<ClashField, string>> = Object.freeze({
  position: 'position',
  size: 'size',
  text: 'text',
  style: 'colour or style',
  removed: 'removed',
  kept: 'kept, because the agent changed it',
  'not-applied': 'your change didn’t fit, so it was left out',
});

/** "position and text", "position, size and text". */
export const clashWhat = (fields: readonly ClashField[]): string => {
  const words = fields.map((field) => FIELD_WORDS[field]);
  if (words.length === 0) return 'changed';
  if (words.length === 1) return words[0] ?? 'changed';
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1] ?? ''}`;
};

const clashRow = (clash: ClashEntry, tone: 'agent' | 'other'): ClashRow => {
  const label = shortText(clash.label, NAME_MAX) || 'Item';
  const removed = clash.fields.includes('removed');
  // A kept or left-out change says only that: it is about the whole item, not about some of its keys.
  const whole = clash.fields.find((field) => field === 'kept' || field === 'not-applied');
  return {
    id: clash.id,
    label,
    what: removed ? 'removed' : whole !== undefined ? FIELD_WORDS[whole] : clashWhat(clash.fields),
    action: { id: 'use-mine', label: 'Use mine', describe: `Use mine for ${label}${tone === 'agent' ? ', instead of the agent’s version' : ''}` },
  };
};

/**
 * The line about clashes under an agent notice's heading ("The agent changed 5 items on Ideas"), which already says what
 * changed: "You were editing 2 of them. Showing the agent’s version.", or "it" and "them" when it was every one.
 */
export const agentClashSentence = (clashes: number, changed: number): string => {
  const which = clashes >= changed ? (changed === 1 ? 'it' : 'them') : `${clashes} of them`;
  return `You were editing ${which}. Showing the agent’s version.`;
};

export const otherViewSentence = (count: number): string => `${plural(count, 'item')} also changed in your other Design Chamber view. Showing that version.`;

export const PRUNED_SENTENCE = 'Some earlier steps can’t be undone because the agent changed those items.';

/** Two or more waiting "removed while you were editing" notices, folded into one by `visibleNotices`. */
export type RemovedGroup = { kind: 'removed-editing-all'; id: string; entries: ReadonlyArray<{ id: string; label: string; words?: string }> };
/** A notice as the band draws it. */
export type BandNotice = ChromeNotice | RemovedGroup;

/** “Pricing tiers for the…”, or '' when nothing but spaces was typed. */
const quoted = (words: string | undefined): string => {
  const start = shortText(words ?? '', WORDS_MAX);
  return start === '' ? '' : `“${start}”`;
};

/** "sticky note “Pricing tiers”": which waiting item a button acts on. */
const waitingName = (label: string, words: string | undefined): string => [label, quoted(words)].filter(Boolean).join(' ');

const capitalised = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

// One wording for a waiting item, in a notice of its own and in a row of the folded one: Put back and Discard, each
// spoken with the item it is for (the visible word first, so voice control finds it).
const putBackName = (name: string): string => `Put back ${name.charAt(0).toLowerCase()}${name.slice(1)}`;
const discardName = (name: string): string => `Discard what you typed in ${name.charAt(0).toLowerCase()}${name.slice(1)}`;

/** What the notices call the thing on show: the whiteboard's words, or the design canvas's for its drawings. */
export type NoticeWords = {
  here: string;
  notWritten: string;
  kept: string;
  /** `where`: ` (line 4)` or nothing. */
  damagedLast: (where: string) => string;
  damaged: (where: string) => string;
  unreadLast: (reason: string) => string;
  unread: (reason: string) => string;
  readOnly: string;
  opensAgain: string;
  newer: string;
  /** What the agent changed when it changed no item. */
  settings: string;
};
export const BOARD_WORDS: NoticeWords = {
  here: 'this board',
  notWritten: 'the board could not be written',
  kept: 'Your changes are still on the board and will be tried again.',
  damagedLast: (where) => `The agent’s last change left the board file damaged${where}, so it can’t be read. Showing the last good version.`,
  damaged: (where) => `The board file is damaged${where}, so it can’t be read.`,
  unreadLast: (reason) => `The agent’s last change to the board can’t be read: ${reason}. Showing the last good version.`,
  unread: (reason) => `This board’s file can’t be read: ${reason}.`,
  readOnly: 'The board is read only until the file is fixed.',
  opensAgain: 'The board opens again once the file reads.',
  newer: 'This board was made by a newer Design Chamber. You can look at it here, but not change it.',
  settings: 'the board’s settings',
};
export const DRAWINGS_WORDS: NoticeWords = {
  here: 'this wall',
  notWritten: 'the drawings could not be written',
  kept: 'Your drawings are still here and will be tried again.',
  damagedLast: (where) => `The agent’s last change left the drawings file damaged${where}, so it can’t be read. Showing the last good drawings.`,
  damaged: (where) => `The drawings file is damaged${where}, so it can’t be read.`,
  unreadLast: (reason) => `The agent’s last change to the drawings can’t be read: ${reason}. Showing the last good drawings.`,
  unread: (reason) => `The drawings on this canvas can’t be read: ${reason}.`,
  readOnly: 'The drawings are read only until the file is fixed.',
  opensAgain: 'The drawings show again once the file reads.',
  newer: 'These drawings were made by a newer Design Chamber. You can look at them here, but not change them.',
  settings: 'the drawings’ settings',
};

/** `pages`: the board's pages now; an agent change on a page that is gone says the page was removed. */
export const noticeView = (notice: BandNotice, pages?: readonly PageEntry[], words: NoticeWords = BOARD_WORDS): NoticeView => {
  switch (notice.kind) {
    case 'agent-change': {
      if (pages !== undefined && !pages.some((page) => page.id === notice.pageId)) {
        // The page went with the change: nothing is left there to show, so there is no Show.
        const name = shortText(notice.pageTitle);
        const text = name === '' ? 'The agent removed a page' : `The agent removed the page ${name}`;
        const actions: NoticeAction[] = notice.undoable ? [{ id: 'undo', label: 'Undo', describe: 'Undo the agent’s changes' }] : [];
        return { id: notice.id, tone: 'info', text, detail: notice.prunedUndo ? PRUNED_SENTENCE : null, actions, clashes: [], announce: text };
      }
      const title = shortText(notice.pageTitle) || words.here;
      const added = Math.min(notice.added ?? 0, notice.count);
      const what = added === 0 ? `changed ${plural(notice.count, 'item')}` : added === notice.count ? `added ${plural(added, 'item')}` : `added ${plural(added, 'item')} and changed ${notice.count - added}`;
      // No item and no page: only the file's settings changed, and there is nothing to show.
      const onlySettings = notice.count === 0 && notice.clashes.length === 0;
      const text = onlySettings ? `The agent changed ${words.settings}` : `The agent ${what} on ${title}`;
      const actions: NoticeAction[] = onlySettings ? [] : [{ id: 'show', label: 'Show', describe: 'Show the items the agent changed' }];
      if (notice.undoable) actions.push({ id: 'undo', label: 'Undo', describe: 'Undo the agent’s changes' });
      const lines: string[] = [];
      if (notice.clashes.length > 0) lines.push(agentClashSentence(notice.clashes.length, notice.count));
      if (notice.prunedUndo) lines.push(PRUNED_SENTENCE);
      if (notice.clashes.length > 1) actions.push({ id: 'use-mine', label: 'Use mine for all', describe: 'Use your values for every item in the list' });
      return { id: notice.id, tone: notice.clashes.length > 0 ? 'warning' : 'info', text, detail: lines.length > 0 ? lines.join(' ') : null, actions, clashes: notice.clashes.map((c) => clashRow(c, 'agent')), announce: [text, ...lines].join('. ') };
    }
    case 'agent-undone': {
      // A sentence of what is now, and Redo, the opposite of the Undo that led here (never Undo on an undo).
      const what = notice.count === 0 ? words.settings : plural(notice.count, 'item');
      const [change, is] = notice.count === 0 ? ['change', 'is'] : ['changes', 'are'];
      const text = `The agent’s ${change} to ${what} ${is} undone.`;
      return { id: notice.id, tone: 'info', text, detail: null, actions: [{ id: 'redo-agent', label: 'Redo', describe: `Redo the agent’s ${change} to ${what}` }], clashes: [], announce: text };
    }
    case 'other-view': {
      const text = otherViewSentence(notice.clashes.length);
      return { id: notice.id, tone: 'warning', text, detail: null, actions: notice.clashes.length === 1 ? [{ id: 'use-mine', label: 'Use mine' }] : [{ id: 'use-mine', label: 'Use mine for all' }], clashes: notice.clashes.length > 1 ? notice.clashes.map((c) => clashRow(c, 'other')) : [], announce: text };
    }
    case 'save-failed': {
      const text = `Not saved: ${reasonText(notice.reason) || words.notWritten}.`;
      return { id: notice.id, tone: 'warning', text, detail: words.kept, actions: [{ id: 'try-again', label: 'Try again' }], clashes: [], announce: text };
    }
    case 'broken-file': {
      const damaged = damagedFile(notice.reason);
      if (damaged !== null) {
        // Said in plain words: no file name, no format. Ask the agent to fix sends the parser's exact words.
        const at = damaged.line ?? (notice.line === null ? null : String(notice.line));
        const where = at === null ? '' : ` (line ${at})`;
        const text = notice.hasLastGood ? words.damagedLast(where) : words.damaged(where);
        const actions: NoticeAction[] = [{ id: 'ask-to-fix', label: 'Ask the agent to fix' }];
        if (notice.hasLastGood && notice.canRestore) actions.push({ id: 'restore-last-good', label: 'Restore the last good version' });
        const detail = notice.hasLastGood ? `${words.readOnly} Ask the agent to fix it. Your unsaved changes are kept.` : `Ask the agent to fix it. ${words.opensAgain}`;
        return { id: notice.id, tone: 'error', text, detail, actions, clashes: [], announce: text };
      }
      const where = notice.line === null ? '' : `, line ${notice.line}`;
      const reason = reasonText(notice.reason) || 'the file breaks the rules';
      const text = notice.hasLastGood ? words.unreadLast(`${reason}${where}`) : words.unread(`${reason}${where}`);
      const actions: NoticeAction[] = [{ id: 'ask-to-fix', label: 'Ask the agent to fix' }];
      if (notice.hasLastGood && notice.canRestore) actions.push({ id: 'restore-last-good', label: 'Restore the last good version' });
      return { id: notice.id, tone: 'error', text, detail: notice.hasLastGood ? `${words.readOnly} Your unsaved changes are kept.` : null, actions, clashes: [], announce: text };
    }
    case 'removed-editing': {
      const label = shortText(notice.label, NAME_MAX) || 'item';
      const text = `The agent removed the ${label} you were editing.`;
      const typed = quoted(notice.words);
      const name = waitingName(label, notice.words);
      const actions: NoticeAction[] = [
        { id: 'put-back', label: 'Put back', describe: putBackName(name) },
        { id: 'discard-typed', label: 'Discard', describe: discardName(name) },
      ];
      return { id: notice.id, tone: 'warning', text, detail: typed === '' ? 'What you typed is kept.' : `What you typed is kept: ${typed}`, actions, clashes: [], announce: text };
    }
    case 'removed-editing-all': {
      const text = `The agent removed ${plural(notice.entries.length, 'item')} you were editing.`;
      const actions: NoticeAction[] = [
        { id: 'put-all-back', label: 'Put all back', describe: `Put all back: ${plural(notice.entries.length, 'item')} with what you typed` },
        { id: 'discard-all', label: 'Discard all', describe: `Discard all you typed in ${plural(notice.entries.length, 'item')}` },
      ];
      const rows: ClashRow[] = notice.entries.map((entry) => {
        const name = capitalised(waitingName(shortText(entry.label, NAME_MAX) || 'item', entry.words));
        return { id: entry.id, label: name, what: '', action: { id: 'put-back', label: 'Put back', describe: putBackName(name) }, extra: { id: 'discard-typed', label: 'Discard', describe: discardName(name) } };
      });
      return { id: notice.id, tone: 'warning', text, detail: 'What you typed in each is kept.', actions, clashes: rows, announce: text };
    }
    case 'newer-schema': {
      const text = words.newer;
      return { id: notice.id, tone: 'warning', text, detail: null, actions: [], clashes: [], announce: text };
    }
    case 'info':
      return { id: notice.id, tone: notice.tone, text: shortText(notice.text, REASON_MAX), detail: null, actions: [], clashes: [], announce: shortText(notice.text, REASON_MAX) };
  }
};

/**
 * What a notice button does: the chrome action its id stands for, with the notice's id (`itemId`: the row's item, for a
 * button in a notice's list). The table every button goes through, so a label never runs another action.
 */
export const runNoticeAction = (actions: ChromeActions, id: NoticeActionId, noticeId: string, itemId: string | null = null): void => {
  switch (id) {
    case 'show':
      return actions.showChange(noticeId);
    case 'undo':
      return actions.undoAgentChange(noticeId);
    case 'redo-agent':
      return actions.redoAgentChange(noticeId);
    case 'use-mine':
      return actions.useMine(noticeId, itemId);
    case 'try-again':
      return actions.retrySave();
    case 'ask-to-fix':
      return actions.askToFix(noticeId);
    case 'restore-last-good':
      return actions.restoreLastGood(noticeId);
    // A row of the folded notice acts on its own waiting item (`itemId`).
    case 'put-back':
      return actions.putBack(itemId ?? noticeId);
    case 'discard-typed':
      return actions.dismissNotice(itemId ?? noticeId);
    case 'put-all-back':
      return actions.putBackAll();
    case 'discard-all':
      return actions.discardAllTyped();
  }
};

/**
 * How many notices show at once. `coarse`: a touch screen. In the rail its 44 px buttons make each notice so tall that
 * two would cover half the board, so one shows and the rest wait behind it, counted, as on the page past three.
 */
export const noticesMax = (layout: BoardLayout, coarse = false): number => (layout === 'page' ? NOTICES_VISIBLE_MAX : layout === 'rail' && coarse ? 1 : NOTICES_COMPACT_MAX);

/** A notice that stays in view however many come after it: words that wait, a save that failed, a file that can't be read. */
const pinned = (notice: BandNotice): boolean =>
  notice.kind === 'removed-editing' || notice.kind === 'removed-editing-all' || notice.kind === 'broken-file' || notice.kind === 'save-failed';

/**
 * The notices in view, oldest first; the rest wait and `waiting` counts them. Two or more waiting "removed while you
 * were editing" notices fold into one (at the place of the newest), so they take one slot. The pinned ones stay in
 * view; the slots left go to the newest of the rest, so a new agent notice is always drawn (KI-99).
 */
export const visibleNotices = (notices: readonly ChromeNotice[], max = NOTICES_VISIBLE_MAX): { shown: readonly BandNotice[]; waiting: number } => {
  const removed = notices.filter((notice): notice is Extract<ChromeNotice, { kind: 'removed-editing' }> => notice.kind === 'removed-editing');
  let list: readonly BandNotice[] = notices;
  if (removed.length > 1) {
    const newest = removed[removed.length - 1];
    const group: RemovedGroup = { kind: 'removed-editing-all', id: REMOVED_GROUP_ID, entries: removed.map(({ id, label, words }) => ({ id, label, ...(words === undefined ? {} : { words }) })) };
    list = notices.flatMap((notice): BandNotice[] => (notice.kind !== 'removed-editing' ? [notice] : notice === newest ? [group] : []));
  }
  const keep = new Set(list.filter(pinned).slice(-max));
  for (let index = list.length - 1; index >= 0 && keep.size < max; index -= 1) {
    const notice = list[index];
    if (notice !== undefined) keep.add(notice);
  }
  const shown = list.filter((notice) => keep.has(notice));
  return { shown, waiting: list.length - shown.length };
};

/** The save state's words for the quiet status next to the controls (requirement spec "Top bar shows Saved or Saving…"). */
export const saveText = (save: SaveState): string => {
  switch (save.kind) {
    case 'saved':
      return 'Saved';
    case 'saving':
      return 'Saving…';
    case 'waiting':
      return 'Saving… waiting for the agent to finish';
    case 'failed':
      return 'Not saved';
  }
};

/** A notice that needs a decision should be read at once; the rest wait politely. */
export const isUrgent = (notice: ChromeNotice): boolean => notice.kind === 'broken-file' || notice.kind === 'save-failed';
