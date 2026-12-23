// A scratch whiteboard for the service tests: a tmp designs root, a fake context with the REAL change hub (these
// tests read `writer` and `sha` off the event exactly as the service's hub makes it), and a registry that ships the
// whiteboard with its real adapter, as its release will.

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { TestContext } from 'node:test';

import type { BoardOp } from '../../../src/shared/board/schema.ts';
import type { ChangeEvent } from '../../../src/shared/types.ts';
import { createArtifactRegistry, type ArtifactRegistry } from '../../../src/service/artifacts/registry.ts';
import { configureArtifactRegistry } from '../../../src/service/artifacts/store.ts';
import { createChangeHub } from '../../../src/service/changes.ts';
import { createWhiteboardAdapter } from '../../../src/service/whiteboard/adapter.ts';
import { createFakeContext, type FakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { LOOKS } from '../../shared/board/check-rules-fixtures.ts';
import { beforeBoardRegistry, fakeAdapter, shippedTypes } from '../artifacts/fake-types.ts';

export const FONTS_DIR = path.resolve(import.meta.dirname, '../../../src/shared/board/fonts/files');
export const ARTIFACT = { schema: 'design-chamber/artifact@1', type: 'whiteboard', title: 'Ideas' };
export const SLUG = 'ideas';
export const WRITER = 'w_abcdefgh12';

/** A small board in the canonical form the service writes: one page, a sticky and a section. */
export const BOARD_TEXT = `{
  "schema": "design-chamber/board@1",
  "pages": [
    {
      "id": "pg_1",
      "title": "Ideas",
      "items": [
        {"id":"st_1","type":"sticky","x":0,"y":0,"w":200,"h":200,"text":"Pricing"},
        {"id":"sec_1","type":"section","x":400,"y":0,"w":800,"h":600,"title":"Later"}
      ]
    }
  ]
}
`;

export const sha256 = (bytes: string | Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** The registry of a build that ships the whiteboard: the real adapter, with test looks and the bundled fonts. */
export const boardRegistry = (): ArtifactRegistry => {
  const types = shippedTypes();
  return createArtifactRegistry(types, [fakeAdapter(types, 'data'), createWhiteboardAdapter({ looks: LOOKS, fontsDir: FONTS_DIR, types })]);
};

export type BoardRig = {
  tmp: TmpRoot;
  ctx: FakeContext;
  /** Every event the hub emitted, in order. */
  events: ChangeEvent[];
  dir: string;
  file: string;
  bytes(): Promise<Buffer>;
};

export const setupBoard = async (t: TestContext, options: { board?: string | Uint8Array | null; shipped?: boolean; slug?: string } = {}): Promise<BoardRig> => {
  const slug = options.slug ?? SLUG;
  const tmp = await useTmpRoot(t, 'dc-board-');
  const hub = createChangeHub('board-test-epoch');
  const events: ChangeEvent[] = [];
  hub.subscribe((event) => events.push(event));
  const ctx = createFakeContext({ root: tmp.root, overrides: { hub } });
  t.after(() => ctx.dispose());
  // `shipped: false` is a build from before the whiteboard's release.
  configureArtifactRegistry(ctx, options.shipped === false ? beforeBoardRegistry() : boardRegistry());
  const dir = await tmp.writeDesign(slug, { 'artifact.json': ARTIFACT });
  if (options.board !== null) await tmp.write(`${slug}/board.json`, options.board ?? BOARD_TEXT);
  const file = path.join(dir, 'board.json');
  return { tmp, ctx, events, dir, file, bytes: () => readFile(file) };
};

export const setText = (id: string, text: string): BoardOp => ({ op: 'set', id, props: { text } });
export const addSticky = (id: string, text: string, page = 'pg_1'): BoardOp => ({ op: 'add', page, item: { id, type: 'sticky', x: 300, y: 300, w: 200, h: 200, text } });
