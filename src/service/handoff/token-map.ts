// B16-2 token map (documentation/specs/phase-3-technical.md AD-13): which design tokens a project token
// already has by value. The project is read only, by the systems scan the service already runs for drift
// (`runInternal('drift', ...)`, its own caps and walker); this file is the pure match. Values compare
// after `normaliseValue` (trimmed, hex lower-cased), light value to light value, first three matches
// listed; rows capped at `HANDOFF_TOKEN_MAP_ROWS_MAX`.

import type { HandoffTokenMatch } from '../../shared/agent/handoff-prompt.ts';
import { HANDOFF_TOKEN_MAP_ROWS_MAX } from '../../shared/limits.ts';
import type { SystemToken } from '../../shared/types.ts';
import { normaliseValue } from '../../shared/css-normalise.ts';

const MATCHES_SHOWN = 3;

/** A project token; `system` marks one of the linked repo-backed design system (`file` is then its folder). */
export type ProjectToken = { name: string; light: string | null; file: string; system?: boolean };

export type TokenMap = { rows: HandoffTokenMatch[]; unmatched: string[]; found: boolean; more: number };

export const matchTokens = (design: readonly SystemToken[], project: readonly ProjectToken[]): TokenMap => {
  if (project.length === 0) return { rows: [], unmatched: [], found: false, more: 0 };
  const byValue = new Map<string, ProjectToken[]>();
  for (const token of project) {
    if (token.light === null) continue;
    const key = normaliseValue(token.light);
    if (key === '') continue;
    const list = byValue.get(key) ?? [];
    list.push(token);
    byValue.set(key, list);
  }
  const rows: HandoffTokenMatch[] = [];
  const unmatched: string[] = [];
  let shown = 0;
  let more = 0;
  for (const token of design) {
    const value = token.light?.text ?? null;
    if (value === null) continue;
    if (shown >= HANDOFF_TOKEN_MAP_ROWS_MAX) {
      more += 1;
      continue;
    }
    shown += 1;
    const matches = byValue.get(normaliseValue(value)) ?? [];
    if (matches.length === 0) unmatched.push(token.name);
    else rows.push({ token: token.name, value, matches: matches.slice(0, MATCHES_SHOWN).map((match) => ({ name: match.name, file: match.file, ...(match.system === true ? { system: true } : {}) })) });
  }
  return { rows, unmatched, found: true, more };
};
