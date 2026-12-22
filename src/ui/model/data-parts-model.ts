// Editing parts and pinning comments by hand on a data page (documentation/specs/phase-5-data-plan.md T13): which chart
// types a part can be shown as, whether it can move, and which point of a part a comment pin belongs to. A pin is kept
// by data (series, x value, row), never by pixels, so it stays on "March, EU" when a bar chart becomes a line. Pure.

import { applyDataEdits, type DataEdit } from '../../shared/data/edit-ops.ts';
import type { DataCommentAnchor, DataJson, Part, TraceRef } from '../../shared/data/types.ts';
import { DATA_ID_PATTERN } from '../../shared/limits.ts';
import { ANCHOR_TEXT_MAX } from '../../shared/limits.ts';
import { DATA_ANCHOR_KEY_MAX } from '../../shared/data/anchor.ts';

export type RawPart = Record<string, unknown> & { id: string; kind: string; hidden?: boolean };

const isRec = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The parts of a definition (untrusted) that have an id and a kind. */
export const rawPartsOf = (definition: unknown): RawPart[] => {
  const parts = isRec(definition) ? definition.parts : null;
  if (!Array.isArray(parts)) return [];
  return parts.filter((part): part is RawPart => isRec(part) && typeof part.id === 'string' && DATA_ID_PATTERN.test(part.id) && typeof part.kind === 'string').slice(0, 10_000);
};

export const rawPartOf = (definition: unknown, id: string): RawPart | null => rawPartsOf(definition).find((part) => part.id === id) ?? null;

export const SHOW_AS_LABEL: Readonly<Record<string, string>> = { line: 'Line chart', area: 'Area chart', bar: 'Bar chart', scatter: 'Scatter chart', donut: 'Donut' };

const CHARTS = ['bar', 'line', 'area'] as const;
const SWITCHABLE = new Set(['line', 'area', 'bar', 'scatter', 'combo', 'donut']);

/** The x values are numbers or dates, so a scatter chart has somewhere to put each dot. */
const xIsMeasured = (data: unknown): boolean => {
  if (!isRec(data) || !isRec(data.x)) return false;
  const format = data.x.format;
  const type = isRec(format) ? format.type : null;
  if (type === 'date' || type === 'datetime' || type === 'number') return true;
  const values = data.x.values;
  return Array.isArray(values) && values.length > 0 && values.every((value) => typeof value === 'number');
};

/** No value is below zero: a slice of a donut can't be negative. */
const noNegatives = (data: unknown): boolean => {
  if (!isRec(data) || !Array.isArray(data.series)) return true;
  return data.series.every((one) => !isRec(one) || !Array.isArray(one.values) || one.values.every((value) => typeof value !== 'number' || value >= 0));
};

const canApply = (definition: unknown, ops: readonly DataEdit[]): boolean => {
  if (!isRec(definition) || !Array.isArray(definition.parts)) return false;
  try {
    const raw = structuredClone(definition) as Record<string, unknown>;
    // Safe: applyDataEdits only reads part ids from the definition; anything else it needs it checks in `raw`.
    return applyDataEdits(raw, definition as unknown as DataJson, ops).ok;
  } catch {
    return false;
  }
};

/**
 * The other ways this part can be drawn, and only the ones that fit its data: bar, line and area fit any chart; a
 * scatter needs numbers or dates along the bottom; a donut needs one value, no series, no date buckets and nothing
 * below zero. `data` is the part's result, or null when there is none yet (then only the safe three are offered).
 */
export const showAsChoices = (definition: unknown, id: string, data: unknown): Part['kind'][] => {
  const part = rawPartOf(definition, id);
  if (part === null || !SWITCHABLE.has(part.kind)) return [];
  const candidates: Part['kind'][] = [...CHARTS];
  if (xIsMeasured(data)) candidates.push('scatter');
  if (noNegatives(data)) candidates.push('donut');
  return candidates.filter((kind) => kind !== part.kind && canApply(definition, [{ op: 'show-as', part: id, kind }]));
};

/** Whether "Move up" or "Move down" would do something. */
export const canMove = (definition: unknown, id: string, dir: 'up' | 'down'): boolean => canApply(definition, [{ op: 'move', part: id, dir }]);

/** The parts the user has hidden, in page order, each with a name to bring it back by. */
export const hiddenPartsOf = (definition: unknown): { id: string; name: string }[] =>
  rawPartsOf(definition)
    .filter((part) => part.hidden === true)
    .map((part) => {
      const title = typeof part.title === 'string' && part.title.trim() !== '' ? part.title.trim() : typeof part.text === 'string' ? part.text.trim().split('\n')[0] : '';
      const name = title === undefined || title === '' ? part.id : title;
      return { id: part.id, name: name.length > 40 ? `${name.slice(0, 39).trimEnd()}…` : name };
    });

const keyText = (value: string | number): string => String(value).slice(0, DATA_ANCHOR_KEY_MAX);

/** The point a number on a chart or table stands for; null for a headline number (the comment is on the part). */
export const pointOfRef = (ref: TraceRef): DataCommentAnchor['point'] => {
  if (ref.slot !== 'point' && ref.slot !== 'cell') return null;
  const key = ref.key;
  if (ref.slot === 'cell') return { series: key.column === undefined ? null : keyText(key.column), x: null, row: key.row === undefined ? null : keyText(key.row) };
  return { series: key.series === undefined ? null : keyText(key.series), x: key.x === undefined ? null : typeof key.x === 'number' ? key.x : keyText(key.x), row: key.row === undefined ? null : keyText(key.row) };
};

/** Whether a drawn number is the point a pin was put on, whatever kind of chart draws it now. */
export const markIsPoint = (ref: TraceRef, point: NonNullable<DataCommentAnchor['point']>): boolean => {
  const own = pointOfRef(ref);
  if (own === null) return false;
  return own.series === point.series && String(own.x ?? '') === String(point.x ?? '') && own.row === point.row;
};

/** The anchor a new comment is saved with. */
export const anchorOf = (part: string, ref: TraceRef | null, label: string): DataCommentAnchor => ({
  part,
  point: ref === null ? null : pointOfRef(ref),
  label: label.slice(0, ANCHOR_TEXT_MAX),
});

/** The point in words ("March, EU"), as the message to the agent says it. */
export const pointWords = (point: DataCommentAnchor['point']): string => {
  if (point === null) return '';
  return [point.x === null ? null : String(point.x), point.series, point.row === null ? null : `row ${point.row}`].filter((bit): bit is string => bit !== null && bit !== '').join(', ');
};
