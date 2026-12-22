// Fake routes for a canvas's drawings (documentation/specs/rail-parity-and-canvas-tools.md, Part T, Routes), answering
// as the real service does (src/service/drawings/store.ts). The three answers are the whiteboard fake's own
// (`registerBoardFile`) over `drawings.json` in the design's `files`, so a version, Restore and the ZIP of the fake
// hold it like any other file. A test or the harness seeds a canvas by writing `designs.get(slug).files['drawings.json']`
// before it opens, or plays the agent with `agentWrite`.

import { serializeBoard } from '../../shared/board/serialize.ts';
import { parseBoard } from '../../shared/board/parse.ts';
import { checkDrawingOps, createDrawingsHeld, DRAWINGS_FILE, emptyDrawings } from '../../shared/drawings.ts';
import { LAYOUT_FILE, parseLayoutText } from '../../shared/layout-json.ts';
import { resolveWalls } from '../../shared/walls.ts';
import type { FakeLane } from './lane.ts';
import { registerBoardFile } from './whiteboard.ts';

export type DrawingsFakes = {
  /** What drawings.json held when a version was taken; null: the version has none. */
  atVersion(slug: string, vid: string, text: string | null): void;
  /** The agent writes drawings.json: the text is replaced as it is (valid or not) and a plain `files` event follows. */
  agentWrite(slug: string, text: string): void;
  /** The service starts again: what the files held before is forgotten. */
  forgetHeld(): void;
  /** The agent is half way through design.json: which walls there are is not known, so every save answers `stale`. */
  designHalfWritten(slug: string, on: boolean): void;
};

export const register = (fake: FakeLane): DrawingsFakes => {
  const held = new Map<string, ReturnType<typeof createDrawingsHeld>>();
  const heldOf = (slug: string): ReturnType<typeof createDrawingsHeld> => {
    const one = held.get(slug) ?? createDrawingsHeld();
    held.set(slug, one);
    return one;
  };

  const halfWritten = new Set<string>();
  const versions = new Map<string, string | null>();
  const STALE = 'The drawings changed since your last save. Your changes are kept and saved on top of them.';

  registerBoardFile(fake, {
    file: DRAWINGS_FILE,
    routes: { read: 'GET /designs/:slug/drawings', chunk: 'GET /designs/:slug/drawings/chunk', patch: 'POST /designs/:slug/drawings/patch' },
    textOf: (slug, version) => {
      const entry = fake.get(slug);
      if (version !== undefined) return versions.get(`${slug}\0${version}`) ?? null;
      return entry.design.kind === 'canvas' ? (entry.files[DRAWINGS_FILE] ?? null) : fake.fail('conflict', 'Only a canvas can be drawn on.');
    },
    setText: (slug, text) => {
      fake.get(slug).files[DRAWINGS_FILE] = text;
    },
    empty: serializeBoard(emptyDrawings()),
    refuses: (slug, ops, now) => {
      const { design, files } = fake.get(slug);
      if (halfWritten.has(slug)) return fake.fail('stale', STALE);
      const text = files[LAYOUT_FILE];
      const layout = text === undefined ? null : parseLayoutText(text);
      const walls = resolveWalls(design, layout?.state === 'ok' ? layout.layout : null).walls;
      heldOf(slug).note(now);
      const checked = checkDrawingOps(ops, [...walls.map((wall) => wall.id), ...now.pages.map((page) => page.id)], heldOf(slug));
      return checked.ok ? null : checked.message;
    },
    full: 'This canvas holds as many drawings as it can. Nothing was saved.',
    words: {
      tooLarge: "This canvas's drawings file is bigger than 5 MB, the most it can hold.",
      stale: STALE,
      seqReused: 'That save was already made with other changes. Reload the canvas and try again.',
      newer: 'These drawings were saved by a newer Design Chamber, so they are read only here.',
      saveTooLarge: 'That change would make the drawings file bigger than 5 MB, the most it can hold. Nothing was saved.',
      chunkStale: 'The drawings changed while they were being read. Read them again.',
    },
  });

  return {
    atVersion: (slug, vid, text) => void versions.set(`${slug}\0${vid}`, text),
    forgetHeld: () => held.clear(),
    designHalfWritten: (slug, on) => void (on ? halfWritten.add(slug) : halfWritten.delete(slug)),
    agentWrite: (slug, text) => {
      // As the service, which saw the file it replaces when the view read it.
      const was = parseBoard(fake.get(slug).files[DRAWINGS_FILE] ?? '');
      if (was.ok) heldOf(slug).note(was.board);
      fake.get(slug).files[DRAWINGS_FILE] = text;
      fake.emit(slug, 'files', [DRAWINGS_FILE]);
    },
  };
};
