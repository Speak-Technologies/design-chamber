// The page strip's rules (requirement spec "Board pages"): what a tab says, whether a page may be deleted or moved,
// and whether a new name is allowed. Pure. A page title is agent-written data; it is shown through `textContent` only.

import { BOARD_PAGES_MAX, BOARD_TITLE_MAX } from '../../../shared/limits.ts';
import { stripDisplayControls } from '../../../shared/display-text.ts';
import type { PageEntry } from './port.ts';

export const LAST_PAGE_SENTENCE = 'A board needs at least one page.';
export const PAGES_FULL_SENTENCE = `A board holds ${BOARD_PAGES_MAX} pages at most.`;

/** A tab's words: the title on one line, or "Untitled page" when nothing readable is left. */
export const tabLabel = (page: Pick<PageEntry, 'title'>): string => {
  const flat = stripDisplayControls(page.title.replace(/\s+/g, ' ')).trim();
  return flat === '' ? 'Untitled page' : flat;
};

/** A page's new name while it is still being typed. */
export type TypedName = { id: string; title: string };

export type PageRename = { ok: true; title: string } | { ok: false; problem: string };

/** The rule for a typed name: not empty, within the title cap, one line. Returns the cleaned title or the sentence. */
export const checkPageName = (typed: string): PageRename => {
  const title = stripDisplayControls(typed.replace(/\s+/g, ' ')).trim();
  if (title === '') return { ok: false, problem: 'Give the page a name.' };
  if (title.length > BOARD_TITLE_MAX) return { ok: false, problem: `Keep the name under ${BOARD_TITLE_MAX} characters.` };
  return { ok: true, title };
};

export type PageMenuState = {
  canDelete: boolean;
  deleteReason: string | null;
  canMoveEarlier: boolean;
  canMoveLater: boolean;
};

/** What a page's menu may do. Moving is among the page's siblings (same depth, same parent run). */
export const pageMenuState = (pages: readonly PageEntry[], id: string): PageMenuState => {
  const index = pages.findIndex((page) => page.id === id);
  const page = pages[index];
  const last = pages.length <= 1;
  if (!page) return { canDelete: false, deleteReason: null, canMoveEarlier: false, canMoveLater: false };
  const siblings = siblingIndexes(pages, index);
  const at = siblings.indexOf(index);
  return {
    canDelete: !last,
    deleteReason: last ? LAST_PAGE_SENTENCE : null,
    canMoveEarlier: at > 0,
    canMoveLater: at >= 0 && at < siblings.length - 1,
  };
};

/** Indexes of the pages with the same parent as `pages[index]` (menu order lists a parent before its children). */
const siblingIndexes = (pages: readonly PageEntry[], index: number): number[] => {
  const target = pages[index];
  if (!target) return [];
  // The parent of a page is the nearest earlier page that is shallower.
  const parentOf = (at: number): number => {
    const depth = pages[at]?.depth ?? 0;
    for (let i = at - 1; i >= 0; i -= 1) if ((pages[i]?.depth ?? 0) < depth) return i;
    return -1;
  };
  const parent = parentOf(index);
  return pages.map((_, i) => i).filter((i) => pages[i]?.depth === target.depth && parentOf(i) === parent);
};

export const canAddPage = (pages: readonly PageEntry[]): boolean => pages.length < BOARD_PAGES_MAX;
