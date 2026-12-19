// Shared by the PPTX tests (WP-D): a tiny solid PNG, a deck built from a few slides, the package
// written with the real ZIP writer and read back, and a closure check that every relationship target
// exists and every part has a content type. Test-only; never shipped.

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';

import { buildPptxEntries, type PptxDeck, type PptxSlide } from '../../../src/service/export/pptx-writer.ts';
import { crc32, writeZipFile } from '../../../src/service/zip.ts';
import { readZip } from '../render/zip-reader.ts';

const chunk = (type: string, data: Buffer): Buffer => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([length, body, crc]);
};

/** A `width` × `height` PNG of one colour. */
export const solidPng = (width: number, height: number, rgb: readonly [number, number, number]): Buffer => {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) raw.set(rgb, (width * 3 + 1) * y + 1 + x * 3);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
};

export const slide = (title: string, over: Partial<PptxSlide> = {}): PptxSlide => ({
  title,
  alt: `Shop, ${title}`,
  description: '',
  placeholder: `Couldn't render ${title} at Laptop`,
  picture: { read: async () => solidPng(16, 9, [200, 0, 0]) },
  links: [],
  ...over,
});

export const deck = (over: Partial<PptxDeck> = {}): PptxDeck => ({
  title: 'Shop',
  cssWidth: 1280,
  cssHeight: 720,
  notes: true,
  now: new Date('2026-12-19T10:00:00.000Z'),
  slides: [
    slide('Cart', { description: 'What is in the bag.', links: [{ rect: { x: 100, y: 100, width: 200, height: 40 }, slide: 1 }] }),
    slide('Payment', { links: [{ rect: { x: 0, y: 0, width: 50, height: 50 }, slide: 0 }] }),
    slide('Done'),
  ],
  ...over,
});

/** Write the deck with the real ZIP writer into `dir` (or a fresh temp folder) and read it back. */
export const pack = async (value: PptxDeck, dir?: string): Promise<{ file: string; parts: Map<string, Buffer>; cleanup: () => Promise<void> }> => {
  const folder = dir ?? (await mkdtemp(path.join(os.tmpdir(), 'dc-pptx-')));
  const file = path.join(folder, 'deck.pptx');
  await writeZipFile(file, buildPptxEntries(value));
  const parts = new Map(readZip(await readFile(file)).map((entry) => [entry.name, entry.data] as const));
  return { file, parts, cleanup: () => (dir === undefined ? rm(folder, { recursive: true, force: true }) : Promise.resolve()) };
};

export const text = (parts: Map<string, Buffer>, name: string): string => {
  const data = parts.get(name);
  if (data === undefined) throw new Error(`No part ${name}`);
  return data.toString('utf8');
};

const attr = (tag: string, name: string): string | null => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? null;

/** The relationships of a `.rels` part: id, type, target as written. */
export const relsOf = (xml: string): { id: string; type: string; target: string }[] =>
  [...xml.matchAll(/<Relationship\s[^>]*\/>/g)].map((match) => ({ id: attr(match[0], 'Id') ?? '', type: attr(match[0], 'Type') ?? '', target: attr(match[0], 'Target') ?? '' }));

/** The part a `.rels` file belongs to: `ppt/slides/_rels/slide1.xml.rels` → `ppt/slides/slide1.xml`; `_rels/.rels` → ''. */
export const sourceOf = (relsName: string): string => {
  const dir = path.posix.dirname(path.posix.dirname(relsName));
  const base = path.posix.basename(relsName).replace(/\.rels$/, '');
  return dir === '.' ? base : `${dir}/${base}`;
};

/**
 * Package closure problems, empty when closed: every relationship target exists, every part but
 * `[Content_Types].xml` has a content type, every Override names an existing part, every `.rels`
 * belongs to an existing part, and every part is reached from the package relationships.
 */
export const closureProblems = (parts: Map<string, Buffer>): string[] => {
  const problems: string[] = [];
  const types = text(parts, '[Content_Types].xml');
  const defaults = new Set([...types.matchAll(/<Default\s[^>]*Extension="([^"]+)"/g)].map((match) => (match[1] ?? '').toLowerCase()));
  const overrides = new Set([...types.matchAll(/<Override\s[^>]*PartName="([^"]+)"/g)].map((match) => match[1] ?? ''));
  for (const name of parts.keys()) {
    if (name === '[Content_Types].xml') continue;
    const extension = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
    // Every XML part here is a typed part (slide, master, theme...): the generic `xml` Default would
    // make a consumer read it as plain XML, so it needs its own Override.
    if (extension === 'xml' ? !overrides.has(`/${name}`) : !overrides.has(`/${name}`) && !defaults.has(extension)) problems.push(`no content type: ${name}`);
  }
  for (const part of overrides) if (!parts.has(part.slice(1))) problems.push(`override for a missing part: ${part}`);
  const reached = new Set<string>();
  const visit = (source: string): void => {
    const relsName = source === '' ? '_rels/.rels' : `${path.posix.dirname(source)}/_rels/${path.posix.basename(source)}.rels`;
    const rels = parts.get(relsName);
    if (rels === undefined) return;
    reached.add(relsName);
    const ids = new Set<string>();
    for (const rel of relsOf(rels.toString('utf8'))) {
      if (ids.has(rel.id)) problems.push(`duplicate relationship id ${rel.id} in ${relsName}`);
      ids.add(rel.id);
      const target = source === '' ? rel.target : path.posix.normalize(path.posix.join(path.posix.dirname(source), rel.target));
      if (!parts.has(target)) {
        problems.push(`${relsName} ${rel.id} points at a missing part: ${target}`);
        continue;
      }
      if (reached.has(target)) continue;
      reached.add(target);
      visit(target);
    }
  };
  visit('');
  for (const name of parts.keys()) {
    if (name === '[Content_Types].xml') continue;
    if (name.endsWith('.rels') && !parts.has(sourceOf(name)) && name !== '_rels/.rels') problems.push(`relationships for a missing part: ${name}`);
    if (!reached.has(name)) problems.push(`not reached from the package: ${name}`);
  }
  return problems;
};

/** Tags balance and the declaration is first: a cheap well-formedness check for parts we wrote. */
export const wellFormed = (xml: string): boolean => {
  if (!xml.startsWith('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>')) return false;
  const stack: string[] = [];
  for (const match of xml.replace(/<\?xml[^>]*\?>/, '').matchAll(/<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>|<|>/g)) {
    if (match[0] === '<') return false;
    if (match[0] === '>') continue;
    const [, closing, name, , selfClosing] = match;
    if (name === undefined) return false;
    if (closing === '/') {
      if (stack.pop() !== name) return false;
    } else if (selfClosing !== '/') stack.push(name);
  }
  return stack.length === 0;
};
