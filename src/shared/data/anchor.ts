// A comment on a data page (documentation/specs/phase-4-data-technical.md AD-D17): the comment's `type-anchor`
// points at a part, or at one point of it (a bar, a slice, a table row), by data, never by pixels, so a bar chart
// switched to a line keeps its pin on "March, EU". Stored in `.chamber/artifact-state.json` like every new type's
// comments (contract A.2); the shape is `DataCommentAnchor`.
//
// `parseDataAnchor` reads a stored anchor (the file is untrusted): known keys only are kept, every string cleaned of
// controls and capped, the whole at most `ARTIFACT_ANCHOR_MAX_BYTES`; anything else drops the comment.
// `parseDataAnchorInput` is the stricter reader for a new comment as a request sends it: an unknown key or an
// over-long string refuses it instead of being trimmed away. Pure; the service's adapter, the chat prompt and the
// guest fake all use these.

import { stripDisplayControls } from '../display-text.ts';
import { ANCHOR_TEXT_MAX, ARTIFACT_ANCHOR_MAX_BYTES, DATA_ID_PATTERN } from '../limits.ts';
import type { JsonObject } from '../types.ts';
import { utf8Bytes } from './data-json.ts';
import type { DataCommentAnchor } from './types.ts';

/** A point's keys are data from the page (a series name, an x value, a row id), capped like trace keys. */
export const DATA_ANCHOR_KEY_MAX = 120;

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);
const keysWithin = (value: Rec, keys: readonly string[]): boolean => Object.keys(value).every((key) => keys.includes(key));
const ANCHOR_KEYS = ['part', 'point', 'label'] as const;
const POINT_KEYS = ['series', 'x', 'row'] as const;

/** One line, no control or direction character, at most `max`. */
const clean = (text: string, max: number): string => stripDisplayControls(text.replace(/\s+/g, ' ')).replace(/ {2,}/g, ' ').trim().slice(0, max);

const keyOf = (value: unknown, allowNumber: boolean): string | number | null | undefined => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return clean(value, DATA_ANCHOR_KEY_MAX);
  if (allowNumber && typeof value === 'number' && Number.isFinite(value)) return value;
  return undefined;
};

/** A stored anchor, rebuilt from its known keys only, or null (the comment is dropped). */
export const parseDataAnchor = (raw: unknown): JsonObject | null => {
  if (!isRec(raw) || typeof raw.part !== 'string' || !DATA_ID_PATTERN.test(raw.part) || typeof raw.label !== 'string') return null;
  let point: DataCommentAnchor['point'] = null;
  if (raw.point !== null && raw.point !== undefined) {
    if (!isRec(raw.point)) return null;
    const series = keyOf(raw.point.series, false);
    const x = keyOf(raw.point.x, true);
    const row = keyOf(raw.point.row, false);
    if (series === undefined || x === undefined || row === undefined || typeof series === 'number' || typeof row === 'number') return null;
    point = { series, x, row };
  }
  const anchor: DataCommentAnchor = { part: raw.part, point, label: clean(raw.label, ANCHOR_TEXT_MAX) };
  if (utf8Bytes(JSON.stringify(anchor)) > ARTIFACT_ANCHOR_MAX_BYTES) return null;
  // Safe: a DataCommentAnchor is plain JSON by construction.
  return anchor as unknown as JsonObject;
};

/** A new comment's anchor as a request sends it: strict, known keys only, nothing over its cap. Null refuses it. */
export const parseDataAnchorInput = (raw: unknown): JsonObject | null => {
  if (!isRec(raw) || !keysWithin(raw, ANCHOR_KEYS)) return null;
  if (typeof raw.label !== 'string' || raw.label.length > ANCHOR_TEXT_MAX) return null;
  if (raw.point !== null) {
    if (!isRec(raw.point) || !keysWithin(raw.point, POINT_KEYS)) return null;
    for (const key of POINT_KEYS) {
      const value = raw.point[key];
      if (value === undefined) return null;
      if (typeof value === 'string' && value.length > DATA_ANCHOR_KEY_MAX) return null;
    }
  }
  return parseDataAnchor(raw);
};

/** The anchor's place in plain words for the agent: the part, then the point ("March, EU", "row s_ab12cd34ef"). */
export const dataAnchorWords = (anchor: DataCommentAnchor): string => {
  const point = anchor.point;
  if (point === null) return '';
  const bits = [point.x === null ? null : String(point.x), point.series, point.row === null ? null : `row ${point.row}`].filter((bit): bit is string => bit !== null && bit !== '');
  return bits.join(', ');
};
