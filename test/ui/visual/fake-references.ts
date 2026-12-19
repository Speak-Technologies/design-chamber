// Visual harness only: an in-memory references folder and binary upload door (Phase 3 AD-15), enough for the attach
// dialog and the References drawer to run against. The real rules are the service's (src/service/references/,
// test/service/references*.test.ts); this answers the same shapes and the same refusal sentences so the viewer
// behaves as it will against the real thing. It checks names and sizes, not file content.

import type { AddReferenceBody, AddReferenceResponse, ReferenceView, ReferencesResponse } from '../../../src/shared/api.ts';
import { REFERENCES_FILES_MAX } from '../../../src/shared/limits.ts';
import type { ChangeEvent } from '../../../src/shared/types.ts';
import { ServiceError } from './service-error.ts';

type Req = { params: Record<string, string> };

const TYPES: Readonly<Record<string, { type: ReferenceView['type']; picture: boolean }>> = {
  png: { type: 'png', picture: true },
  jpg: { type: 'jpeg', picture: true },
  jpeg: { type: 'jpeg', picture: true },
  webp: { type: 'webp', picture: true },
  gif: { type: 'gif', picture: true },
  svg: { type: 'svg', picture: true },
  pdf: { type: 'pdf', picture: false },
  md: { type: 'md', picture: false },
  txt: { type: 'txt', picture: false },
};

export type FakeReferences = {
  handlers: {
    'GET /designs/:slug/references': (req: Req) => ReferencesResponse;
    'POST /designs/:slug/references': (req: Req & { body: AddReferenceBody }) => AddReferenceResponse;
  };
  /** Test hooks (shoot.mjs reaches them through `window.__dcFake.references`). */
  hooks: {
    /** Put references in a design's folder as they stand on disk: `[name, bytes, note?]` (no event). */
    seed: (slug: string, items: Array<[string, number, string?]>) => void;
    /** The names in a design's folder now, oldest first. */
    names: (slug: string) => string[];
    /** The notes the adds carried, in order (a scenario proves the note reached the service). */
    notes: () => string[];
  };
};

const NOW_STEP_MS = 1000;

export const createFakeReferences = (deps: { emit: (slug: string, kind: ChangeEvent['kind']) => void; exists: (slug: string) => void; uploadTotal: (id: string) => number | null }): FakeReferences => {
  const folders = new Map<string, ReferenceView[]>();
  const notes: string[] = [];
  let clock = Date.now();

  const viewOf = (name: string, bytes: number, note: string): ReferenceView => {
    const extension = (name.split('.').at(-1) ?? '').toLowerCase();
    clock += NOW_STEP_MS;
    return { name, path: `references/${name}`, bytes, type: TYPES[extension]?.type ?? 'txt', note, source: null, added: new Date(clock).toISOString() };
  };

  const answerList = (slug: string): ReferencesResponse => {
    const all = folders.get(slug) ?? [];
    return { references: all.slice(0, REFERENCES_FILES_MAX), more: Math.max(0, all.length - REFERENCES_FILES_MAX), totalBytes: all.reduce((sum, one) => sum + one.bytes, 0), folder: `C:\\Users\\you\\Documents\\Designs\\${slug}\\references` };
  };

  return {
    handlers: {
      'GET /designs/:slug/references': ({ params }) => {
        deps.exists(params.slug ?? '');
        return answerList(params.slug ?? '');
      },
      'POST /designs/:slug/references': ({ params, body }) => {
        const slug = params.slug ?? '';
        deps.exists(slug);
        // The binary upload door itself is the systems fake's (same routes); this reads how big the file was.
        const total = deps.uploadTotal(body.uploadId);
        if (total === null) throw new ServiceError('not-found', 'The upload expired. Try again.');
        const base = body.name.split(/[\\/]/).at(-1) ?? 'file';
        const extension = base.includes('.') ? (base.split('.').at(-1) ?? '').toLowerCase() : '';
        const refuse = (reason: string): AddReferenceResponse => ({ reference: null, refused: { name: base, reason } });
        if (extension === 'pptx' || extension === 'ppt' || extension === 'key') return refuse('Save the deck as PDF first, then add it.');
        const kind = TYPES[extension];
        if (!kind) return refuse(`${base} isn't a picture, PDF or text file, so it wasn't added.`);
        const bytes = Math.floor((total * 3) / 4);
        if (bytes > (kind.picture ? 10 : 20) * 1024 * 1024) return refuse(`${base} is too large. ${kind.picture ? 'Pictures can be up to 10 MB.' : 'PDF and text files can be up to 20 MB.'}`);
        const list = folders.get(slug) ?? [];
        if (list.length >= REFERENCES_FILES_MAX) return refuse(`This design already has ${REFERENCES_FILES_MAX} references. Remove one to add another.`);
        const stem = base.slice(0, base.length - extension.length - 1) || 'file';
        let finalName = `${stem}.${extension}`;
        for (let n = 2; list.some((one) => one.name.toLowerCase() === finalName.toLowerCase()); n += 1) finalName = `${stem}-${n}.${extension}`;
        const note = (body.note ?? '').slice(0, 500);
        notes.push(note);
        const view = viewOf(finalName, bytes, note);
        folders.set(slug, [...list, view]);
        deps.emit(slug, 'references');
        return { reference: view, refused: null };
      },
    },
    hooks: {
      seed: (slug, items) => {
        deps.exists(slug);
        folders.set(
          slug,
          items.map(([name, bytes, note]) => viewOf(name, bytes, note ?? '')),
        );
      },
      names: (slug) => (folders.get(slug) ?? []).map((one) => one.name),
      notes: () => [...notes],
    },
  };
};
