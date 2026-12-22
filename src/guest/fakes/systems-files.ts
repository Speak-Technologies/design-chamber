// Fake route for the Files view of a design system (documentation/specs/phase-4-library-and-canvas-technical.md §L
// S2, §E row 6), with the real service's answer shape: `{ files, totals, cut, readOnly }` for a system, 404 for an
// unknown one. The fake keeps its own views: `acme` (six files, two of them used, one carried by two designs) and
// `calm` (repo-backed, so read only, one file). A test or the harness changes them through the returned control.
// Moving files to the trash is the `files-trash` system edit, faked with the other system edits in
// test/ui/visual/fake-systems.ts.

import type { SystemFileRow, SystemFilesView } from '../../shared/api.ts';
import { SYSTEM_BYTES_MAX, SYSTEM_FILES_MAX } from '../../shared/limits.ts';
import { systemFileKindOf } from '../../shared/system-files.ts';
import type { FakeLane } from './lane.ts';

export type SystemsFilesFakes = {
  /** The fake's views by system id (a test may seed, change or remove; totals are worked out on each answer). */
  readonly views: Map<string, { files: SystemFileRow[]; cut: boolean; readOnly: boolean }>;
};

const MTIME = '2026-12-01T10:00:00.000Z';

/** One row as the service builds it: kind from the path, stamp from size and time, nothing using it by default. */
export const fakeFileRow = (rel: string, bytes: number, more: Partial<SystemFileRow> = {}): SystemFileRow => ({
  path: rel,
  kind: systemFileKindOf(rel),
  bytes,
  stamp: { size: bytes, mtime: MTIME },
  uses: [],
  usedBy: [],
  usedByCount: 0,
  movable: true,
  ...more,
});

export const register = (fake: FakeLane): SystemsFilesFakes => {
  const views = new Map<string, { files: SystemFileRow[]; cut: boolean; readOnly: boolean }>([
    [
      'acme',
      {
        files: [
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
          fakeFileRow('sources/brand-book.pdf', 2_340_000),
          fakeFileRow('sources/references/competitor.png', 401_220),
        ],
        cut: false,
        readOnly: false,
      },
    ],
    ['calm', { files: [fakeFileRow('assets/logos/calm.svg', 1_210)], cut: false, readOnly: true }],
  ]);

  fake.on('GET /systems/:id/files', ({ params }): SystemFilesView => {
    const view = views.get(params.id ?? '');
    if (view === undefined) return fake.fail('not-found', 'That design system is no longer in your Designs folder.');
    const files = view.files.map((row) => ({ ...row, uses: [...row.uses], usedBy: [...row.usedBy] }));
    return {
      files,
      totals: { files: files.length, bytes: files.reduce((sum, row) => sum + row.bytes, 0), maxFiles: SYSTEM_FILES_MAX, maxBytes: SYSTEM_BYTES_MAX },
      cut: view.cut,
      readOnly: view.readOnly,
    };
  });

  return { views };
};
