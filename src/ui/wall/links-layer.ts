// Show links (Phase 4 WP-C6 UI): a line from each linked part to the screen it leads to, drawn in the wall's world under the camera's
// transform, so it pans and zooms with the boards. The links come from the SOURCE of each screen on the open wall (`destinationsOf`); the
// frame says where each part is (`rectOf`, document px); the boards say where each screen stands. Redrawn only when something it draws
// changed (a signature check), so panning and zooming cost nothing and 120 screens are read once. The layer takes no pointer events and
// sits under the toolbar and the cards, so it never covers a control. A screen reader gets the same links as a list.

import type { DesignDetailResponse } from '../../shared/api.ts';
import { h } from '../components/dom.ts';
import { CONNECTORS_MAX, connectorOf, LINK_COPY, linkTitle, marksOf, partBox, type Box, type LinkMark } from '../model/links-model.ts';
import { rectOf } from './frame-probe.ts';
import { NOT_WRITTEN, type SourceReads } from './source-reads.ts';
import type { Board } from './wall-types.ts';
import type { WallHandle } from './wall.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** Rect lookups in flight at once (each is a round trip to a frame). */
const MEASURE_CONCURRENCY = 6;
/** After the last change, how long before the sources are read again. */
const SYNC_DELAY_MS = 200;
/** Links read out to a screen reader one by one; the rest are counted. */
const LIST_MAX = 60;

export type LinksStatus = { kind: 'off' } | { kind: 'reading' } | { kind: 'none' } | { kind: 'some'; shown: number; capped: boolean; failed: number } | { kind: 'failed' };

export type LinksLayer = {
  setOn: (on: boolean) => void;
  isOn: () => boolean;
  /** A new answer for the design, or the open wall changed: read the links again (the reads are cached by file stamp). */
  changed: () => void;
  dispose: () => void;
};

const selectorTag = (selector: string | null): string => {
  const last = selector === null ? '' : (selector.split('>').pop() ?? '').trim();
  return last.replace(/:nth-of-type\(\d+\)$/, '');
};

export const createLinksLayer = (input: {
  wall: WallHandle;
  detail: () => DesignDetailResponse;
  reads: SourceReads;
  onStatus: (status: LinksStatus) => void;
}): LinksLayer => {
  const { wall, reads } = input;
  let on = false;
  let disposed = false;
  let syncSeq = 0;
  let syncTimer = 0;
  let drawFrame = 0;
  let marks: LinkMark[] = [];
  let failedReads = 0;
  /** A screen's marks, kept while its file's hash is the one they were read from. */
  const marksCache = new Map<string, { sha: string; marks: LinkMark[] }>();
  /** Where each part is in its frame (document px), by board and selector; null when the frame couldn't say. */
  const rects = new Map<string, Box | null>();
  let lastSignature: string | null = null;
  /** Where every board stood the last time the lines were worked out: a camera move changes none of it, so a pan costs nothing. */
  let lastStamp: string | null = null;

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'dc-links-svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', '1');
  svg.setAttribute('height', '1');
  const list = h('ul', { class: 'dc-links-list' });
  const root = h('div', { class: 'dc-links-layer', role: 'group', 'aria-label': 'Links between screens', hidden: true }, list);
  root.prepend(svg);
  wall.world.append(root);

  /** The camera's zoom, read from the world's transform (no layout read). */
  const scaleOf = (): number => {
    const match = /scale\(([\d.]+)\)/.exec(wall.world.style.transform);
    const value = match === null ? 1 : Number(match[1]);
    return Number.isFinite(value) && value > 0 ? value : 1;
  };

  const titleOf = (id: string): string => linkTitle(input.detail().design.screens.find((screen) => screen.id === id)?.title ?? id, id);

  const wallScreens = (): string[] => {
    const seen = new Set<string>();
    for (const board of wall.boardList()) if (board.art.screen !== null) seen.add(board.art.screen.id);
    return [...seen];
  };

  const boardKey = (board: Board, selector: string | null): string => `${board.art.id}|${selector ?? ''}`;
  const measurable = (board: Board): boolean => board.live && board.main.state() === 'ready';

  // ---------------------------------------------------------------- reading the links

  const sync = async (): Promise<void> => {
    if (!on || disposed) return;
    syncSeq += 1;
    const mine = syncSeq;
    const ids = wallScreens();
    if (marks.length === 0) input.onStatus({ kind: 'reading' });
    const answers = await reads.readAll(ids, () => mine !== syncSeq || !on || disposed);
    if (mine !== syncSeq || !on || disposed) return;
    const next: LinkMark[] = [];
    let failed = 0;
    ids.forEach((id, at) => {
      const answer = answers[at];
      if (answer === undefined || !answer.ok) {
        // A screen that isn't written yet has no links; a read that failed is told.
        if (answer !== undefined && answer.error !== NOT_WRITTEN) failed += 1;
        marksCache.delete(id);
        return;
      }
      const kept = marksCache.get(id);
      if (kept !== undefined && kept.sha === answer.sha) {
        next.push(...kept.marks);
        return;
      }
      const fresh = marksOf(id, answer.text, ids);
      marksCache.set(id, { sha: answer.sha, marks: fresh });
      next.push(...fresh);
    });
    marks = next;
    failedReads = failed;
    lastSignature = null;
    lastStamp = null;
    await measureAll();
    if (mine !== syncSeq || !on || disposed) return;
    draw();
  };

  const measureBoard = async (board: Board): Promise<void> => {
    if (!measurable(board)) return;
    const mine = marks.filter((mark) => mark.from === board.art.screen?.id && mark.selector !== null);
    for (const mark of mine) {
      if (!on || disposed) return;
      const key = boardKey(board, mark.selector);
      if (rects.has(key) || mark.selector === null) continue;
      rects.set(key, await rectOf(board, mark.selector, selectorTag(mark.selector)));
    }
  };

  const measureAll = async (): Promise<void> => {
    const withMarks = new Set(marks.map((mark) => mark.from));
    const todo = wall.boardList().filter((board) => board.art.screen !== null && withMarks.has(board.art.screen.id) && measurable(board));
    let next = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        const board = todo[next];
        next += 1;
        if (board === undefined || !on || disposed) return;
        await measureBoard(board);
      }
    };
    await Promise.all(Array.from({ length: Math.min(MEASURE_CONCURRENCY, todo.length) }, worker));
  };

  // ---------------------------------------------------------------- drawing

  const draw = (): void => {
    if (!on || disposed) return;
    const boards = wall.boardList();
    const scale = scaleOf();
    let stamp = `${marks.length}:${rects.size}:${failedReads}:${scale}`;
    for (const board of boards) stamp += `|${board.art.id}:${board.art.rect.x},${board.art.rect.y},${board.art.rect.w},${board.art.rect.h}:${board.scroll.x},${board.scroll.y}`;
    if (stamp === lastStamp) return;
    lastStamp = stamp;
    const byScreen = new Map<string, Board[]>();
    for (const board of boards) {
      const id = board.art.screen?.id;
      if (id === undefined) continue;
      byScreen.set(id, [...(byScreen.get(id) ?? []), board]);
    }
    type Line = { mark: LinkMark; from: Board; to: Board; part: Box };
    const lines: Line[] = [];
    for (const mark of marks) {
      for (const from of byScreen.get(mark.from) ?? []) {
        const to = (byScreen.get(mark.to) ?? []).find((board) => board.art.viewport.id === from.art.viewport.id) ?? byScreen.get(mark.to)?.[0];
        if (to === undefined) continue;
        const rect = mark.selector === null ? null : (rects.get(boardKey(from, mark.selector)) ?? null);
        // A frame that isn't showing yet (or didn't answer): the line leaves from the middle of its board.
        const part = rect === null ? partBox(from.art.rect, { x: from.art.rect.w / 2 - 8, y: from.art.rect.h / 2 - 8, w: 16, h: 16 }, { x: 0, y: 0 }) : partBox(from.art.rect, rect, from.scroll);
        lines.push({ mark, from, to, part });
      }
    }
    const capped = lines.length > CONNECTORS_MAX;
    if (capped) lines.length = CONNECTORS_MAX;
    const signature = lines.map((line) => `${line.from.art.id}>${line.to.art.id}:${line.part.x},${line.part.y},${line.part.w},${line.part.h}:${line.to.art.rect.x},${line.to.art.rect.y},${line.to.art.rect.w},${line.to.art.rect.h}`).join('|');
    if (signature === lastSignature) return;
    lastSignature = signature;

    // Three paths hold every line, dot and arrowhead (a thicket is a few hundred shapes, but three elements), sized in world px so they
    // keep one size on screen at the zoom they were drawn at (drawn again when the zoom changes).
    const unit = 1 / scale;
    const dotR = 4 * unit;
    const tipLength = 10 * unit;
    const tipHalf = 6 * unit;
    const drawn: Record<LinkMark['kind'], { lines: string[]; dots: string[]; arrows: string[] }> = { goto: { lines: [], dots: [], arrows: [] }, href: { lines: [], dots: [], arrows: [] } };
    const items: HTMLElement[] = [];
    for (const [at, line] of lines.entries()) {
      const connector = connectorOf(line.part, line.to.art.rect, line.from === line.to);
      const bucket = drawn[line.mark.kind];
      bucket.lines.push(connector.d);
      const { start, end } = connector;
      bucket.dots.push(`M ${start.x - dotR} ${start.y} a ${dotR} ${dotR} 0 1 0 ${dotR * 2} 0 a ${dotR} ${dotR} 0 1 0 ${-dotR * 2} 0`);
      // The tip is at the point the line arrives at; the base is behind it, across the side it comes in through.
      const dx = end.side === 'left' ? 1 : end.side === 'right' ? -1 : 0;
      const dy = end.side === 'top' ? 1 : end.side === 'bottom' ? -1 : 0;
      const bx = end.x - dx * tipLength;
      const by = end.y - dy * tipLength;
      bucket.arrows.push(`M ${end.x} ${end.y} L ${bx - dy * tipHalf} ${by + dx * tipHalf} L ${bx + dy * tipHalf} ${by - dx * tipHalf} Z`);
      if (at < LIST_MAX) items.push(h('li', null, LINK_COPY.connector(titleOf(line.mark.from), titleOf(line.mark.to))));
    }
    if (lines.length > LIST_MAX) items.push(h('li', null, `And ${(lines.length - LIST_MAX).toLocaleString('en-US')} more links.`));
    const shape = (cls: string, kind: LinkMark['kind'], d: string[]): SVGPathElement[] => {
      if (d.length === 0) return [];
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', d.join(' '));
      path.setAttribute('class', cls);
      path.setAttribute('data-kind', kind);
      return [path];
    };
    svg.replaceChildren(
      ...shape('dc-link-line', 'goto', drawn.goto.lines),
      ...shape('dc-link-line', 'href', drawn.href.lines),
      ...shape('dc-link-dot', 'goto', drawn.goto.dots),
      ...shape('dc-link-dot', 'href', drawn.href.dots),
      ...shape('dc-link-arrow', 'goto', drawn.goto.arrows),
      ...shape('dc-link-arrow', 'href', drawn.href.arrows),
    );
    svg.dataset.lines = String(lines.length);
    list.replaceChildren(...items);

    if (marks.length === 0 && failedReads === 0) input.onStatus({ kind: 'none' });
    else if (marks.length === 0) input.onStatus({ kind: 'failed' });
    else input.onStatus({ kind: 'some', shown: lines.length, capped, failed: failedReads });
  };

  const drawSoon = (): void => {
    if (drawFrame !== 0 || !on) return;
    drawFrame = requestAnimationFrame(() => {
      drawFrame = 0;
      draw();
    });
  };

  // A frame that loaded again has new parts: measured again, then drawn.
  const offReady = wall.onFrameReady((board) => {
    if (!on) return;
    for (const key of [...rects.keys()]) if (key.startsWith(`${board.art.id}|`)) rects.delete(key);
    void measureBoard(board).then(() => drawSoon());
  });
  // A frame scrolled or the camera moved: the world layer follows the camera by itself, only a scrolled frame moves a line's start.
  const offMoved = wall.onMoved(drawSoon);

  const sync$ = (): void => {
    window.clearTimeout(syncTimer);
    syncTimer = window.setTimeout(() => void sync(), SYNC_DELAY_MS);
  };

  return {
    setOn: (next) => {
      if (next === on) return;
      on = next;
      root.hidden = !on;
      if (!on) {
        syncSeq += 1;
        window.clearTimeout(syncTimer);
        svg.replaceChildren();
        delete svg.dataset.lines;
        list.replaceChildren();
        marks = [];
        lastSignature = null;
        lastStamp = null;
        input.onStatus({ kind: 'off' });
        return;
      }
      rects.clear();
      void sync();
    },
    isOn: () => on,
    changed: () => {
      if (!on) return;
      // A different wall or a changed file may have moved a part: the parts are measured again.
      rects.clear();
      sync$();
    },
    dispose: () => {
      disposed = true;
      window.clearTimeout(syncTimer);
      cancelAnimationFrame(drawFrame);
      offReady();
      offMoved();
      root.remove();
    },
  };
};
