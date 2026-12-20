// The PDF writer (src/service/export/pdf-writer.ts, phase-3-technical.md AD-5, B14-1, B14-2, §17).
// Every file is checked by a strict structural parser written here (header, xref entries of exactly
// 20 bytes whose offsets land on `n 0 obj`, objects that do not overlap, stream lengths that match,
// every `n 0 R` pointing at a written object, trailer and startxref), and, where poppler is on the
// machine, by `pdfinfo` (no syntax error or warning), `pdftoppm` (the picture's pixels come back) and
// `pdftotext` (placeholder sentence and marker numbers drawn, or absent).
//
// Mutations proved red while writing (each changed, the named test failed, changed back):
// - offsets.set(id, offset + 1) for every object → "xref offsets" (parser: object not at its offset)
// - markers drawn when `markers` is empty (markerContent ignores the list) → "no comments, no marker"
// - link to a page never added kept (no `target === undefined` drop) → "links" (dangling reference)
// - no rollback after a failed picture → "a failed picture rolls back" (parser: overlap / bad offsets)

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, open, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { promisify } from 'node:util';
import { deflateSync } from 'node:zlib';

import { decodePng } from '../../../src/service/check/png-stitch.ts';
import type { EncodedRows, PdfPageSpec } from '../../../src/service/export/contracts.ts';
import {
  cleanTitle,
  createPdfWriter,
  pdfNumber,
  pdfRect,
  placeholderSentence,
  PLACEHOLDER_FALLBACK,
  PdfWriterError,
  safeUri,
  utf16Hex,
} from '../../../src/service/export/pdf-writer.ts';
import { PDF_LINKS_PER_PAGE_MAX } from '../../../src/shared/limits.ts';

const run = promisify(execFile);

// ---------------------------------------------------------------- fixtures

/** A solid-colour picture as the PNG encoder would hand it over: filter byte per row (Sub), one zlib stream, cut into small chunks. */
const solid = (width: number, height: number, rgb: [number, number, number], chunk = 97): EncodedRows => {
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y += 1) {
    const row = y * (1 + width * 3);
    raw[row] = 1; // Sub: first pixel as is, the rest as differences (all zero for a solid colour)
    raw[row + 1] = rgb[0];
    raw[row + 2] = rgb[1];
    raw[row + 3] = rgb[2];
  }
  const deflated = deflateSync(raw);
  return {
    width,
    height,
    data: async function* () {
      for (let at = 0; at < deflated.length; at += chunk) yield deflated.subarray(at, at + chunk);
    },
  };
};

const page = (cssWidth: number, cssHeight: number, extra: Partial<PdfPageSpec> = {}): PdfPageSpec => ({ cssWidth, cssHeight, bookmark: null, links: [], markers: [], ...extra });

const tmpDir = async (t: TestContext): Promise<string> => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dc-pdf-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};

/** Writes with a fresh writer on a fresh file, then reads the bytes back. */
const build = async (t: TestContext, steps: (writer: ReturnType<typeof createPdfWriter>) => Promise<void>, title = 'Checkout'): Promise<{ file: string; bytes: Buffer; reported: number }> => {
  const dir = await tmpDir(t);
  const file = path.join(dir, 'out.pdf');
  const handle = await open(file, 'w+');
  let reported = 0;
  try {
    const writer = createPdfWriter(handle);
    await steps(writer);
    reported = (await writer.finish(title)).bytes;
  } finally {
    await handle.close();
  }
  return { file, bytes: await readFile(file), reported };
};

// ---------------------------------------------------------------- the strict structural parser

type PdfObject = { id: number; start: number; end: number; dict: string; stream: Buffer | null };
type ParsedPdf = { objects: Map<number, PdfObject>; trailer: string; root: PdfObject; info: PdfObject };

/** Index just past the dictionary that starts at `from` (`<<`), skipping strings, or throws. */
const dictEnd = (text: string, from: number): number => {
  assert.equal(text.slice(from, from + 2), '<<', `dictionary expected at ${from}`);
  let depth = 0;
  let at = from;
  while (at < text.length) {
    const char = text[at];
    if (char === '(') {
      let nest = 0;
      for (; at < text.length; at += 1) {
        if (text[at] === '\\') at += 1;
        else if (text[at] === '(') nest += 1;
        else if (text[at] === ')') {
          nest -= 1;
          if (nest === 0) break;
        }
      }
      at += 1;
    } else if (char === '<' && text[at + 1] === '<') {
      depth += 1;
      at += 2;
    } else if (char === '>' && text[at + 1] === '>') {
      depth -= 1;
      at += 2;
      if (depth === 0) return at;
    } else if (char === '<') {
      const close = text.indexOf('>', at);
      assert.ok(close > at, 'unterminated hex string');
      assert.match(text.slice(at + 1, close), /^[0-9A-Fa-f]*$/, 'hex string with a non-hex character');
      at = close + 1;
    } else at += 1;
  }
  throw new Error(`unterminated dictionary at ${from}`);
};

const parsePdf = (bytes: Buffer): ParsedPdf => {
  const text = bytes.toString('latin1');
  assert.ok(text.startsWith('%PDF-1.7\n%'), 'header');
  const tail = /startxref\n(\d+)\n%%EOF\n$/.exec(text);
  assert.ok(tail !== null, 'startxref and %%EOF at the very end');
  const xrefAt = Number(tail[1]);
  assert.equal(text.slice(xrefAt, xrefAt + 7), 'xref\n0 ', 'startxref points at the xref');
  const head = /^xref\n0 (\d+)\n/.exec(text.slice(xrefAt));
  assert.ok(head !== null, 'xref subsection header');
  const size = Number(head[1]);
  let at = xrefAt + head[0].length;
  const entries: { offset: number; generation: number; type: string }[] = [];
  for (let id = 0; id < size; id += 1) {
    const row = text.slice(at, at + 20);
    const match = /^(\d{10}) (\d{5}) ([nf]) \n$/.exec(row);
    assert.ok(match !== null, `xref entry ${id} is exactly 20 bytes: ${JSON.stringify(row)}`);
    entries.push({ offset: Number(match[1]), generation: Number(match[2]), type: match[3] ?? '' });
    at += 20;
  }
  assert.deepEqual(entries[0], { offset: 0, generation: 65535, type: 'f' }, 'entry 0 is the free head');
  assert.ok(text.startsWith('trailer\n', at), 'trailer follows the xref');
  const trailerEnd = dictEnd(text, at + 8);
  const trailer = text.slice(at + 8, trailerEnd);
  assert.equal(text.slice(trailerEnd), `\nstartxref\n${xrefAt}\n%%EOF\n`, 'nothing between trailer and startxref');
  assert.match(trailer, new RegExp(`/Size ${size}\\b`), 'trailer /Size matches the xref');

  const objects = new Map<number, PdfObject>();
  const raw = new Map<number, { start: number; dictStart: number; dictStop: number }>();
  for (let id = 1; id < size; id += 1) {
    const entry = entries[id];
    assert.ok(entry !== undefined && entry.type === 'n' && entry.generation === 0, `object ${id} in use`);
    const prefix = `${id} 0 obj\n`;
    assert.equal(text.slice(entry.offset, entry.offset + prefix.length), prefix, `object ${id} is at its xref offset`);
    raw.set(id, { start: entry.offset, dictStart: entry.offset + prefix.length, dictStop: 0 });
  }
  const lengthOf = (value: string): number => {
    const ref = /^(\d+) 0 R$/.exec(value);
    if (ref === null) return Number(value);
    const target = raw.get(Number(ref[1]));
    assert.ok(target !== undefined, 'stream /Length points at a written object');
    const body = /^(\d+)\nendobj\n/.exec(text.slice(target.dictStart));
    assert.ok(body !== null, 'a /Length object holds one integer');
    return Number(body[1]);
  };
  for (const [id, entry] of raw) {
    const bodyStart = entry.dictStart;
    let dict: string;
    let stream: Buffer | null = null;
    let end: number;
    if (text.startsWith('<<', bodyStart)) {
      const stop = dictEnd(text, bodyStart);
      dict = text.slice(bodyStart, stop);
      if (text.startsWith('\nstream\n', stop)) {
        const lengthMatch = /\/Length (\d+ 0 R|\d+)/.exec(dict);
        assert.ok(lengthMatch?.[1] !== undefined, `stream object ${id} has a /Length`);
        const length = lengthOf(lengthMatch[1]);
        const dataStart = stop + 8;
        stream = bytes.subarray(dataStart, dataStart + length);
        const after = '\nendstream\nendobj\n';
        assert.equal(text.slice(dataStart + length, dataStart + length + after.length), after, `stream ${id} is exactly /Length bytes`);
        end = dataStart + length + after.length;
      } else {
        assert.equal(text.slice(stop, stop + 8), '\nendobj\n', `object ${id} ends after its dictionary`);
        end = stop + 8;
      }
    } else {
      const close = text.indexOf('\nendobj\n', bodyStart);
      assert.ok(close > bodyStart, `object ${id} ends`);
      dict = text.slice(bodyStart, close);
      assert.match(dict, /^(\d+|\[[^\]]*\])$/, `a non-dictionary object ${id} is a number or an array`);
      end = close + 8;
    }
    objects.set(id, { id, start: entry.start, end, dict, stream });
  }
  // No two objects overlap, and none runs into the xref.
  const sorted = [...objects.values()].sort((a, b) => a.start - b.start);
  sorted.forEach((object, index) => {
    const next = sorted[index + 1];
    assert.ok(object.end <= (next?.start ?? xrefAt), `object ${object.id} does not overlap what follows`);
  });
  // Every reference outside stream data points at a written object.
  for (const object of [...objects.values(), { id: 0, dict: trailer }]) {
    for (const match of object.dict.matchAll(/(\d+) 0 R/g)) assert.ok(objects.has(Number(match[1])), `object ${object.id} refers to ${match[1]}, which exists`);
  }
  const rootRef = /\/Root (\d+) 0 R/.exec(trailer);
  const infoRef = /\/Info (\d+) 0 R/.exec(trailer);
  assert.ok(rootRef !== null && infoRef !== null, 'trailer has /Root and /Info');
  const root = objects.get(Number(rootRef[1]));
  const info = objects.get(Number(infoRef[1]));
  assert.ok(root !== undefined && info !== undefined);
  assert.match(root.dict, /\/Type \/Catalog/);
  return { objects, trailer, root, info };
};

const refOf = (dict: string, key: string): number => {
  const match = new RegExp(`/${key} (\\d+) 0 R`).exec(dict);
  assert.ok(match?.[1] !== undefined, `/${key} reference`);
  return Number(match[1]);
};

/** The page objects in page-tree order. */
const pagesOf = (pdf: ParsedPdf): PdfObject[] => {
  const tree = pdf.objects.get(refOf(pdf.root.dict, 'Pages'));
  assert.ok(tree !== undefined);
  const kids = /\/Kids \[([^\]]*)\]/.exec(tree.dict)?.[1] ?? '';
  const ids = [...kids.matchAll(/(\d+) 0 R/g)].map((match) => Number(match[1]));
  assert.match(tree.dict, new RegExp(`/Count ${ids.length}\\b`));
  return ids.map((id) => {
    const object = pdf.objects.get(id);
    assert.ok(object !== undefined && /\/Type \/Page\b/.test(object.dict));
    return object;
  });
};

const decodeUtf16Hex = (hex: string): string => {
  assert.ok(hex.startsWith('FEFF'), 'UTF-16BE with a BOM');
  const bytes = Buffer.from(hex.slice(4), 'hex');
  bytes.swap16();
  return bytes.toString('utf16le');
};

/** Outline entry titles and the page each points at, in order. */
const outlineOf = (pdf: ParsedPdf): { title: string; page: number }[] => {
  const match = /\/Outlines (\d+) 0 R/.exec(pdf.root.dict);
  if (match === null) return [];
  const outlines = pdf.objects.get(Number(match[1]));
  assert.ok(outlines !== undefined);
  const out: { title: string; page: number }[] = [];
  let id: number | null = refOf(outlines.dict, 'First');
  while (id !== null) {
    const item = pdf.objects.get(id);
    assert.ok(item !== undefined);
    const title = /\/Title <([0-9A-F]+)>/.exec(item.dict)?.[1];
    assert.ok(title !== undefined, 'outline title is a hex string');
    out.push({ title: decodeUtf16Hex(title), page: Number(/\/Dest \[(\d+) 0 R/.exec(item.dict)?.[1]) });
    const next = /\/Next (\d+) 0 R/.exec(item.dict);
    id = next === null ? null : Number(next[1]);
  }
  assert.match(outlines.dict, new RegExp(`/Count ${out.length}\\b`));
  return out;
};

const contentOf = (pdf: ParsedPdf, pageObject: PdfObject): string => {
  const content = pdf.objects.get(refOf(pageObject.dict, 'Contents'));
  assert.ok(content?.stream);
  return content.stream.toString('latin1');
};

const annotsOf = (pdf: ParsedPdf, pageObject: PdfObject): string[] => {
  const list = /\/Annots \[([^\]]*)\]/.exec(pageObject.dict)?.[1];
  if (list === undefined) return [];
  return [...list.matchAll(/(\d+) 0 R/g)].map((match) => pdf.objects.get(Number(match[1]))?.dict ?? '');
};

// ---------------------------------------------------------------- poppler, when it is here

const hasTool = async (tool: string): Promise<boolean> => {
  try {
    await run(tool, ['-v']);
    return true;
  } catch (error) {
    // `pdfinfo -v` exits 0 on new poppler and 99 on old; only a missing binary is "not here".
    return (error as NodeJS.ErrnoException).code !== 'ENOENT';
  }
};
const POPPLER = await hasTool('pdfinfo');

const pdfinfo = async (file: string): Promise<Record<string, string>> => {
  const { stdout, stderr } = await run('pdfinfo', [file]);
  assert.equal(stderr, '', `pdfinfo reports no syntax error or warning: ${stderr}`);
  const out: Record<string, string> = {};
  for (const line of stdout.split('\n')) {
    const match = /^([^:]+):\s+(.*)$/.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined) out[match[1]] = match[2];
  }
  return out;
};

// ---------------------------------------------------------------- tests

test('xref offsets, page count, MediaBox per page, outline titles in UTF-16BE, and nothing in Info but Title and Producer', async (t) => {
  const { bytes, reported } = await build(t, async (writer) => {
    assert.equal(await writer.addImagePage(page(1280, 800, { bookmark: 'Cart, Laptop' }), solid(64, 40, [200, 30, 30])), 0);
    assert.equal(await writer.addImagePage(page(390, 1200, { bookmark: 'Café 日本 B, Phone 👋' }), solid(39, 120, [30, 200, 30])), 1);
    assert.equal(await writer.addImagePage(page(800, 600), solid(16, 12, [30, 30, 200])), 2);
    assert.ok(writer.bytes() > 0);
  }, 'Checkout‮ redesign');
  assert.equal(reported, bytes.length, 'finish answers the file size');
  const pdf = parsePdf(bytes);
  const pages = pagesOf(pdf);
  assert.equal(pages.length, 3);
  assert.match(pages[0]?.dict ?? '', /\/MediaBox \[0 0 960 600\]/);
  assert.match(pages[1]?.dict ?? '', /\/MediaBox \[0 0 292.5 900\]/);
  assert.match(pages[2]?.dict ?? '', /\/MediaBox \[0 0 600 450\]/);
  // Each page draws its own picture, scaled to the page.
  const image = pdf.objects.get(Number(/\/Im0 (\d+) 0 R/.exec(pages[0]?.dict ?? '')?.[1]));
  assert.match(image?.dict ?? '', /\/Width 64 \/Height 40 .*\/Filter \/FlateDecode \/DecodeParms << \/Predictor 15 \/Colors 3 \/BitsPerComponent 8 \/Columns 64 >>/);
  assert.match(contentOf(pdf, pages[0] as PdfObject), /^q 960 0 0 600 0 0 cm \/Im0 Do Q$/);
  // Bookmarks only where given, in page order, any language.
  assert.deepEqual(outlineOf(pdf), [
    { title: 'Cart, Laptop', page: pages[0]?.id },
    { title: 'Café 日本 B, Phone 👋', page: pages[1]?.id },
  ]);
  assert.match(pdf.root.dict, /\/PageMode \/UseOutlines/);
  // Info: the title (bidi override stripped) and the producer, nothing else.
  const title = /^<< \/Title <([0-9A-F]+)> \/Producer \(Design Chamber\) >>$/.exec(pdf.info.dict);
  assert.ok(title?.[1] !== undefined, `Info is only Title and Producer: ${pdf.info.dict}`);
  assert.equal(decodeUtf16Hex(title[1]), 'Checkout redesign');
  const text = bytes.toString('latin1');
  for (const leak of [os.homedir(), os.userInfo().username, '/CreationDate', '/Author', '/Metadata']) assert.ok(!text.includes(leak), `no ${leak} in the file`);
});

test('a page that is too big, a picture with a bad size, and calls after finish are refused', async (t) => {
  const dir = await tmpDir(t);
  const handle = await open(path.join(dir, 'x.pdf'), 'w+');
  t.after(() => handle.close());
  const writer = createPdfWriter(handle);
  await assert.rejects(writer.addImagePage(page(19_201, 100), solid(10, 10, [0, 0, 0])), PdfWriterError);
  await assert.rejects(writer.addImagePage(page(0, 100), solid(10, 10, [0, 0, 0])), PdfWriterError);
  await assert.rejects(writer.addImagePage(page(Number.NaN, 100), solid(10, 10, [0, 0, 0])), PdfWriterError);
  await assert.rejects(writer.addImagePage(page(100, 100), { width: 16_385, height: 1, data: solid(1, 1, [0, 0, 0]).data }), PdfWriterError);
  await assert.rejects(writer.finish('Empty'), /at least one page/);
  await assert.rejects(writer.addPlaceholderPage(page(100, 100), 'x'), /already finished/);
});

test('links (B14-1): a link to a later page goes to that page, unknown pages and non-web addresses are dropped, web links keep their address', async (t) => {
  const { bytes } = await build(t, async (writer) => {
    await writer.addImagePage(
      page(400, 800, {
        bookmark: 'Cart, Phone',
        links: [
          { rect: { x: 20, y: 700, width: 360, height: 48 }, target: { kind: 'page', page: 1 } },
          { rect: { x: 0, y: 0, width: 10, height: 10 }, target: { kind: 'page', page: 7 } },
          { rect: { x: 0, y: 0, width: 10, height: 10 }, target: { kind: 'page', page: -1 } },
          { rect: { x: 0, y: 20, width: 100, height: 20 }, target: { kind: 'uri', uri: 'https://example.com/a b?q=(1)' } },
          { rect: { x: 0, y: 20, width: 100, height: 20 }, target: { kind: 'uri', uri: 'javascript:alert(1)' } },
          { rect: { x: 0, y: 20, width: 100, height: 20 }, target: { kind: 'uri', uri: 'file:///etc/passwd' } },
          { rect: { x: 0, y: 20, width: 100, height: 20 }, target: { kind: 'uri', uri: 'https://user:pw@example.com/' } },
          { rect: { x: 500, y: 900, width: 10, height: 10 }, target: { kind: 'page', page: 1 } },
          { rect: { x: Number.NaN, y: 0, width: 10, height: 10 }, target: { kind: 'page', page: 1 } },
        ],
      }),
      solid(40, 80, [255, 255, 255]),
    );
    await writer.addImagePage(page(400, 1000, { bookmark: 'Shipping, Phone' }), solid(40, 100, [0, 0, 0]));
  });
  const pdf = parsePdf(bytes);
  const pages = pagesOf(pdf);
  const annots = annotsOf(pdf, pages[0] as PdfObject);
  assert.equal(annots.length, 2, `only the link to page 2 and the https link survive: ${annots.join(' | ')}`);
  // Rect flipped to the PDF's bottom-left origin: y 700..748 css of 800 → 39..75 pt.
  assert.equal(annots[0], `<< /Type /Annot /Subtype /Link /Rect [15 39 285 75] /Border [0 0 0] /Dest [${pages[1]?.id} 0 R /XYZ 0 750 null] >>`);
  assert.equal(annots[1], '<< /Type /Annot /Subtype /Link /Rect [0 570 75 585] /Border [0 0 0] /A << /S /URI /URI (https://example.com/a%20b?q=\\(1\\)) >> >>');
  assert.deepEqual(annotsOf(pdf, pages[1] as PdfObject), []);
});

test('links are capped per page', async (t) => {
  const links = Array.from({ length: PDF_LINKS_PER_PAGE_MAX + 20 }, (_, index) => ({ rect: { x: 0, y: index, width: 10, height: 1 }, target: { kind: 'page' as const, page: 0 } }));
  const { bytes } = await build(t, async (writer) => {
    await writer.addImagePage(page(100, 1000, { links }), solid(10, 100, [9, 9, 9]));
  });
  const pdf = parsePdf(bytes);
  assert.equal(annotsOf(pdf, pagesOf(pdf)[0] as PdfObject).length, PDF_LINKS_PER_PAGE_MAX);
});

test('comment markers (B14-2): numbers drawn as vector content with Helvetica when given', async (t) => {
  const { bytes, file } = await build(t, async (writer) => {
    await writer.addImagePage(page(400, 300, { markers: [{ x: 50, y: 60, number: 1 }, { x: 399, y: 0, number: 12 }, { x: 10, y: 10, number: 0 }, { x: Number.NaN, y: 1, number: 3 }] }), solid(40, 30, [240, 240, 240]));
  });
  const pdf = parsePdf(bytes);
  const [only] = pagesOf(pdf);
  assert.ok(only !== undefined);
  const content = contentOf(pdf, only);
  assert.equal((content.match(/ Tj ET/g) ?? []).length, 2, 'number 0 and a NaN position are dropped');
  assert.match(content, /\(1\) Tj ET/);
  assert.match(content, /\(12\) Tj ET/);
  // A marker at the top-right corner is kept whole on the page: centre one radius (8.25 pt) in from 300 × 225, the path starting at cx + r.
  assert.match(content, /\n300 216\.75 m\n/);
  assert.match(content, /\n45\.75 180 m\n/, 'a marker at (50, 60) css is centred at (37.5, 180) pt');
  const font = pdf.objects.get(Number(/\/F1 (\d+) 0 R/.exec(only.dict)?.[1]));
  assert.equal(font?.dict, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  if (POPPLER) {
    const { stdout } = await run('pdftotext', [file, '-']);
    assert.match(stdout, /\b1\b/);
    assert.match(stdout, /\b12\b/);
  }
});

test('no comments, no marker: without markers no page has a font, a number or text', async (t) => {
  const { bytes, file } = await build(t, async (writer) => {
    await writer.addImagePage(page(400, 300, { bookmark: 'Cart, Phone' }), solid(40, 30, [240, 240, 240]));
    await writer.addImagePage(page(400, 300, { bookmark: 'Pay, Phone' }), solid(40, 30, [240, 240, 240]));
  });
  const pdf = parsePdf(bytes);
  for (const each of pagesOf(pdf)) {
    assert.doesNotMatch(each.dict, /\/Font/);
    assert.doesNotMatch(contentOf(pdf, each), /BT|Tj/);
  }
  assert.ok(![...pdf.objects.values()].some((object) => object.dict.includes('/Helvetica')));
  if (POPPLER) assert.equal((await run('pdftotext', [file, '-'])).stdout.trim(), '');
});

test('a placeholder page draws the sentence in the standard font, or a fixed one when it cannot', async (t) => {
  const { bytes, file } = await build(t, async (writer) => {
    await writer.addPlaceholderPage(page(1280, 800, { bookmark: 'Payment, Laptop' }), "Couldn't render Payment at Laptop");
    await writer.addPlaceholderPage(page(390, 844, { bookmark: '支払い, Phone' }), "Couldn't render 支払い at Phone");
  });
  const pdf = parsePdf(bytes);
  const [first, second] = pagesOf(pdf);
  assert.match(contentOf(pdf, first as PdfObject), /\(Couldn't render Payment at Laptop\) Tj/);
  assert.match(contentOf(pdf, second as PdfObject), /\(Couldn't render this screen.\) Tj/);
  assert.doesNotMatch(first?.dict ?? '', /XObject/);
  assert.deepEqual(outlineOf(pdf).map((entry) => entry.title), ['Payment, Laptop', '支払い, Phone']);
  if (POPPLER) {
    const { stdout } = await run('pdftotext', [file, '-']);
    assert.match(stdout, /Couldn.t render Payment at Laptop/);
    assert.match(stdout, /Couldn.t render this screen\./);
  }
});

test('a failed picture rolls back, so a placeholder can take its place and the file is still whole', async (t) => {
  const { bytes } = await build(t, async (writer) => {
    await writer.addImagePage(page(100, 100, { bookmark: 'One' }), solid(10, 10, [1, 2, 3]));
    const broken: EncodedRows = {
      width: 200,
      height: 200,
      data: async function* () {
        yield Buffer.alloc(50_000, 0x41);
        throw new Error('the browser went away');
      },
    };
    await assert.rejects(writer.addImagePage(page(200, 200, { bookmark: 'Two' }), broken), /browser went away/);
    const empty: EncodedRows = { width: 1, height: 1, data: async function* () {} };
    await assert.rejects(writer.addImagePage(page(10, 10), empty), /no data/);
    assert.equal(await writer.addPlaceholderPage(page(200, 200, { bookmark: 'Two' }), "Couldn't render Two at Phone"), 1);
  });
  // The 50 000 bytes of the abandoned stream are gone: overwritten and cut off by finish.
  assert.ok(bytes.length < 10_000, `file is small: ${bytes.length}`);
  assert.ok(!bytes.includes(Buffer.alloc(64, 0x41)));
  const pdf = parsePdf(bytes);
  assert.equal(pagesOf(pdf).length, 2);
  assert.deepEqual(outlineOf(pdf).map((entry) => entry.title), ['One', 'Two']);
});

test('poppler reads the file without a warning and the picture comes back pixel for pixel', { skip: POPPLER ? false : 'poppler (pdfinfo) is not installed' }, async (t) => {
  const { file } = await build(t, async (writer) => {
    await writer.addImagePage(page(40, 30, { bookmark: 'Red, Tiny' }), solid(40, 30, [220, 20, 60]));
    await writer.addPlaceholderPage(page(390, 844, { bookmark: 'Gone, Phone' }), "Couldn't render Gone at Phone");
    await writer.addImagePage(page(20, 50, { markers: [{ x: 5, y: 5, number: 3 }], links: [{ rect: { x: 0, y: 0, width: 20, height: 20 }, target: { kind: 'page', page: 0 } }] }), solid(40, 100, [0, 128, 255]));
  }, 'Tiny & <odd> "title"');
  const info = await pdfinfo(file);
  assert.equal(info.Pages, '3');
  assert.equal(info.Title, 'Tiny & <odd> "title"');
  assert.equal(info.Producer, 'Design Chamber');
  assert.equal(info['PDF version'], '1.7');
  assert.match(info['Page size'] ?? '', /^30 x 22\.5 pts/);
  const dir = await tmpDir(t);
  await run('pdftoppm', ['-r', '96', '-f', '1', '-l', '1', '-png', '-singlefile', file, path.join(dir, 'p1')]);
  const picture = decodePng(await readFile(path.join(dir, 'p1.png')));
  assert.equal(picture.width, 40);
  assert.equal(picture.height, 30);
  const middle = picture.rows[15];
  assert.ok(middle !== undefined);
  const at = 20 * picture.channels;
  assert.deepEqual([middle[at], middle[at + 1], middle[at + 2]], [220, 20, 60]);
});

test('pure helpers: numbers, rects, titles, addresses, placeholder sentences', () => {
  assert.equal(pdfNumber(960), '960');
  assert.equal(pdfNumber(292.5), '292.5');
  assert.equal(pdfNumber(0.1 + 0.2), '0.3');
  assert.equal(pdfNumber(-0.0001), '0');
  assert.equal(pdfNumber(1e-7), '0');
  assert.throws(() => pdfNumber(Number.POSITIVE_INFINITY), PdfWriterError);
  assert.deepEqual(pdfRect({ x: -10, y: -10, width: 30, height: 30 }, 100, 100), [0, 60, 15, 75]);
  assert.equal(pdfRect({ x: 100, y: 0, width: 10, height: 10 }, 100, 100), null);
  assert.equal(pdfRect({ x: 0, y: 0, width: 0, height: 10 }, 100, 100), null);
  assert.equal(cleanTitle('a‮b⁦c\nd\u0000e'), 'abc de');
  assert.equal(cleanTitle('x'.repeat(500)).length, 200);
  assert.equal(cleanTitle('\uD800lone'), '�lone');
  assert.equal(utf16Hex('A€'), '<FEFF004120AC>');
  assert.equal(safeUri('https://exämple.com/ä'), 'https://xn--exmple-cua.com/%C3%A4');
  assert.equal(safeUri('http://example.com'), 'http://example.com/');
  assert.equal(safeUri('ftp://example.com'), null);
  assert.equal(safeUri('data:text/html,hi'), null);
  assert.equal(safeUri('not a url'), null);
  assert.equal(safeUri(`https://example.com/${'a'.repeat(2000)}`), null);
  assert.equal(placeholderSentence("Couldn't render Home at Laptop"), "Couldn't render Home at Laptop");
  assert.equal(placeholderSentence('Ünïcode'), PLACEHOLDER_FALLBACK);
  assert.equal(placeholderSentence(''), PLACEHOLDER_FALLBACK);
});
