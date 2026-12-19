// Visual harness only: an in-memory references folder and binary upload door (Phase 3 AD-15), enough for the attach
// dialog and the References drawer to run against. The real rules are the service's (src/service/references/,
// test/service/references*.test.ts); this answers the same shapes and the same refusal sentences so the viewer
// behaves as it will against the real thing. It checks names and sizes, not file content.

import type { AddReferenceBody, AddReferenceResponse, CaptureCheckBody, CaptureCheckResponse, OkResponse, PatchReferenceBody, ReferencePreviewResponse, ReferenceView, ReferencesResponse, RemoveReferenceBody, RemoveReferenceResponse, UndoReferenceBody } from '../../../src/shared/api.ts';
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
    'PATCH /designs/:slug/references': (req: Req & { body: PatchReferenceBody }) => ReferencesResponse;
    'GET /designs/:slug/references/preview': (req: Req & { query: Record<string, string> }) => ReferencePreviewResponse;
    'POST /designs/:slug/references/remove': (req: Req & { body: RemoveReferenceBody }) => RemoveReferenceResponse;
    'POST /designs/:slug/references/undo': (req: Req & { body: UndoReferenceBody }) => ReferencesResponse;
    'POST /designs/:slug/references/told': (req: Req) => OkResponse;
    'POST /capture-check': (req: { body: CaptureCheckBody }) => CaptureCheckResponse;
  };
  /** Test hooks (shoot.mjs reaches them through `window.__dcFake.references`). */
  hooks: {
    /** Put references in a design's folder as they stand on disk: `[name, bytes, note?]` (no event). */
    seed: (slug: string, items: Array<[string, number, string?]>) => void;
    /** The names in a design's folder now, oldest first. */
    names: (slug: string) => string[];
    /** The notes the adds carried, in order (a scenario proves the note reached the service). */
    notes: () => string[];
    /** The next `n` answers of this route fail with this message (a service that stopped answering); 0 clears. Routes by key, e.g. `GET /designs/:slug/references`. */
    fail: (route: string, message: string | null) => void;
    /** A capture job saved a picture (the fake export jobs call this when a capture ends). */
    addCaptured: (slug: string, name: string, url: string, width: number, bytes: number) => string;
    /** The Undo window is over: the service forgot every removed file. */
    expireUndo: () => void;
    /** The note a file has now (a scenario proves the note was saved). */
    noteOf: (slug: string, name: string) => string | null;
    /** How many times "Tell the agent" reached the service (it should stay 0: the button only writes in the ask bar). */
    told: () => number;
  };
};

const NOW_STEP_MS = 1000;

export const createFakeReferences = (deps: { emit: (slug: string, kind: ChangeEvent['kind']) => void; exists: (slug: string) => void; uploadTotal: (id: string) => number | null }): FakeReferences => {
  const folders = new Map<string, ReferenceView[]>();
  const notes: string[] = [];
  const removed = new Map<string, { slug: string; view: ReferenceView }>();
  const failures = new Map<string, string>();
  let toldCount = 0;
  let undoCounter = 0;
  let clock = Date.now();

  const guard = (route: string): void => {
    const message = failures.get(route);
    if (message !== undefined) throw new ServiceError('unavailable', message);
  };

  /** A small picture per file: a colour from the name, so rows are told apart. Pictures and PDFs only; text has none. */
  const previewOf = (view: ReferenceView): ReferencePreviewResponse => {
    if (view.type === 'md' || view.type === 'txt') return { dataUrl: null, pages: null };
    let hue = 0;
    for (const ch of view.name) hue = (hue * 31 + ch.charCodeAt(0)) % 360;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="112" height="112"><rect width="112" height="112" fill="hsl(${hue} 35% 78%)"/><rect x="14" y="16" width="84" height="14" rx="3" fill="hsl(${hue} 35% 38%)"/><rect x="14" y="40" width="56" height="8" rx="3" fill="hsl(${hue} 30% 58%)"/><rect x="14" y="56" width="70" height="8" rx="3" fill="hsl(${hue} 30% 58%)"/></svg>`;
    return { dataUrl: `data:image/svg+xml;base64,${btoa(svg)}`, pages: view.type === 'pdf' ? 3 : null };
  };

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
        guard('GET /designs/:slug/references');
        deps.exists(params.slug ?? '');
        return answerList(params.slug ?? '');
      },
      'POST /designs/:slug/references': ({ params, body }) => {
        const slug = params.slug ?? '';
        guard('POST /designs/:slug/references');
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
      'PATCH /designs/:slug/references': ({ params, body }) => {
        const slug = params.slug ?? '';
        guard('PATCH /designs/:slug/references');
        deps.exists(slug);
        const list = folders.get(slug) ?? [];
        if (!list.some((one) => one.name === body.name)) throw new ServiceError('not-found', `${body.name} isn't in this design's references any more.`);
        folders.set(
          slug,
          list.map((one) => (one.name === body.name ? { ...one, note: body.note.slice(0, 500) } : one)),
        );
        deps.emit(slug, 'references');
        return answerList(slug);
      },
      'GET /designs/:slug/references/preview': ({ params, query }) => {
        const view = (folders.get(params.slug ?? '') ?? []).find((one) => one.name === query.name);
        if (!view) throw new ServiceError('not-found', 'That file is not there any more.');
        return previewOf(view);
      },
      'POST /designs/:slug/references/remove': ({ params, body }) => {
        const slug = params.slug ?? '';
        guard('POST /designs/:slug/references/remove');
        const list = folders.get(slug) ?? [];
        const view = list.find((one) => one.name === body.name);
        if (!view) throw new ServiceError('not-found', `${body.name} isn't in this design's references any more.`);
        folders.set(
          slug,
          list.filter((one) => one !== view),
        );
        undoCounter += 1;
        const undoId = `undo-${undoCounter}`;
        removed.set(undoId, { slug, view });
        deps.emit(slug, 'references');
        return { undoId };
      },
      'POST /designs/:slug/references/undo': ({ params, body }) => {
        const slug = params.slug ?? '';
        const held = removed.get(body.undoId);
        if (!held || held.slug !== slug) throw new ServiceError('not-found', 'That can’t be undone any more.');
        removed.delete(body.undoId);
        folders.set(slug, [...(folders.get(slug) ?? []), held.view]);
        deps.emit(slug, 'references');
        return answerList(slug);
      },
      'POST /designs/:slug/references/told': () => {
        toldCount += 1;
        return { ok: true };
      },
      'POST /capture-check': ({ body }) => {
        let parsed: URL;
        try {
          parsed = new URL(body.url);
        } catch {
          return { verdict: 'refused', url: body.url, message: 'That doesn’t look like a web address.' };
        }
        const host = parsed.hostname.replace(/^\[|\]$/g, '');
        if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return { verdict: 'confirm-local', url: parsed.href, message: null };
        if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) return { verdict: 'refused', url: parsed.href, message: `${parsed.href} is a private network address (${host.startsWith('10.') ? '10.0.0.0/8' : host.startsWith('192.') ? '192.168.0.0/16' : '172.16.0.0/12'}), so it can’t be captured.` };
        if (host.startsWith('169.254.')) return { verdict: 'refused', url: parsed.href, message: `${parsed.href} is a private network address (cloud metadata and link-local), so it can’t be captured.` };
        return { verdict: 'ok', url: parsed.href, message: null };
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
      fail: (route, message) => {
        if (message === null) failures.delete(route);
        else failures.set(route, message);
      },
      addCaptured: (slug, name, url, width, bytes) => {
        const list = folders.get(slug) ?? [];
        let finalName = name;
        const dot = name.lastIndexOf('.');
        for (let n = 2; list.some((one) => one.name === finalName); n += 1) finalName = `${name.slice(0, dot)}-${n}${name.slice(dot)}`;
        const view = { ...viewOf(finalName, bytes, ''), source: { url, capturedAt: new Date(clock).toISOString(), width } };
        folders.set(slug, [...list, view]);
        deps.emit(slug, 'references');
        return finalName;
      },
      expireUndo: () => removed.clear(),
      noteOf: (slug, name) => (folders.get(slug) ?? []).find((one) => one.name === name)?.note ?? null,
      told: () => toldCount,
    },
  };
};
