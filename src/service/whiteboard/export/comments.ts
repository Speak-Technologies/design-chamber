// The comments of a board PDF (documentation/specs/phase-4-whiteboard-technical.md AD-22, AD-20): which page of the
// PDF each open or sent comment is on, where its marker sits, and its number in that page's list. Pure. The anchors were
// parsed by the type's own reader (`typedCommentsOf`); the bodies are user text and are escaped by `commentsPageHtml`.

import type { TypedComment } from '../../../shared/artifact-types.ts';
import type { CommentsPageItem, PdfMarker } from '../../export/contracts.ts';
import type { Sheet } from './sheets.ts';

export type SheetComments = { items: CommentsPageItem[]; spots: { x: number; y: number; number: number }[] };

type Anchor = { kind: string; page: string; id?: string; ids?: string[]; rect: { x: number; y: number; w: number; h: number }; point: { x: number; y: number } };

/** Where a comment's pin hangs, by the editor's rule: the top edge of its item as it is now, else of where it was. */
const spotOf = (anchor: Anchor, sheet: Sheet): { x: number; y: number } => {
  const { rect, point } = anchor;
  if (anchor.kind !== 'item') return { x: rect.x + rect.w * point.x, y: rect.y + rect.h * point.y };
  const box = (anchor.id === undefined ? undefined : sheet.boxes.get(anchor.id)) ?? rect;
  return { x: box.x + box.w * Math.max(0.5, point.x), y: box.y };
};

/**
 * Each listed comment on the first sheet that shows its spot, oldest first and numbered from 1 on every sheet, and how
 * many are on none of them. Resolved comments are never listed; one on a hidden item is on no sheet, as its item is.
 */
export const commentsOnSheets = (comments: readonly TypedComment[], sheets: readonly Sheet[], hiddenOn: (page: string) => ReadonlySet<string>): { bySheet: SheetComments[]; outside: number } => {
  const bySheet = sheets.map((): SheetComments => ({ items: [], spots: [] }));
  let outside = 0;
  const listed = comments
    .filter((comment) => comment.status === 'open' || comment.status === 'sent')
    .sort((a, b) => (a.created < b.created ? -1 : a.created > b.created ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const comment of listed) {
    // Safe: `parseBoardAnchor` built it, so every field is there and of its type.
    const anchor = comment.anchor as unknown as Anchor;
    const about = anchor.id === undefined ? (anchor.ids ?? []) : [anchor.id];
    const hidden = hiddenOn(anchor.page);
    const at = about.length > 0 && about.every((id) => hidden.has(id)) ? -1 : sheets.findIndex((sheet) => {
      if (sheet.page !== anchor.page) return false;
      const spot = spotOf(anchor, sheet);
      const { x, y, w, h } = sheet.region;
      return spot.x >= x && spot.x <= x + w && spot.y >= y && spot.y <= y + h;
    });
    const sheet = sheets[at];
    const page = bySheet[at];
    if (sheet === undefined || page === undefined) {
      outside += 1;
      continue;
    }
    const number = page.items.length + 1;
    page.items.push({ number, status: comment.status, created: comment.created, body: comment.body });
    page.spots.push({ ...spotOf(anchor, sheet), number });
  }
  return { bySheet, outside };
};

/** The markers on a PDF page drawn at `scale` CSS px per board unit. */
export const markersOf = (page: SheetComments, region: { x: number; y: number }, scale: number): PdfMarker[] => page.spots.map((spot) => ({ x: (spot.x - region.x) * scale, y: (spot.y - region.y) * scale, number: spot.number }));
