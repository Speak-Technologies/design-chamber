// Phase 4 feature mount (seam S9): Find and replace on the wall (WP-C6 UI; documentation/specs/phase-4-c6-ui-contract.md). The bar searches the
// SOURCE of the screens in its scope (the words people read, never code, the shared `findInSource`), lists the places by screen with the
// match in context, steps through them (the board pans to the screen and outlines the part), and sends the two requests the service
// checks again: Replace one place (`at`) and Replace all (`expectCount`). Like Edit text, this is the only place these writes start, and
// only from the user's own press or key. The service's sentences are shown as they are; a stale answer offers "Search again".
// What the user drew over the screens is searched and replaced with them: the drawings are saved first (`drawing-seam.ts`),
// the file is read, and a step to a drawing shows its wall and picks it.

import { phaseOf } from '../../guest/build-activity.ts';
import { readDrawingsForFind } from '../../guest/drawings/source.ts';
import type { DesignDetailResponse } from '../../shared/api.ts';
import { DRAWINGS_FILE } from '../../shared/drawings.ts';
import type { DrawingMatch } from '../../shared/find-drawings.ts';
import { createEditNotice } from '../components/edit-notice.ts';
import { createNotices } from '../components/notices.ts';
import { currentDevice } from '../components/device.ts';
import { btn } from '../components/kit.ts';
import { client, store } from '../guest.ts';
import { agentIsWorking } from '../model/edit-text-model.ts';
import {
  countLine,
  FIND_COPY,
  FIND_TYPING_MS,
  indexAfterReplace,
  itemsOf,
  listRows,
  noticeLines,
  plural,
  queryProblem,
  refusalOf,
  replacedAt,
  replaceAllRequest,
  replaceAllView,
  replaceOff,
  replaceOneRequest,
  scopeFiles,
  scopeOptions,
  searchDrawings,
  searchFiles,
  searchNotes,
  stepIndex,
  totalsOf,
  type FileRead,
  type FindFile,
  type FindItem,
  type FindQuery,
  type FindScope,
  type FindSearch,
  type DrawingsRead,
  type ListRow,
  type Refusal,
  type Replaced,
  type ReplaceTextRequest,
} from '../model/find-model.ts';
import { describeError } from '../model/layers-model.ts';
import { createSourceReads, NOT_WRITTEN } from './source-reads.ts';
import { HAND_STYLE_NOTICE_MS } from '../model/properties-model.ts';
import { buildActivityFor } from './feature-build-strip.ts';
import { drawingFindFor } from './drawing-seam.ts';
import { undoSlotFor } from './feature-undo.ts';
import { mountFindBar, type FindBarHandle, type FindStatus, type FindView } from './find-bar.ts';
import { outline, rectOf, scrolled } from './frame-probe.ts';
import type { FeatureMount } from './view-context.ts';

/** How long a step waits for a board that is not showing yet, ms. */
const REVEAL_WAIT_MS = 2000;
const LOCKED_SENTENCE = 'This part is locked. Unlock it to change it.';
const LOCKED_DRAWING_SENTENCE = 'This drawing is locked. Unlock it to change it.';

export const mount: FeatureMount = (ctx) => {
  const { wall, slug } = ctx;
  const page = ctx.isPage;
  const phone = currentDevice().form === 'phone';
  const touch = currentDevice().form !== 'desktop';
  let disposed = false;

  let bar: FindBarHandle | null = null;
  let open = false;
  let query: FindQuery = { find: '', replace: '', matchCase: false, wholeWord: false };
  let scope: FindScope = 'wall';
  /** The screen "This screen" means for the search on show: kept so a quiet search after a replace stays on it. */
  let screenPick: string | null = null;
  let status: FindStatus = { kind: 'idle' };
  let search: FindSearch | null = null;
  let rows: ListRow[] = [];
  let items: FindItem[] = [];
  let current = -1;
  let busy: 'one' | 'all' | null = null;
  let refusal: Refusal | null = null;
  let result: string | null = null;
  let seq = 0;
  let typingTimer = 0;
  let revealTimer = 0;
  /** A change of words or options is waiting for its search (the typing timer): Replace waits too, so it never pairs a new option with an old list. */
  let pending = false;
  /** The `seq` of the search that is reading the files now (it is the one on show only while `seq` still equals it). */
  let readingSeq = -1;
  /** After Replace one: where the written text ends, so the step moves past it instead of finding it again. */
  let afterReplace: Replaced | null = null;
  let drawnTimer = 0;
  let offDrawn: (() => void) | undefined;
  let pendingReveal: { screen: string | null; selector: string | null } | null = null;
  let outlined: { screen: string | null } | null = null;
  
  const undoSlot = undoSlotFor(wall);
  // What a Replace did ("Replaced ... in 1 place", Undo) shows in a strip of its own over the foot of the wall, not in the view's notices
  // region above it: that region takes room, so the first notice pushed the whole card down and Replace moved out from under the pointer.
  // This strip is out of the layout, so the card never moves, and it is a polite live region like the other one.
  const toasts = createNotices();
  toasts.el.classList.add('dc-find-toast');
  ctx.slots.overlay.append(toasts.el);
  const notice = createEditNotice({
    notices: toasts,
    undo: async (editId) => {
      await store.undoEdit(slug, editId);
    },
    onNoticeUndo: undoSlot.noticeUndo,
    focusWall: () => wall.focus(),
    viewing: () => ctx.viewing() !== null,
    onViewing: ctx.onViewing,
  });
  /** Ctrl+Z took the last replace back: neither the strip with its Undo nor the card goes on saying it was done. */
  const takenBack = (): void => {
    toasts.setTransient('edit', null);
    result = null;
    paint();
  };
  const agentWorking = (): boolean => {
    const watcher = buildActivityFor(wall);
    return watcher !== undefined && agentIsWorking(phaseOf(watcher.get(), Date.now()));
  };

  // ---------------------------------------------------------------- reading and searching

  const detailNow = (): DesignDetailResponse => ctx.detail();
  const wallIds = (): string[] => ctx.walls.view()?.walls.map((one) => one.id) ?? [];
  const scopes = (): FindScope[] => scopeOptions({ page, wallCount: wallIds().length });

  const filesNow = (): FindFile[] => {
    const detail = detailNow();
    return scopeFiles({
      page,
      scope,
      design: { screens: detail.design.screens, viewports: detail.design.viewports, walls: detail.design.walls },
      layout: detail.layout?.layout ?? null,
      wall: ctx.walls.open(),
      screen: screenPick,
      entry: detail.design.entry ?? 'index.html',
      title: detail.design.title,
    });
  };

  const reads = createSourceReads(slug, detailNow);
  const readAll = async (files: readonly FindFile[], mine: number): Promise<FileRead[]> => {
    const answers = await reads.readAll(files.map((file) => file.screen), () => mine !== seq || disposed);
    return files.map((file, at): FileRead => {
      const answer = answers[at];
      return answer === undefined ? { file, error: 'Not read.' } : answer.ok ? { file, sha: answer.sha, text: answer.text } : { file, error: answer.error };
    });
  };

  /** The drawings as the file holds them, once what is not saved yet has gone out. */
  const readDrawings = async (): Promise<DrawingsRead> => {
    await drawingFindFor(wall)?.flush();
    return readDrawingsForFind(client, slug);
  };

  const setSearch = (next: FindSearch | null, keep: string | null): void => {
    search = next;
    rows = next === null ? [] : listRows(next);
    items = itemsOf(rows);
    const at = keep === null ? -1 : items.findIndex((item) => item.key === keep);
    current = at >= 0 ? at : -1;
  };

  /** `quiet`: a refresh after a change (a replace, the agent writing): the list stays on show and the step is kept where it can be. */
  const runSearch = async (quiet: boolean): Promise<void> => {
    window.clearTimeout(typingTimer);
    pending = false;
    const problem = queryProblem(query);
    seq += 1;
    const mine = seq;
    if (problem !== null && problem.kind === 'idle') {
      setSearch(null, null);
      status = { kind: 'idle' };
      clearOutline();
      paint();
      return;
    }
    if (problem !== null && problem.kind === 'find') {
      setSearch(null, null);
      status = { kind: 'problem', sentence: problem.sentence };
      paint();
      return;
    }
    const files = filesNow();
    // What is drawn over the wall is searched too: not for "This screen", and not where no drawings show (a page, an old version).
    const drawn = !page && scope !== 'screen' && ctx.viewing() === null;
    if (files.length === 0 && !drawn) {
      setSearch(null, null);
      status = { kind: 'empty', text: FIND_COPY.noScreens };
      paint();
      return;
    }
    if (!quiet || search === null) {
      status = { kind: 'searching' };
      paint();
    }
    const keep = quiet && current >= 0 ? (items[current]?.key ?? null) : null;
    // Kept until a search that finishes uses it: the files changing under the replace can start a search that this one then replaces.
    if (!quiet) afterReplace = null;
    const done = afterReplace;
    readingSeq = mine;
    if (quiet) paint();
    const [allReads, drawingsRead] = await Promise.all([readAll(files, mine), drawn ? readDrawings() : null]);
    if (disposed || mine !== seq) return;
    readingSeq = -1;
    // A screen the agent has not written yet has nothing to search: it is skipped, not counted as one that failed.
    const fileReads = allReads.filter((one) => !('error' in one && one.error === NOT_WRITTEN));
    const inDrawings = searchDrawings({ read: drawingsRead, query, scope, wall: ctx.walls.open(), walls: ctx.walls.view()?.walls ?? [] });
    if (fileReads.length === 0 && inDrawings.drawings === null && inDrawings.failed.length === 0) {
      setSearch(null, null);
      status = { kind: 'empty', text: FIND_COPY.noScreens };
      clearOutline();
      paint();
      return;
    }
    const detail = detailNow();
    const layout = detail.layout?.layout ?? null;
    const { files: hits, failed } = searchFiles(fileReads, query, layout);
    const notes =
      page || scope === 'screen'
        ? []
        : searchNotes({ layout, agentNotes: detail.design.notes ?? [], query, scope, wall: ctx.walls.open(), wallIds: wallIds() });
    const allScreensFailed = fileReads.length > 0 && failed.length === fileReads.length;
    const next: FindSearch = { query: { ...query }, files: hits, failed: [...failed, ...inDrawings.failed], notes, layoutSha: detail.layout?.sha ?? null, drawings: inDrawings.drawings };
    setSearch(next, keep);
    if (done !== null) {
      afterReplace = null;
      current = indexAfterReplace(items, done, files.map((file) => file.file));
      // In drawings the pick goes where the list does, so the two never point at different words.
      if (done.drawing !== undefined) {
        const ahead = items[current];
        if (ahead?.kind === 'match' && ahead.drawing !== undefined) showDrawing(ahead.drawing);
        else {
          bar?.el.removeAttribute('data-yields');
          drawingFindFor(wall)?.hide();
        }
      }
    }
    const totals = totalsOf(next);
    if (allScreensFailed && inDrawings.drawings === null) status = { kind: 'error', text: FIND_COPY.serviceDown };
    else if (totals.places === 0) status = { kind: 'none', text: FIND_COPY.none(query.find) };
    else status = { kind: 'results', rows };
    if (current < 0 && !quiet) result = null;
    if (status.kind !== 'results') clearOutline();
    paint();
  };

  const searchSoon = (): void => {
    window.clearTimeout(typingTimer);
    if (queryProblem(query)?.kind === 'idle') {
      void runSearch(false);
      return;
    }
    pending = true;
    typingTimer = window.setTimeout(() => void runSearch(false), FIND_TYPING_MS);
  };

  // ---------------------------------------------------------------- stepping

  const clearOutline = (): void => {
    pendingReveal = null;
    window.clearTimeout(revealTimer);
    if (outlined !== null) outline(wall.boardOf(outlined.screen), null);
    outlined = null;
  };

  /** Pan to the screen and outline the part. A board that is not live yet is waited for (its frame-ready tries again). */
  const reveal = async (screen: string | null, selector: string | null, tag: string): Promise<void> => {
    if (screen !== null) wall.revealScreen(screen);
    const board = wall.boardOf(screen);
    if (board === null) {
      pendingReveal = { screen, selector };
      window.clearTimeout(revealTimer);
      revealTimer = window.setTimeout(() => {
        pendingReveal = null;
      }, REVEAL_WAIT_MS);
      return;
    }
    pendingReveal = null;
    if (outlined !== null && outlined.screen !== screen) outline(wall.boardOf(outlined.screen), null);
    outlined = { screen };
    outline(board, selector);
    if (selector === null) return;
    const rect = await rectOf(board, selector, tag);
    if (disposed || rect === null) return;
    if (rect.y < board.scroll.y || rect.y + Math.min(rect.h, 40) > board.scroll.y + board.art.rect.h) {
      board.main.post({ type: 'scroll-to', x: 0, y: Math.max(0, rect.y - 80) });
      await scrolled(board);
    }
  };

  const showDrawing = (match: DrawingMatch): void => {
    // On a narrow wall the card covers most of it: it gets shorter, and the drawing goes under it.
    bar?.el.toggleAttribute('data-yields', true);
    drawingFindFor(wall)?.show(match.wall, match.item, () => bar?.el.getBoundingClientRect() ?? null);
  };

  const go = (index: number): void => {
    const item = items[index];
    if (item === undefined) return;
    bar?.el.removeAttribute('data-yields');
    current = index;
    refusal = null;
    if (item.kind === 'match' && item.drawing !== undefined) {
      clearOutline();
      showDrawing(item.drawing);
    } else {
      drawingFindFor(wall)?.hide();
      if (item.kind === 'match') void reveal(item.file.screen, item.match.selector, selectorTag(item.match.selector));
      else clearOutline();
    }
    paint();
  };

  /** The tag at the end of a source selector (`body > p:nth-of-type(1)` is `p`): the frame's lookup wants it with the path. */
  const selectorTag = (selector: string | null): string => {
    const last = selector === null ? '' : (selector.split('>').pop() ?? '').trim();
    return last.replace(/:nth-of-type\(\d+\)$/, '');
  };

  // ---------------------------------------------------------------- replacing

  const send = async (request: ReplaceTextRequest, which: 'one' | 'all', lockedLeft: number, written: Replaced | null = null): Promise<void> => {
    if (busy !== null) return;
    busy = which;
    refusal = null;
    result = null;
    paint();
    // Drawn since the search: it goes out first, so the service sees a changed file and asks to search again.
    // When it can't go out nothing is replaced: that would run on the older words in the file, and the user's own would lose to it.
    if (request.drawings !== undefined && (await drawingFindFor(wall)?.flush()) === false) {
      busy = null;
      refusal = { text: FIND_COPY.unsavedDrawings, stale: false };
      paint();
      return;
    }
    try {
      const response = await store.applyEdit(slug, request);
      if (disposed) return;
      if (response.edit.undoable) undoSlot.edited(response.edit.id, takenBack);
      notice.saved(response.edit, HAND_STYLE_NOTICE_MS);
      reads.clear();
      afterReplace = written;
      const parts = [response.edit.label.endsWith('.') ? response.edit.label : `${response.edit.label}.`];
      if (which === 'all' && lockedLeft > 0) parts.push(`${plural(lockedLeft, 'place')} in locked parts ${lockedLeft === 1 ? 'was' : 'were'} left as ${lockedLeft === 1 ? 'it was' : 'they were'}.`);
      result = parts.join(' ');
    } catch (error) {
      if (disposed) return;
      refusal = refusalOf(describeError(error));
    } finally {
      busy = null;
    }
    if (!disposed) await runSearch(true);
  };

  const replaceOne = (): void => {
    // Whatever disables the button (a search running, an old version, a phone, a locked part) stops the Enter key too.
    if (view().replaceOne.off !== null) return;
    const item = items[current];
    if (item === undefined) {
      go(stepIndex(-1, 1, items.length));
      return;
    }
    if (search === null) return;
    const request = replaceOneRequest(search, query, item);
    if (request === null) return;
    void send(request, 'one', 0, replacedAt(item, query));
  };

  const replaceAll = (): void => {
    if (view().replaceAll.off !== null) return;
    if (search === null) return;
    const request = replaceAllRequest(search, query);
    if (request === null) return;
    void send(request, 'all', totalsOf(search).locked);
  };

  // ---------------------------------------------------------------- painting

  const replaceOneOff = (reason: string | null): string | null => {
    if (reason !== null) return reason;
    const item = items[current];
    if (item === undefined) return null;
    if (item.kind === 'note') return FIND_COPY.noteHint;
    if (!item.match.locked) return null;
    return item.drawing === undefined ? LOCKED_SENTENCE : LOCKED_DRAWING_SENTENCE;
  };

  const view = (): FindView => {
    const totals = search === null ? null : totalsOf(search);
    const problem = queryProblem(query);
    // Replace waits while the list is being found again (words or options just changed, or the files are being read): its requests carry that list's numbers.
    const waiting = pending || readingSeq === seq;
    const reason = replaceOff({ viewing: ctx.viewing() !== null, phone, problem }) ?? (waiting ? FIND_COPY.searching : null);
    const listing = status.kind === 'results' && search !== null && totals !== null;
    const empty = { places: 0, replaceable: 0, locked: 0, screens: 0, notePlaces: 0, capped: false, unreadable: 0, failed: 0 };
    const shown = totals ?? empty;
    // The drawings file has a sentence of its own.
    const failedTitles = search === null ? [] : search.failed.filter((one) => one.file.file !== DRAWINGS_FILE).map((one) => one.file.title);
    // With nothing found, what couldn't be searched is still said.
    const lines = listing || (status.kind === 'none' && search !== null) ? noticeLines(shown, failedTitles) : [];
    if (listing && search !== null && search.notes.length > 0) lines.push(FIND_COPY.noteHint);
    const note: FindView['note'] = ctx.viewing() !== null ? { text: FIND_COPY.viewing, tone: 'warning' } : phone ? { text: FIND_COPY.phone, tone: 'muted' } : agentWorking() ? { text: FIND_COPY.agentWorking, tone: 'warning' } : null;
    return {
      query,
      scope,
      scopes: scopes(),
      page,
      status,
      count: listing ? countLine(shown) : '',
      lines,
      current,
      position: listing && current >= 0 ? `${(current + 1).toLocaleString('en-US')} of ${items.length.toLocaleString('en-US')}` : listing ? `${items.length.toLocaleString('en-US')}` : '',
      replaceOne: { off: replaceOneOff(reason), busy: busy === 'one' },
      replaceAll: { ...replaceAllView(shown, reason), busy: busy === 'all' },
      refusal,
      note,
      result,
      touch,
      hasNotes: search !== null && search.notes.length > 0,
    };
  };

  const paint = (): void => {
    if (!open || bar === null) return;
    bar.paint(view());
  };

  // ---------------------------------------------------------------- opening and closing

  /** Something was drawn, moved or changed by the agent while the bar is open: the list is found again. */
  const drawnChanged = (): void => {
    window.clearTimeout(drawnTimer);
    drawnTimer = window.setTimeout(() => {
      if (open && query.find !== '' && scope !== 'screen' && busy === null) void runSearch(true);
    }, FIND_TYPING_MS);
  };
  const stopDrawn = (): void => {
    window.clearTimeout(drawnTimer);
    offDrawn?.();
    offDrawn = undefined;
  };

  const ensureBar = (): FindBarHandle => {
    if (bar !== null) return bar;
    bar = mountFindBar({
      onFind: (text) => {
        bar?.el.removeAttribute('data-yields');
        query = { ...query, find: text };
        refusal = null;
        result = null;
        current = -1;
        searchSoon();
        paint();
      },
      onReplace: (text) => {
        query = { ...query, replace: text };
        refusal = null;
        paint();
      },
      onToggle: (which) => {
        query = { ...query, [which]: !query[which] };
        refusal = null;
        searchSoon();
        paint();
      },
      onScope: (next) => {
        scope = next;
        screenPick = wall.selectedScreen();
        refusal = null;
        void runSearch(false);
      },
      onStep: (delta) => go(stepIndex(current, delta, items.length)),
      onPick: (index) => go(index),
      onReplaceOne: replaceOne,
      onReplaceAll: replaceAll,
      onSearchAgain: () => {
        reads.clear();
        refusal = null;
        void runSearch(false);
      },
      onClose: () => close(true),
    });
    ctx.slots.overlay.append(bar.el);
    return bar;
  };

  const openBar = (): void => {
    const handle = ensureBar();
    if (!open) {
      open = true;
      handle.el.hidden = false;
      screenPick = wall.selectedScreen();
      if (!scopes().includes(scope) && !page) scope = 'wall';
      offDrawn = drawingFindFor(wall)?.onChange(drawnChanged);
      // A word kept from last time is searched again against what the files say now.
      if (query.find !== '') void runSearch(search !== null);
      else paint();
      findButton.set({ pressed: true });
    }
    paint();
    handle.focus();
  };

  const close = (returnFocus: boolean): void => {
    if (!open || bar === null) return;
    open = false;
    seq += 1;
    pending = false;
    window.clearTimeout(typingTimer);
    stopDrawn();
    clearOutline();
    bar.el.hidden = true;
    findButton.set({ pressed: false });
    if (returnFocus) {
      if (phone) wall.focus();
      else findButton.el.focus();
    }
  };

  const toggle = (): void => (open ? close(true) : openBar());

  // ---------------------------------------------------------------- the button, the menu and the key

  const inWallRow = ctx.surface !== 'page' && !ctx.isPage && !phone;
  const findButton = btn({ label: FIND_COPY.open, variant: 'outline', size: ctx.surface === 'page' ? 'sm' : 'xs', icon: 'search', title: `${FIND_COPY.open} (Ctrl+F)`, pressed: false, onClick: toggle });
  findButton.el.classList.add('dc-find-button');
  findButton.el.setAttribute('aria-label', FIND_COPY.open);
  if (ctx.surface === 'page' && !phone) ctx.slots.referencesSlot.append(findButton.el);
  else if (inWallRow) ctx.slots.railRowSlot.append(findButton.el);
  else if (!phone) {
    findButton.el.dataset.iconly = 'true';
    ctx.slots.railTools.append(findButton.el);
  }

  const offMenu = ctx.menu.register(
    () => (phone ? [{ id: 'find', label: FIND_COPY.title }] : []),
    (id) => {
      if (id === 'find') openBar();
    },
  );

  const onKey = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.altKey || event.shiftKey || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'f') return;
    event.preventDefault();
    event.stopPropagation();
    openBar();
  };
  document.addEventListener('keydown', onKey, true);

  // ---------------------------------------------------------------- events

  const offDetail = ctx.onDetail(() => {
    if (!open) return;
    if (!scopes().includes(scope) && !page) scope = 'wall';
    if (query.find !== '' && busy === null) void runSearch(true);
    else paint();
  });
  const offViewing = ctx.onViewing(paint);
  const offReady = wall.onFrameReady((board) => {
    if (pendingReveal === null) return;
    const wanted = wall.boardOf(pendingReveal.screen);
    if (wanted === null || wanted !== board) return;
    const { screen, selector } = pendingReveal;
    void reveal(screen, selector, selectorTag(selector));
  });
  const watcher = buildActivityFor(wall);
  const offWatch = watcher?.subscribe(paint);

  return () => {
    disposed = true;
    document.removeEventListener('keydown', onKey, true);
    window.clearTimeout(typingTimer);
    window.clearTimeout(revealTimer);
    stopDrawn();
    clearOutline();
    offMenu();
    offDetail();
    offViewing();
    offReady();
    offWatch?.();
    findButton.el.remove();
    bar?.dispose();
    bar = null;
    notice.dispose();
    toasts.dispose();
    toasts.el.remove();
  };
};
