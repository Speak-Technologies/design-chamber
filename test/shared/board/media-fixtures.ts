// Small, valid media files built byte by byte for the media tests: headers only, enough for the sniffer
// (src/shared/board/media-sniff.ts) to read a size, a length and a codec. Nothing here decodes as a real picture.

const u16be = (n: number): number[] => [(n >>> 8) & 0xff, n & 0xff];
const u32be = (n: number): number[] => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const u16le = (n: number): number[] => [n & 0xff, (n >>> 8) & 0xff];
const u24le = (n: number): number[] => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff];
const ascii = (text: string): number[] => [...text].map((ch) => ch.charCodeAt(0));
const bytes = (...parts: (number[] | Uint8Array)[]): Uint8Array => {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

// ---- pictures ----

const pngChunk = (type: string, data: number[]): number[] => [...u32be(data.length), ...ascii(type), ...data, 0, 0, 0, 0];

export const png = (width: number, height: number, options: { animated?: boolean; tail?: string } = {}): Uint8Array =>
  bytes(
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    pngChunk('IHDR', [...u32be(width), ...u32be(height), 8, 6, 0, 0, 0]),
    options.animated === true ? pngChunk('acTL', [...u32be(2), ...u32be(0)]) : [],
    pngChunk('IDAT', [0x78, 0x9c, 0x63, 0x00, 0x00]),
    pngChunk('IEND', []),
    options.tail === undefined ? [] : ascii(options.tail),
  );

export const jpeg = (width: number, height: number): Uint8Array =>
  bytes(
    [0xff, 0xd8],
    [0xff, 0xe0, ...u16be(16), ...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0],
    [0xff, 0xc0, ...u16be(17), 8, ...u16be(height), ...u16be(width), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1],
    [0xff, 0xd9],
  );

export const webpVp8x = (width: number, height: number, options: { animated?: boolean } = {}): Uint8Array =>
  bytes(ascii('RIFF'), u32be(0), ascii('WEBP'), ascii('VP8X'), [10, 0, 0, 0], [options.animated === true ? 0x02 : 0, 0, 0, 0], u24le(width - 1), u24le(height - 1));

export const webpVp8l = (width: number, height: number): Uint8Array => {
  const w = width - 1;
  const h = height - 1;
  return bytes(ascii('RIFF'), u32be(0), ascii('WEBP'), ascii('VP8L'), [5, 0, 0, 0], [0x2f, w & 0xff, ((w >> 8) & 0x3f) | ((h & 0x03) << 6), (h >> 2) & 0xff, (h >> 10) & 0x0f]);
};

const gifFrame = (width: number, height: number): number[] => [0x2c, 0, 0, 0, 0, ...u16le(width), ...u16le(height), 0, 2, 2, 0x4c, 0x01, 0];

export const gif = (width: number, height: number, frames = 1): Uint8Array =>
  bytes(ascii('GIF89a'), u16le(width), u16le(height), [0, 0, 0], ...Array.from({ length: frames }, () => [0x21, 0xf9, 4, 0, 10, 0, 0, 0, ...gifFrame(width, height)]), [0x3b]);

const box = (type: string, ...content: (number[] | Uint8Array)[]): Uint8Array => {
  const body = bytes(...content);
  return bytes(u32be(8 + body.length), ascii(type), body);
};
const fullBox = (type: string, version: number, ...content: (number[] | Uint8Array)[]): Uint8Array => box(type, [version, 0, 0, 0], ...content);

export const ftyp = (major: string, compatible: string[]): Uint8Array => box('ftyp', ascii(major), u32be(0), ...compatible.map(ascii));

export const avif = (width: number, height: number, options: { sequence?: boolean } = {}): Uint8Array =>
  bytes(
    ftyp(options.sequence === true ? 'avis' : 'avif', ['avif', 'mif1', 'miaf']),
    fullBox('meta', 0, fullBox('hdlr', 0, u32be(0), ascii('pict'), new Uint8Array(13)), box('iprp', box('ipco', fullBox('ispe', 0, u32be(width), u32be(height))))),
  );

export const heic = (): Uint8Array => bytes(ftyp('heic', ['mif1', 'heic']), fullBox('meta', 0, fullBox('hdlr', 0, u32be(0), ascii('pict'), new Uint8Array(13))));

export const svg = (body = '<rect width="10" height="10"/>'): Uint8Array =>
  new TextEncoder().encode(`<?xml version="1.0"?>\n<!-- a comment -->\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${body}</svg>\n`);

// ---- MP4 ----

export type Mp4Options = {
  /** The length `mvhd` and `mdhd` claim, in seconds. */
  seconds?: number;
  /** The length the samples add up to (`stts`), in seconds; default the same. */
  sampleSeconds?: number;
  codec?: string;
  /** Bytes of `mdat` before `moov` (the usual camera layout, which the walk must seek past). */
  mdatBefore?: number;
  /** A fragmented file: `mvex` with (or without) `mehd`. */
  fragmented?: { mehdSeconds: number | null };
  width?: number;
  height?: number;
};

export const mp4 = (options: Mp4Options = {}): Uint8Array => {
  const scale = 1000;
  const seconds = options.seconds ?? 30;
  const samples = options.sampleSeconds ?? seconds;
  const duration = Math.round(seconds * scale);
  const mvhd = fullBox('mvhd', 0, u32be(0), u32be(0), u32be(scale), u32be(duration), new Uint8Array(80));
  const mdhd = fullBox('mdhd', 0, u32be(0), u32be(0), u32be(scale), u32be(duration), u32be(0));
  const hdlr = fullBox('hdlr', 0, u32be(0), ascii('vide'), new Uint8Array(12), [0]);
  const entry = box(options.codec ?? 'avc1', new Uint8Array(6), u16be(1), new Uint8Array(16), u16be(options.width ?? 640), u16be(options.height ?? 360), new Uint8Array(50));
  const stsd = fullBox('stsd', 0, u32be(1), entry);
  // One entry: N samples of 40 ms each.
  const count = Math.round((samples * scale) / 40);
  const stts = fullBox('stts', 0, u32be(1), u32be(count), u32be(40));
  const trak = box('trak', box('mdia', mdhd, hdlr, box('minf', box('stbl', stsd, stts))));
  const mvex = options.fragmented === undefined ? new Uint8Array(0) : box('mvex', options.fragmented.mehdSeconds === null ? new Uint8Array(0) : fullBox('mehd', 0, u32be(Math.round(options.fragmented.mehdSeconds * scale))));
  const moov = box('moov', mvhd, trak, mvex);
  const mdat = box('mdat', new Uint8Array(options.mdatBefore ?? 16));
  return bytes(ftyp('isom', ['isom', 'avc1', 'mp41']), mdat, moov);
};

// ---- WebM ----

const ebmlId = (id: number): number[] => {
  const out: number[] = [];
  let n = id;
  while (n > 0) {
    out.unshift(n & 0xff);
    n = Math.floor(n / 256);
  }
  return out;
};
/** An element with an 8-byte size. */
const el = (id: number, ...content: (number[] | Uint8Array)[]): Uint8Array => {
  const body = bytes(...content);
  const size = body.length;
  return bytes(ebmlId(id), [0x01, 0, 0, (size / 2 ** 32) & 0xff, (size >>> 24) & 0xff, (size >>> 16) & 0xff, (size >>> 8) & 0xff, size & 0xff], body);
};
const uint = (n: number, length = 4): number[] => {
  const out: number[] = [];
  let value = n;
  for (let i = 0; i < length; i += 1) {
    out.unshift(value & 0xff);
    value = Math.floor(value / 256);
  }
  return out;
};
const float64 = (n: number): number[] => {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, n);
  return [...new Uint8Array(view.buffer)];
};

export type WebmOptions = { seconds?: number | null; clusterSeconds?: number; codec?: string; docType?: string };

export const webm = (options: WebmOptions = {}): Uint8Array => {
  const info = options.seconds === null ? el(0x1549a966, el(0x2ad7b1, uint(1_000_000))) : el(0x1549a966, el(0x2ad7b1, uint(1_000_000)), el(0x4489, float64((options.seconds ?? 30) * 1000)));
  const tracks = el(0x1654ae6b, el(0xae, el(0x83, uint(1, 1)), el(0x86, ascii(options.codec ?? 'V_VP9')), el(0xe0, el(0xb0, uint(640, 2)), el(0xba, uint(360, 2)))));
  const cluster = el(0x1f43b675, el(0xe7, uint(Math.round((options.clusterSeconds ?? 0) * 1000))), el(0xa3, [0x81, 0, 0, 0x80]));
  return bytes(el(0x1a45dfa3, el(0x4282, ascii(options.docType ?? 'webm'))), el(0x18538067, info, tracks, cluster));
};

/** A source whose size says more than its bytes hold (a size the sniffer must refuse before reading). */
export const sizedSource = (size: number, head: Uint8Array) => ({
  size,
  read: async (offset: number, length: number) => head.subarray(Math.min(offset, head.length), Math.min(head.length, offset + length)),
});
