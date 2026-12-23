// What the user approves for a live source, exactly (documentation/specs/phase-4-data-technical.md AD-D8,
// phase-5-data-plan.md §4.3, §5.2). Pure.
//
// The promise: nothing an agent can write counts as, or widens, an approval. Everything that decides what runs is in the
// approved text (`canonicalSource`), each parameter's default included, and what runs is read back out of that text
// (`readApproval`), never out of `data.json`. A title, a description, a column, a connector's name and a link are not
// in it: they don't change what runs, and nothing that runs may read them. Whether an approval is really the user's is
// the signature's and the counter's job in the service.

import { INVISIBLE_PATTERN } from '../display-text.ts';
import { sha256Hex } from '../agent/ownership.ts';
import { DATA_PARAM_TEXT_MAX } from '../limits.ts';
import { findSecretShapes } from '../secret-shapes.ts';
import { dayOfIso, FILTER_REFUSED, SEARCH_PATTERN } from './query/filters.ts';
import type { DataLive, LiveSource, Param } from './types.ts';

export type Approval = DataLive['approvals'][string];
export type ParamValue = string | number;

// ---- the approved text ----

/**
 * A query as it is approved: line endings as LF, spaces and tabs at the end of a line and blank lines around the text
 * removed, NFC. Every other character is kept, the invisible ones too: they change the hash and the sheet marks them.
 */
export const canonicalText = (text: string): string =>
  text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/(?<![ \t])[ \t]+$/, ''))
    .join('\n')
    .replace(/^\n+/, '')
    .replace(/(?<!\n)\n+$/, '')
    .normalize('NFC');

/** The address as it is fetched, without its fragment. One that isn't an address stays as written; `fillAddress` refuses it. */
const canonicalUrl = (url: string): string => {
  if (!URL.canParse(url)) return url;
  const parsed = new URL(url);
  parsed.hash = '';
  return parsed.href;
};

/** Undefined keys are left out by JSON.stringify. The keys are written in sorted order. */
const canonicalParam = (param: Param) => ({ choices: param.choices, default: param.default, max: param.max, min: param.min, name: param.name, type: param.type });

/**
 * The approved text of a live source (JSON, keys sorted, only what decides what runs) and its sha256. JSON.stringify
 * escapes a lone surrogate, so two different texts never hash the same through UTF-8's replacement character.
 */
export const canonicalSource = (source: LiveSource): { text: string; hash: string } => {
  const params = (source.params ?? []).map(canonicalParam);
  const text = JSON.stringify(
    source.kind === 'web'
      ? { format: source.format, jsonPath: source.jsonPath, kind: 'web', params, url: canonicalUrl(source.url) }
      : { kind: 'agent', language: source.language, params, query: canonicalText(source.query), tool: source.tool },
  );
  return { text, hash: sha256Hex(text) };
};

const LANGUAGES: ReadonlySet<unknown> = new Set(['sql', 'tool', 'script']);
const FORMATS: ReadonlySet<unknown> = new Set(['csv', 'tsv', 'json']);

/**
 * The source an approval record covers, read from its own text: what may run. Null when the text isn't its hash, or
 * isn't exactly what `canonicalSource` writes. The decision is the caller's to check.
 */
export const readApproval = (approval: Pick<Approval, 'hash' | 'canonical'>): LiveSource | null => {
  if (sha256Hex(approval.canonical) !== approval.hash) return null;
  try {
    // Checked below; whatever is wrong deeper down doesn't write the same text again.
    const source = JSON.parse(approval.canonical) as LiveSource;
    const known =
      source.kind === 'web'
        ? typeof source.url === 'string' && FORMATS.has(source.format)
        : source.kind === 'agent' && typeof source.tool === 'string' && typeof source.query === 'string' && LANGUAGES.has(source.language);
    return known && canonicalSource(source).text === approval.canonical ? source : null;
  } catch {
    return null;
  }
};

// ---- parameter values ----

/** Whether `value` is inside the parameter's approved rule. A bound that can't be compared refuses. */
const allowed = (param: Param, value: unknown): value is ParamValue => {
  if (value === param.default) return true;
  const inside = (number: number, read: (bound: unknown) => number | null): boolean => {
    const min = param.min === undefined ? -Infinity : read(param.min);
    const max = param.max === undefined ? Infinity : read(param.max);
    return min !== null && max !== null && number >= min && number <= max;
  };
  switch (param.type) {
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) && inside(value, (bound) => (typeof bound === 'number' ? bound : null));
    case 'date': {
      const day = dayOfIso(value);
      return day !== null && inside(day, dayOfIso);
    }
    case 'choice':
      return typeof value === 'string' && (param.choices ?? []).includes(value);
    default:
      return typeof value === 'string' && value.length <= DATA_PARAM_TEXT_MAX && SEARCH_PATTERN.test(value);
  }
};

/**
 * Every declared parameter with its value, in order: the one given, else the approved default. Null when a value is
 * outside its rule or names no parameter. Pairs, not a record: a parameter may be called `__proto__`.
 */
export const checkParams = (params: readonly Param[], values: Readonly<Record<string, ParamValue>>): [string, ParamValue][] | null => {
  if (Object.keys(values).some((name) => !params.some((param) => param.name === name))) return null;
  const out: [string, ParamValue][] = [];
  for (const param of params) {
    const value = Object.hasOwn(values, param.name) ? values[param.name] : param.default;
    if (!allowed(param, value)) return null;
    out.push([param.name, value]);
  }
  return out;
};

// ---- the sheet ----

export type VisiblePiece = { text: string } | { marker: string };

/**
 * True for a character that draws as nothing, reorders the line or passes for a plain space. The last four are letters or
 * marks by category and still draw blank: a null notehead, two blank hieroglyphs and the Khitan filler.
 */
export const isHidden = (char: string): boolean => char !== ' ' && (/[\p{C}\p{Z}\u2800\u{1d159}\u{13441}\u{13442}\u{16fe4}]/u.test(char) || INVISIBLE_PATTERN.test(char));

/**
 * A query's lines for the approval sheet: every hidden character is its own marker piece (`⟨U+202E⟩`), so text that only
 * spells a marker can't pass for one. Tabs stay as spacing. Only LF starts a line, as in the approved text.
 */
export const visibleQueryText = (text: string): VisiblePiece[][] =>
  text.split('\n').map((line) => {
    const pieces: VisiblePiece[] = [];
    let plain = '';
    const flush = (): void => {
      if (plain !== '') pieces.push({ text: plain });
      plain = '';
    };
    for (const char of line) {
      if (char === '\t' || !isHidden(char)) {
        plain += char;
        continue;
      }
      flush();
      pieces.push({ marker: `⟨U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}⟩` });
    }
    flush();
    return pieces;
  });

const SQL_WRITES: ReadonlySet<string> = new Set(
  'INSERT UPDATE DELETE MERGE UPSERT REPLACE DROP ALTER CREATE TRUNCATE GRANT REVOKE RENAME COPY CALL EXEC EXECUTE DO VACUUM REINDEX CLUSTER LOCK ATTACH DETACH PRAGMA LOAD UNLOAD PUT REMOVE SET'.split(' '),
);
const TOOL_WRITES: ReadonlySet<string> = new Set('create update delete insert write send post pay remove drop put patch upload publish merge grant revoke invite archive move rename'.split(' '));

/**
 * Strings and comments, as different databases read them. A query is read every way, and a write seen in any of them
 * counts, so one can't hide behind a quote that only some databases close. A quote or comment that never closes is
 * read as code.
 */
const SQL_SKIPS: readonly RegExp[] = [
  // Standard SQL.
  /'[^']*'|"[^"]*"|--[^\n]*|\/\*[\s\S]*?\*\//g,
  // MySQL: a backslash escapes, backticks quote, `--` needs a space, `#` is a comment, and `/*! */` runs.
  /'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"|`[^`]*`|--(?=\s)[^\n]*|#[^\n]*|\/\*(?!!)[\s\S]*?\*\//g,
  // SQL Server: brackets quote.
  /'[^']*'|"[^"]*"|\[[^[\]]*\]|--[^\n]*|\/\*[\s\S]*?\*\//g,
  // PostgreSQL: dollar quotes.
  /'[^']*'|"[^"]*"|(\$\w{0,60}\$)[\s\S]*?\1|--[^\n]*|\/\*[\s\S]*?\*\//g,
];

/** A hint, never a guarantee: the query's SQL or the tool's name holds a word that changes data. */
export const looksLikeWrite = (source: LiveSource): boolean => {
  if (source.kind === 'web') return false;
  const words = source.tool
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z]+/);
  if (words.some((word) => TOOL_WRITES.has(word))) return true;
  if (source.language !== 'sql') return false;
  const query = canonicalText(source.query);
  return SQL_SKIPS.some((skip) => (query.replace(skip, ' ').match(/[A-Za-z_]\w*/g) ?? []).some((word) => SQL_WRITES.has(word.toUpperCase())));
};

// ---- web addresses ----

export const ADDRESS_KEY_REFUSED = 'This address looks like it carries a key. Design Chamber keeps addresses in plain files, so use a source through the agent instead.';
export const ADDRESS_INVALID = "This isn't a web address Design Chamber can fetch.";
export const ADDRESS_PARAM_REFUSED = 'A parameter can only fill a value after the question mark in an address, and has to be one the source lists.';

/** Compared without dashes and underscores. */
const KEY_NAMES: ReadonlySet<string> = new Set(
  'key apikey accesskey accesstoken token auth authtoken authorization bearer secret clientsecret password passwd pwd pass sig signature xamzsignature xamzcredential xamzsecuritytoken xgoogsignature xgoogcredential session sessionid jwt privatetoken oauthtoken refreshtoken codeverifier'.split(' '),
);

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text.replace(/\+/g, ' '));
  } catch {
    return text;
  }
};

const namesKey = (name: string): boolean =>
  name.split(/[[\].]/).some((piece) => {
    const snake = piece.trim().replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
    return KEY_NAMES.has(snake.replace(/[-_]/g, '')) || /[-_](key|token|secret)$/.test(snake);
  });

/** True when the address has a sign-in, a parameter named like a key, or a value shaped like one. Not for redirects (§5.1). */
export const addressCarriesKey = (url: string): boolean => {
  if (!URL.canParse(url)) return false;
  const parsed = new URL(url);
  if (parsed.username !== '' || parsed.password !== '') return true;
  const names = [parsed.search, parsed.hash].flatMap((part) => part.slice(1).split(/[&;]/)).map((pair) => decoded(pair.split('=')[0] ?? ''));
  if (names.some(namesKey)) return true;
  // The secret scan skips what follows `data:`, which would be a way to hide one here.
  const whole = `${parsed.href} ${decoded(parsed.href)}`.replace(/data:/gi, ' ');
  return /eyJ[\w-]+\.[\w-]+\.[\w-]+/.test(whole) || findSecretShapes(whole).length > 0;
};

export type FilledAddress = { ok: true; url: string } | { ok: false; message: string };

const PLACEHOLDER = /\{([a-z_][a-z0-9_]{0,31})\}/g;
/** The same with the braces as the URL parser writes them in a path. */
const PLACEHOLDER_ANYWHERE = /(?:\{|%7B)[a-z_][a-z0-9_]{0,31}(?:\}|%7D)/i;

/**
 * The address to fetch: every `{name}` replaced by its value (the approved default when none is given). A placeholder
 * may stand only inside a query value, and a value is encoded, so it can't change the host, the path or another
 * parameter. `url` and `params` come from `readApproval`. `values` empty is also the check of an address on the sheet.
 */
export const fillAddress = (url: string, params: readonly Param[], values: Readonly<Record<string, ParamValue>>): FilledAddress => {
  const refuse = (message: string): FilledAddress => ({ ok: false, message });
  if (!URL.canParse(url)) return refuse(ADDRESS_INVALID);
  const parsed = new URL(canonicalUrl(url));
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return refuse(ADDRESS_INVALID);
  if (addressCarriesKey(url)) return refuse(ADDRESS_KEY_REFUSED);
  if (PLACEHOLDER_ANYWHERE.test(`${parsed.origin}${parsed.pathname}`)) return refuse(ADDRESS_PARAM_REFUSED);
  const checked = checkParams(params, values);
  if (checked === null) return refuse(FILTER_REFUSED);
  const known = new Map(checked);
  const pairs: string[] = [];
  for (const pair of parsed.search.slice(1).split('&')) {
    const equals = pair.indexOf('=');
    const name = equals < 0 ? pair : pair.slice(0, equals + 1);
    const value = equals < 0 ? '' : pair.slice(equals + 1);
    if (PLACEHOLDER_ANYWHERE.test(name) || [...value.matchAll(PLACEHOLDER)].some((match) => !known.has(match[1] ?? ''))) return refuse(ADDRESS_PARAM_REFUSED);
    try {
      pairs.push(name + value.replace(PLACEHOLDER, (_, param: string) => encodeURIComponent(String(known.get(param)))));
    } catch {
      // Half a surrogate pair can't be written in an address.
      return refuse(FILTER_REFUSED);
    }
  }
  if (parsed.search !== '') parsed.search = pairs.join('&');
  return addressCarriesKey(parsed.href) ? refuse(ADDRESS_KEY_REFUSED) : { ok: true, url: parsed.href };
};
