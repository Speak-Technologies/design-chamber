// Picture export in one design's viewer (requirement spec §14, B14-3): the entries the Export menu, the rail's ⋯, a
// board's ⋯ and the Versions drawer show, the sheet they open, the one-click exports, and the notice. design-view.ts
// creates one per open design; feature-screens.ts finds it through the wall (`pictureExportsFor`), as the ask bar is found.

import type { DesignDetailResponse, WallShowAt } from '../../shared/api.ts';
import { toast } from '../components/actions.ts';
import { errorText } from '../components/dom.ts';
import type { MenuEntry } from '../components/kit.ts';
import type { NoticesHandle } from '../components/notices.ts';
import { store } from '../guest.ts';
import { boardExportEntries, exportMenuEntries, oneClickBody, pictureEntries, pictureOffReason, type PictureEntriesInput, type PictureKind, type SheetKind } from '../model/export-sheet-model.ts';
import type { WallHandle } from '../wall/wall.ts';
import { openExportSheet } from './export-sheet.ts';
import { startExport } from './export-jobs.ts';
import { mountExportNotices } from './export-notices.ts';

export type PictureExportsOptions = {
  slug: string;
  /** The rail or the phone. */
  compact: boolean;
  /** Where sheets mount. */
  host: HTMLElement;
  notices: NoticesHandle;
  detail: () => DesignDetailResponse;
  viewing: () => boolean;
  /** The screen selected on the wall, preselected as "This screen". */
  selectedScreen: () => string | null;
  /** The wall's saved Show at choices for the whole-wall picture; null when there are none. */
  showAt: () => WallShowAt | null;
  /** The size Present was last used at: the slides start there. */
  presentViewport?: () => string | null;
  /** The open wall when the canvas has several walls, else null. */
  openWall?: () => { id: string; name: string } | null;
  onRunCheck: () => void;
  focusWall: () => void;
};

export type PictureExports = {
  /** The full-screen page's Export menu (ZIP, HTML, then pictures). */
  menu: () => MenuEntry[];
  /** The rail's ⋯ entries: "Export pictures…" and "Export PDF…". */
  railEntries: () => MenuEntry[];
  /** A board's ⋯ entries for this screen. */
  boardEntries: (screenId: string) => MenuEntry[];
  /** An Export menu entry was picked (`png`, `pdf` or `pptx`): the sheet, or one click for a page with one size. */
  pick: (kind: SheetKind) => void;
  /** A board's entry: that screen at that size, in one click. */
  boardPick: (kind: PictureKind, screenId: string, viewportId: string) => void;
  /** B14-3: the sheet on a saved version's files. */
  openForVersion: (kind: PictureKind, version: { id: string; n: number }, onStarted?: () => void) => void;
  dispose: () => void;
};

const registry = new WeakMap<WallHandle, PictureExports>();
export const pictureExportsFor = (wall: WallHandle): PictureExports | undefined => registry.get(wall);

export const createPictureExports = (wall: WallHandle, options: PictureExportsOptions): PictureExports => {
  const { slug } = options;
  // Whether a browser is set comes from Settings, read again on each open (it may have changed there); until it is
  // read, entries stay on and the sheet's plan says it.
  // After this tick: the store answers its subscribers at once, and the view's own subscriber builds the view again while it is
  // still being built (every feature mounted twice, the first set never unmounted).
  queueMicrotask(() => void store.loadSettings().catch(() => undefined));
  const browser = (): boolean | null => {
    const settings = store.getState().settings.data;
    return settings ? settings.chrome.path !== null : null;
  };

  const design = (): DesignDetailResponse['design'] => options.detail().design;
  const isPage = (): boolean => design().kind === 'page';

  const entriesInput = (): PictureEntriesInput => ({ isPage: isPage(), screenCount: design().screens.length, viewportCount: design().viewports.length, browser: browser(), viewing: options.viewing() });

  const notice = mountExportNotices({ slug, notices: options.notices, onRunCheck: options.onRunCheck, focusWall: options.focusWall });

  const run = async (body: Parameters<typeof startExport>[0]): Promise<void> => {
    try {
      await startExport(body);
    } catch (error) {
      toast('error', `Couldn’t export. ${errorText(error)}`);
    }
  };

  const openSheet = (kind: SheetKind, version: { id: string; n: number } | null, screenId: string | null, onStarted: () => void = () => undefined): void => {
    const screen = screenId === null ? null : design().screens.find((one) => one.id === screenId);
    openExportSheet({
      host: options.host,
      compact: options.compact,
      kind,
      slug,
      isPage: isPage(),
      viewports: design().viewports,
      screen: screen ? { id: screen.id, title: screen.title } : null,
      version,
      showAt: options.showAt(),
      presentViewport: options.presentViewport?.() ?? null,
      wall: isPage() || version !== null ? null : (options.openWall?.() ?? null),
      onStarted,
    });
  };

  const pick = (kind: SheetKind): void => {
    const reason = pictureOffReason(entriesInput());
    if (reason !== null) {
      toast('info', reason);
      return;
    }
    const viewports = design().viewports;
    const only = viewports[0];
    if (kind !== 'pptx' && isPage() && viewports.length === 1 && only) {
      void run(oneClickBody({ kind, slug, screen: null, viewport: only.id }));
      return;
    }
    openSheet(kind, null, isPage() ? null : options.selectedScreen());
  };

  const handle: PictureExports = {
    menu: () => exportMenuEntries(entriesInput()),
    railEntries: () => pictureEntries(entriesInput(), 'rail'),
    boardEntries: (screenId) => boardExportEntries({ browser: browser(), written: options.detail().files.screens[screenId]?.exists === true }),
    pick,
    boardPick: (kind, screenId, viewportId) => void run(oneClickBody({ kind, slug, screen: screenId, viewport: viewportId })),
    openForVersion: (kind, version, onStarted) => openSheet(kind, version, null, onStarted),
    dispose: () => {
      registry.delete(wall);
      notice.dispose();
    },
  };
  registry.set(wall, handle);
  return handle;
};
