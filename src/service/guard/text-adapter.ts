// The guard's rules for a design's text files (documentation/specs/phase-5-watch.md, part 5, "Text adapter"): the page or a
// screen, the design's stylesheets and tokens.css. Pure: no disk, no clock.
//
// What is held is one value at a time: the text of an element, an attribute, one CSS declaration, with every text the user
// has seen there (`past`) and the one they left (`mine`). In the agent's file it is put back only where its place is
// certain (place-splice.ts) AND still holds one of the `past` texts: the agent saved from an older copy. Anything else
// there is the agent's own newer value: it stays, and the user's is `lost` (listed, and in Versions). So everything the
// guard writes over is a text the user had already replaced.

import { createHash } from 'node:crypto';

import { isDesignStylesheetRel } from '../../shared/css-edit.ts';
import { ENTRY_FILE } from '../../shared/design-json.ts';
import { EDIT_ID_PATTERN, SCREEN_ID_PATTERN, SOURCE_TEXT_MAX } from '../../shared/limits.ts';
import { decodeTextHead } from '../../shared/source-edit.ts';
import type { JsonValue, KeptEntry } from '../../shared/types.ts';
import { marksOf, nearOf, placeOf, standsAfter, stillTrue, twinNames, workOfPass, RUN, type Found, type Holding, type Level, type Mark, type Place, type Run, type Shape, type Work } from '../../shared/watch/place-splice.ts';
import type { KeptDraft } from './board-adapter.ts';
import { addFile, asJson, filesBlob, isObj, owed, ownedSha, readFiles, withFiles, type Owned, type OwnedAdapter, type OwnedApply } from './owned.ts';

const TOKENS_FILE = 'tokens.css';
/** Texts of a value, and marks of its place, that are kept: the first and the newest ones. The agent may have read any. */
const PAST_MAX = 8;
const MARKS_MAX = 6;
/** A value is widened to this many characters at most; past it the changed part alone is the value. */
const VALUE_MAX = 4_000;
/** The user's own words are looked for elsewhere in the file only when they are long enough to be theirs. */
const WORDS_MIN = 8;

export type TextWant = {
  past: string[];
  mine: string;
  /** What its place is found by, in the copies of the file it was seen in (place-splice.ts). */
  marks: Mark[];
  /** What it is written after: `>`, `href="`, `color:`. */
  near: string;
  stop: string;
  /** `mine` was in the user's file once, and not before the edit: found anywhere, it is the user's. */
  only: boolean;
  /** The user's copy of the file had its end (`</html>`, or every brace closed), so a copy without one is half a file. */
  closed: boolean;
  what: KeptEntry['what'];
  /** Where it stands in the file with this sha. */
  pos: { sha: string; start: number; end: number } | null;
};
/** One write: `runs` are the changed stretches in `after`, ascending, and the text each replaced. */
export type TextStep = { after: string; runs: readonly { start: number; end: number; was: string }[] };
/** `twins`, on the first edit: the selectors and the names of elements a copy of the file had more than once. */
export type TextEdit = Owned & { twins?: string[]; want: TextWant | null; save?: { steps: readonly TextStep[]; where: string } };

const screenOf = (rel: string): boolean => {
  const id = /^screens\/([^/]+)\.html$/.exec(rel)?.[1];
  return id !== undefined && SCREEN_ID_PATTERN.test(id);
};
export const textFileName = (rel: string): string | null => (rel === ENTRY_FILE || rel === TOKENS_FILE || screenOf(rel) || isDesignStylesheetRel(rel) ? rel : null);

/** A save as an edit to hold; `fold` gives each value its own. */
export const textEditOf = (id: string, at: number, steps: readonly TextStep[], where: string): TextEdit | null => (steps.length === 0 ? null : { id, at, want: null, save: { steps, where } });

const beforeOf = ({ after, runs }: TextStep): string => {
  let text = '';
  let at = 0;
  for (const run of runs) {
    text += after.slice(at, run.start) + run.was;
    at = run.end;
  }
  return text + after.slice(at);
};

// ---- one value ----

/** What ends a value at `at`: CSS, an attribute, or text between tags. */
const stopAt = (text: string, at: number, css: boolean): string => {
  if (css) return '{};';
  const open = text.lastIndexOf('<', at - 1);
  const close = text.lastIndexOf('>', at - 1);
  if (open <= close || at === 0) return text.lastIndexOf('<style', at) > text.lastIndexOf('</style', at) ? '{};<' : '<>';
  // Inside a tag: which quote is open?
  let quote = '';
  for (let n = open; n < at && at - open <= VALUE_MAX; n += 1) {
    const char = text.charAt(n);
    if (quote === '' ? char === '"' || char === "'" : char === quote) quote = quote === '' ? char : '';
  }
  if (quote === '') return '<>';
  return /\sstyle\s*=\s*$/i.test(text.slice(open, text.lastIndexOf(quote, at - 1))) ? `;${quote}<>` : `${quote}<>`;
};

type Range = { start: number; end: number };
type Change = { before: Range; after: Range; stop: string };

/** A change that covers several values, value by value, when they pair up. */
const partsOf = (was: string, now: string): { from: number; was: string; to: number; now: string }[] => {
  const cut = (text: string): string[] => text.match(/[^;{}<>"']+|[;{}<>"']/g) ?? [];
  const [a, b] = [cut(was), cut(now)];
  if (a.length !== b.length || !a.every((one, n) => one === b[n] || (/^[^;{}<>"']/.test(one) && /^[^;{}<>"']/.test(b[n] ?? '')))) return [{ from: 0, was, to: 0, now }];
  let [from, to] = [0, 0];
  return a.flatMap((one, n) => {
    const other = b[n] ?? '';
    const part = { from, was: one, to, now: other };
    from += one.length;
    to += other.length;
    return one === other ? [] : [part];
  });
};

/** The values one write changed, whole, in the file before and after it. Ascending, none touching. */
const changesOf = (before: string, step: TextStep, css: boolean): Change[] => {
  const { after } = step;
  const out: Change[] = [];
  let shift = 0;
  for (const run of step.runs) {
    const now = after.slice(run.start, run.end);
    for (const part of partsOf(run.was, now)) {
      const a: Range = { start: run.start + part.to, end: run.start + part.to + part.now.length };
      const b: Range = { start: run.start + shift + part.from, end: run.start + shift + part.from + part.was.length };
      const stop = stopAt(after, a.start, css);
      const crosses = (text: string): boolean => [...text].some((char) => stop.includes(char));
      if (!crosses(part.now) && !crosses(part.was)) {
        let left = 0;
        let right = 0;
        const more = (text: string, at: number): boolean => at >= 0 && at < text.length && !stop.includes(text.charAt(at));
        while (left < VALUE_MAX && more(after, a.start - left - 1) && after[a.start - left - 1] === before[b.start - left - 1]) left += 1;
        while (right < VALUE_MAX && more(after, a.end + right) && after[a.end + right] === before[b.end + right]) right += 1;
        if (left < VALUE_MAX && right < VALUE_MAX) {
          while (left > 0 && /\s/.test(after.charAt(a.start - left))) left -= 1;
          while (right > 0 && /\s/.test(after.charAt(a.end + right - 1))) right -= 1;
          // The name of a declaration is not part of its value.
          if (stop.includes(';')) left -= /^[\w-]+\s*:\s*/.exec(after.slice(a.start - left, a.start))?.[0].length ?? 0;
          a.start -= left;
          b.start -= left;
          a.end += right;
          b.end += right;
        }
      }
      const last = out.at(-1);
      if (last !== undefined && a.start <= last.after.end) {
        last.after.end = Math.max(last.after.end, a.end);
        last.before.end = Math.max(last.before.end, b.end);
      } else if (before.slice(b.start, b.end) !== after.slice(a.start, a.end)) out.push({ before: b, after: a, stop });
    }
    shift += run.was.length - now.length;
  }
  return out;
};

const uniqueLast = <T>(list: readonly T[], same: (a: T, b: T) => boolean): T[] => list.filter((one, n) => !list.slice(n + 1).some((later) => same(one, later)));
const firstAndNewest = <T>(list: readonly T[], max: number): T[] => (list.length <= max ? [...list] : [...list.slice(0, 1), ...list.slice(1 - max)]);
const knownOf = (want: Pick<TextWant, 'past' | 'mine'>): string[] => [...want.past.filter((text) => text !== want.mine), want.mine];
const countOf = (text: string, part: string): number => {
  let count = 0;
  for (let at = text.indexOf(part); at !== -1 && count < 2; at = text.indexOf(part, at + 1)) count += 1;
  return count;
};

const locate = (text: string, sha: string, want: TextWant, css: boolean, twins: ReadonlySet<string>, typed: ReadonlySet<string>, work: Work): Found | 'two' | null => (want.pos !== null && want.pos.sha === sha ? { start: want.pos.start, end: want.pos.end, sure: true } : placeOf(text, css, want.marks, knownOf(want), twins, typed, work));
/** Every value the user holds, as it reads: none of them tells a row, wherever it stands now. */
const typedIn = (held: readonly TextEdit[]): Set<string> => new Set(held.flatMap(({ want }) => (want === null ? [] : [want.mine.replace(/\s+/g, ' ').trim()])));

type Seen = { edit: TextEdit; want: TextWant; at: Place };
/** The edits with what one more copy of the file tells about where each stands; all of them at once, as one block can hold several. */
const learn = (text: string, sha: string, css: boolean, seen: readonly Seen[], twins: ReadonlySet<string>): Map<string, TextEdit> => {
  const all = seen.map(({ want, at }): Holding => ({ start: at.start, end: at.end, known: knownOf(want) }));
  return new Map(
    seen.map(({ edit, want, at }, n) => {
      const own = all[n];
      const others = all.filter((one) => one !== own);
      const fresh = own === undefined ? [] : [...stillTrue(text, css, want.marks, own, others), ...marksOf(text, css, own, others, twins)];
      const marks = firstAndNewest(uniqueLast(fresh, (a, b) => JSON.stringify(a) === JSON.stringify(b)), MARKS_MAX);
      return [edit.id, { ...edit, want: { ...want, marks, only: want.only && countOf(text, want.mine) < 2, near: nearOf(text, at.start), pos: { sha, start: at.start, end: at.end } } }];
    }),
  );
};

/** Several changes inside one value held whole are one change of it. */
const joinUnder = (changes: readonly Change[], held: readonly Range[]): Change[] =>
  held.reduce<Change[]>((all, at) => {
    const hit = all.filter(({ before }) => at.start <= before.end && at.end >= before.start);
    const [first, last] = [hit[0], hit.at(-1)];
    if (first === undefined || last === undefined || first === last) return all;
    const joined: Change = { before: { start: first.before.start, end: last.before.end }, after: { start: first.after.start, end: last.after.end }, stop: first.stop };
    return all.flatMap((one) => (one === first ? [joined] : hit.includes(one) ? [] : [one]));
  }, [...changes]);

const isClosed = (text: string, css: boolean): boolean => (css ? text.split('{').length === text.split('}').length : /<\/html\s*>/i.test(text));

const wordsOf = (mine: string, past: readonly string[]): string => {
  const plain = (text: string): string => decodeTextHead(text, 0, text.length).text.replace(/\s+/g, ' ').trim();
  return plain(mine) || mine.trim() || plain(past.at(-1) ?? '');
};

const foldStep = (held: readonly TextEdit[], step: TextStep, next: TextEdit, where: string, n: number, css: boolean, twins: ReadonlySet<string>): TextEdit[] => {
  const before = beforeOf(step);
  const { after } = step;
  const [wasSha, sha] = [ownedSha(before), ownedSha(after)];
  // An earlier value that isn't in this copy any more (the agent saved over it) is not joined with what the user writes
  // there now: it keeps its own line.
  const work = workOfPass();
  const typed = typedIn(held);
  const placed = held.map((edit) => {
    const at = edit.want === null ? null : locate(before, wasSha, edit.want, css, twins, typed, work);
    return { edit, at: at !== null && at !== 'two' && at.sure && before.slice(at.start, at.end) === edit.want?.mine ? at : null };
  });
  const changes = joinUnder(changesOf(before, step, css), placed.flatMap(({ at }) => (at === null ? [] : [at])));
  const taken = new Set<TextEdit>();
  const fresh = changes.map((change, k): Seen => {
    const over = placed.filter(({ edit, at }) => at !== null && !taken.has(edit) && at.start <= change.before.end && at.end >= change.before.start);
    let { start, end } = change.before;
    let { start: to, end: toEnd } = change.after;
    for (const { edit, at } of over) {
      taken.add(edit);
      if (at === null) continue;
      if (at.start < start) [start, to] = [at.start, to - (start - at.start)];
      if (at.end > end) [end, toEnd] = [at.end, toEnd + (at.end - end)];
    }
    const mine = after.slice(to, toEnd);
    // Every text the user has seen there: one earlier edit's, set in what is around it now, or all of them undone.
    const [one] = over;
    const texts = (list: (want: TextWant) => string[]): string[] =>
      over.length !== 1 || one?.at == null || one.edit.want === null ? [] : list(one.edit.want).map((text) => before.slice(start, one.at?.start) + text + before.slice(one.at?.end, end));
    const undone = over.reduceRight((text, { edit, at }) => (at === null || edit.want === null ? text : text.slice(0, at.start - start) + (edit.want.past[0] ?? '') + text.slice(at.end - start)), before.slice(start, end));
    const past = uniqueLast([...texts((want) => want.past), undone, ...texts((want) => [want.mine]), before.slice(start, end)], (a, b) => a === b).filter((text) => text !== mine);
    const bare = { past: firstAndNewest(past, PAST_MAX), mine, stop: change.stop };
    // As it stood before, with the values the user holds there as they were.
    const holdings = placed.flatMap(({ edit, at }): Holding[] => (at === null || edit.want === null || over.some((other) => other.edit === edit) ? [] : [{ start: at.start, end: at.end, known: knownOf(edit.want) }]));
    const marks = [...over.flatMap(({ edit }) => (over.length === 1 ? (edit.want?.marks ?? []) : [])), ...marksOf(before, css, { start, end, known: knownOf(bare) }, holdings, twins)];
    const what: KeptEntry['what'] = { kind: css ? (next.save?.where === TOKENS_FILE ? 'token' : 'style') : change.stop.includes(';') ? 'style' : 'text', where, words: wordsOf(mine, past) };
    const want: TextWant = { ...bare, marks, near: '', only: mine.trim().length >= WORDS_MIN && countOf(after, mine) === 1 && !before.includes(mine), closed: isClosed(after, css), what, pos: null };
    const id = one?.edit.id ?? `e_${createHash('sha256').update(`${next.id} ${n} ${k}`).digest('hex').slice(0, 20)}`;
    return { edit: { id, at: next.at, want }, want, at: { start: to, end: toEnd } };
  });
  // What stands elsewhere moved with the write.
  const moved = placed.flatMap(({ edit, at }): Seen[] => {
    if (taken.has(edit) || at === null || edit.want === null) return [];
    const shift = changes.reduce((sum, change) => (change.before.end <= at.start ? sum + (change.after.end - change.after.start) - (change.before.end - change.before.start) : sum), 0);
    return [{ edit, want: edit.want, at: { start: at.start + shift, end: at.end + shift } }];
  });
  const learnt = learn(after, sha, css, [...moved, ...fresh], twins);
  // An earlier value that isn't found here may have stood where the user has just written: it is never put back again, or it
  // would take the place of their last word. It still gets its line.
  const near = new Set(fresh.map(({ at }) => nearOf(after, at.start)));
  const rest = held.filter((edit) => !taken.has(edit)).map((edit) => (edit.want === null || learnt.has(edit.id) || !near.has(edit.want.near) ? edit : { ...edit, want: { ...edit.want, marks: [], pos: null } }));
  // Nor do the texts it had then count as known, so the same words somewhere else say nothing about this one.
  const maybe = new Set(rest.flatMap(({ id, want }) => (want === null || learnt.has(id) ? [] : [want.near])));
  return [...rest, ...fresh.map(({ edit }) => edit)].map((edit) => {
    const one = learnt.get(edit.id) ?? edit;
    return one.want !== null && edit.at === next.at && !rest.includes(edit) && maybe.has(one.want.near) ? { ...one, want: { ...one.want, only: false } } : one;
  });
};

const twinsIn = (held: readonly TextEdit[], text: string, css: boolean): Set<string> => twinNames(held.flatMap((edit) => edit.twins ?? []), text, css);
const withTwins = (held: readonly TextEdit[], twins: ReadonlySet<string>): TextEdit[] =>
  held.map(({ twins: _old, ...edit }, n) => (n === 0 && twins.size > 0 ? { ...edit, twins: [...twins] } : edit));

const fold = (held: readonly TextEdit[], next: TextEdit, css: boolean): TextEdit[] => {
  const { save } = next;
  const [first, last] = [save?.steps[0], save?.steps.at(-1)];
  if (save === undefined || first === undefined || last === undefined) return [...held];
  const files = addFile(owed(held), ownedSha(beforeOf(first)), { sha: ownedSha(last.after), text: last.after });
  const twins = twinsIn(held, beforeOf(first), css);
  const edits = save.steps.reduce<TextEdit[]>((all, step, n) => foldStep(all, step, next, save.where, n, css, twins), withFiles(held, []));
  return withTwins(withFiles(edits, files), twins);
};

// ---- the values put into the agent's file ----

const draftOf = (edit: TextEdit, undo: JsonValue | null): KeptDraft => ({ key: `text:${edit.id}`, what: edit.want?.what ?? { kind: 'text', where: '', words: '' }, undo });

const undoOf = ({ past, mine, stop, near, marks }: TextWant, theirs: string): JsonValue => asJson({ past, mine, stop, near, marks: marks.slice(-2), theirs });

/** A file someone is still writing: it lost its end, or its braces don't close as they did in the user's copy. */
const isWhole = (theirs: string, held: readonly TextEdit[], css: boolean): boolean =>
  theirs.trim() !== '' && (isClosed(theirs, css) || !held.some(({ want }) => want?.closed === true));

const apply = (theirs: string, held: readonly TextEdit[], css: boolean): OwnedApply => {
  const sha = ownedSha(theirs);
  const met = new Map<string, Place | null>();
  const lost = new Set<string>();
  const doubted = new Set<string>();
  const twins = twinsIn(held, theirs, css);
  const typed = typedIn(held);
  const work = workOfPass();
  let squeezed: string | null = null;
  let puts: { edit: TextEdit; want: TextWant; at: Place }[] = [];
  /** Texts of values whose place isn't known any more: the user may have typed this one over one of them. */
  const astray = (near: string): string[] => held.flatMap(({ want }) => (want !== null && want.marks.length === 0 && want.near === near ? want.past : []));
  for (const edit of held) {
    const { want } = edit;
    if (want === null) continue;
    const found = locate(theirs, sha, want, css, twins, typed, work);
    // More than one place it could be: no later copy makes that sure again.
    if (found === 'two') doubted.add(edit.id);
    const at = found === 'two' ? null : found;
    const run = at === null ? null : theirs.slice(at.start, at.end);
    const reverted = (): boolean => want.near === '' || [...want.past, ...astray(want.near)].some((text) => standsAfter((squeezed ??= theirs.replace(/\s+/g, '')), want.near, text));
    // Told by nothing but the user's own words: it is there, but which one it is isn't known.
    if (at !== null && run === want.mine && (at.sure || !reverted())) met.set(edit.id, at.sure ? at : null);
    else if (at !== null && run !== null && want.past.includes(run)) puts.push({ edit, want, at });
    // The agent read it and moved it, or changed what is around it. Only when none of the older texts stands anywhere it
    // could have been set back to, and still with a copy in Versions: the same words can be the agent's own.
    else if (at === null && want.only && theirs.includes(want.mine) && !reverted() && standsAfter((squeezed ??= theirs.replace(/\s+/g, '')), want.near, want.mine)) met.set(edit.id, null);
    else lost.add(edit.id);
  }
  puts.sort((a, b) => a.at.start - b.at.start || a.at.end - b.at.end);
  // Two values in one place: the one the user left last. Two that only cross: neither is certain.
  const order = new Map(held.map((edit, n) => [edit.id, n]));
  const crossing = new Set(
    puts.flatMap((put, n) =>
      puts.slice(n + 1).flatMap((other) => {
        if (other.at.start === put.at.start && other.at.end === put.at.end) return [(order.get(put.edit.id) ?? 0) < (order.get(other.edit.id) ?? 0) ? put.edit.id : other.edit.id];
        return other.at.start < put.at.end || other.at.start === put.at.start ? [put.edit.id, other.edit.id] : [];
      }),
    ),
  );
  for (const id of crossing) lost.add(id);
  puts = puts.filter(({ edit }) => !crossing.has(edit.id));

  const whole = isWhole(theirs, held, css);
  let text = '';
  let from = 0;
  const landed = new Map<string, Range>();
  for (const { edit, want, at } of puts) {
    text += theirs.slice(from, at.start);
    landed.set(edit.id, { start: text.length, end: text.length + want.mine.length });
    text += want.mine;
    from = at.end;
  }
  text += theirs.slice(from);
  // Half a file is never written over, nor one that would pass what Design Chamber edits.
  const write = puts.length > 0 && whole && text.length <= SOURCE_TEXT_MAX;
  const now = write ? { text, sha: ownedSha(text) } : { text: theirs, sha };
  const shifted = (at: Place): Range => {
    const shift = write ? puts.reduce((sum, put) => (put.at.end <= at.start ? sum + put.want.mine.length - (put.at.end - put.at.start) : sum), 0) : 0;
    return { start: at.start + shift, end: at.end + shift };
  };
  const byId = learn(now.text, now.sha, css, held.flatMap((edit): Seen[] => {
    const place = met.get(edit.id);
    const range = write && landed.has(edit.id) ? landed.get(edit.id) : place == null ? undefined : shifted(place);
    return range === undefined || edit.want === null ? [] : [{ edit, want: edit.want, at: range }];
  }), twins);
  return {
    text: write ? text : null,
    kept: write ? puts.map(({ edit, want, at }) => draftOf(edit, undoOf(byId.get(edit.id)?.want ?? want, theirs.slice(at.start, at.end)))) : [],
    lost: held.filter((edit) => lost.has(edit.id) || (!write && puts.some((put) => put.edit.id === edit.id))).map((edit) => draftOf(edit, null)),
    met: [...met.keys(), ...(write ? puts.map(({ edit }) => edit.id) : [])].map((id) => `text:${id}`),
    held: withTwins(held.map((edit) => byId.get(edit.id) ?? (doubted.has(edit.id) && edit.want !== null ? { ...edit, want: { ...edit.want, marks: [], pos: null } } : edit)), twins),
    ...([...met.values()].includes(null) ? { unsure: true as const } : {}),
    ...(whole ? {} : { unread: true as const }),
  };
};

// ---- read back: anything in the folder can have written it ----

const isText = (value: unknown): value is string => typeof value === 'string' && value.length <= SOURCE_TEXT_MAX;
const isShort = (value: unknown): value is string => typeof value === 'string' && value.length <= 10_000;
const isShortList = (value: unknown, max = 200): value is string[] => Array.isArray(value) && value.length <= max && value.every(isShort);
const readParts = (value: unknown, own = 1): (string | null | string[])[] | null =>
  Array.isArray(value) && value.length <= 200 && value.filter((one) => one === null).length === own && value.every((one) => one === null || isShort(one) || isShortList(one)) ? (value as (string | null | string[])[]) : null; // Safe: just checked.
const readRun = (value: unknown): Run | null =>
  Array.isArray(value) && value.length === 2 && value.every((side) => Array.isArray(side) && side.length <= RUN && side.every((one) => isShortList(one))) ? (value as Run) : null; // Safe: just checked.
const readShape = (value: Record<string, unknown>): Shape | null => {
  const parts = readParts(value.parts);
  if (value.by === 'block') return isShort(value.in) && isShortList(value.signs) && isShortList(value.olds) && parts !== null ? { by: 'block', in: value.in, parts, signs: value.signs, olds: value.olds, alone: value.alone === true, prev: readParts(value.prev, 0), next: readParts(value.next, 0), row: readParts(value.row, 0), run: readRun(value.run) } : null;
  if (value.by === 'home') {
    const [first, last] = Array.isArray(value.nth) ? (value.nth as unknown[]) : [];
    return isShort(value.name) && isShortList(value.signs) && value.signs.length > 0 && parts !== null && Number.isSafeInteger(first) && Number.isSafeInteger(last) && Array.isArray(value.beside) && value.beside.length === 2 ? { by: 'home', name: value.name, signs: value.signs, beside: value.beside.map((one) => readParts(one, 0)), parts, nth: [Number(first), Number(last)], prev: readParts(value.prev, 0), next: readParts(value.next, 0) } : null;
  }
  if (value.by === 'texts') return isShort(value.tag) && isShortList(value.texts) && parts !== null ? { by: 'texts', tag: value.tag, texts: value.texts, parts } : null;
  if (value.by !== 'name' || !isShort(value.in) || !isShort(value.selector) || !isShort(value.prop)) return null;
  return { by: 'name', in: value.in, selector: value.selector, prop: value.prop };
};
const isCount = (value: unknown): value is number => Number.isSafeInteger(value);
const readLevel = (value: unknown): Level | null => {
  if (!isObj(value)) return null;
  const [first, last] = Array.isArray(value.nth) ? (value.nth as unknown[]) : [];
  if (!isShort(value.tag) || !isShort(value.name) || !isShort(value.label) || !isShortList(value.signs) || !isCount(first) || !isCount(last)) return null;
  return { tag: value.tag, name: value.name, alone: value.alone === true, slot: value.slot === true, bare: value.bare === true, label: value.label, signs: value.signs, nth: [first, last], prev: readParts(value.prev, 0), next: readParts(value.next, 0) };
};
const readMark = (value: unknown): Mark | null => {
  if (!isObj(value) || !Array.isArray(value.levels) || value.levels.length > 200) return null;
  const shape = readShape(value);
  const levels = value.levels.flatMap((one) => readLevel(one) ?? []);
  return shape === null || levels.length !== value.levels.length || !isShortList(value.gone) ? null : { ...shape, levels, gone: value.gone, lone: value.lone === true };
};
const readMarks = (value: unknown): Mark[] | null => {
  if (!Array.isArray(value) || value.length > 2 * MARKS_MAX) return null;
  const all = value.flatMap((one) => readMark(one) ?? []);
  return all.length === value.length ? all : null;
};
const KINDS: ReadonlySet<string> = new Set(['text', 'style', 'token']);
const readWant = (value: unknown): TextWant | null => {
  if (!isObj(value) || !isObj(value.what)) return null;
  const { past, mine, stop, near, only, closed } = value;
  const { kind, where, words } = value.what;
  const marks = readMarks(value.marks);
  if (!Array.isArray(past) || past.length > PAST_MAX || !past.every(isText) || !isText(mine) || typeof stop !== 'string' || stop.length > 8 || typeof only !== 'boolean' || typeof closed !== 'boolean' || !isShort(near) || marks === null) return null;
  if (typeof kind !== 'string' || !KINDS.has(kind) || !isText(where) || !isText(words)) return null;
  // `pos` is not believed: the marks find the place again.
  return { past, mine, stop, near, only, closed, marks, pos: null, what: { kind: kind as KeptEntry['what']['kind'], where, words } }; // Safe: `kind` is one of the set.
};

/** SOURCE_TEXT_MAX counts characters; one takes at most three bytes. */
const MAX_BYTES = 3 * SOURCE_TEXT_MAX;

const adapterFor = (css: boolean): OwnedAdapter<TextEdit> => ({
  names: (rel) => {
    const name = textFileName(rel);
    return name === null || name.toLowerCase().endsWith('.css') !== css ? null : name;
  },
  maxBytes: MAX_BYTES,
  empty: () => null,
  fold: (held, next) => fold(held, next, css),
  drop: (held, count) => withTwins(withFiles(held.slice(count), owed(held)), twinsIn(held, '', css)),
  apply: (theirs, held) => apply(theirs, held, css),
  useAgents: (now, undo) => {
    if (!isObj(undo) || !isText(undo.theirs)) return null;
    const want = readWant({ ...undo, only: false, closed: false, what: { kind: 'text', where: '', words: '' } });
    const at = want === null ? null : placeOf(now, css, want.marks, knownOf(want));
    return want === null || at === null || at === 'two' || !(at.sure || at.beside === true) || now.slice(at.start, at.end) !== want.mine ? null : now.slice(0, at.start) + undo.theirs + now.slice(at.end);
  },
  release: (held, key) => withTwins(withFiles(held.filter((edit) => `text:${edit.id}` !== key), owed(held)), twinsIn(held, '', css)),
  lose: (held) => held.map((edit) => draftOf(edit, null)),
  gone: () => [],
  toJson: (edit) => ({ json: asJson({ id: edit.id, at: edit.at, ...(edit.twins === undefined ? {} : { twins: edit.twins }), want: edit.want === null ? null : { ...edit.want, pos: undefined } }), blob: filesBlob(edit, MAX_BYTES) }),
  fromJson: (json, blob) => {
    const files = readFiles(blob);
    if (!isObj(json) || files === null || typeof json.id !== 'string' || !EDIT_ID_PATTERN.test(json.id) || typeof json.at !== 'number') return null;
    const want = readWant(json.want);
    return want === null ? null : { id: json.id, at: json.at, want, ...(json.twins === undefined ? {} : { twins: isShortList(json.twins, 1_000) ? json.twins : ['*'] }), ...(files.length > 0 ? { files } : {}) };
  },
  owed,
  paid: (held) => withFiles(held, []),
});

export const htmlAdapter = adapterFor(false);
export const cssAdapter = adapterFor(true);
