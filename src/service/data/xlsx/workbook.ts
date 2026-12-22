// Opening a workbook (AD-D5): what it is, its sheets and its date system. Every entry is asked for by a fixed name; a
// sheet's path from the relationships is matched whole against `SHEET_ENTRY`, never resolved as a path.

import { setImmediate as nextTurn } from 'node:timers/promises';

import { cleanCell, cutPoints, uniqueNames } from '../../../shared/data/read/text-clean.ts';
import { DATA_LABEL_MAX } from '../../../shared/limits.ts';
import { localName, XmlReader, type XmlHandler } from './xml.ts';
import { SHEET_ENTRY, XLSX_DAMAGED, XLSX_MACROS, XLSX_NOT_WORKBOOK, XLSX_TOO_BIG, XLSX_UNSUPPORTED, XlsxRefused, type XlsxLimits, type ZipArchive } from './zip-read.ts';

/** Decoded text between two turns of the event loop, so other requests are answered while a big sheet is read. */
const YIELD_CHARS = 256 * 1024;

export type ReadContext = {
  zip: ZipArchive;
  limits: Readonly<XlsxLimits>;
  yieldTurn?: () => Promise<void>;
};

/** Streams one entry through an `XmlReader`. `stop` is asked after each piece, for reading only the head. */
export const readXml = async (context: ReadContext, entry: string, handler: XmlHandler, stop?: () => boolean): Promise<void> => {
  const yieldTurn = context.yieldTurn ?? (() => nextTurn());
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const reader = new XmlReader(handler, context.limits.xmlDepth);
  const decode = (chunk?: Uint8Array): string => {
    try {
      return chunk === undefined ? decoder.decode() : decoder.decode(chunk, { stream: true });
    } catch {
      throw new XlsxRefused(XLSX_DAMAGED);
    }
  };
  let since = 0;
  for await (const chunk of context.zip.chunks(entry)) {
    // A stored entry comes in large blocks: fed in slices so the turns stay short.
    for (let at = 0; at < chunk.length; at += YIELD_CHARS / 4) {
      const piece = decode(chunk.subarray(at, at + YIELD_CHARS / 4));
      reader.push(piece);
      since += piece.length;
      if (stop?.() === true) return;
      if (since >= YIELD_CHARS) {
        since = 0;
        await yieldTurn();
      }
    }
  }
  reader.push(decode());
  reader.end();
};

export type WorkbookSheet = { name: string; hidden: boolean; entry: string };
export type Workbook = { sheets: WorkbookSheet[]; date1904: boolean };

const nothing = (): void => {};

const checkContentTypes = async (context: ReadContext): Promise<void> => {
  if (!context.zip.has('[Content_Types].xml') || !context.zip.has('xl/workbook.xml') || !context.zip.has('xl/_rels/workbook.xml.rels')) throw new XlsxRefused(XLSX_NOT_WORKBOOK);
  let workbook = false;
  let macros = false;
  await readXml(context, '[Content_Types].xml', {
    open(_name, attrs) {
      const type = (attrs.get('ContentType') ?? '').toLowerCase();
      if (type.includes('macroenabled') || type.includes('vbaproject')) macros = true;
      if (type.endsWith('spreadsheetml.sheet.main+xml') || type.endsWith('spreadsheetml.template.main+xml')) workbook = true;
    },
    close: nothing,
    text: nothing,
  });
  if (macros) throw new XlsxRefused(XLSX_MACROS);
  if (!workbook) throw new XlsxRefused(XLSX_NOT_WORKBOOK);
};

/** The workbook's worksheets, visible ones first (chart sheets and the like are not listed). */
export const openWorkbook = async (context: ReadContext): Promise<Workbook> => {
  await checkContentTypes(context);
  const listed: { name: string; hidden: boolean; rel: string }[] = [];
  let date1904 = false;
  let parent = '';
  await readXml(context, 'xl/workbook.xml', {
    open(name, attrs) {
      if (name === 'workbookPr') date1904 = attrs.get('date1904') === '1' || attrs.get('date1904') === 'true';
      else if (name === 'sheets') parent = name;
      else if (name === 'sheet' && parent === 'sheets') {
        if (listed.length + 1 > context.limits.sheets) throw new XlsxRefused(XLSX_TOO_BIG);
        let rel = '';
        for (const [key, value] of attrs) if (key.includes(':') && localName(key) === 'id') rel = value;
        const state = attrs.get('state');
        listed.push({ name: attrs.get('name') ?? '', hidden: state === 'hidden' || state === 'veryHidden', rel });
      }
    },
    close(name) {
      if (name === 'sheets') parent = '';
    },
    text: nothing,
  });
  const wanted = new Set(listed.map((sheet) => sheet.rel));
  const rels = new Map<string, { worksheet: boolean; target: string; external: boolean }>();
  await readXml(context, 'xl/_rels/workbook.xml.rels', {
    open(name, attrs) {
      const id = attrs.get('Id') ?? '';
      if (name !== 'Relationship' || !wanted.has(id)) return;
      rels.set(id, { worksheet: (attrs.get('Type') ?? '').endsWith('/worksheet'), target: attrs.get('Target') ?? '', external: attrs.get('TargetMode') === 'External' });
    },
    close: nothing,
    text: nothing,
  });
  const sheets: { name: string; hidden: boolean; entry: string }[] = [];
  const entries = new Set<string>();
  for (const sheet of listed) {
    const rel = rels.get(sheet.rel);
    if (rel === undefined) throw new XlsxRefused(XLSX_DAMAGED);
    if (!rel.worksheet) continue;
    const entry = rel.target.startsWith('/') ? rel.target.slice(1) : `xl/${rel.target}`;
    if (rel.external || !SHEET_ENTRY.test(entry)) throw new XlsxRefused(XLSX_UNSUPPORTED);
    if (entries.has(entry) || !context.zip.has(entry)) throw new XlsxRefused(XLSX_DAMAGED);
    entries.add(entry);
    sheets.push({ name: sheet.name, hidden: sheet.hidden, entry });
  }
  if (sheets.length === 0) throw new XlsxRefused(XLSX_NOT_WORKBOOK);
  const { names } = uniqueNames(sheets.map((sheet, n) => cutPoints(cleanCell(sheet.name).replace(/\s+/g, ' ').trim(), DATA_LABEL_MAX) || `Sheet ${n + 1}`));
  const named = sheets.map((sheet, n) => ({ ...sheet, name: names[n] ?? sheet.name }));
  return { date1904, sheets: [...named.filter((sheet) => !sheet.hidden), ...named.filter((sheet) => sheet.hidden)] };
};
