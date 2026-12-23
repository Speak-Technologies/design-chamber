// Visual harness only: Replace all (op `replace-text`) and Link to... (op `goto`) in memory, with the service's own pure halves from
// `src/guest/fakes/find.ts` (the shared planners and the service's sentences). A changed screen is kept as text here and shown by the
// harness backend instead of its sample page; Undo puts the screens back as they were. It does not re-implement the file caps or the writes.

import type { EditResponse } from '../../../src/shared/api.ts';
import type { FakeDesign } from '../../../src/guest/fake-services.ts';
import { ENTRY_FILE, screenFileOf } from '../../../src/shared/design-json.ts';
import type { DesignJson } from '../../../src/shared/types.ts';
import { planFakeGoto, planFakeReplace } from '../../../src/guest/fakes/find.ts';
import { DRAWINGS_FILE } from '../../../src/shared/drawings.ts';
import { ServiceError } from './service-error.ts';

export type FakeFindHooks = {
  design: (slug: string) => DesignJson;
  /** The text a screen shows now when nothing here changed it (a page's entry is screen null). */
  base: (slug: string, screen: string | null) => string;
  written: (slug: string, screen: string) => boolean;
  /** The canvas's drawings.json, or null while it has none; and Design Chamber's own write of it. */
  drawings: (slug: string) => string | null;
  writeDrawings: (slug: string, text: string) => void;
  /** The design changed: its stamps move and the view is told. */
  changed: (slug: string) => void;
};

export type FakeFind = {
  /** The text this fake changed for a screen, or undefined. */
  textOf: (slug: string, screen: string | null) => string | undefined;
  handle: (slug: string, body: Record<string, unknown>) => EditResponse;
  /** Put a screen's (or the page's) new text in as one edit with Undo (the harness's `use-token`). */
  write: (slug: string, screen: string | null, text: string, label: string) => EditResponse;
  /** Undo one of this fake's edits; false when the id is not one of them. */
  undo: (slug: string, id: string) => boolean;
};

/** The hash the harness backend gives a source (`GET /designs/:slug/source`). */
export const sourceHash = (text: string): string => `src:${text.length}`;

export const createFakeFind = (hooks: FakeFindHooks): FakeFind => {
  const changed = new Map<string, Map<string, string>>();
  const undos = new Map<string, { slug: string; before: Map<string, string>; drawings?: string }>();
  let seq = 0;
  const key = (screen: string | null): string => screen ?? '';
  const textOf = (slug: string, screen: string | null): string | undefined => changed.get(slug)?.get(key(screen));
  const shown = (slug: string, screen: string | null): string => textOf(slug, screen) ?? hooks.base(slug, screen);

  const fail = (code: string, message: string): never => {
    throw new ServiceError(code === 'stale' ? 'stale' : code === 'too-large' ? 'too-large' : code === 'bad-request' ? 'bad-request' : 'invalid', message);
  };

  return {
    textOf,
    handle: (slug, body) => {
      const design = hooks.design(slug);
      const files: Record<string, string> = {};
      if (design.kind === 'page') files[ENTRY_FILE] = shown(slug, null);
      else for (const one of design.screens) if (hooks.written(slug, one.id)) files[screenFileOf(one.id)] = shown(slug, one.id);
      const drawn = design.kind === 'page' ? null : hooks.drawings(slug);
      if (drawn !== null) files[DRAWINGS_FILE] = drawn;
      const entry: FakeDesign = { design, files, versions: [], edits: { seq: 0, ledger: [], dropped: 0, undo: [], coalesce: null } };
      const plan = body.op === 'goto' ? planFakeGoto(entry, body, sourceHash, fail) : planFakeReplace(entry, body, sourceHash, fail);
      const before = new Map(changed.get(slug) ?? []);
      const next = new Map(before);
      for (const [file, text] of Object.entries(plan.files)) {
        if (file === ENTRY_FILE) next.set(key(null), text);
        else if (file.startsWith('screens/') && file.endsWith('.html')) next.set(key(file.slice('screens/'.length, -'.html'.length)), text);
      }
      changed.set(slug, next);
      seq += 1;
      const id = `e_find${String(seq).padStart(4, '0')}`;
      const drawingsNext = plan.files[DRAWINGS_FILE];
      undos.set(id, { slug, before, ...(drawingsNext === undefined || drawn === null ? {} : { drawings: drawn }) });
      if (drawingsNext !== undefined) hooks.writeDrawings(slug, drawingsNext);
      hooks.changed(slug);
      return { edit: { id, label: plan.label, ...(plan.detail === undefined ? {} : { detail: plan.detail }), files: plan.touched, undoable: true }, version: null, coalesced: false, stamps: plan.stamps };
    },
    write: (slug, screen, text, label) => {
      const before = new Map(changed.get(slug) ?? []);
      changed.set(slug, new Map(before).set(key(screen), text));
      seq += 1;
      const id = `e_find${String(seq).padStart(4, '0')}`;
      undos.set(id, { slug, before });
      hooks.changed(slug);
      return { edit: { id, label, files: [screen === null ? ENTRY_FILE : screenFileOf(screen)], undoable: true }, version: null, coalesced: false, stamps: {} };
    },
    undo: (slug, id) => {
      const kept = undos.get(id);
      if (kept === undefined || kept.slug !== slug) return false;
      undos.delete(id);
      changed.set(slug, kept.before);
      if (kept.drawings !== undefined) hooks.writeDrawings(slug, kept.drawings);
      hooks.changed(slug);
      return true;
    },
  };
};
