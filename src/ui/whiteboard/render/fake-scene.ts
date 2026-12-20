// A stand-in scene behind `ScenePort` until the shared scene builder (`src/shared/board/scene/*`, WP-W1-A2) lands:
// enough of each W1 item (sticky, text, shape, section, connector, picture placeholder, unknown) to build and
// measure the renderer against. Its colours are board content (the W-D5 palette's stand-in), not chrome. Text is
// laid out with a fixed advance per character and is bounded by the box, so a 100 KB string costs what fits.

import { stripDisplayControls } from '../../../shared/display-text.ts';
import type { BoardConnectorEnd, BoardItem, BoardPage, RichText } from '../../../shared/board/schema.ts';
import { boxOfPoints, centerOf, finiteOr, frameAabb, growBox, type Box, type Frame, type Point } from '../../model/board/geometry.ts';
import type { ItemScene, Paint, ScenePort, ScenePrimitive, SceneContext, TextLine } from './scene-port.ts';

type Swatch = { light: Paint; dark: Paint };
const BLOCKS: Record<string, Swatch> = {
  yellow: { light: '#ffe58a', dark: '#6e5a12' },
  orange: { light: '#ffc58f', dark: '#7a4316' },
  pink: { light: '#ffbdd6', dark: '#7a2c4b' },
  green: { light: '#bfe6ae', dark: '#2f5a26' },
  blue: { light: '#b3d8ff', dark: '#1f4a78' },
  purple: { light: '#d8c4ff', dark: '#4a3380' },
  gray: { light: '#e3e3e0', dark: '#3d3d3a' },
  white: { light: '#ffffff', dark: '#2a2a28' },
};
const INK: Record<string, Swatch> = {
  ink: { light: '#1f1f1d', dark: '#f1efe9' },
  terracotta: { light: '#b3501a', dark: '#f0956a' },
  blue: { light: '#2a64c4', dark: '#8ab8ff' },
  green: { light: '#3d7a2a', dark: '#93d27c' },
  purple: { light: '#6a3fc4', dark: '#c3a8ff' },
  white: { light: '#ffffff', dark: '#ffffff' },
};
const HEX = /^#[0-9a-f]{6}$/i;
const block = (name: unknown, mode: 'light' | 'dark', fallback = 'yellow'): Paint => {
  if (typeof name === 'string' && HEX.test(name)) return name;
  const swatch = (typeof name === 'string' ? BLOCKS[name] : undefined) ?? BLOCKS[fallback];
  return swatch ? swatch[mode] : '#ffe58a';
};
const ink = (name: unknown, mode: 'light' | 'dark'): Paint => {
  if (typeof name === 'string' && HEX.test(name)) return name;
  const swatch = (typeof name === 'string' ? INK[name] : undefined) ?? INK.ink;
  return swatch ? swatch[mode] : '#1f1f1d';
};
const onBlock = (mode: 'light' | 'dark'): Paint => (mode === 'light' ? '#1f1f1d' : '#f6f4ee');

const SANS = 'Inter, system-ui, sans-serif';
const FAMILIES: Record<string, string> = { sans: SANS, serif: 'Georgia, serif', mono: 'ui-monospace, monospace', hand: 'Comic Sans MS, cursive' };
const NAMED_SIZES: Record<string, number> = { s: 14, m: 20, l: 32, xl: 48, xxl: 72 };

const DEFAULT_SIZE: Record<string, { w: number; h: number }> = {
  sticky: { w: 200, h: 200 },
  text: { w: 240, h: 40 },
  shape: { w: 160, h: 100 },
  section: { w: 800, h: 600 },
  image: { w: 320, h: 240 },
  video: { w: 320, h: 180 },
  table: { w: 360, h: 160 },
};

/** Rich text as plain lines (the shared `runsToPlain` replaces this). Display controls are stripped. */
export const plainText = (text: RichText | undefined): string => {
  if (typeof text === 'string') return stripDisplayControls(text);
  if (!text || typeof text !== 'object' || !Array.isArray(text.blocks)) return '';
  const lines: string[] = [];
  for (const b of text.blocks) {
    if (!b || !Array.isArray(b.runs)) continue;
    let line = '';
    for (const run of b.runs) if (run && typeof run.t === 'string') line += run.t;
    lines.push(b.type === 'li' ? `• ${line}` : b.type === 'check' ? `${b.checked === true ? '☑' : '☐'} ${line}` : line);
    if (lines.length > 500) break;
  }
  return stripDisplayControls(lines.join('\n'));
};

const isWide = (code: number): boolean => (code >= 0x1100 && code <= 0x115f) || (code >= 0x2e80 && code <= 0xa4cf) || (code >= 0xac00 && code <= 0xd7a3) || (code >= 0xf900 && code <= 0xfaff) || (code >= 0xfe30 && code <= 0xfe4f) || (code >= 0xff00 && code <= 0xff60) || code >= 0x1f300;
const advance = (ch: string, size: number): number => {
  const code = ch.codePointAt(0) ?? 32;
  if (isWide(code)) return size;
  if (ch === ' ') return size * 0.28;
  if (/[il.,:;'|!]/.test(ch)) return size * 0.3;
  if (/[mwMW@]/.test(ch)) return size * 0.85;
  if (/[A-Z]/.test(ch)) return size * 0.66;
  return size * 0.55;
};

/**
 * Lines that fit `width`, at most `maxLines`; breaks after spaces, inside a word only when the word alone is too wide.
 * Reads at most what fits, so a huge string is cheap. `clipped` says text was left out.
 */
export const layoutLines = (text: string, size: number, width: number, maxLines: number): { lines: Array<{ text: string; w: number }>; clipped: boolean } => {
  const lines: Array<{ text: string; w: number }> = [];
  const limit = Math.max(1, maxLines);
  let line = '';
  let lineW = 0;
  let word = '';
  let wordW = 0;
  const push = (): boolean => {
    lines.push({ text: line.trimEnd(), w: lineW });
    line = '';
    lineW = 0;
    return lines.length >= limit;
  };
  const chars = Array.from(text.length > 200_000 ? text.slice(0, 200_000) : text);
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i] ?? '';
    if (ch === '\n' || ch === '\r') {
      line += word;
      lineW += wordW;
      word = '';
      wordW = 0;
      if (push()) return { lines, clipped: i < chars.length - 1 };
      continue;
    }
    const a = advance(ch, size);
    if (ch === ' ') {
      line += word + ch;
      lineW += wordW + a;
      word = '';
      wordW = 0;
      continue;
    }
    if (lineW + wordW + a > width && line.length > 0) {
      if (push()) return { lines, clipped: true };
    }
    if (wordW + a > width && word.length > 0) {
      line = word;
      lineW = wordW;
      word = '';
      wordW = 0;
      if (push()) return { lines, clipped: true };
    }
    word += ch;
    wordW += a;
  }
  line += word;
  lineW += wordW;
  if (line.length > 0 || lines.length === 0) lines.push({ text: line, w: lineW });
  return { lines, clipped: false };
};

type TextBox = { box: Box; size: number; family: string; weight?: number; paint: Paint; align: 'left' | 'center' | 'right'; valign: 'top' | 'middle' | 'bottom'; title?: boolean };

const textPrim = (text: string, t: TextBox): ScenePrimitive | null => {
  if (text.length === 0) return null;
  const lineH = t.size * 1.3;
  const maxLines = Math.max(1, Math.floor(t.box.h / lineH));
  const { lines } = layoutLines(text, t.size, Math.max(t.size, t.box.w), maxLines);
  const total = lines.length * lineH;
  const top = t.valign === 'top' ? t.box.y : t.valign === 'bottom' ? t.box.y + t.box.h - total : t.box.y + (t.box.h - total) / 2;
  const placed: TextLine[] = lines.map((l, i) => ({
    text: l.text,
    w: l.w,
    x: t.align === 'left' ? t.box.x : t.align === 'right' ? t.box.x + t.box.w - l.w : t.box.x + (t.box.w - l.w) / 2,
    y: top + i * lineH + t.size * 0.95,
  }));
  return { kind: 'text', lines: placed, family: t.family, size: t.size, weight: t.weight ?? 400, italic: false, paint: t.paint, title: t.title };
};

const frameOfItem = (item: BoardItem, placed: Box | undefined): Frame => {
  const size = DEFAULT_SIZE[item.type] ?? { w: 160, h: 100 };
  return {
    x: finiteOr(item.x, placed?.x ?? 0),
    y: finiteOr(item.y, placed?.y ?? 0),
    w: Math.max(1, finiteOr(item.w, placed?.w ?? size.w)),
    h: Math.max(1, finiteOr(item.h, placed?.h ?? size.h)),
    rotation: finiteOr(item.rotation, 0),
  };
};

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

const endPoint = (end: BoardConnectorEnd | undefined, toward: Point, ctx: SceneContext): { p: Point; item: string | null } => {
  if (end && typeof end === 'object' && 'item' in end && typeof end.item === 'string') {
    const f = ctx.frameOf(end.item);
    if (f) {
      // Straight: from the item's centre toward the other end, clipped at its box.
      const c = centerOf(f);
      const dx = toward.x - c.x;
      const dy = toward.y - c.y;
      const tx = dx === 0 ? Infinity : f.w / 2 / Math.abs(dx);
      const ty = dy === 0 ? Infinity : f.h / 2 / Math.abs(dy);
      const t = Math.min(tx, ty, 1);
      return { p: { x: c.x + dx * t, y: c.y + dy * t }, item: end.item };
    }
    return { p: toward, item: end.item };
  }
  if (end && typeof end === 'object' && 'x' in end) return { p: { x: finiteOr(end.x, 0), y: finiteOr(end.y, 0) }, item: null };
  return { p: toward, item: null };
};

const endCenter = (end: BoardConnectorEnd | undefined, ctx: SceneContext): Point => {
  if (end && typeof end === 'object' && 'item' in end && typeof end.item === 'string') {
    const f = ctx.frameOf(end.item);
    if (f) return centerOf(f);
  }
  if (end && typeof end === 'object' && 'x' in end) return { x: finiteOr(end.x, 0), y: finiteOr(end.y, 0) };
  return { x: 0, y: 0 };
};

const buildConnector = (item: BoardItem, ctx: SceneContext): ItemScene => {
  const raw = item as BoardItem & { from?: BoardConnectorEnd; to?: BoardConnectorEnd; route?: string; label?: string; line?: { color?: string; weight?: number; style?: string }; heads?: { start?: string; end?: string } };
  const a = endPoint(raw.from, endCenter(raw.to, ctx), ctx);
  const b = endPoint(raw.to, endCenter(raw.from, ctx), ctx);
  const points: Point[] =
    raw.route === 'elbow' ? [a.p, { x: (a.p.x + b.p.x) / 2, y: a.p.y }, { x: (a.p.x + b.p.x) / 2, y: b.p.y }, b.p] : [a.p, b.p];
  const mode = ctx.look.mode;
  const paint = ink(raw.line?.color, mode);
  const width = raw.line?.weight === 4 ? 4 : raw.line?.weight === 1 ? 1 : 2;
  const missing = [raw.from, raw.to].some((e) => e && typeof e === 'object' && 'item' in e && typeof e.item === 'string' && !ctx.has(e.item));
  const dash = raw.line?.style === 'dashed' || missing ? [8, 6] : raw.line?.style === 'dotted' ? [2, 5] : undefined;
  const prims: ScenePrimitive[] = [];
  const commands = points.map((p, i) => (i === 0 ? (['M', p.x, p.y] as const) : (['L', p.x, p.y] as const)));
  prims.push({ kind: 'path', commands, stroke: { paint, width, dash } });
  const last = points[points.length - 1];
  const prev = points[points.length - 2];
  if (raw.heads?.end !== 'none' && last && prev) {
    const ang = Math.atan2(last.y - prev.y, last.x - prev.x);
    const len = 10 + width * 2;
    const l = { x: last.x - len * Math.cos(ang - 0.45), y: last.y - len * Math.sin(ang - 0.45) };
    const r = { x: last.x - len * Math.cos(ang + 0.45), y: last.y - len * Math.sin(ang + 0.45) };
    prims.push({ kind: 'path', commands: [['M', l.x, l.y], ['L', last.x, last.y], ['L', r.x, r.y], ['Z']], fill: paint, stroke: { paint, width: 1 } });
  }
  const label = str(raw.label);
  if (label) {
    const text = stripDisplayControls(label).slice(0, 200);
    const mid = { x: (a.p.x + b.p.x) / 2, y: (a.p.y + b.p.y) / 2 };
    const size = 14;
    const { lines } = layoutLines(text, size, 240, 2);
    const w = Math.max(...lines.map((l) => l.w), 10) + 12;
    const h = lines.length * size * 1.3 + 6;
    const bg = mode === 'light' ? '#fdfcfa' : '#1d1b1a';
    prims.push({ kind: 'rect', x: mid.x - w / 2, y: mid.y - h / 2, w, h, radius: 4, fill: bg });
    const t = textPrim(text, { box: { x: mid.x - w / 2 + 6, y: mid.y - h / 2 + 3, w: w - 12, h: h - 6 }, size, family: SANS, paint, align: 'center', valign: 'middle' });
    if (t) prims.push(t);
  }
  const pathBox = growBox(boxOfPoints(points), width + 12);
  const ends = [a.item, b.item].filter((id): id is string => id !== null);
  return {
    id: item.id,
    frame: { ...boxOfPoints(points), rotation: 0 },
    aabb: pathBox,
    hit: { kind: 'line', points, width },
    ends,
    locked: item.lock === true,
    parent: typeof item.in === 'string' && ctx.has(item.in) ? item.in : null,
    prims,
  };
};

export const createFakeScene = (): ScenePort => ({
  place: (page: BoardPage) => {
    const out = new Map<string, Box>();
    let x = 0;
    let y = 0;
    let rowH = 0;
    let bottom = 0;
    for (const item of page.items) if (typeof item.y === 'number' && Number.isFinite(item.y)) bottom = Math.max(bottom, item.y + finiteOr(item.h, 200));
    y = bottom + 80;
    for (const item of page.items) {
      if (item.type === 'connector') continue;
      if (typeof item.x === 'number' && typeof item.y === 'number') continue;
      const size = DEFAULT_SIZE[item.type] ?? { w: 160, h: 100 };
      const w = finiteOr(item.w, size.w);
      const h = finiteOr(item.h, size.h);
      if (x > 0 && x + w > 1600) {
        x = 0;
        y += rowH + 40;
        rowH = 0;
      }
      out.set(item.id, { x, y, w, h });
      x += w + 40;
      rowH = Math.max(rowH, h);
    }
    return out;
  },
  build: (item, placed, ctx) => {
    if (item.type === 'connector') return buildConnector(item, ctx);
    const mode = ctx.look.mode;
    const frame = frameOfItem(item, placed);
    const prims: ScenePrimitive[] = [];
    const parent = typeof item.in === 'string' && ctx.has(item.in) ? item.in : null;
    const base = { id: item.id, frame, aabb: frameAabb(frame), locked: item.lock === true, parent };
    const rec = item as BoardItem & Record<string, unknown>;
    switch (item.type) {
      case 'sticky': {
        prims.push({ kind: 'rect', x: frame.x, y: frame.y, w: frame.w, h: frame.h, radius: 3, fill: block(rec.color, mode), shadow: true });
        const t = textPrim(plainText(rec.text as RichText | undefined), { box: growBox(frame, -16), size: rec.size === 's' ? 16 : rec.size === 'l' ? 28 : 20, family: SANS, paint: onBlock(mode), align: 'center', valign: 'middle' });
        if (t) prims.push(t);
        return { ...base, hit: { kind: 'box' }, prims };
      }
      case 'text': {
        const size = typeof rec.size === 'number' ? Math.min(400, Math.max(8, rec.size)) : (NAMED_SIZES[str(rec.size) ?? 'm'] ?? 20);
        const align = rec.align === 'center' || rec.align === 'right' ? rec.align : 'left';
        const t = textPrim(plainText(rec.text as RichText | undefined), { box: frame, size, family: FAMILIES[str(rec.font) ?? 'sans'] ?? SANS, paint: ink(rec.color, mode), align, valign: 'top' });
        if (t) prims.push(t);
        return { ...base, hit: { kind: 'box' }, prims };
      }
      case 'shape': {
        const kind = str(rec.shape) ?? 'rect';
        const fillMode = str(rec.fill) ?? 'fill';
        const line = (rec.line ?? {}) as { color?: string; weight?: number; style?: string };
        const fill = fillMode === 'fill' ? block(rec.color, mode, 'blue') : undefined;
        const stroke = fillMode === 'hollow' ? undefined : { paint: line.color ? ink(line.color, mode) : fillMode === 'outline' ? block(rec.color, mode, 'blue') : ink('ink', mode), width: line.weight === 4 ? 4 : line.weight === 1 ? 1 : 2, dash: line.style === 'dashed' ? [8, 6] : line.style === 'dotted' ? [2, 5] : undefined };
        if (kind === 'ellipse') prims.push({ kind: 'ellipse', x: frame.x, y: frame.y, w: frame.w, h: frame.h, fill, stroke });
        else if (kind === 'diamond')
          prims.push({ kind: 'path', commands: [['M', frame.x + frame.w / 2, frame.y], ['L', frame.x + frame.w, frame.y + frame.h / 2], ['L', frame.x + frame.w / 2, frame.y + frame.h], ['L', frame.x, frame.y + frame.h / 2], ['Z']], fill, stroke });
        else prims.push({ kind: 'rect', x: frame.x, y: frame.y, w: frame.w, h: frame.h, radius: kind === 'rounded' ? Math.min(20, frame.w / 4, frame.h / 4) : 0, fill, stroke });
        const valign = rec.valign === 'top' || rec.valign === 'bottom' ? rec.valign : 'middle';
        const align = rec.align === 'left' || rec.align === 'right' ? rec.align : 'center';
        const t = textPrim(plainText(rec.text as RichText | undefined), { box: growBox(frame, -10), size: 18, family: SANS, paint: fillMode === 'fill' ? onBlock(mode) : ink('ink', mode), align, valign });
        if (t) prims.push(t);
        const hit = kind === 'ellipse' ? ({ kind: 'ellipse' } as const) : kind === 'diamond' ? ({ kind: 'diamond' } as const) : ({ kind: 'box' } as const);
        return { ...base, hit, prims };
      }
      case 'section': {
        const title = stripDisplayControls(str(rec.title) ?? 'Section').slice(0, 200);
        const titleBox: Box = { x: frame.x, y: frame.y - 34, w: Math.max(80, frame.w), h: 30 };
        prims.push({ kind: 'rect', x: frame.x, y: frame.y, w: frame.w, h: frame.h, radius: 8, fill: block(rec.color ?? 'gray', mode), stroke: { paint: mode === 'light' ? '#c9c6bf' : '#4a4743', width: 1 } });
        const t = textPrim(title, { box: { x: titleBox.x + 2, y: titleBox.y, w: titleBox.w - 4, h: titleBox.h }, size: 18, weight: 600, family: SANS, paint: ink('ink', mode), align: 'left', valign: 'middle', title: true });
        if (t) prims.push(t);
        const aabb = frameAabb({ ...frame, y: titleBox.y, h: frame.h + 34 });
        return { ...base, aabb, hit: { kind: 'section', title: titleBox }, prims };
      }
      case 'image':
      case 'video': {
        prims.push({ kind: 'placeholder', x: frame.x, y: frame.y, w: frame.w, h: frame.h, label: item.type === 'image' ? 'Picture' : 'Video', fill: mode === 'light' ? '#ecebe7' : '#2b2a28', ink: mode === 'light' ? '#6b6a63' : '#a3a199' });
        return { ...base, hit: { kind: 'box' }, prims };
      }
      default: {
        const label = `Unknown item: ${stripDisplayControls(item.type).slice(0, 40)}`;
        prims.push({ kind: 'placeholder', x: frame.x, y: frame.y, w: frame.w, h: frame.h, label, fill: mode === 'light' ? '#ecebe7' : '#2b2a28', ink: mode === 'light' ? '#6b6a63' : '#a3a199' });
        return { ...base, hit: { kind: 'box' }, prims };
      }
    }
  },
});
