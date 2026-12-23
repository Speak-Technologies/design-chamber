// The words and rules of the approval sheet and Add a web address (documentation/specs/phase-5-data-plan.md T10, §5.2;
// phase-4-data-technical.md AD-D8). Pure: no DOM.
//
// What the user reads here is the safety check, and the query, the tool's name, the parameters and the title are an
// agent's words. So: every character that can't be seen or that reorders a line is its own marker, letters keep their
// written order (the sheet draws them that way), nothing is cut, and a run of blank lines or spaces long enough to push
// the rest out of view is folded into a marker that says how long it was.

import type { ApprovalView, ApprovedWebAddress, DataPreviewResponse } from '../../shared/api.ts';
import { ADDRESS_INVALID, ADDRESS_KEY_REFUSED, addressCarriesKey, canonicalSource, fillAddress, isHidden, visibleQueryText } from '../../shared/data/approval.ts';
import { shownName } from '../../shared/data/read/bytes.ts';
import { isJsonPath } from '../../shared/data/read/json-table.ts';
import type { Param, ReadOptions, WebSource } from '../../shared/data/types.ts';
import { stripInvisible } from '../../shared/display-text.ts';
import { DATA_PARAM_TEXT_MAX, DATA_URL_MAX } from '../../shared/limits.ts';
import { datasetTitleOf, ENCODING_OPTIONS } from './data-import-model.ts';
import { sourceTitleOf } from './data-sources-model.ts';
import { curlyApostrophes, plural } from './format.ts';

// ---------------------------------------------------------------- text an agent wrote

/** `marker` pieces are drawn apart from the text, so text that spells a marker can't pass for one. */
export type Piece = { text: string } | { marker: string };
/** One numbered line, or a run of blank lines folded into one row (`count` lines from `n`). */
export type QueryRow = { kind: 'line'; n: number; pieces: Piece[] } | { kind: 'blank'; n: number; count: number };

/** Marks stacked on one letter past this many could draw over the lines around it. */
const MARKS_KEPT = 2;
/** Blank lines in a row, and spaces in a row, that are still drawn as they are. */
export const BLANK_LINES_KEPT = 3;
export const SPACES_KEPT = 40;

const codeMarker = (char: string): string => `⟨U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}⟩`;

/** Folds long runs of spaces and marks the letters' extra marks in one plain piece. */
const splitPlain = (text: string): Piece[] => {
  const out: Piece[] = [];
  let plain = '';
  const flush = (): void => {
    if (plain !== '') out.push({ text: plain });
    plain = '';
  };
  for (const run of text.match(/[ \t]+|[^ \t]+/g) ?? []) {
    if (/^[ \t]/.test(run)) {
      if (run.length <= SPACES_KEPT) plain += run;
      else {
        flush();
        out.push({ marker: `⟨${run.length.toString()} spaces⟩` });
      }
      continue;
    }
    let marks = 0;
    for (const char of run) {
      marks = /\p{M}/u.test(char) ? marks + 1 : 0;
      // An enclosing mark draws around or over its neighbours, whatever it stands on.
      if (marks > MARKS_KEPT || /\p{Me}/u.test(char)) {
        flush();
        out.push({ marker: codeMarker(char) });
      } else plain += char;
    }
  }
  flush();
  return out;
};

const linePieces = (pieces: readonly Piece[]): Piece[] => pieces.flatMap((piece) => ('marker' in piece ? [piece] : splitPlain(piece.text)));

/** The whole text in numbered rows. Every line is there or counted in a blank row. */
export const queryRows = (text: string): QueryRow[] => {
  const lines = visibleQueryText(text);
  const blank = (at: number): boolean => (lines[at] ?? []).every((piece) => 'text' in piece && piece.text.trim() === '');
  const rows: QueryRow[] = [];
  for (let at = 0; at < lines.length; at += 1) {
    let end = at;
    while (end < lines.length && blank(end)) end += 1;
    if (end - at > BLANK_LINES_KEPT) {
      rows.push({ kind: 'blank', n: at + 1, count: end - at });
      at = end - 1;
    } else rows.push({ kind: 'line', n: at + 1, pieces: linePieces(lines[at] ?? []) });
  }
  return rows;
};

/** A name or a value on one line: a line break in it is a marker too. */
export const inlinePieces = (text: string): Piece[] =>
  visibleQueryText(text).flatMap((line, at): Piece[] => [...(at === 0 ? [] : [{ marker: '⟨new line⟩' }]), ...linePieces(line)]);

/** How many characters of the text can't be seen, for the line above it. Tabs and line breaks are not counted. */
export const hiddenCount = (text: string): number => [...text].filter((char) => char !== '\n' && char !== '\t' && isHidden(char)).length;

/** "3 hidden characters are marked in this query." */
export const hiddenLine = (count: number): string | null =>
  count === 0 ? null : `${plural(count, 'hidden character')} in this text ${count === 1 ? 'is' : 'are'} marked ⟨like this⟩. A query doesn’t normally need them.`;

/** "9 lines, 214 characters": what a long text holds, so nobody takes its first screen for all of it. */
export const sizeLine = (text: string): string => `${plural(text.split('\n').length, 'line')}, ${plural([...text].length, 'character')}`;

// ---------------------------------------------------------------- one source on the sheet

const TYPE_WORD: Readonly<Record<Param['type'], string>> = { date: 'Date', number: 'Number', text: 'Text', choice: 'Choice' };

/** `choices`: each on its own, so the sheet draws them apart and `EU, UK` can't pass for two. */
export type ParamRow = { name: Piece[]; type: string; rule: Piece[]; choices: Piece[][]; default: Piece[] };

const valuePieces = (value: string | number): Piece[] => (value === '' ? [{ text: '(empty)' }] : inlinePieces(String(value)));

/** A parameter's limits in words, and its default: both are part of what is approved. */
export const paramRow = (param: Param): ParamRow => {
  const rule: Piece[] = [];
  const choices = param.type === 'choice' ? (param.choices ?? []).map(valuePieces) : [];
  if (param.type === 'choice') rule.push({ text: choices.length === 0 ? 'Only its default' : 'One of' });
  // The limits that are checked, and only those: `allowed()` in shared/data/approval.ts reads no bounds for a text.
  else if (param.type !== 'date' && param.type !== 'number') rule.push({ text: `Any text up to ${DATA_PARAM_TEXT_MAX} characters` });
  else {
    const min = param.min === undefined ? null : valuePieces(param.min);
    const max = param.max === undefined ? null : valuePieces(param.max);
    if (min !== null) rule.push({ text: 'From ' }, ...min);
    if (max !== null) rule.push({ text: min === null ? 'Up to ' : ' to ' }, ...max);
    if (min === null && max === null) rule.push({ text: `Any ${param.type}` });
  }
  return { name: inlinePieces(param.name), type: TYPE_WORD[param.type] ?? 'Value', rule, choices, default: valuePieces(param.default) };
};

const COLUMNS_NAMED = 8;

export type ApprovalSheetView = {
  heading: string;
  title: string;
  /** "Tool" and its whole name, or "Address on" and the host. */
  runsLabel: string;
  runs: Piece[];
  /** How a web address's answer is read (its format, and the place in the JSON): part of what is approved. */
  reads: Array<{ label: string; value: Piece[] }>;
  /** The project a query runs in, part of what is approved; null for an address, which Design Chamber fetches itself. */
  project: Piece[] | null;
  returns: string | null;
  rows: QueryRow[];
  size: string;
  hidden: string | null;
  params: ParamRow[];
  /** What Design Chamber can't promise, always shown. */
  caution: string;
  write: string | null;
  loopback: string | null;
  refused: string | null;
  /** What happened to this source before, when it matters. */
  history: string | null;
};

const HISTORY: Readonly<Record<ApprovalView['state'], string | null>> = {
  pending: null,
  changed: 'This changed since you approved it. The rows you have stay on the page until you approve it again.',
  declined: 'You declined this before. You can approve it now.',
  approved: 'You already approved this.',
};

const noun = (view: Pick<ApprovalView, 'kind' | 'language'>): string => (view.kind === 'web' ? 'address' : view.language === 'tool' ? 'tool call' : view.language === 'script' ? 'script' : 'query');

const cautionOf = (view: ApprovalView): string => {
  if (view.kind === 'web') return `Design Chamber fetches this address from your computer, without signing in${view.params.length === 0 ? '' : ', with the values above filled in'}. Nothing else in it can change.`;
  if (view.isToolOrScript) return `This is a ${noun(view)}, and Design Chamber can’t read what it does. Approve it only if you know it reads data and changes nothing.`;
  return 'Design Chamber can’t check what a query does. Approve only queries that read data and change nothing.';
};

export const hostOf = (url: string): string => (URL.canParse(url) ? new URL(url).host : url);

const readsOf = (view: ApprovalView): Array<{ label: string; value: Piece[] }> => {
  if (view.kind !== 'web') return [];
  const rows = [{ label: 'Format', value: inlinePieces(view.format === null ? 'Not given' : view.format.toUpperCase()) }];
  if (view.jsonPath !== null) rows.push({ label: 'Rows at', value: inlinePieces(view.jsonPath) });
  else if (view.format === 'json') rows.push({ label: 'Rows at', value: [{ text: '(the top of the file)' }] });
  return rows;
};

/** Where an approved query runs: the project's whole folder, or that there is none yet. */
export const projectPieces = (view: Pick<ApprovalView, 'kind' | 'project'>): Piece[] | null =>
  view.kind === 'web' ? null : view.project === null ? [{ text: 'None yet. Link one to refresh.' }] : inlinePieces(view.project);

export const approvalSheetView = (view: ApprovalView): ApprovalSheetView => {
  const columns = view.expectedColumns.map((name) => stripInvisible(name).replace(/\s+/g, ' ').trim()).filter((name) => name !== '');
  const more = columns.length - COLUMNS_NAMED;
  return {
    heading: `Approve this ${noun(view)}`,
    title: sourceTitleOf({ title: view.title, id: view.dataset }),
    runsLabel: view.kind === 'web' ? 'Address on' : 'Tool',
    runs: inlinePieces(view.kind === 'web' ? hostOf(view.text) : (view.tool ?? '')),
    reads: readsOf(view),
    project: projectPieces(view),
    returns: columns.length === 0 ? null : `Returns ${columns.slice(0, COLUMNS_NAMED).join(', ')}${more > 0 ? ` and ${more} more` : ''}`,
    rows: queryRows(view.text),
    size: sizeLine(view.text),
    hidden: hiddenLine(hiddenCount(view.text)),
    params: view.params.map(paramRow),
    caution: cautionOf(view),
    write: view.looksLikeWrite ? `This ${noun(view)} looks like it changes data.` : null,
    loopback: view.loopback === null ? null : `Allow ${view.loopback.host}:${view.loopback.port} on this computer`,
    refused: view.refused === null ? null : curlyApostrophes(stripInvisible(view.refused)),
    history: view.projectAsk === null ? HISTORY[view.state] : curlyApostrophes(view.projectAsk),
  };
};

// ---------------------------------------------------------------- the review: which are left, and what may be pressed

export const undecided = (view: Pick<ApprovalView, 'state'>): boolean => view.state === 'pending' || view.state === 'changed';

/** What the sheet goes through: the ones that wait for an answer, and the one it was opened on whatever its state. */
export const reviewList = (views: readonly ApprovalView[], asked: string | null): ApprovalView[] => views.filter((view) => undecided(view) || view.dataset === asked);

/** A text is read once its end was on screen. Keyed by hash and project, so a changed query, or one that would run elsewhere, is read again. */
export const readKey = (view: Pick<ApprovalView, 'dataset' | 'hash' | 'project'>): string => `${view.dataset} ${view.hash} ${view.project ?? ''}`;

export type Review = { read: ReadonlySet<string>; localOk: ReadonlySet<string> };

export const UNREAD_HINT = 'Scroll to the end before you approve.';
export const LOCAL_HINT = 'Tick the box to allow an address on this computer.';

/** Why Approve is off for this source, or null. */
export const approveBlock = (view: ApprovalView, review: Review): string | null => {
  if (view.refused !== null) return 'This can’t be approved as it is.';
  if (view.state === 'approved') return 'Already approved.';
  if (!review.read.has(readKey(view))) return UNREAD_HINT;
  return view.loopback !== null && !review.localOk.has(readKey(view)) ? LOCAL_HINT : null;
};

/**
 * Approve all: shown for two or more that wait, and on only when each was opened and read. One press never covers a
 * query that looks like it changes data, one that is refused or an unconfirmed local address: those are answered alone.
 */
export const approveAll = (views: readonly ApprovalView[], review: Review): { shown: boolean; block: string | null; views: ApprovalView[] } => {
  const waiting = views.filter(undecided);
  const unread = waiting.filter((view) => !review.read.has(readKey(view))).length;
  const alone = waiting.find((view) => view.looksLikeWrite || approveBlock(view, review) !== null);
  const block =
    unread > 0 ? `Approve all needs every one opened and read first: ${unread} to go.` : alone === undefined ? null : `Approve all is off: ${sourceTitleOf({ title: alone.title, id: alone.dataset })} needs its own answer.`;
  return { shown: waiting.length > 1, block, views: waiting };
};

/** Where the sheet goes after an answer: the next one that waits after `dataset`, round to the start, or null. */
export const nextToReview = (views: readonly ApprovalView[], dataset: string): string | null => {
  const at = views.findIndex((view) => view.dataset === dataset);
  return [...views.slice(at + 1), ...views.slice(0, Math.max(0, at))].find(undecided)?.dataset ?? null;
};

export const CHANGED_WHILE_OPEN = 'This changed while you were reviewing it. The new text is below, so read it again.';
export const PROJECT_WHILE_OPEN = 'This page’s project changed while you were reviewing it. The new one is below, so read it again.';
export const DECIDED_ELSEWHERE: Readonly<Record<'approved' | 'declined', string>> = { approved: 'This was already approved in another window.', declined: 'This was declined in another window.' };
export const SOURCE_LEFT = 'That source isn’t on this page any more.';

/** What to say when the sheet read the approvals again and the source on show is not as it was; null when it is. */
export const changeLine = (before: ApprovalView, after: ApprovalView | undefined): string | null => {
  if (after === undefined) return SOURCE_LEFT;
  if (after.hash !== before.hash) return CHANGED_WHILE_OPEN;
  if (after.kind === 'agent' && after.project !== before.project) return PROJECT_WHILE_OPEN;
  return after.state !== before.state && (after.state === 'approved' || after.state === 'declined') ? DECIDED_ELSEWHERE[after.state] : null;
};

// ---------------------------------------------------------------- adding a web address by hand

export type WebFormat = WebSource['format'];
export const WEB_FORMATS: ReadonlyArray<{ id: WebFormat; label: string }> = Object.freeze([
  { id: 'csv', label: 'CSV' },
  { id: 'tsv', label: 'TSV' },
  { id: 'json', label: 'JSON' },
]);

export type AddressForm = { address: string; format: WebFormat; jsonPath: string; localOk: boolean };
export type AddressCheck =
  | { state: 'empty' }
  | { state: 'refused'; field: 'address' | 'jsonPath'; message: string }
  /** `needsLocal`: the host and port on this computer that still need the person's tick. */
  | { state: 'ready'; web: ApprovedWebAddress; host: string; local: string | null; needsLocal: boolean };

const NOT_ADDRESS = curlyApostrophes(ADDRESS_INVALID);
const PLACEHOLDER_TYPED = 'Write the whole address, without anything in {braces}. The agent can add an address with values that change.';
const LOCAL_START = /^(localhost|127\.[0-9.]+|\[::1\])(:[0-9]+)?([/?#]|$)/i;

/** An address typed without its start gets one: http for this computer, https for the rest. */
const withScheme = (text: string): string => (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || (/^[a-z][a-z0-9+.-]*:(?![0-9])/i.test(text) && !LOCAL_START.test(text)) ? text : `${LOCAL_START.test(text) ? 'http' : 'https'}://${text}`);

/** The host and port of an address on this computer, else null. The service judges the address again before it fetches. */
const localHost = (url: URL): string | null => {
  const name = url.hostname.replace(/\.$/, '');
  return name === 'localhost' || /^127\./.test(name) || name === '[::1]' ? `${name}:${url.port || (url.protocol === 'https:' ? '443' : '80')}` : null;
};

/**
 * What the person typed, as it would be fetched: `web.url` is what the sheet shows, what is hashed and what is sent, so
 * the three can't differ. A name in another alphabet reads as its real `xn--` name.
 */
export const checkAddress = (form: AddressForm): AddressCheck => {
  const typed = form.address.trim();
  if (typed === '') return { state: 'empty' };
  const address = withScheme(typed);
  const refuse = (message: string, field: 'address' | 'jsonPath' = 'address'): AddressCheck => ({ state: 'refused', field, message });
  if (addressCarriesKey(address)) return refuse(curlyApostrophes(ADDRESS_KEY_REFUSED));
  if (!URL.canParse(address)) return refuse(NOT_ADDRESS);
  if (/\{[^}]*\}|%7B/i.test(address)) return refuse(PLACEHOLDER_TYPED);
  const filled = fillAddress(address, [], {});
  if (!filled.ok) return refuse(curlyApostrophes(filled.message));
  if (filled.url.length > DATA_URL_MAX) return refuse(`That address is too long. Keep it under ${DATA_URL_MAX.toLocaleString('en-US')} characters.`);
  const jsonPath = form.format === 'json' ? form.jsonPath.trim() : '';
  if (jsonPath !== '' && !isJsonPath(jsonPath)) return refuse('Write the names with dots between them, like data.items.', 'jsonPath');
  const source: WebSource = { kind: 'web', url: filled.url, format: form.format, ...(jsonPath === '' ? {} : { jsonPath }) };
  const url = new URL(filled.url);
  const local = localHost(url);
  return {
    state: 'ready',
    web: { url: source.url, format: source.format, ...(jsonPath === '' ? {} : { jsonPath }), hash: canonicalSource(source).hash, ...(local !== null && form.localOk ? { allowLoopback: true } : {}) },
    host: url.host,
    local,
    needsLocal: local !== null && !form.localOk,
  };
};

/** The format an address names, or null: its file ending, or `format=json` and the like in its query. */
export const formatOfAddress = (address: string): WebFormat | null => {
  const text = withScheme(address.trim());
  if (!URL.canParse(text)) return null;
  const url = new URL(text);
  const named = /\.(csv|tsv|json)$/i.exec(url.pathname)?.[1] ?? [...url.searchParams].find(([key, value]) => /^(format|output|type)$/i.test(key) && /^(csv|tsv|json)$/i.test(value))?.[1];
  return WEB_FORMATS.find((one) => one.id === named?.toLowerCase())?.id ?? null;
};

/** A first name for the source: the address's file name, else its host. */
export const nameOfAddress = (url: string): string => {
  if (!URL.canParse(url)) return 'Data';
  const parsed = new URL(url);
  const last = parsed.pathname.split('/').filter((piece) => piece !== '').at(-1) ?? '';
  try {
    return datasetTitleOf(decodeURIComponent(last) || parsed.hostname.replace(/^www\./, ''));
  } catch {
    return datasetTitleOf(parsed.hostname);
  }
};

/** The read options an add or a second reading sends: as the preview read the answer. */
export const readOfPreview = (preview: DataPreviewResponse): ReadOptions => {
  const delimiter = ([',', ';', '\t', '|'] as const).find((one) => one === preview.delimiter);
  const encoding = ENCODING_OPTIONS.find((one) => one.id === preview.encoding)?.id;
  return {
    header: preview.header,
    decimal: preview.decimal,
    ...(delimiter === undefined ? {} : { delimiter }),
    ...(encoding === undefined ? {} : { encoding }),
    ...(preview.dateOrder === null ? {} : { dateOrder: preview.dateOrder }),
  };
};

/** The things to check in the answer, in plain sentences. */
export const previewWarnings = (preview: DataPreviewResponse): string[] => {
  const out: string[] = [];
  const names = preview.duplicateNames;
  if (names.length > 0) out.push(`Some columns had the same name, so they were renamed: ${names.slice(0, 3).map(shownName).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}.`);
  const bad = preview.columns.reduce((sum, column) => sum + column.bad, 0);
  if (bad > 0) out.push(`${plural(bad, 'value')} couldn’t be read as ${bad === 1 ? 'its' : 'their'} column’s type and ${bad === 1 ? 'shows' : 'show'} as blank.`);
  return out;
};

export const previewCaption = (preview: DataPreviewResponse): string =>
  preview.rows.length === 0 ? 'No rows under the column names.' : `The first ${plural(preview.rows.length, 'row')} and ${plural(preview.columns.length, 'column')}.`;
