// Visual harness only: the Files view of a design system (Phase 4 S2) and the `files-trash` edit behind it.
// `GET /systems/:id/files` answers the sample rows below until a scenario seeds others; a move takes the rows out and keeps
// them for Undo; a used file is refused with the service's own question (409 conflict) until the move says `confirmUsed`.
// The real rules are the service's (`src/service/systems/files.ts`); this answers the same shapes.

import type { SystemEditRequest, SystemFileRow, SystemFilesView } from '../../../src/shared/api.ts';
import { SYSTEM_BYTES_MAX, SYSTEM_FILES_MAX } from '../../../src/shared/limits.ts';
import { SYSTEM_FILES_TRASH_MAX, trashedFilesLabel, usedFilesQuestion } from '../../../src/shared/system-files.ts';
import { fakeFileRow } from '../../../src/guest/fakes/systems-files.ts';
import { ServiceError } from './service-error.ts';

type View = { files: SystemFileRow[]; cut: boolean; readOnly: boolean };
type Trash = Extract<SystemEditRequest, { op: 'files-trash' }>;

export type FakeFiles = {
  handlers: { 'GET /systems/:id/files': (req: { params: Record<string, string> }) => Promise<SystemFilesView> };
  /** The move, for the edits route: the rows leave the list and the edit says what happened. */
  trash: (id: string, body: Trash, editId: string) => { label: string; detail?: string; files: string[] };
  /** Undo a move; false when this edit was not a files move (the page's own undo takes it). Throws when the window is over. */
  undo: (editId: string) => boolean;
  hooks: {
    /** The rows a system answers from now on. */
    seed: (id: string, files: SystemFileRow[], more?: { cut?: boolean; readOnly?: boolean }) => void;
    /** Make a system's list read only, as a repo's system answers it. */
    readOnly: (id: string, on: boolean) => void;
    /** `n` generated files (a thousand for the lazy render and scroll checks); a few are used, a few can't be moved. */
    seedMany: (id: string, n: number) => void;
    /** The list answers a failure until `false`. */
    fail: (fail: boolean) => void;
    /** The next list read is slow (ms), to show the loading state. */
    slow: (ms: number) => void;
    /** The next move answers "a file changed" (a stale refusal). */
    staleNext: () => void;
    /** The notice a move carries as `detail` (a system too large for a version), or `null`. */
    noVersionNotice: (text: string | null) => void;
    /** The Undo of this edit answers "not found" from now on (the window is over). */
    expire: (editId: string) => void;
    /** The moves that reached the service, for a scenario's checks. */
    log: () => Array<{ id: string; paths: string[]; confirmUsed: boolean }>;
    /** How many times the list was read. */
    reads: () => number;
  };
};

const MTIME = '2026-12-01T10:00:00.000Z';

const sample = (): SystemFileRow[] => [
  fakeFileRow('assets/fonts/inter-400.woff2', 48_210, { uses: [{ kind: 'font', family: 'Inter' }] }),
  fakeFileRow('assets/logos/mark.svg', 1_904, {
    uses: [
      { kind: 'group', group: 'logos', name: 'Logos', position: 0 },
      { kind: 'logo', variant: 'mark' },
    ],
    usedBy: [
      { slug: 'checkout', title: 'Checkout' },
      { slug: 'pricing-page', title: 'Pricing page' },
    ],
    usedByCount: 2,
  }),
  fakeFileRow('assets/media/hero.png', 812_400),
  fakeFileRow('assets/media/old-hero.png', 790_112),
  fakeFileRow('assets/media/intro.mp4', 3_410_000),
  fakeFileRow('sources/brand-book.pdf', 2_340_000),
  fakeFileRow('sources/references/competitor.png', 401_220),
  fakeFileRow('sources/references/huge-capture.mov', 90_000_000, { movable: false }),
];

export const createFakeFiles = (): FakeFiles => {
  const views = new Map<string, View>();
  const removed = new Map<string, { id: string; rows: SystemFileRow[] }>();
  const moves: Array<{ id: string; paths: string[]; confirmUsed: boolean }> = [];
  let failing = false;
  let slowMs = 0;
  let staleOnce = false;
  let notice: string | null = null;
  let readN = 0;
  const expired = new Set<string>();

  const viewOf = (id: string): View => {
    let view = views.get(id);
    if (view === undefined) {
      view = { files: sample(), cut: false, readOnly: id === 'calm' };
      views.set(id, view);
    }
    return view;
  };

  return {
    handlers: {
      'GET /systems/:id/files': async ({ params }) => {
        readN += 1;
        if (slowMs > 0) {
          const wait = slowMs;
          slowMs = 0;
          await new Promise((resolve) => setTimeout(resolve, wait));
        }
        if (failing) throw new ServiceError('internal', 'The files could not be read.');
        const view = viewOf(params.id ?? '');
        const files = view.files.map((row) => ({ ...row, uses: [...row.uses], usedBy: [...row.usedBy] }));
        return {
          files,
          totals: { files: files.length, bytes: files.reduce((sum, row) => sum + row.bytes, 0), maxFiles: SYSTEM_FILES_MAX, maxBytes: SYSTEM_BYTES_MAX },
          cut: view.cut,
          readOnly: view.readOnly,
        };
      },
    },
    trash: (id, body, editId) => {
      const view = viewOf(id);
      if (staleOnce) {
        staleOnce = false;
        throw new ServiceError('stale', 'A file changed or moved while you were looking. Nothing was moved. Reload and try again.');
      }
      if (view.readOnly) throw new ServiceError('conflict', 'This design system lives in a project, so it can’t be changed here.');
      if (body.files.length > SYSTEM_FILES_TRASH_MAX) throw new ServiceError('bad-request', `Move up to ${SYSTEM_FILES_TRASH_MAX} files to the trash at a time.`);
      const paths = body.files.map((file) => file.path);
      moves.push({ id, paths, confirmUsed: body.confirmUsed });
      const rows = view.files.filter((row) => paths.includes(row.path));
      if (rows.length !== paths.length) throw new ServiceError('stale', 'A file changed or moved while you were looking. Nothing was moved. Reload and try again.');
      const used = rows.filter((row) => row.uses.length > 0);
      if (used.length > 0 && !body.confirmUsed) throw new ServiceError('conflict', usedFilesQuestion(rows));
      view.files = view.files.filter((row) => !paths.includes(row.path));
      removed.set(editId, { id, rows });
      return { label: trashedFilesLabel(paths), ...(notice === null ? {} : { detail: notice }), files: paths };
    },
    undo: (editId) => {
      const kept = removed.get(editId);
      if (kept === undefined) return false;
      if (expired.has(editId)) throw new ServiceError('not-found', 'That edit can’t be undone any more.');
      const view = viewOf(kept.id);
      view.files = [...view.files, ...kept.rows];
      removed.delete(editId);
      return true;
    },
    hooks: {
      seed: (id, files, more = {}) => void views.set(id, { files, cut: more.cut ?? false, readOnly: more.readOnly ?? false }),
      readOnly: (id, on) => void (viewOf(id).readOnly = on),
      seedMany: (id, n) => {
        const kinds = ['assets/media/', 'assets/logos/', 'assets/icons/', 'sources/references/', 'assets/fonts/'];
        const files = Array.from({ length: n }, (_, i) => {
          const folder = kinds[i % kinds.length] ?? 'assets/media/';
          const ext = folder.includes('fonts') ? 'woff2' : i % 7 === 0 ? 'svg' : 'png';
          const used = i % 25 === 0;
          return fakeFileRow(`${folder}file-${String(i).padStart(4, '0')}.${ext}`, 1_000 + (i * 977) % 90_000, {
            ...(used ? { uses: [{ kind: 'token' as const, name: `--img-${i}` }], usedBy: [{ slug: 'checkout', title: 'Checkout' }], usedByCount: 1 } : {}),
            ...(i % 97 === 0 ? { movable: false } : {}),
            stamp: { size: 1_000 + (i * 977) % 90_000, mtime: MTIME },
          });
        });
        views.set(id, { files, cut: n >= SYSTEM_FILES_MAX, readOnly: false });
      },
      fail: (fail) => void (failing = fail),
      slow: (ms) => void (slowMs = ms),
      staleNext: () => void (staleOnce = true),
      noVersionNotice: (text) => void (notice = text),
      expire: (editId) => void expired.add(editId),
      log: () => moves.map((move) => ({ ...move, paths: [...move.paths] })),
      reads: () => readN,
    },
  };
};
