// The bundled faces' metrics, decoded from metrics.generated.ts on first use (documentation/specs/
// phase-4-whiteboard-technical.md AD-2). Pure, no DOM, no canvas: the panel, the service and the `dc` CLI read the
// same numbers, so a line breaks in the same place in the editor, the check picture and an export.

import type { FaceId } from './faces.ts';
import { FACE_METRICS, type FaceMetricsData } from './metrics.generated.ts';

/** The width string's alphabet (scripts/gen-board-metrics.mjs writes with the same one). */
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const REPEAT = '.';

export type FaceMetrics = {
  readonly id: FaceId;
  readonly unitsPerEm: number;
  /** In em (font units / unitsPerEm). Positive; the descender is below the baseline. */
  readonly ascent: number;
  readonly descent: number;
  readonly lineGap: number;
  readonly xHeight: number;
  readonly capHeight: number;
  /** Advance in em of a covered code point, or undefined when the face does not map it. */
  advance(codePoint: number): number | undefined;
};

const digit = (char: string | undefined): number => {
  const value = char === undefined ? -1 : B64.indexOf(char);
  if (value < 0) throw new Error('metrics.generated.ts: a width string holds a character outside its alphabet');
  return value;
};

/** `cover` and `widths` as code point → advance in font units. Throws on a malformed string (a build bug). */
export const decodeAdvances = (cover: readonly number[], widths: string): Map<number, number> => {
  const values: number[] = [];
  for (let i = 0; i < widths.length; ) {
    if (widths[i] === REPEAT) {
      const previous = values[values.length - 1];
      if (previous === undefined) throw new Error('metrics.generated.ts: a width string starts with a repeat');
      const count = digit(widths[i + 1]) * 64 + digit(widths[i + 2]);
      for (let n = 0; n < count; n += 1) values.push(previous);
      i += 3;
    } else {
      values.push(digit(widths[i]) * 64 + digit(widths[i + 1]));
      i += 2;
    }
  }
  const map = new Map<number, number>();
  let at = 0;
  for (let r = 0; r + 1 < cover.length; r += 2) {
    const start = cover[r] ?? 0;
    const length = cover[r + 1] ?? 0;
    for (let n = 0; n < length; n += 1) {
      const value = values[at];
      if (value === undefined) throw new Error('metrics.generated.ts: fewer widths than covered code points');
      map.set(start + n, value);
      at += 1;
    }
  }
  if (at !== values.length) throw new Error('metrics.generated.ts: more widths than covered code points');
  return map;
};

const decode = (id: FaceId, data: FaceMetricsData): FaceMetrics => {
  const upm = data.unitsPerEm;
  const advances = decodeAdvances(data.cover, data.widths);
  return Object.freeze({
    id,
    unitsPerEm: upm,
    ascent: data.ascender / upm,
    descent: data.descender / upm,
    lineGap: data.lineGap / upm,
    xHeight: data.xHeight / upm,
    capHeight: data.capHeight / upm,
    advance: (codePoint: number): number | undefined => {
      const units = advances.get(codePoint);
      return units === undefined ? undefined : units / upm;
    },
  });
};

const decoded = new Map<FaceId, FaceMetrics>();

/** The decoded metrics of one bundled face (decoded once, then kept). */
export const faceMetrics = (id: FaceId): FaceMetrics => {
  const known = decoded.get(id);
  if (known !== undefined) return known;
  const made = decode(id, FACE_METRICS[id]);
  decoded.set(id, made);
  return made;
};
