// W7: the agent's vector drawings (documentation/specs/phase-4-whiteboard-technical.md "Vectors"). Path data is read by
// our own grammar (`M L H V C S Q T A Z`, either case) into the same commands the scene draws, so no SVG markup, no
// reference, no style and no script can come through: what is drawn is numbers, two colour names and a width.
//
// The input is untrusted: one forward pass with no regular expression, every number finite and inside the board, and
// caps on the text, the commands, the layers and the paths. Pure.
//
// Coordinates are relative to the item's x, y, in board units.

import {
  BOARD_COORD_MAX,
  BOARD_ILLUSTRATION_LAYER_BYTES_MAX,
  BOARD_ILLUSTRATION_LAYERS_MAX,
  BOARD_ILLUSTRATION_PATHS_MAX,
  BOARD_VECTOR_COMMANDS_MAX,
} from '../limits.ts';
import { isBoardColor, isObject, own } from './parse.ts';
import type { Box, PathCommand } from './scene/shapes.ts';
import type { BoardColor, IllustrationItem } from './schema.ts';

/** Commands drawn for one illustration, all layers together. */
export const VECTOR_TOTAL_COMMANDS_MAX = 100_000;
export const VECTOR_WIDTH_DEFAULT = 2;
export const VECTOR_WIDTH_MAX = 400;
export const VECTOR_FILL_DEFAULT: BoardColor = 'ink';

export type PathDataResult = { ok: true; commands: PathCommand[] } | { ok: false; error: string };

/** Numbers each command takes, per repeat. */
const ARGUMENTS: Readonly<Record<string, number>> = Object.freeze({ M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 });

class Bad extends Error {}

const isDigit = (c: string | undefined): boolean => c !== undefined && c >= '0' && c <= '9';
const isBlank = (c: string | undefined): boolean => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f';

class Scanner {
  at = 0;
  readonly d: string;

  constructor(d: string) {
    this.d = d;
  }

  blanks(): void {
    while (isBlank(this.d[this.at])) this.at += 1;
  }

  fail(what: string): never {
    throw new Bad(`The path data ${what} at character ${this.at + 1}.`);
  }

  /** Whether a number starts here. */
  numberNext(): boolean {
    const c = this.d[this.at];
    return isDigit(c) || c === '-' || c === '+' || c === '.';
  }

  private digits(): number {
    const from = this.at;
    while (isDigit(this.d[this.at])) this.at += 1;
    return this.at - from;
  }

  number(): number {
    const from = this.at;
    if (this.d[this.at] === '-' || this.d[this.at] === '+') this.at += 1;
    let count = this.digits();
    if (this.d[this.at] === '.') {
      this.at += 1;
      count += this.digits();
    }
    if (count === 0) this.fail('needs a number');
    if (this.d[this.at] === 'e' || this.d[this.at] === 'E') {
      this.at += 1;
      if (this.d[this.at] === '-' || this.d[this.at] === '+') this.at += 1;
      if (this.digits() === 0) this.fail('has a number with no exponent');
    }
    const value = Number(this.d.slice(from, this.at));
    if (!Number.isFinite(value) || Math.abs(value) > BOARD_COORD_MAX) this.fail('has a number outside the board');
    return value;
  }

  /** An arc's flag: one `0` or `1`, which may touch what follows. */
  flag(): number {
    const c = this.d[this.at];
    if (c !== '0' && c !== '1') this.fail('needs 0 or 1');
    this.at += 1;
    return c === '1' ? 1 : 0;
  }

  /** Blanks and at most one comma between two arguments; true when there was a comma. */
  separator(): boolean {
    this.blanks();
    if (this.d[this.at] !== ',') return false;
    this.at += 1;
    this.blanks();
    return true;
  }
}

type Point = readonly [number, number];

const angle = (ux: number, uy: number, vx: number, vy: number): number => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);

/**
 * An SVG arc as cubic curves, at most a quarter turn each (SVG 1.1 appendix F.6, centre from the end points). A radius
 * of zero is a straight line; radii too small to reach the end point are scaled up, as SVG does.
 */
const arc = (from: Point, to: Point, radiusX: number, radiusY: number, degrees: number, large: number, sweep: number): PathCommand[] => {
  if (from[0] === to[0] && from[1] === to[1]) return [];
  let rx = Math.abs(radiusX);
  let ry = Math.abs(radiusY);
  if (rx === 0 || ry === 0) return [['L', to[0], to[1]]];
  const turn = ((degrees % 360) * Math.PI) / 180;
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  const dx = (from[0] - to[0]) / 2;
  const dy = (from[1] - to[1]) / 2;
  const x1 = cos * dx + sin * dy;
  const y1 = -sin * dx + cos * dy;
  const reach = Math.sqrt((x1 / rx) ** 2 + (y1 / ry) ** 2);
  if (!Number.isFinite(reach)) return [['L', to[0], to[1]]];
  if (reach > 1) {
    rx *= reach;
    ry *= reach;
  }
  // In the ellipse's own units (the circle case), so huge and tiny radii don't overflow.
  const px = x1 / rx;
  const py = y1 / ry;
  const square = px * px + py * py;
  if (square === 0) return [['L', to[0], to[1]]];
  const root = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (1 - square) / square));
  const cxp = root * py * rx;
  const cyp = -root * px * ry;
  const cx = cos * cxp - sin * cyp + (from[0] + to[0]) / 2;
  const cy = sin * cxp + cos * cyp + (from[1] + to[1]) / 2;
  const ux = (x1 - cxp) / rx;
  const uy = (y1 - cyp) / ry;
  const start = angle(1, 0, ux, uy);
  let delta = angle(ux, uy, (-x1 - cxp) / rx, (-y1 - cyp) / ry);
  if (sweep === 0 && delta > 0) delta -= Math.PI * 2;
  else if (sweep === 1 && delta < 0) delta += Math.PI * 2;
  const count = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2) - 1e-9));
  const step = delta / count;
  const k = (4 / 3) * Math.tan(step / 4);
  const at = (t: number): { x: number; y: number; dx: number; dy: number } => {
    const c = Math.cos(t);
    const s = Math.sin(t);
    return { x: cx + rx * c * cos - ry * s * sin, y: cy + rx * c * sin + ry * s * cos, dx: -rx * s * cos - ry * c * sin, dy: -rx * s * sin + ry * c * cos };
  };
  const out: PathCommand[] = [];
  let p = at(start);
  for (let n = 1; n <= count; n += 1) {
    const q = at(start + step * n);
    // The last curve ends exactly where the data says.
    const end: Point = n === count ? to : [q.x, q.y];
    out.push(['C', p.x + k * p.dx, p.y + k * p.dy, q.x - k * q.dx, q.y - k * q.dy, end[0], end[1]]);
    p = q;
  }
  return out;
};

const read = (d: string): PathCommand[] => {
  const scan = new Scanner(d);
  const out: PathCommand[] = [];
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  /** The last control point, for `S` (after a cubic) and `T` (after a quadratic). */
  let cubic: Point | null = null;
  let quad: Point | null = null;
  let closed = false;

  const push = (command: PathCommand): void => {
    if (out.length >= BOARD_VECTOR_COMMANDS_MAX) scan.fail(`has more than ${BOARD_VECTOR_COMMANDS_MAX.toLocaleString('en-US')} commands`);
    for (let n = 1; n < command.length; n += 1) if (!(Math.abs(command[n] as number) <= BOARD_COORD_MAX)) scan.fail('goes outside the board');
    out.push(command);
  };

  scan.blanks();
  while (scan.at < d.length) {
    const letter = d[scan.at] as string;
    const name = letter.toUpperCase();
    if (!Object.hasOwn(ARGUMENTS, name)) scan.fail('has something that is not a path command');
    if (out.length === 0 && name !== 'M') scan.fail('must start with M');
    const relative = letter !== name;
    const takes = ARGUMENTS[name] as number;
    scan.at += 1;
    scan.blanks();

    if (name === 'Z') {
      push(['Z']);
      x = startX;
      y = startY;
      cubic = quad = null;
      closed = true;
      continue;
    }

    for (let repeat = 0; ; repeat += 1) {
      const n: number[] = [];
      for (let i = 0; i < takes; i += 1) {
        if (i > 0) scan.separator();
        n.push(name === 'A' && (i === 3 || i === 4) ? scan.flag() : scan.number());
      }
      const ox = relative ? x : 0;
      const oy = relative ? y : 0;
      const move = name === 'M' && repeat === 0;
      // Drawing on after `Z` starts a new part at the old start; say so, for renderers that need the `M`.
      if (closed && !move) push(['M', startX, startY]);
      closed = false;
      let nextCubic: Point | null = null;
      let nextQuad: Point | null = null;
      if (name === 'M' || name === 'L' || name === 'H' || name === 'V') {
        const toX = name === 'V' ? x : ox + (n[0] as number);
        const toY = name === 'H' ? y : name === 'V' ? oy + (n[0] as number) : oy + (n[1] as number);
        // Further pairs after `M` are lines.
        push([move ? 'M' : 'L', toX, toY]);
        x = toX;
        y = toY;
        if (move) {
          startX = x;
          startY = y;
        }
      } else if (name === 'C' || name === 'S') {
        const first: Point = name === 'C' ? [ox + (n[0] as number), oy + (n[1] as number)] : cubic === null ? [x, y] : [2 * x - cubic[0], 2 * y - cubic[1]];
        const at = name === 'C' ? 2 : 0;
        const second: Point = [ox + (n[at] as number), oy + (n[at + 1] as number)];
        const to: Point = [ox + (n[at + 2] as number), oy + (n[at + 3] as number)];
        push(['C', first[0], first[1], second[0], second[1], to[0], to[1]]);
        nextCubic = second;
        [x, y] = to;
      } else if (name === 'Q' || name === 'T') {
        const control: Point = name === 'Q' ? [ox + (n[0] as number), oy + (n[1] as number)] : quad === null ? [x, y] : [2 * x - quad[0], 2 * y - quad[1]];
        const at = name === 'Q' ? 2 : 0;
        const to: Point = [ox + (n[at] as number), oy + (n[at + 1] as number)];
        push(['Q', control[0], control[1], to[0], to[1]]);
        nextQuad = control;
        [x, y] = to;
      } else {
        const to: Point = [ox + (n[5] as number), oy + (n[6] as number)];
        for (const command of arc([x, y], to, n[0] as number, n[1] as number, n[2] as number, n[3] as number, n[4] as number)) push(command);
        [x, y] = to;
      }
      cubic = nextCubic;
      quad = nextQuad;

      const comma = scan.separator();
      if (scan.numberNext()) continue;
      if (comma) scan.fail('has a comma with no number after it');
      break;
    }
  }
  return out;
};

/** Path data as drawing commands, absolute, or one sentence saying what is wrong with it. */
export const parsePathData = (d: string): PathDataResult => {
  if (d.length > BOARD_ILLUSTRATION_LAYER_BYTES_MAX) return { ok: false, error: 'The path data is too long.' };
  try {
    return { ok: true, commands: read(d) };
  } catch (error) {
    if (error instanceof Bad) return { ok: false, error: error.message };
    throw error;
  }
};

// ---- an illustration ----

/** One path ready to draw: these keys are the whole attribute list. Colours are board colour names or values. */
export type VectorShape = { layer: number; commands: PathCommand[]; fill?: BoardColor; stroke?: BoardColor; width: number };

export type IllustrationDrawing = {
  /** In drawing order: the first layer first. */
  shapes: VectorShape[];
  /** Around everything drawn, control points and strokes included; null when nothing is drawn. */
  bounds: Box | null;
  /** One sentence for each path or part left out (the first 20). */
  problems: string[];
};

const PROBLEMS_MAX = 20;

const color = (value: unknown): BoardColor | undefined => (isBoardColor(value) ? value : undefined);
const finite = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= BOARD_COORD_MAX ? value : 0);

/** The visible layers of an illustration as shapes, placed at its x, y. A path that can't be read is left out. */
export const drawIllustration = (item: IllustrationItem): IllustrationDrawing => {
  const record = item as unknown as Record<string, unknown>;
  const x = finite(own(record, 'x'));
  const y = finite(own(record, 'y'));
  const shapes: VectorShape[] = [];
  const problems: string[] = [];
  const say = (sentence: string): void => {
    if (problems.length < PROBLEMS_MAX) problems.push(sentence);
  };
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  let paths = 0;
  let total = 0;

  const layers = own(record, 'layers');
  if (!Array.isArray(layers)) return { shapes, bounds: null, problems: ['This illustration has no layers.'] };
  if (layers.length > BOARD_ILLUSTRATION_LAYERS_MAX) say(`Only the first ${BOARD_ILLUSTRATION_LAYERS_MAX} layers are drawn.`);

  for (let l = 0; l < Math.min(layers.length, BOARD_ILLUSTRATION_LAYERS_MAX); l += 1) {
    const layer: unknown = layers[l];
    if (!isObject(layer) || own(layer, 'visible') === false) continue;
    const list = own(layer, 'paths');
    if (!Array.isArray(list)) continue;
    const recolor = color(own(layer, 'recolor'));
    let bytes = 0;
    for (const path of list as unknown[]) {
      paths += 1;
      if (paths > BOARD_ILLUSTRATION_PATHS_MAX) {
        say(`Only the first ${BOARD_ILLUSTRATION_PATHS_MAX.toLocaleString('en-US')} paths are drawn.`);
        break;
      }
      if (!isObject(path)) continue;
      const d = own(path, 'd');
      if (typeof d !== 'string') continue;
      bytes += d.length;
      if (bytes > BOARD_ILLUSTRATION_LAYER_BYTES_MAX) {
        say(`Layer ${l + 1} has too much path data; the rest of it is not drawn.`);
        break;
      }
      const parsed = parsePathData(d);
      if (!parsed.ok) {
        say(parsed.error);
        continue;
      }
      if (parsed.commands.length === 0) continue;
      if (total + parsed.commands.length > VECTOR_TOTAL_COMMANDS_MAX) {
        say('This drawing is too detailed; part of it is not drawn.');
        continue;
      }

      const given = own(path, 'width');
      const width = typeof given === 'number' && Number.isFinite(given) ? Math.min(VECTOR_WIDTH_MAX, Math.max(0, given)) : VECTOR_WIDTH_DEFAULT;
      let fill = color(own(path, 'fill'));
      const stroke = color(own(path, 'stroke'));
      if (fill === undefined && stroke === undefined) fill = VECTOR_FILL_DEFAULT;
      const paintedFill = fill === undefined ? undefined : (recolor ?? fill);
      const paintedStroke = stroke === undefined || width === 0 ? undefined : (recolor ?? stroke);
      if (paintedFill === undefined && paintedStroke === undefined) continue;

      total += parsed.commands.length;
      const half = paintedStroke === undefined ? 0 : width / 2;
      const commands = parsed.commands.map((command): PathCommand => {
        const moved: (string | number)[] = [command[0]];
        for (let n = 1; n < command.length; n += 2) {
          const px = (command[n] as number) + x;
          const py = (command[n + 1] as number) + y;
          moved.push(px, py);
          left = Math.min(left, px - half);
          top = Math.min(top, py - half);
          right = Math.max(right, px + half);
          bottom = Math.max(bottom, py + half);
        }
        return moved as unknown as PathCommand;
      });
      shapes.push({ layer: l, commands, width, ...(paintedFill === undefined ? {} : { fill: paintedFill }), ...(paintedStroke === undefined ? {} : { stroke: paintedStroke }) });
    }
    if (paths > BOARD_ILLUSTRATION_PATHS_MAX) break;
  }
  return { shapes, bounds: shapes.length === 0 ? null : { x: left, y: top, w: right - left, h: bottom - top }, problems };
};

// ---- an illustration laid in its own coordinates ----

export type IllustrationArt = {
  /** Relative to the item's x, y. */
  shapes: VectorShape[];
  /**
   * The drawing's natural box, relative to the item's x, y: what `w` and `h` stretch. Points only, so 0, 0 in a path is
   * the item's x, y; it starts further left or higher only when a path does. Null when nothing is drawn.
   */
  box: Box | null;
  /** The furthest a line reaches past the box: half the widest one. */
  overhang: number;
  problems: string[];
};

/** Reading path data is the slow part and an item is rebuilt on every move, so one drawing per `layers` list is kept. */
const artByLayers = new WeakMap<object, IllustrationArt>();

export const illustrationArt = (item: object): IllustrationArt => {
  const layers = own(item as Record<string, unknown>, 'layers');
  const known = Array.isArray(layers) ? artByLayers.get(layers) : undefined;
  if (known !== undefined) return known;
  // Safe: `drawIllustration` checks every value it reads; at 0, 0 the shapes come out relative.
  const { shapes, problems } = drawIllustration({ id: '', type: 'illustration', layers } as unknown as IllustrationItem);
  let left = 0;
  let top = 0;
  let right = 0;
  let bottom = 0;
  let overhang = 0;
  for (const shape of shapes) {
    if (shape.stroke !== undefined) overhang = Math.max(overhang, shape.width / 2);
    for (const command of shape.commands) {
      for (let n = 1; n < command.length; n += 2) {
        left = Math.min(left, command[n] as number);
        top = Math.min(top, command[n + 1] as number);
        right = Math.max(right, command[n] as number);
        bottom = Math.max(bottom, command[n + 1] as number);
      }
    }
  }
  const x = Math.floor(left);
  const y = Math.floor(top);
  const box = shapes.length === 0 ? null : { x, y, w: Math.max(1, Math.ceil(right) - x), h: Math.max(1, Math.ceil(bottom) - y) };
  const art: IllustrationArt = { shapes, box, overhang, problems };
  if (Array.isArray(layers)) artByLayers.set(layers, art);
  return art;
};
