// The PDF writer (documentation/specs/phase-3-technical.md AD-5, B14-1, B14-2): a hand-written PDF 1.7
// file of picture pages, one per artboard, streamed to an open file handle so memory holds one chunk
// of one picture at a time, never the file. The pictures arrive already encoded (`EncodedRows`: the
// PNG encoder's filtered, deflated RGB rows, which are a valid `/FlateDecode` stream with the PNG
// predictor), so a page is copied straight into an image object.
//
// Shape of the file: header, then each page's image object (and its `/Length` object) as the page is
// added; everything small (content streams, link annotations, page dictionaries, outline, Info,
// catalog) is written by `finish`, when every page is known, so a link may point at a later page and
// a link to a page that never came is dropped. The xref is built from the offsets recorded as each
// object was written. Metadata is the design title and the producer only: no path, no user, no date,
// no token (§11).
//
// A failure while a picture is being copied (the capture's stream throws, the disk fills) rolls the
// file back to the start of that object, so the caller can add a placeholder page instead and the
// finished file is still whole; `finish` truncates anything left past its end.

import type { FileHandle } from 'node:fs/promises';

import { stripDisplayControls } from '../../shared/display-text.ts';
import { EXPORT_PICTURE_SIDE_MAX, PDF_LINKS_PER_PAGE_MAX, PDF_PAGE_PT_MAX, PDF_PAGES_MAX } from '../../shared/limits.ts';
import type { CssRect, EncodedRows, PdfLink, PdfMarker, PdfPageSpec, PdfWriter } from './contracts.ts';

/** 1 CSS px = 0.75 pt (96 px to the inch, 72 pt to the inch). */
export const PT_PER_CSS_PX = 0.75;
/** An http(s) link longer than this is dropped (AD-5). */
export const PDF_URI_MAX = 2000;
/** Outline and Info titles are cut to this many characters. */
export const PDF_TITLE_MAX = 200;
/** A marker's radius in CSS px, and the largest number one draws. */
export const MARKER_RADIUS = 11;
export const MARKER_NUMBER_MAX = 9999;
/** The placeholder sentence when the given one cannot be drawn in the standard font. */
export const PLACEHOLDER_FALLBACK = "Couldn't render this screen.";

const PRODUCER = 'Design Chamber';
const EOL = '\n';
/** A binary comment after the header, so transfer tools treat the file as binary (PDF 1.7 §7.5.2). */
const HEADER = Buffer.concat([Buffer.from(`%PDF-1.7${EOL}%`, 'latin1'), Buffer.from([0xe2, 0xe3, 0xcf, 0xd3]), Buffer.from(EOL, 'latin1')]);

/** A misuse by the caller (bad size, a call after `finish`): a bug in the job, never the user's doing. */
export class PdfWriterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PdfWriterError';
  }
}

// ---- Pure helpers (exported for tests) ----

/** A PDF number: finite, fixed point, at most 3 decimals, no exponent, no "-0". */
export const pdfNumber = (value: number): string => {
  if (!Number.isFinite(value)) throw new PdfWriterError('A PDF number must be finite.');
  const fixed = (Math.round(value * 1000) / 1000).toFixed(3).replace(/\.?0+$/, '');
  return fixed === '-0' || fixed === '' ? '0' : fixed;
};

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** Untrusted display text for a title: no controls or bidi marks, no lone surrogate, whitespace collapsed, at most `max` code points. */
export const cleanTitle = (text: string, max: number = PDF_TITLE_MAX): string => {
  const flat = stripDisplayControls(text.replace(/\s+/g, ' ')).replace(LONE_SURROGATE, '�').trim();
  return [...flat].slice(0, max).join('');
};

/** A text string as UTF-16BE with a byte order mark, written as a hex string: any language, nothing to escape. */
export const utf16Hex = (text: string): string => {
  let hex = 'FEFF';
  for (let index = 0; index < text.length; index += 1) hex += text.charCodeAt(index).toString(16).toUpperCase().padStart(4, '0');
  return `<${hex}>`;
};

/** A literal string of printable ASCII with `\`, `(` and `)` escaped. Callers pass printable ASCII only. */
export const asciiLiteral = (text: string): string => `(${text.replace(/[\\()]/g, (char) => `\\${char}`)})`;

const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;

/**
 * The address a `/URI` action may carry: http or https only, parsed and re-serialised (so the host is
 * punycode and the rest percent-encoded, plain ASCII), no credentials, at most `PDF_URI_MAX`. Null drops the link.
 */
export const safeUri = (raw: string): string | null => {
  if (raw.length > PDF_URI_MAX) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  const href = url.href;
  return href.length <= PDF_URI_MAX && PRINTABLE_ASCII.test(href) && !href.includes(' ') ? href : null;
};

/** The placeholder sentence the standard font can draw: the given one when it is printable ASCII, else a fixed one. */
export const placeholderSentence = (text: string): string => {
  const clean = cleanTitle(text);
  return clean !== '' && PRINTABLE_ASCII.test(clean) ? clean : PLACEHOLDER_FALLBACK;
};

/** A CSS px rect on a page `pageHeight` CSS px tall, as a PDF `/Rect` (pt, origin bottom left), clamped to the page. Null when nothing of it is on the page. */
export const pdfRect = (rect: CssRect, pageWidth: number, pageHeight: number): [number, number, number, number] | null => {
  const values = [rect.x, rect.y, rect.width, rect.height];
  if (!values.every(Number.isFinite)) return null;
  const left = Math.max(0, rect.x);
  const top = Math.max(0, rect.y);
  const right = Math.min(pageWidth, rect.x + rect.width);
  const bottom = Math.min(pageHeight, rect.y + rect.height);
  if (right - left <= 0 || bottom - top <= 0) return null;
  return [left * PT_PER_CSS_PX, (pageHeight - bottom) * PT_PER_CSS_PX, right * PT_PER_CSS_PX, (pageHeight - top) * PT_PER_CSS_PX];
};

/** Bezier circle (four quarter arcs), filled and stroked. */
const circlePath = (cx: number, cy: number, r: number): string => {
  const k = 0.5523 * r;
  const n = pdfNumber;
  return [
    `${n(cx + r)} ${n(cy)} m`,
    `${n(cx + r)} ${n(cy + k)} ${n(cx + k)} ${n(cy + r)} ${n(cx)} ${n(cy + r)} c`,
    `${n(cx - k)} ${n(cy + r)} ${n(cx - r)} ${n(cy + k)} ${n(cx - r)} ${n(cy)} c`,
    `${n(cx - r)} ${n(cy - k)} ${n(cx - k)} ${n(cy - r)} ${n(cx)} ${n(cy - r)} c`,
    `${n(cx + k)} ${n(cy - r)} ${n(cx + r)} ${n(cy - k)} ${n(cx + r)} ${n(cy)} c`,
  ].join(EOL);
};

/** Helvetica's digits are all 556/1000 em wide, so a number centres without font metrics. */
const HELVETICA_DIGIT_EM = 0.556;
/** Helvetica's average width, enough to size a placeholder sentence to its page. */
const HELVETICA_AVERAGE_EM = 0.55;

/**
 * Vector content for the numbered markers (B14-2): a filled circle with a white ring and the number
 * in Helvetica (digits only, so WinAnsi is enough), centred on the anchor's top-left and kept whole
 * on the page. A marker with no finite position or a number outside 1..`MARKER_NUMBER_MAX` is dropped.
 */
export const markerContent = (markers: readonly PdfMarker[], pageWidth: number, pageHeight: number): string => {
  const parts: string[] = [];
  const r = MARKER_RADIUS * PT_PER_CSS_PX;
  const widthPt = pageWidth * PT_PER_CSS_PX;
  const heightPt = pageHeight * PT_PER_CSS_PX;
  for (const marker of markers) {
    if (!Number.isFinite(marker.x) || !Number.isFinite(marker.y)) continue;
    if (!Number.isInteger(marker.number) || marker.number < 1 || marker.number > MARKER_NUMBER_MAX) continue;
    const cx = Math.min(Math.max(marker.x * PT_PER_CSS_PX, r), Math.max(r, widthPt - r));
    const cy = Math.min(Math.max(heightPt - marker.y * PT_PER_CSS_PX, r), Math.max(r, heightPt - r));
    const digits = String(marker.number);
    const size = digits.length <= 2 ? 9 : digits.length === 3 ? 7 : 5.5;
    const textWidth = digits.length * HELVETICA_DIGIT_EM * size;
    parts.push(
      'q',
      '0.114 0.306 0.847 rg 1 1 1 RG 1.5 w',
      circlePath(cx, cy, r),
      'B',
      `BT /F1 ${pdfNumber(size)} Tf 1 1 1 rg ${pdfNumber(cx - textWidth / 2)} ${pdfNumber(cy - size * 0.35)} Td ${asciiLiteral(digits)} Tj ET`,
      'Q',
    );
  }
  return parts.join(EOL);
};

/** Content for a placeholder page: a light grey page, a border, and the sentence centred in grey. */
export const placeholderContent = (sentence: string, pageWidth: number, pageHeight: number): string => {
  const w = pageWidth * PT_PER_CSS_PX;
  const h = pageHeight * PT_PER_CSS_PX;
  const size = Math.max(4, Math.min(14, (w - 24) / Math.max(1, sentence.length * HELVETICA_AVERAGE_EM)));
  const textWidth = sentence.length * HELVETICA_AVERAGE_EM * size;
  const n = pdfNumber;
  return [
    'q 0.894 g',
    `0 0 ${n(w)} ${n(h)} re f`,
    `0.784 G 1 w 0.5 0.5 ${n(Math.max(0, w - 1))} ${n(Math.max(0, h - 1))} re S`,
    `BT /F1 ${n(size)} Tf 0.443 g ${n(Math.max(4, (w - textWidth) / 2))} ${n(h / 2 - size / 3)} Td ${asciiLiteral(sentence)} Tj ET`,
    'Q',
  ].join(EOL);
};

// ---- The writer ----

type PageRecord = {
  /** The page dictionary's object number, given out when the page is added (links may point at it before it is written). */
  pageObj: number;
  cssWidth: number;
  cssHeight: number;
  bookmark: string | null;
  links: PdfLink[];
  markers: PdfMarker[];
  /** The picture's image object, or the placeholder sentence. */
  body: { kind: 'image'; imageObj: number } | { kind: 'placeholder'; sentence: string };
};

const checkPageSize = (page: PdfPageSpec): void => {
  for (const side of [page.cssWidth, page.cssHeight]) {
    if (!Number.isFinite(side) || side <= 0) throw new PdfWriterError('A PDF page needs a positive size.');
    if (side * PT_PER_CSS_PX > PDF_PAGE_PT_MAX) throw new PdfWriterError(`A PDF page side is at most ${PDF_PAGE_PT_MAX} pt.`);
  }
};

const checkImage = (image: EncodedRows): void => {
  for (const side of [image.width, image.height]) {
    if (!Number.isInteger(side) || side < 1 || side > EXPORT_PICTURE_SIDE_MAX) throw new PdfWriterError(`A PDF picture side is 1 to ${EXPORT_PICTURE_SIDE_MAX} px.`);
  }
};

/**
 * A writer on `handle`, open for writing at position 0. Calls are serialised in the order made; a
 * call after `finish` throws. The job reads `bytes()` between pages to stop at the file cap.
 */
export const createPdfWriter = (handle: FileHandle): PdfWriter => {
  let offset = 0;
  let nextObj = 1;
  /** Object number → byte offset of its `n 0 obj` line. */
  const offsets = new Map<number, number>();
  const pages: PageRecord[] = [];
  let finished = false;
  let tail: Promise<unknown> = Promise.resolve();
  /** Pages asked for and not refused, counted when the call is made so a queue of calls can't pass `PDF_PAGES_MAX`. */
  let claimed = 0;
  const claimPage = (): void => {
    if (claimed >= PDF_PAGES_MAX) throw new PdfWriterError(`A PDF has at most ${PDF_PAGES_MAX} pages.`);
    claimed += 1;
  };

  const write = async (data: Uint8Array): Promise<void> => {
    let done = 0;
    while (done < data.length) {
      const { bytesWritten } = await handle.write(data, done, data.length - done, offset);
      if (bytesWritten <= 0) throw new Error('The PDF file stopped taking bytes.');
      done += bytesWritten;
      offset += bytesWritten;
    }
  };
  const writeText = (text: string): Promise<void> => write(Buffer.from(text, 'latin1'));
  const allocate = (): number => {
    const id = nextObj;
    nextObj += 1;
    return id;
  };
  /** One whole object whose body is text (dictionaries, arrays, numbers). */
  const writeObject = async (id: number, body: string): Promise<void> => {
    offsets.set(id, offset);
    await writeText(`${id} 0 obj${EOL}${body}${EOL}endobj${EOL}`);
  };
  /** One stream object with its length inline. */
  const writeStream = async (id: number, dict: string, data: string): Promise<void> => {
    const bytes = Buffer.from(data, 'latin1');
    offsets.set(id, offset);
    await writeText(`${id} 0 obj${EOL}<< ${dict} /Length ${bytes.length} >>${EOL}stream${EOL}`);
    await write(bytes);
    await writeText(`${EOL}endstream${EOL}endobj${EOL}`);
  };

  /** Runs `step` after every earlier call has settled, refusing once `finish` was called. */
  const serial = <T>(step: () => Promise<T>): Promise<T> => {
    if (finished) return Promise.reject(new PdfWriterError('The PDF is already finished.'));
    const run = tail.then(async () => {
      if (offset === 0) await write(HEADER);
      return step();
    });
    tail = run.catch(() => undefined);
    return run;
  };

  const keepSpec = (page: PdfPageSpec): Pick<PageRecord, 'cssWidth' | 'cssHeight' | 'bookmark' | 'links' | 'markers'> => ({
    cssWidth: page.cssWidth,
    cssHeight: page.cssHeight,
    bookmark: page.bookmark,
    links: page.links.slice(0, PDF_LINKS_PER_PAGE_MAX).map((link) => ({ rect: { ...link.rect }, target: { ...link.target } })),
    markers: page.markers.map((marker) => ({ ...marker })),
  });

  const addImagePage = (page: PdfPageSpec, image: EncodedRows): Promise<number> => {
    try {
      checkPageSize(page);
      checkImage(image);
      claimPage();
    } catch (error) {
      return Promise.reject(error);
    }
    const spec = keepSpec(page);
    return serial(async () => {
      const start = offset;
      const firstObj = nextObj;
      const imageObj = allocate();
      const lengthObj = allocate();
      try {
        offsets.set(imageObj, offset);
        await writeText(
          `${imageObj} 0 obj${EOL}<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 ` +
            `/Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns ${image.width} >> /Length ${lengthObj} 0 R >>${EOL}stream${EOL}`,
        );
        const dataStart = offset;
        for await (const chunk of image.data()) await write(chunk);
        const length = offset - dataStart;
        if (length === 0) throw new PdfWriterError('The picture had no data.');
        await writeText(`${EOL}endstream${EOL}endobj${EOL}`);
        await writeObject(lengthObj, String(length));
      } catch (error) {
        // Roll back to before this object: the next write overwrites the partial bytes and `finish` truncates the rest.
        offset = start;
        nextObj = firstObj;
        offsets.delete(imageObj);
        offsets.delete(lengthObj);
        claimed -= 1;
        throw error;
      }
      pages.push({ ...spec, pageObj: allocate(), body: { kind: 'image', imageObj } });
      return pages.length - 1;
    });
  };

  const addPlaceholderPage = (page: PdfPageSpec, text: string): Promise<number> => {
    try {
      checkPageSize(page);
      claimPage();
    } catch (error) {
      return Promise.reject(error);
    }
    const spec = keepSpec(page);
    const sentence = placeholderSentence(text);
    return serial(async () => {
      pages.push({ ...spec, pageObj: allocate(), body: { kind: 'placeholder', sentence } });
      return pages.length - 1;
    });
  };

  const annotationsOf = (page: PageRecord): string[] => {
    const out: string[] = [];
    for (const link of page.links) {
      const rect = pdfRect(link.rect, page.cssWidth, page.cssHeight);
      if (rect === null) continue;
      const box = `/Rect [${rect.map(pdfNumber).join(' ')}]`;
      if (link.target.kind === 'page') {
        const target = Number.isInteger(link.target.page) ? pages[link.target.page] : undefined;
        if (target === undefined) continue;
        out.push(`<< /Type /Annot /Subtype /Link ${box} /Border [0 0 0] /Dest [${target.pageObj} 0 R /XYZ 0 ${pdfNumber(target.cssHeight * PT_PER_CSS_PX)} null] >>`);
      } else {
        const uri = safeUri(link.target.uri);
        if (uri === null) continue;
        out.push(`<< /Type /Annot /Subtype /Link ${box} /Border [0 0 0] /A << /S /URI /URI ${asciiLiteral(uri)} >> >>`);
      }
    }
    return out;
  };

  const finish = (title: string): Promise<{ bytes: number }> => {
    const result = serial(async () => {
      if (pages.length === 0) throw new PdfWriterError('A PDF needs at least one page.');
      const pagesObj = allocate();
      const needsFont = pages.some((page) => page.body.kind === 'placeholder' || page.markers.length > 0);
      const fontObj = needsFont ? allocate() : null;
      if (fontObj !== null) await writeObject(fontObj, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');

      for (const page of pages) {
        const widthPt = page.cssWidth * PT_PER_CSS_PX;
        const heightPt = page.cssHeight * PT_PER_CSS_PX;
        const draw = page.body.kind === 'image'
          ? `q ${pdfNumber(widthPt)} 0 0 ${pdfNumber(heightPt)} 0 0 cm /Im0 Do Q`
          : placeholderContent(page.body.sentence, page.cssWidth, page.cssHeight);
        const markers = markerContent(page.markers, page.cssWidth, page.cssHeight);
        const contentObj = allocate();
        await writeStream(contentObj, '', markers === '' ? draw : `${draw}${EOL}${markers}`);

        const annotIds: number[] = [];
        for (const annotation of annotationsOf(page)) {
          const id = allocate();
          await writeObject(id, annotation);
          annotIds.push(id);
        }
        const resources = [
          page.body.kind === 'image' ? `/XObject << /Im0 ${page.body.imageObj} 0 R >>` : '',
          fontObj !== null && (page.body.kind === 'placeholder' || markers !== '') ? `/Font << /F1 ${fontObj} 0 R >>` : '',
        ].filter((part) => part !== '').join(' ');
        await writeObject(
          page.pageObj,
          `<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${pdfNumber(widthPt)} ${pdfNumber(heightPt)}] /Resources << ${resources} >> /Contents ${contentObj} 0 R` +
            `${annotIds.length > 0 ? ` /Annots [${annotIds.map((id) => `${id} 0 R`).join(' ')}]` : ''} >>`,
        );
      }
      await writeObject(pagesObj, `<< /Type /Pages /Kids [${pages.map((page) => `${page.pageObj} 0 R`).join(' ')}] /Count ${pages.length} >>`);

      // Outline: one entry per page that has a bookmark, in page order.
      const marked = pages.map((page, index) => ({ page, index })).filter(({ page }) => page.bookmark !== null);
      let outlinesObj: number | null = null;
      if (marked.length > 0) {
        outlinesObj = allocate();
        const itemIds = marked.map(() => allocate());
        for (const [at, { page, index }] of marked.entries()) {
          const name = cleanTitle(page.bookmark ?? '') || `Page ${index + 1}`;
          const prev = at > 0 ? ` /Prev ${itemIds[at - 1]} 0 R` : '';
          const next = at < itemIds.length - 1 ? ` /Next ${itemIds[at + 1]} 0 R` : '';
          // `itemIds` has one id per entry of `marked`, so `at` is always in range.
          await writeObject(itemIds[at] as number, `<< /Title ${utf16Hex(name)} /Parent ${outlinesObj} 0 R${prev}${next} /Dest [${page.pageObj} 0 R /XYZ 0 ${pdfNumber(page.cssHeight * PT_PER_CSS_PX)} null] >>`);
        }
        await writeObject(outlinesObj, `<< /Type /Outlines /First ${itemIds[0]} 0 R /Last ${itemIds[itemIds.length - 1]} 0 R /Count ${itemIds.length} >>`);
      }

      const cleanName = cleanTitle(title);
      const infoObj = allocate();
      await writeObject(infoObj, `<< ${cleanName === '' ? '' : `/Title ${utf16Hex(cleanName)} `}/Producer ${asciiLiteral(PRODUCER)} >>`);
      const catalogObj = allocate();
      await writeObject(catalogObj, `<< /Type /Catalog /Pages ${pagesObj} 0 R${outlinesObj === null ? '' : ` /Outlines ${outlinesObj} 0 R /PageMode /UseOutlines`} >>`);

      const xrefAt = offset;
      const size = nextObj;
      const rows = [`xref${EOL}0 ${size}${EOL}`, `0000000000 65535 f ${EOL}`];
      for (let id = 1; id < size; id += 1) {
        const at = offsets.get(id);
        // Every number given out is written above; a gap would mean a bug here, so the file is refused rather than broken.
        if (at === undefined) throw new PdfWriterError(`PDF object ${id} was never written.`);
        rows.push(`${String(at).padStart(10, '0')} 00000 n ${EOL}`);
      }
      await writeText(rows.join(''));
      await writeText(`trailer${EOL}<< /Size ${size} /Root ${catalogObj} 0 R /Info ${infoObj} 0 R >>${EOL}startxref${EOL}${xrefAt}${EOL}%%EOF${EOL}`);
      // Bytes from a rolled-back picture may lie past the end.
      await handle.truncate(offset);
      return { bytes: offset };
    });
    finished = true;
    return result;
  };

  return { addImagePage, addPlaceholderPage, bytes: () => offset, finish };
};
