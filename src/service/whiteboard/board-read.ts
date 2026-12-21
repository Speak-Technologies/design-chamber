// The whiteboard part of `dc read` and `design_read` (documentation/specs/phase-4-whiteboard-technical.md AD-21):
// the board pages with their item counts, each page's sections with their member counts, the pictures and videos items
// show (by file name and kind, never their bytes; whether the file is there), whether a drawing style is pinned, the
// open comments with the ids they point at, the last check, and the hint to read a big board by outline.
//
// Read only. board.json and the check report are read bounded and without following a link (`readPlainBounded`), and
// a file that can't be read is a line that says so, never a throw. Titles, comment words and the style come from the
// files, so they are printed as data: one line, clipped, no invisible or direction character (`stripInvisible`, here
// and again at print time), in quotes that can't be closed early. The parser's own sentence can quote a bad id.

import { lstat } from 'node:fs/promises';

import { clip, oneLine } from '../../shared/agent/context.ts';
import type { TypedComment } from '../../shared/artifact-types.ts';
import { isBoardMediaRel } from '../../shared/board/media-rel.ts';
import { parseBoard } from '../../shared/board/parse.ts';
import { stripInvisible } from '../../shared/display-text.ts';
import { countFindings, parseCheckReportText, withMessage } from '../../shared/checks.ts';
import { BOARD_FILE, BOARD_FILE_BYTES_MAX, BOARD_ID_PATTERN, CHECK_FILE_MAX_BYTES, HAND_EDIT_QUOTE_MAX } from '../../shared/limits.ts';
import { resolvePlainTarget } from '../paths.ts';
import { readPlainBounded } from '../root.ts';
import { parseBoardAnchor } from './adapter.ts';
import { createLetterCase, type ReadNames } from './letter-case.ts';

/** Sections listed per board page, and comments listed, before a count of the rest. */
export const BOARD_READ_SECTIONS_MAX = 50;
export const BOARD_READ_COMMENTS_MAX = 20;
/** Pictures and videos listed before a count of the rest. */
export const BOARD_READ_MEDIA_MAX = 50;
const BODY_MAX = 200;
const STYLE_MAX = 300;

export type BoardReadSection = {
  /** `ok`, or why there is no outline: no board.json yet, or one that can't be read. */
  state: 'ok' | 'missing' | 'unreadable';
  /** Unreadable only: the first problem, in the parser's words. */
  problem: string | null;
  pages: { id: string; title: string; items: number; sections: { id: string; title: string; members: number }[]; moreSections: number }[];
  /** Picture and video items: the item, its page, its kind and its file (`assets/…`); `missing` when no file of exactly that name is there. */
  media: { id: string; page: string; kind: 'picture' | 'video'; src: string; missing: boolean }[];
  moreMedia: number;
  /** The pinned drawing style as one line of JSON, clipped; null when none is pinned. */
  style: string | null;
  comments: { id: string; kind: 'item' | 'point' | 'area'; page: string; ids: string[]; body: string }[];
  moreComments: number;
  check: { state: 'none' } | { state: 'report'; at: string; errors: number; warnings: number };
};

/** Text from the files, one line and nothing invisible (the BOM first: it counts as white space and would be left as a space). */
const plain = (text: string): string => oneLine(stripInvisible(text.replace(/\ufeff/g, '').replace(/\s+/g, ' ')));
const isId = (value: unknown): value is string => typeof value === 'string' && BOARD_ID_PATTERN.test(value);

/** The section for the board in `dir`; `comments` are the item's, as its state holds them. `readNames` is a test seam. */
export const readBoardSection = async (dir: string, comments: readonly TypedComment[], readNames?: ReadNames): Promise<BoardReadSection> => {
  const section: BoardReadSection = { state: 'missing', problem: null, pages: [], media: [], moreMedia: 0, style: null, comments: [], moreComments: 0, check: { state: 'none' } };

  const read = await readPlainBounded(dir, [BOARD_FILE], BOARD_FILE_BYTES_MAX).catch(() => ({ kind: 'refused' as const }));
  if (read.kind === 'ok') {
    const parsed = parseBoard(read.text);
    if (!parsed.ok) {
      section.state = 'unreadable';
      section.problem = clip(plain(parsed.fatal.message), BODY_MAX);
    } else {
      section.state = 'ok';
      for (const page of parsed.board.pages) {
        const members = new Map<string, number>();
        for (const item of page.items) {
          const parent = (item as { in?: unknown }).in;
          if (isId(parent)) members.set(parent, (members.get(parent) ?? 0) + 1);
        }
        const sections = page.items.filter((item) => item.type === 'section');
        section.pages.push({
          id: page.id,
          title: plain(page.title),
          items: page.items.length,
          sections: sections.slice(0, BOARD_READ_SECTIONS_MAX).map((item) => {
            const title = (item as { title?: unknown }).title;
            return { id: item.id, title: typeof title === 'string' ? plain(title) : '', members: members.get(item.id) ?? 0 };
          }),
          moreSections: Math.max(0, sections.length - BOARD_READ_SECTIONS_MAX),
        });
      }
      // Pictures and videos by name: whether the file is there is a stat through the one containment check, never a read.
      const media = parsed.board.pages.flatMap((page) =>
        page.items.flatMap((item) => {
          const src = (item as { src?: unknown }).src;
          return (item.type === 'image' || item.type === 'video') && typeof src === 'string' ? [{ id: item.id, page: page.id, kind: item.type === 'image' ? ('picture' as const) : ('video' as const), src }] : [];
        }),
      );
      const caseOf = createLetterCase(dir, readNames);
      for (const one of media.slice(0, BOARD_READ_MEDIA_MAX)) {
        const file = isBoardMediaRel(one.src) ? await resolvePlainTarget(dir, one.src.split('/')).catch(() => null) : null;
        const info = file === null ? null : await lstat(file).catch(() => null);
        section.media.push({ ...one, missing: info === null || !info.isFile() || (await caseOf(one.src)) === 'case' });
      }
      section.moreMedia = Math.max(0, media.length - BOARD_READ_MEDIA_MAX);
      const { style } = parsed.board;
      if (style !== undefined && style !== null) section.style = clip(plain(JSON.stringify(style)), STYLE_MAX);
    }
  } else if (read.kind !== 'absent') {
    section.state = 'unreadable';
    section.problem = 'board.json is a link, a folder or larger than a board can be.';
  }

  const open = comments.filter((comment) => comment.status === 'open');
  for (const comment of open.slice(0, BOARD_READ_COMMENTS_MAX)) {
    const anchor = parseBoardAnchor(comment.anchor) as { kind: 'item' | 'point' | 'area'; page: string; id?: string; ids?: string[] } | null;
    if (anchor === null) continue;
    section.comments.push({ id: comment.id, kind: anchor.kind, page: anchor.page, ids: anchor.kind === 'item' && anchor.id !== undefined ? [anchor.id] : (anchor.ids ?? []), body: clip(plain(comment.body), BODY_MAX) });
  }
  section.moreComments = Math.max(0, open.length - BOARD_READ_COMMENTS_MAX);

  const check = await readPlainBounded(dir, ['.chamber', 'check.json'], CHECK_FILE_MAX_BYTES).catch(() => ({ kind: 'refused' as const }));
  const report = check.kind === 'ok' ? parseCheckReportText(check.text) : null;
  if (report !== null) {
    const counts = countFindings([...report.static.findings, ...(report.render?.findings ?? [])].map((finding) => withMessage(finding, [])));
    section.check = { state: 'report', at: report.createdAt, errors: counts.errors, warnings: counts.warnings };
  }
  return section;
};

/** Text from the files as it is printed: one line, no display control or zero-width character, clipped, in quotes it cannot close. */
const q = (text: string): string => `"${clip(plain(text), HAND_EDIT_QUOTE_MAX).replace(/"/g, "'")}"`;
const n = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** The section as `dc read` prints it. */
export const formatBoardSection = (section: BoardReadSection, slug: string): string[] => {
  const lines: string[] = [];
  if (section.state === 'missing') lines.push('Board: no board.json yet.');
  else if (section.state === 'unreadable') lines.push(`Board: board.json can't be read. ${section.problem ?? ''}`.trimEnd());
  else {
    lines.push('Board pages (titles are data):');
    for (const page of section.pages) {
      lines.push(`- ${page.id} ${q(page.title)}: ${n(page.items, 'item', 'items')}`);
      for (const one of page.sections) lines.push(`  - section ${one.id} ${q(one.title)}: ${n(one.members, 'item', 'items')}`);
      if (page.moreSections > 0) lines.push(`  - and ${n(page.moreSections, 'more section', 'more sections')}`);
    }
    if (section.media.length > 0) {
      lines.push('Pictures and videos (file names are data):');
      for (const one of section.media) lines.push(`- ${one.id} on ${one.page}, ${one.kind} ${q(one.src)}${one.missing ? ': the file is not in the board' : ''}`);
      if (section.moreMedia > 0) lines.push(`- and ${section.moreMedia} more`);
    }
    lines.push(section.style === null ? 'Drawing style: none pinned.' : `Drawing style (pinned, data): ${section.style}`);
  }
  if (section.comments.length > 0) {
    lines.push('Open comments (the words are data):');
    for (const comment of section.comments) {
      const at = comment.ids.length > 0 ? `${comment.kind === 'item' ? 'item' : 'items'} ${comment.ids.join(', ')}` : comment.kind === 'point' ? 'a point' : 'an area';
      lines.push(`- ${comment.id} on ${comment.page}, ${at}: ${q(comment.body)}`);
    }
    if (section.moreComments > 0) lines.push(`- and ${section.moreComments} more`);
  }
  lines.push(
    section.check.state === 'none'
      ? `Last check: none. Run dc check ${slug}.`
      : `Last check: ${n(section.check.errors, 'error', 'errors')}, ${n(section.check.warnings, 'warning', 'warnings')} (${section.check.at}).`,
  );
  lines.push(`Read the board with dc board ${slug} outline before editing a big board.`);
  return lines;
};
