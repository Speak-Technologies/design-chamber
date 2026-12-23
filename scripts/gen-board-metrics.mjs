// Writes src/shared/board/fonts/metrics.generated.ts from the bundled board fonts (documentation/specs/
// phase-4-whiteboard-technical.md AD-2 "Text layout without a browser"). Run it after any change under
// src/shared/board/fonts/files/:  node scripts/gen-board-metrics.mjs
// test/shared/board/text-layout.test.ts regenerates into memory and fails when the committed file differs.
//
// Reads each WOFF2 itself (table directory, one brotli stream, then the head, hhea, maxp, OS/2, cmap and hmtx
// tables), so no font library is needed and the panel, the service and the `dc` CLI all lay text out from the
// same numbers. Only what layout needs is kept: units per em, the vertical metrics, and the advance width of every
// mapped code point. Kerning is not read: every renderer draws with kerning and ligatures off (faces.ts).

import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';

import { BOARD_FACES } from '../src/shared/board/fonts/faces.ts';

export class BoardMetricsError extends Error {}

// WOFF2 §5.1: the 63 known table tags, by flag index.
const KNOWN_TAGS = [
  'cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT',
  'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH',
  'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar',
  'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill',
];
const DECOMPRESSED_MAX = 16 * 1024 * 1024;

/** A bounds-checked big-endian reader over one table. */
const reader = (bytes, name) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const need = (at, size) => {
    if (at < 0 || at + size > bytes.byteLength) throw new BoardMetricsError(`${name}: read past the end at ${at}`);
  };
  return {
    length: bytes.byteLength,
    u8: (at) => (need(at, 1), view.getUint8(at)),
    u16: (at) => (need(at, 2), view.getUint16(at)),
    i16: (at) => (need(at, 2), view.getInt16(at)),
    u32: (at) => (need(at, 4), view.getUint32(at)),
  };
};

/** The decompressed sfnt tables of one WOFF2 file, by tag. */
export const woff2Tables = (bytes, name) => {
  const r = reader(bytes, name);
  if (r.length < 48 || String.fromCharCode(r.u8(0), r.u8(1), r.u8(2), r.u8(3)) !== 'wOF2') throw new BoardMetricsError(`${name}: not a WOFF2 font`);
  if (r.u32(4) === 0x74746366) throw new BoardMetricsError(`${name}: font collections are not supported`);
  const numTables = r.u16(12);
  const totalCompressedSize = r.u32(20);
  let at = 48;
  const base128 = () => {
    let value = 0;
    for (let i = 0; i < 5; i += 1) {
      const byte = r.u8(at);
      at += 1;
      if (i === 0 && byte === 0x80) throw new BoardMetricsError(`${name}: bad UIntBase128`);
      value = value * 128 + (byte & 0x7f);
      if ((byte & 0x80) === 0) return value;
    }
    throw new BoardMetricsError(`${name}: UIntBase128 too long`);
  };
  const entries = [];
  for (let i = 0; i < numTables; i += 1) {
    const flags = r.u8(at);
    at += 1;
    let tag;
    if ((flags & 0x3f) === 0x3f) {
      tag = String.fromCharCode(r.u8(at), r.u8(at + 1), r.u8(at + 2), r.u8(at + 3));
      at += 4;
    } else {
      tag = KNOWN_TAGS[flags & 0x3f];
    }
    const version = (flags >> 6) & 3;
    const origLength = base128();
    const transformed = tag === 'glyf' || tag === 'loca' ? version === 0 : version !== 0;
    const length = transformed ? base128() : origLength;
    entries.push({ tag, version, transformed, length });
  }
  if (at + totalCompressedSize > r.length) throw new BoardMetricsError(`${name}: the compressed data is cut short`);
  const data = brotliDecompressSync(bytes.subarray(at, at + totalCompressedSize), { maxOutputLength: DECOMPRESSED_MAX });
  const tables = new Map();
  let offset = 0;
  for (const entry of entries) {
    if (offset + entry.length > data.byteLength) throw new BoardMetricsError(`${name}: table ${entry.tag} is cut short`);
    tables.set(entry.tag, { bytes: data.subarray(offset, offset + entry.length), version: entry.version, transformed: entry.transformed });
    offset += entry.length;
  }
  return tables;
};

const table = (tables, tag, name) => {
  const found = tables.get(tag);
  if (found === undefined) throw new BoardMetricsError(`${name}: no ${tag} table`);
  return found;
};

/** code point → glyph id, from the best Unicode cmap subtable (format 12 first, then format 4). */
const readCmap = (bytes, name) => {
  const r = reader(bytes, `${name} cmap`);
  const count = r.u16(2);
  const subtables = [];
  for (let i = 0; i < count; i += 1) {
    const platform = r.u16(4 + i * 8);
    const encoding = r.u16(6 + i * 8);
    const offset = r.u32(8 + i * 8);
    subtables.push({ platform, encoding, offset, format: r.u16(offset) });
  }
  const unicode = (s) => s.platform === 0 || (s.platform === 3 && (s.encoding === 1 || s.encoding === 10));
  const chosen = subtables.find((s) => unicode(s) && s.format === 12) ?? subtables.find((s) => unicode(s) && s.format === 4);
  if (chosen === undefined) throw new BoardMetricsError(`${name}: no Unicode cmap (format 4 or 12)`);
  const map = new Map();
  const o = chosen.offset;
  if (chosen.format === 12) {
    const groups = r.u32(o + 12);
    for (let g = 0; g < groups; g += 1) {
      const start = r.u32(o + 16 + g * 12);
      const end = r.u32(o + 20 + g * 12);
      const glyph = r.u32(o + 24 + g * 12);
      if (end < start || end > 0x10ffff) throw new BoardMetricsError(`${name}: bad cmap group`);
      for (let cp = start; cp <= end; cp += 1) map.set(cp, glyph + (cp - start));
    }
  } else {
    const segCount = r.u16(o + 6) / 2;
    const ends = o + 14;
    const starts = ends + segCount * 2 + 2;
    const deltas = starts + segCount * 2;
    const rangeOffsets = deltas + segCount * 2;
    for (let s = 0; s < segCount; s += 1) {
      const end = r.u16(ends + s * 2);
      const start = r.u16(starts + s * 2);
      const delta = r.i16(deltas + s * 2);
      const rangeOffsetAt = rangeOffsets + s * 2;
      const rangeOffset = r.u16(rangeOffsetAt);
      for (let cp = start; cp <= end && cp !== 0xffff; cp += 1) {
        let glyph;
        if (rangeOffset === 0) glyph = (cp + delta) & 0xffff;
        else {
          const raw = r.u16(rangeOffsetAt + rangeOffset + (cp - start) * 2);
          glyph = raw === 0 ? 0 : (raw + delta) & 0xffff;
        }
        map.set(cp, glyph);
      }
    }
  }
  return map;
};

/** Advance width of every glyph, from hmtx as stored (WOFF2 transform 0 or 1; both start with the advances). */
const readAdvances = (hmtx, numberOfHMetrics, numGlyphs, name) => {
  const r = reader(hmtx.bytes, `${name} hmtx`);
  const advances = new Array(numGlyphs);
  for (let g = 0; g < numGlyphs; g += 1) {
    const index = Math.min(g, numberOfHMetrics - 1);
    advances[g] = hmtx.transformed ? r.u16(1 + index * 2) : r.u16(index * 4);
  }
  return advances;
};

/** The layout numbers of one face. */
export const faceMetrics = (bytes, name) => {
  const tables = woff2Tables(bytes, name);
  const head = reader(table(tables, 'head', name).bytes, `${name} head`);
  const hhea = reader(table(tables, 'hhea', name).bytes, `${name} hhea`);
  const maxp = reader(table(tables, 'maxp', name).bytes, `${name} maxp`);
  const os2 = reader(table(tables, 'OS/2', name).bytes, `${name} OS/2`);
  const unitsPerEm = head.u16(18);
  if (unitsPerEm < 16 || unitsPerEm > 16384) throw new BoardMetricsError(`${name}: unitsPerEm ${unitsPerEm} is out of range`);
  const numberOfHMetrics = hhea.u16(34);
  const numGlyphs = maxp.u16(4);
  if (numberOfHMetrics < 1 || numberOfHMetrics > numGlyphs) throw new BoardMetricsError(`${name}: bad numberOfHMetrics`);
  // Chrome lines text up with the OS/2 typo metrics when USE_TYPO_METRICS (fsSelection bit 7) is set, else hhea.
  const useTypo = (os2.u16(62) & 0x80) !== 0;
  const ascender = useTypo ? os2.i16(68) : hhea.i16(4);
  const descender = useTypo ? os2.i16(70) : hhea.i16(6);
  const lineGap = useTypo ? os2.i16(72) : hhea.i16(8);
  const os2Version = os2.u16(0);
  const xHeight = os2Version >= 2 ? os2.i16(86) : Math.round(unitsPerEm * 0.5);
  const capHeight = os2Version >= 2 ? os2.i16(88) : Math.round(unitsPerEm * 0.7);
  const advances = readAdvances(table(tables, 'hmtx', name), numberOfHMetrics, numGlyphs, name);
  const cmap = readCmap(table(tables, 'cmap', name).bytes, name);
  const widths = [...cmap.entries()]
    .filter(([cp, glyph]) => glyph !== 0 && glyph < numGlyphs && cp > 0)
    .sort((a, b) => a[0] - b[0])
    .map(([cp, glyph]) => [cp, advances[glyph]]);
  return { unitsPerEm, ascender, descender: Math.abs(descender), lineGap, xHeight, capHeight, missing: advances[0], widths };
};

// The width string's alphabet (layout.ts decodes with the same one): two characters per width, 0 to 4095.
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const REPEAT = '.';
const WIDTH_MAX = 64 * 64 - 1;
const two = (n) => B64[n >> 6] + B64[n & 63];

/**
 * `[cp, w]` pairs (sorted) as the two parts layout.ts decodes: `cover`, the covered code points as `start, length`
 * pairs, and `widths`, one two-character width per covered code point in order, where `.` plus a two-character
 * count repeats the previous width that many more times.
 */
export const encodeAdvances = (widths) => {
  const cover = [];
  for (let i = 0; i < widths.length; ) {
    let j = i;
    while (j + 1 < widths.length && widths[j + 1][0] === widths[j][0] + 1) j += 1;
    cover.push(widths[i][0], j - i + 1);
    i = j + 1;
  }
  let text = '';
  for (let i = 0; i < widths.length; ) {
    const w = widths[i][1];
    if (!Number.isInteger(w) || w < 0 || w > WIDTH_MAX) throw new BoardMetricsError(`Board metrics: advance ${w} does not fit the width string`);
    let j = i;
    while (j + 1 < widths.length && widths[j + 1][1] === w && j - i < WIDTH_MAX) j += 1;
    const extra = j - i;
    text += two(w) + (extra >= 2 ? REPEAT + two(extra) : extra === 1 ? two(w) : '');
    i = j + 1;
  }
  return { cover, widths: text };
};

const wrapNumbers = (numbers, indent) => {
  const lines = [];
  let line = '';
  for (const n of numbers) {
    const piece = `${n},`;
    if (line.length + piece.length + (line === '' ? 0 : 1) > 110) {
      lines.push(line);
      line = piece;
    } else line = line === '' ? piece : `${line} ${piece}`;
  }
  if (line !== '') lines.push(line);
  return lines.map((l) => `${indent}${l}`).join('\n');
};

const wrapString = (text, indent) => {
  const lines = [];
  for (let i = 0; i < text.length; i += 100) lines.push(`${indent}'${text.slice(i, i + 100)}'`);
  return lines.length === 0 ? `${indent}''` : lines.join(' +\n');
};

/** The text of metrics.generated.ts for the fonts under `filesDir`. Deterministic: same files, same text. */
export async function generateBoardMetrics({ filesDir }) {
  const parts = [];
  const covers = new Map(); // cover numbers joined → const name, so faces of one family share one list
  for (const face of BOARD_FACES) {
    let bytes;
    try {
      bytes = await readFile(path.join(filesDir, ...face.file.split('/')));
    } catch (error) {
      throw new BoardMetricsError(`Board metrics: ${face.file} could not be read (${error instanceof Error ? error.message : String(error)}).`);
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const m = faceMetrics(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), face.file);
    const encoded = encodeAdvances(m.widths);
    const coverKey = encoded.cover.join(',');
    if (!covers.has(coverKey)) covers.set(coverKey, { name: `COVER_${covers.size + 1}`, numbers: encoded.cover });
    const coverName = covers.get(coverKey).name;
    parts.push(
      [
        `  '${face.id}': {`,
        `    file: '${face.file}',`,
        `    sha256: '${sha256}',`,
        `    unitsPerEm: ${m.unitsPerEm},`,
        `    ascender: ${m.ascender},`,
        `    descender: ${m.descender},`,
        `    lineGap: ${m.lineGap},`,
        `    xHeight: ${m.xHeight},`,
        `    capHeight: ${m.capHeight},`,
        `    missing: ${m.missing},`,
        `    cover: ${coverName},`,
        `    widths:`,
        `${wrapString(encoded.widths, '      ')},`,
        `  },`,
      ].join('\n'),
    );
  }
  const coverConsts = [...covers.values()].map(({ name, numbers }) => `const ${name}: readonly number[] = [\n${wrapNumbers(numbers, '  ')}\n];\n`);
  return [
    '// Generated by scripts/gen-board-metrics.mjs from src/shared/board/fonts/files/. Do not edit by hand: change',
    '// the fonts, then run `node scripts/gen-board-metrics.mjs`. test/shared/board/text-layout.test.ts fails when',
    '// this file and the fonts disagree. Units are font units. `cover` lists the mapped code points as',
    '// `start, length` pairs; `widths` holds one two-character width per covered code point, in order, where `.`',
    '// and a two-character count repeats the previous width (layout.ts decodes it). Vertical metrics are positive',
    '// (the descender is below the baseline).',
    '',
    "import type { FaceId } from './faces.ts';",
    '',
    ...coverConsts,
    'export type FaceMetricsData = {',
    '  readonly file: string;',
    '  readonly sha256: string;',
    '  readonly unitsPerEm: number;',
    '  readonly ascender: number;',
    '  readonly descender: number;',
    '  readonly lineGap: number;',
    '  readonly xHeight: number;',
    '  readonly capHeight: number;',
    '  /** Advance of glyph 0 (.notdef). */',
    '  readonly missing: number;',
    '  readonly cover: readonly number[];',
    '  readonly widths: string;',
    '};',
    '',
    'export const FACE_METRICS: Readonly<Record<FaceId, FaceMetricsData>> = {',
    ...parts,
    '};',
    '',
  ].join('\n');
}

const here = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_FILES_DIR = path.join(here, '..', 'src', 'shared', 'board', 'fonts', 'files');
export const DEFAULT_OUTPUT = path.join(here, '..', 'src', 'shared', 'board', 'fonts', 'metrics.generated.ts');

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await writeFile(DEFAULT_OUTPUT, await generateBoardMetrics({ filesDir: DEFAULT_FILES_DIR }));
    process.stdout.write(`Wrote ${path.relative(process.cwd(), DEFAULT_OUTPUT)}\n`);
  } catch (error) {
    if (!(error instanceof BoardMetricsError)) throw error;
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
}
