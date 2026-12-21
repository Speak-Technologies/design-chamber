// Small media files built from their headers, for the media sniffer and op `media` tests (WP-C5b).

export const bytes = (...parts: (number[] | string)[]): Uint8Array => {
  const out: number[] = [];
  for (const part of parts) out.push(...(typeof part === 'string' ? [...part].map((char) => char.charCodeAt(0)) : part));
  return Uint8Array.from(out);
};
export const u32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16le = (n: number): number[] => [n & 255, (n >>> 8) & 255];

export const png = (width: number, height: number): Uint8Array => bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], u32(13), 'IHDR', u32(width), u32(height), [8, 6, 0, 0, 0], [0, 0, 0, 0]);
export const jpeg = (width: number, height: number): Uint8Array => bytes([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00], [0xff, 0xc0, 0x00, 0x11, 0x08], [(height >> 8) & 255, height & 255, (width >> 8) & 255, width & 255], [3, 0, 0, 0]);
/** A GIF of one frame as large as its screen: the header, an image descriptor, one data sub-block, the trailer. */
export const gif = (width: number, height: number): Uint8Array =>
  bytes('GIF89a', u16le(width), u16le(height), [0, 0, 0], [0x2c, 0, 0, 0, 0], u16le(width), u16le(height), [0], [2, 1, 0, 0], [0x3b]);
export const webp = (width: number, height: number): Uint8Array => bytes('RIFF', [0, 0, 0, 0], 'WEBP', 'VP8X', [10, 0, 0, 0], [0, 0, 0, 0], [(width - 1) & 255, ((width - 1) >> 8) & 255, ((width - 1) >> 16) & 255], [(height - 1) & 255, ((height - 1) >> 8) & 255, ((height - 1) >> 16) & 255]);
export const mp4 = (): Uint8Array => bytes(u32(24), 'ftyp', 'isom', u32(512), 'isom', 'mp41', u32(8), 'mdat');
export const webm = (): Uint8Array => bytes([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0x82, 0x84], 'webm', [0x42, 0x87, 0x81, 0x04]);
export const svg = (text = '<?xml version="1.0"?>\n<!-- logo -->\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>'): Uint8Array => new TextEncoder().encode(text);

