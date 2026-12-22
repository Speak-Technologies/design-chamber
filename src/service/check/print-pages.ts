// The print half of a design check (documentation/specs/phase-4-library-and-canvas-technical.md AD-C7,
// playbook C.2, WP-C4). A print artboard is pictured and exported one page at a time, cut at each page
// edge (no `printToPDF`, AD-5 holds), so a line of text that runs across a page edge prints cut in half.
// Pure: the probe's measurements in, findings out. The probe ran next to untrusted design script; its
// answer was already checked by `sanitizeProbe`, and text and selectors are cleaned again here.

import { cleanDetail } from '../../shared/checks.ts';
import { CHECK_SELECTOR_MAX, PRINT_WALL_PAGES_MAX } from '../../shared/limits.ts';
import { crossesPageBreak } from '../../shared/sizes.ts';
import type { CheckFindingData } from '../../shared/types.ts';
import type { ProbeResult } from './analyze.ts';

type Where = { file: string; screen: string | null; viewport: string };

/**
 * `print-page-cut` for each text with a line box a page edge runs through (hidden and fixed text left out:
 * a fixed header repeats on every printed page), and `print-pages-over` when the document runs past the
 * pages the wall and the check picture. `pages` is the document's page count at `pageHeight`.
 */
export const printPageFindings = (probe: Pick<ProbeResult, 'texts'>, where: Where, pageHeight: number, pages: number): CheckFindingData[] => {
  const findings: CheckFindingData[] = [];
  if (pages > 1) {
    for (const text of probe.texts) {
      if (text.hidden === true || text.fixed) continue;
      const boxes = text.lines !== undefined && text.lines.length > 0 ? text.lines : [text.rect];
      if (!boxes.some((box) => crossesPageBreak(box, pageHeight, pages))) continue;
      findings.push({ code: 'print-page-cut', ...where, detail: cleanDetail(text.text, 120), selector: cleanDetail(text.selector, CHECK_SELECTOR_MAX) });
    }
  }
  if (pages > PRINT_WALL_PAGES_MAX) findings.push({ code: 'print-pages-over', ...where, params: { count: pages, max: PRINT_WALL_PAGES_MAX } });
  return findings;
};
