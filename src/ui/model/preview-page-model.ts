// The empty data page New data page makes so the service can preview a workbook, noted in the host's storage while its
// sheet holds it. A window that reloads can't close the sheet, so the next start removes a page whose note went quiet.

export const PREVIEW_PAGE_SURFACES = ['panel', 'page'] as const;
export const previewPageKey = (surface: (typeof PREVIEW_PAGE_SURFACES)[number]): string => `data-preview-page:${surface}`;
const BEAT_MS = 5_000;
/** Longer than the once a minute a long-hidden frame's timers can be held to. */
export const PREVIEW_STALE_MS = 70_000;

type Note = { slug: string; at: number };
type NoteStore = { get: (key: string) => Promise<unknown>; set: (key: string, value: Note | null) => Promise<void> };

const noteOf = (value: unknown): Note | null => {
  if (typeof value !== 'object' || value === null) return null;
  const { slug, at } = value as Partial<Note>;
  return typeof slug === 'string' && typeof at === 'number' ? { slug, at } : null;
};

/** Notes `slug` and keeps the note fresh; the answer drops it (the page was used or removed). */
export const holdPreviewPage = (deps: { storage: NoteStore; now: () => number; every: (run: () => void, ms: number) => () => void }, key: string, slug: string): (() => void) => {
  const beat = (): void => void deps.storage.set(key, { slug, at: deps.now() });
  beat();
  const stop = deps.every(beat, BEAT_MS);
  return () => {
    stop();
    void deps.storage.get(key).then((value) => (noteOf(value)?.slug === slug ? deps.storage.set(key, null) : undefined));
  };
};

/** At start: a note nobody has beaten for `PREVIEW_STALE_MS` belongs to a sheet that is gone. */
export const sweepPreviewPage = async (deps: { storage: NoteStore; now: () => number; wait: (ms: number) => Promise<void>; removeIfEmpty: (slug: string) => Promise<void> }, key: string): Promise<void> => {
  const note = noteOf(await deps.storage.get(key));
  if (note === null) return;
  const left = PREVIEW_STALE_MS - (deps.now() - note.at);
  if (left > 0) await deps.wait(left);
  const now = noteOf(await deps.storage.get(key));
  if (now === null || now.slug !== note.slug || now.at !== note.at) return;
  try {
    await deps.removeIfEmpty(note.slug);
  } catch {
    // The note stays, so the next start tries again.
    return;
  }
  await deps.storage.set(key, null);
};
