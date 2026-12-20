// One open design's references: what the folder holds, the adds in flight, the Undo after a remove and what the agent
// has not heard about yet (documentation/specs/phase-3-technical.md AD-15). No DOM: the drawer, the drop layer and the
// quiet notice all read this and call it, and test/ui/references-controller.test.ts runs it against a fake service.
//
// Every request is the service's (it checks type, size, count and names again); this keeps the person's place: a failed
// read leaves the last list on screen with a way to try again, a failed note keeps the typed words, a failed remove
// keeps the file, and an add that stops half way says which files went in.

import type { ReferenceView, ReferencesResponse } from '../../shared/api.ts';
import { REFERENCE_UNDO_MS } from '../../shared/limits.ts';
import { isServiceError, toServiceError, type ServiceClient } from '../../guest/service-client.ts';
import { errorText } from '../components/dom.ts';
import { shownName, type QueuedFile } from '../model/attach-model.ts';
import { createListeners } from '../model/listeners.ts';
import { addNotice, capturedSince, heldOf, noteToSend, planAdd, REFS_COPY, UNDO_GONE, type AddNotice, type AddResult } from '../model/references-model.ts';

export type RefsReady = { kind: 'ready'; references: ReferenceView[]; more: number; bytes: number; folder: string };
export type RefsLoad = { kind: 'loading' } | RefsReady | { kind: 'error'; message: string; previous: RefsReady | null } | { kind: 'gone' };

/** The adds in flight: each file's own state, the one on its way, and Stop. */
export type RefsAdding = { files: QueuedFile[]; at: number; of: number; stopping: boolean };

export type RefsResult = { notice: AddNotice; names: string[] };

export type RefsState = {
  load: RefsLoad;
  adding: RefsAdding | null;
  /** How the last add ended; stays until it is dismissed or the next add starts. */
  result: RefsResult | null;
  /** A remove that can still be undone. */
  undo: { id: string; name: string; at: number } | null;
  /** A remove or undo that failed, said once next to the list. */
  problem: string | null;
};

export type RefsClient = Pick<ServiceClient, 'call' | 'uploadBinary'>;

export type RefsOptions = {
  slug: string;
  client: RefsClient;
  /** Test seams. */
  now?: () => number;
  undoMs?: number;
  concurrency?: number;
};

/** Failures that mean the service itself is not answering: the rest of an add would only fail the same way. */
const CONNECTION_CODES: ReadonlySet<string> = new Set(['NO_SERVICE', 'SERVICE_FAILED', 'HOST_TIMEOUT', 'REQUEST_FAILED', 'DISABLED', 'HOST_UNAVAILABLE']);
/** Previews kept for a viewer; a design holds at most 50 files, so this is never reached by a real folder. */
const PREVIEWS_MAX = 80;

export type ReferencesController = {
  state: () => RefsState;
  subscribe: (listener: () => void) => () => void;
  /** Read the folder. `quiet` keeps what is on screen while it reads (a change event, a retry after an add). */
  refresh: (quiet?: boolean) => Promise<void>;
  /** Add these files. Returns false (and says nothing) when an add is already running: the caller tells the person. */
  add: (files: readonly File[]) => Promise<boolean>;
  /** Stop after the file on its way. */
  stop: () => void;
  saveNote: (name: string, note: string) => Promise<{ ok: true } | { ok: false; message: string }>;
  remove: (name: string) => Promise<void>;
  undo: () => Promise<void>;
  preview: (reference: ReferenceView) => Promise<{ dataUrl: string | null; pages: number | null }>;
  dismissResult: () => void;
  dismissProblem: () => void;
  /** Names added through this viewer since it opened (what "Tell the agent" talks about). */
  recent: () => ReadonlySet<string>;
  /** A capture job saved these references (the change event also refreshes, but the names make "Tell the agent" exact). */
  noteAdded: (names: readonly string[]) => void;
  /** A capture that began at `since` ended: read the folder, then note every picture it saved (a capture at several sizes saves several). */
  noteCaptured: (since: string) => Promise<void>;
  dispose: () => void;
};

export const createReferencesController = (options: RefsOptions): ReferencesController => {
  const { slug, client } = options;
  const now = options.now ?? Date.now;
  const undoMs = options.undoMs ?? REFERENCE_UNDO_MS;
  const concurrency = options.concurrency ?? 2;
  const listeners = createListeners();
  const recent = new Set<string>();
  const previews = new Map<string, Promise<{ dataUrl: string | null; pages: number | null }>>();
  let state: RefsState = { load: { kind: 'loading' }, adding: null, result: null, undo: null, problem: null };
  let readToken = 0;
  let disposed = false;
  let undoTimer: ReturnType<typeof setTimeout> | undefined;
  let stopping = false;
  let busy = false;

  // TypeScript narrows `state` inside an async body after a `set`; reading it through a function keeps the real type.
  const current = (): RefsState => state;

  const set = (patch: Partial<RefsState>): void => {
    if (disposed) return;
    state = { ...state, ...patch };
    listeners.emit();
  };

  const readyOf = (answer: ReferencesResponse): RefsReady => ({ kind: 'ready', references: answer.references, more: answer.more, bytes: answer.totalBytes, folder: answer.folder });
  const lastReady = (): RefsReady | null => (state.load.kind === 'ready' ? state.load : state.load.kind === 'error' ? state.load.previous : null);

  const refresh = async (quiet = false): Promise<void> => {
    readToken += 1;
    const mine = readToken;
    if (!quiet || lastReady() === null) set({ load: { kind: 'loading' } });
    try {
      const answer = await client.call('GET /designs/:slug/references', { params: { slug } });
      if (mine !== readToken) return;
      set({ load: readyOf(answer) });
    } catch (error) {
      if (mine !== readToken) return;
      if (isServiceError(error, 'not-found')) {
        set({ load: { kind: 'gone' } });
        return;
      }
      set({ load: { kind: 'error', message: errorText(toServiceError(error)), previous: lastReady() } });
    }
  };

  // ------------------------------------------------------------ add

  const setFile = (id: string, patch: Partial<QueuedFile>): void => {
    const adding = state.adding;
    if (adding === null) return;
    set({ adding: { ...adding, files: adding.files.map((file) => (file.id === id ? { ...file, ...patch } : file)) } });
  };

  const add = async (files: readonly File[]): Promise<boolean> => {
    if (busy || files.length === 0) return !busy;
    busy = true;
    try {
      await addFiles(files);
    } finally {
      busy = false;
    }
    return true;
  };

  const addFiles = async (files: readonly File[]): Promise<void> => {
    // The folder's room is read first: a failed read says so before any file leaves.
    let held = lastReady();
    if (held === null) {
      await refresh();
      held = lastReady();
    }
    if (held === null) {
      const message = state.load.kind === 'gone' ? REFS_COPY.gone : state.load.kind === 'error' ? state.load.message : 'Couldn’t read this design’s references folder.';
      set({ result: { notice: { tone: 'error', title: 'Nothing was added', lines: [message] }, names: [] } });
      return;
    }
    const plan = planAdd(
      files.map((file) => ({ name: file.name, bytes: file.size })),
      heldOf(held.references.length, held.more, held.bytes),
    );
    const blobs = new Map<string, File>();
    plan.files.forEach((file, index) => {
      const blob = files[index];
      if (blob !== undefined) blobs.set(file.id, blob);
    });
    stopping = false;
    set({ result: null, problem: null, adding: { files: plan.files, at: 0, of: plan.queue.length, stopping: false } });
    const added: ReferenceView[] = [];
    const queue = [...plan.queue];
    let next = 0;
    let broken = false;
    const worker = async (): Promise<void> => {
      while (!disposed) {
        const file = queue[next];
        next += 1;
        if (file === undefined) return;
        if (stopping || broken) {
          setFile(file.id, { state: 'failed', reason: stopping ? 'You stopped before this one.' : 'Not tried, because Design Chamber stopped answering.' });
          continue;
        }
        const blob = blobs.get(file.id);
        if (blob === undefined) {
          setFile(file.id, { state: 'failed', reason: 'The file is no longer available. Choose it again.' });
          continue;
        }
        setFile(file.id, { state: 'adding', reason: null });
        const adding = state.adding;
        if (adding !== null) set({ adding: { ...adding, at: Math.min(adding.of, next) } });
        try {
          const uploadId = await client.uploadBinary(blob);
          const answer = await client.call('POST /designs/:slug/references', { params: { slug }, body: { uploadId, name: file.name } });
          if (answer.reference !== null) {
            added.push(answer.reference);
            recent.add(answer.reference.name);
            setFile(file.id, { state: 'added', added: answer.reference });
          } else {
            setFile(file.id, { state: 'refused', reason: answer.refused?.reason ?? 'Design Chamber couldn’t add this file.' });
          }
        } catch (error) {
          const failure = toServiceError(error);
          if (failure.code === 'too-large') setFile(file.id, { state: 'refused', reason: failure.message });
          else {
            setFile(file.id, { state: 'failed', reason: failure.message });
            if (CONNECTION_CODES.has(failure.code)) broken = true;
          }
        }
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, queue.length)) }, () => worker()));
    const finished = (current().adding?.files) ?? plan.files;
    const result: AddResult = {
      added,
      refused: finished.filter((file) => file.state === 'refused').map((file) => ({ name: shownName(file.name), reason: file.reason ?? '' })),
      failed: finished.filter((file) => file.state === 'failed').map((file) => ({ name: shownName(file.name), reason: file.reason ?? '' })),
      clipped: plan.clipped,
      stopped: stopping,
    };
    set({ adding: null, result: { notice: addNotice(result), names: added.map((one) => one.name) } });
    stopping = false;
    await refresh(true);
  };

  // ------------------------------------------------------------ note, preview, remove, undo

  const saveNote = async (name: string, note: string): Promise<{ ok: true } | { ok: false; message: string }> => {
    try {
      const answer = await client.call('PATCH /designs/:slug/references', { params: { slug }, body: { name, note: noteToSend(note) } });
      recent.add(name);
      set({ load: readyOf(answer) });
      return { ok: true };
    } catch (error) {
      return { ok: false, message: errorText(toServiceError(error)) };
    }
  };

  const preview = (reference: ReferenceView): Promise<{ dataUrl: string | null; pages: number | null }> => {
    const key = `${reference.name}\n${reference.bytes}\n${reference.added}`;
    const known = previews.get(key);
    if (known !== undefined) return known;
    if (previews.size >= PREVIEWS_MAX) previews.clear();
    const asked = client.call('GET /designs/:slug/references/preview', { params: { slug }, query: { name: reference.name } }).catch(() => ({ dataUrl: null, pages: null }));
    previews.set(key, asked);
    return asked;
  };

  const clearUndo = (): void => {
    clearTimeout(undoTimer);
    undoTimer = undefined;
  };

  const remove = async (name: string): Promise<void> => {
    // The last add's result is old news once the person does something else.
    set({ problem: null, result: null });
    try {
      const answer = await client.call('POST /designs/:slug/references/remove', { params: { slug }, body: { name } });
      clearUndo();
      set({ undo: { id: answer.undoId, name, at: now() } });
      undoTimer = setTimeout(() => set({ undo: null }), undoMs);
      recent.delete(name);
      await refresh(true);
    } catch (error) {
      if (isServiceError(error, 'not-found')) await refresh(true);
      set({ problem: `Couldn’t remove ${shownName(name)}. ${errorText(toServiceError(error))} The file is still there.` });
    }
  };

  const undo = async (): Promise<void> => {
    const pending = state.undo;
    if (pending === null) return;
    set({ problem: null, result: null });
    try {
      await client.call('POST /designs/:slug/references/undo', { params: { slug }, body: { undoId: pending.id } });
      clearUndo();
      set({ undo: null });
      await refresh(true);
    } catch (error) {
      // The service's own sentence for an undo past its window is the one to say.
      const failure = toServiceError(error);
      if (failure.code === 'not-found') {
        clearUndo();
        set({ undo: null, problem: failure.message === '' ? UNDO_GONE : failure.message });
        return;
      }
      set({ problem: `Couldn’t undo that. ${failure.message}` });
    }
  };

  return {
    state: () => state,
    subscribe: listeners.add,
    refresh,
    add,
    stop: () => {
      if (state.adding === null || stopping) return;
      stopping = true;
      set({ adding: { ...state.adding, stopping: true } });
    },
    saveNote,
    remove,
    undo,
    preview,
    dismissResult: () => set({ result: null }),
    dismissProblem: () => set({ problem: null }),
    recent: () => recent,
    noteAdded: (names) => {
      for (const name of names) recent.add(name);
    },
    noteCaptured: async (since) => {
      await refresh(true);
      const ready = lastReady();
      if (ready !== null) for (const name of capturedSince(ready.references, since)) recent.add(name);
    },
    dispose: () => {
      disposed = true;
      clearUndo();
      readToken += 1;
    },
  };
};
