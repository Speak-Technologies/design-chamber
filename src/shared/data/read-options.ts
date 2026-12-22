// How a file or an answer is read, checked: a request's body and the signed live.json give the same options.

import type { ReadOptions } from './types.ts';

const ALLOWED: Readonly<Record<string, ReadonlySet<unknown>>> = {
  header: new Set([true, false]),
  delimiter: new Set([',', ';', '\t', '|']),
  decimal: new Set(['.', ',']),
  dateOrder: new Set(['dmy', 'mdy', 'ymd']),
  encoding: new Set(['utf-8', 'utf-16le', 'utf-16be', 'windows-1252']),
};

/** The options, or the first name that is unknown or holds a value that isn't allowed. */
export const parseReadOptions = (value: Record<string, unknown>): { ok: true; read: ReadOptions } | { ok: false; key: string } => {
  const bad = Object.keys(value).find((key) => !Object.hasOwn(ALLOWED, key) || ALLOWED[key]?.has(value[key]) !== true);
  // Safe: every key and value was checked against ALLOWED just above.
  return bad === undefined ? { ok: true, read: { ...value } as ReadOptions } : { ok: false, key: bad };
};
