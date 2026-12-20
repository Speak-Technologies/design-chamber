// One entry for a file source (phase-4-data-technical.md AD-D4): the reader its name asks for, after the size cap.
// `.xlsx` is read by the service's own workbook reader (AD-D5, `src/service/data/xlsx/**`), never here.

import { checkFileBytes, sourceFormat } from './bytes.ts';
import { readDelimited } from './csv.ts';
import { readJsonTable } from './json-table.ts';
import type { ByteSource, ReadFileOptions, ReadResult } from './types.ts';

export const readSourceFile = async (source: ByteSource, options: ReadFileOptions & { jsonPath?: string }): Promise<ReadResult> => {
  const format = sourceFormat(options.name);
  if (!format.ok) return { ok: false, refusal: format.refusal };
  if (format.format === 'xlsx') return { ok: false, refusal: { code: 'format', message: 'Save it as CSV first, then add it.' } };
  if (options.declaredBytes !== undefined) {
    const refused = checkFileBytes(options.name, options.declaredBytes, format.format);
    if (refused !== null) return { ok: false, refusal: refused };
  }
  if (format.format === 'json') return readJsonTable(source, options);
  return readDelimited(source, { ...options, tab: format.format === 'tab' });
};
