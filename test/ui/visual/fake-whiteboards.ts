// Visual harness only: whiteboards behind the fake backend, for the board editor scenario. The board routes are the
// guest fakes' own (src/guest/fakes/whiteboard.ts: read, chunk, patch with the stale and memo rules, the `files` event
// with the writer and sha), put behind this backend through a small lane adapter. Around them, what the editor reads
// for a board from the shared routes: its library summary, versions and restore (a restore is a `files` event with no
// file list), its picture, the ask prompt and the chat link.
//
// Nothing is listed until a scenario calls `whiteboards.seed()`, so no other scenario's library changes. The
// scenario also opens the page with `?ship=whiteboard` (fake-main.ts), since the real registry keeps the type hidden.

import type { ArtifactSummary, CreateArtifactBody, KnownArtifactSummary, PatchDesignResponse, RouteKey } from '../../../src/shared/api.ts';
import type { BoardFile, BoardItem, BoardPage } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { BOARD_FILE, BOARD_FILE_BYTES_MAX } from '../../../src/shared/limits.ts';
import { CHIP_PROVIDER_ID, type ChangeEvent, type DesignChip, type VersionSummary } from '../../../src/shared/types.ts';
import { chipUrlOf } from '../../../src/shared/agent/chip.ts';
import { register as registerBoardRoutes, type WhiteboardFakes } from '../../../src/guest/fakes/whiteboard.ts';
import type { FakeDesign } from '../../../src/guest/fake-services.ts';
import type { FakeLane, FakeRouteHandler } from '../../../src/guest/fakes/lane.ts';
import { referencePage } from '../board/fixtures.ts';
import { launchMap } from '../board/mindmap/fixtures.ts';
import { ServiceError } from './service-error.ts';
import { registerBoardComments } from '../../../src/ui/whiteboard/editor/board-comments-port.ts';
import { createFakeBoardComments, type FakeBoardCommentsHooks } from './fake-board-comments.ts';
import { alignBoard, findBoard, linksBoard, manyBoard, pagesBoard, topicBoard } from './fake-organise-boards.ts';

type Req = { params: Record<string, string>; query: Record<string, string>; body: unknown };
type Handler = (req: Req) => unknown;

export type FakeWhiteboardsDeps = {
  /** Send one change event as the service's hub does (the backend numbers it). */
  emitEvent: (event: Omit<ChangeEvent, 'seq'>) => void;
  /** List an item beside the designs. */
  addArtifact: (summary: ArtifactSummary) => void;
  /** Replace a listed item's summary (title, link, picture). */
  updateArtifact: (summary: ArtifactSummary) => void;
  /** Take an item off the list (moved to the trash). */
  removeArtifact: (slug: string) => void;
};

export type FakeWhiteboardHooks = WhiteboardFakes & {
  /** Link a board to a chat, as the service keeps it; with the chat's project folder, its activity is followed too. */
  link: (slug: string, sessionId: string, projectDirectory?: string) => void;
  /** List the sample boards: a retro board, an empty one, one not written yet, a broken one, a newer one, a huge one and the 3,000-item reference board. */
  seed: () => void;
  /** The board as the fake holds it now, parsed (null when not written or not JSON). */
  board: (slug: string) => BoardFile | null;
  /** The board's name in the library (its folder name when it has none). */
  title: (slug: string) => string;
  /** Every blank board asked for (`POST /artifacts`), in order, as sent. */
  creates: () => readonly unknown[];
  /** Every `POST /artifacts` for a board fails with this sentence until set back to null. */
  failCreates: (message: string | null) => void;
  /** How many board patches were answered (a scenario that waits for a save). */
  patches: () => number;
  /** The last ask the board's chat got (purpose, text and board target). */
  lastPrompt: () => unknown;
  /** The boards' comments (the editor's comments client is this fake's; see fake-board-comments.ts). */
  comments: FakeBoardCommentsHooks;
  /** List the media boards (W2): pictures, a missing one and a table; 200 pictures; a table board. */
  seedMedia: () => void;
  /** List the organising boards (W5): align-board, find-board, links-board, pages-board and many-board (600 notes). */
  seedOrganise: () => void;
  /** Every upload part fails with this sentence until set back to null (the Retry path). */
  failUploads: (message: string | null) => void;
  /** The next restore answers that these pictures or videos did not come back. */
  restoreMissing: (missing: { count: number; message: string } | null) => void;
};

const UPDATED = '2026-12-18T10:00:00.000Z';

const board = (pages: BoardPage[]): string => serializeBoard({ schema: 'design-chamber/board@1', pages } as BoardFile);

const retroBoard = (): string =>
  board([
    {
      id: 'p_ideas',
      title: 'Ideas',
      items: [
        { id: 'sec_went', type: 'section', x: 40, y: 80, w: 760, h: 300, title: 'What went well', color: 'green' },
        { id: 'st_ship', type: 'sticky', x: 80, y: 130, w: 200, h: 200, text: 'Shipped the pricing page a week early', color: 'yellow', in: 'sec_went' },
        { id: 'st_pair', type: 'sticky', x: 320, y: 130, w: 200, h: 200, text: 'Pairing on the hard bugs', color: 'green', in: 'sec_went' },
        { id: 'st_docs', type: 'sticky', x: 560, y: 130, w: 200, h: 200, text: 'Docs written before the code', color: 'blue', in: 'sec_went' },
        { id: 'sh_next', type: 'shape', shape: 'rounded', x: 900, y: 140, w: 200, h: 110, text: 'Plan next sprint', color: 'purple' },
        { id: 'sh_demo', type: 'shape', shape: 'rect', x: 900, y: 330, w: 200, h: 110, text: 'Demo on Friday', color: 'blue' },
        { id: 'cn_next', type: 'connector', from: { item: 'sh_next' }, to: { item: 'sh_demo' }, heads: { end: 'arrow' } },
        { id: 'tx_title', type: 'text', x: 40, y: 0, w: 600, h: 48, text: 'Sprint 14 retro', size: 'xl' },
      ] as BoardItem[],
    },
    {
      id: 'p_risks',
      title: 'Risks',
      items: [
        { id: 'st_risk1', type: 'sticky', x: 80, y: 80, w: 200, h: 200, text: 'The billing migration has no owner', color: 'pink' },
        { id: 'st_risk2', type: 'sticky', x: 320, y: 80, w: 200, h: 200, text: 'Two people on leave in March', color: 'orange' },
        launchMap({ x: 640, y: 300 }),
      ] as BoardItem[],
    },
  ]);

/** A PNG drawn here, as bytes (a sunset-like gradient with a label, so the board shows real pictures). */
const pngBytes = (w: number, h: number, hue: number, label: string): Uint8Array => {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx !== null) {
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, `hsl(${hue} 70% 62%)`);
    sky.addColorStop(1, `hsl(${(hue + 40) % 360} 80% 82%)`);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = `hsl(${(hue + 180) % 360} 35% 30%)`;
    ctx.beginPath();
    ctx.arc(w * 0.7, h * 0.62, Math.min(w, h) * 0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(20, 20, 20, 0.75)';
    ctx.font = `600 ${Math.round(h / 8)}px sans-serif`;
    ctx.fillText(label, w * 0.06, h * 0.9);
  }
  const data = canvas.toDataURL('image/png').slice('data:image/png;base64,'.length);
  const text = atob(data);
  const out = new Uint8Array(text.length);
  for (let n = 0; n < text.length; n += 1) out[n] = text.charCodeAt(n);
  return out;
};

const mediaBoard = (): string =>
  board([
    {
      id: 'p_media',
      title: 'Moodboard',
      items: [
        { id: 'tx_mood', type: 'text', x: 40, y: 0, w: 600, h: 48, text: 'Launch moodboard', size: 'xl' },
        { id: 'pic_sunset', type: 'image', x: 40, y: 80, w: 480, h: 320, src: 'assets/sunset.png', alt: 'Sunset over the bay' },
        { id: 'pic_tall', type: 'image', x: 560, y: 80, w: 180, h: 320, src: 'assets/tall.png' },
        { id: 'pic_gone', type: 'image', x: 780, y: 80, w: 320, h: 240, src: 'assets/gone.png', alt: 'Team photo' },
        { id: 'tb_plan', type: 'table', x: 40, y: 460, w: 480, h: 160, header: { row: true }, rows: [['Week', 'Visits', 'Signups'], ['1', 1200, 48], ['2', 1850, 77], ['3', 2400, 131]], heat: { axis: 'col', index: 2, scale: 'green-red' } },
      ] as BoardItem[],
    },
  ]);

const PICTURES_200 = 200;
const picturesBoard = (): string =>
  board([
    {
      id: 'p_pics',
      title: 'Pictures',
      items: Array.from({ length: PICTURES_200 }, (_, n) => ({ id: `pic_${n + 1}`, type: 'image', x: (n % 20) * 340, y: Math.floor(n / 20) * 260, w: 320, h: 240, src: `assets/photo-${n + 1}.png`, alt: `Photo ${n + 1}` })) as BoardItem[],
    },
  ]);

const tableBoard = (): string =>
  board([
    {
      id: 'p_table',
      title: 'Numbers',
      items: [{ id: 'tb_q3', type: 'table', x: 40, y: 40, w: 480, h: 200, header: { row: true }, rows: [['Region', 'Q1', 'Q2', 'Q3'], ['North', 120, 140, 180], ['South', 90, 95, 70], ['East', 200, 260, 310], ['West', '=SUM(B2)', 40, 55]] }] as BoardItem[],
    },
  ]);

/** A small picture of a board (the service renders `.chamber/thumb.png`; here a few blocks stand in for it). */
const pictureOf = (text: string | null): string => {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 200;
  const ctx = canvas.getContext('2d');
  if (ctx === null) return '';
  ctx.fillStyle = '#f7f6f2';
  ctx.fillRect(0, 0, 320, 200);
  let items: Array<{ x?: number; y?: number; w?: number; h?: number; type: string; color?: string }> = [];
  try {
    const parsed = JSON.parse(text ?? '{}') as { pages?: Array<{ items?: typeof items }> };
    items = parsed.pages?.[0]?.items ?? [];
  } catch {
    items = [];
  }
  const fills: Record<string, string> = { yellow: '#f8d45c', green: '#8fd19e', blue: '#8cb8f0', pink: '#f4a6c6', orange: '#f6b26b', purple: '#b9a3e8', gray: '#d9d9d9' };
  const boxes = items.filter((item) => typeof item.x === 'number' && typeof item.y === 'number' && typeof item.w === 'number' && typeof item.h === 'number');
  const minX = Math.min(...boxes.map((b) => b.x ?? 0), 0);
  const minY = Math.min(...boxes.map((b) => b.y ?? 0), 0);
  const maxX = Math.max(...boxes.map((b) => (b.x ?? 0) + (b.w ?? 0)), 1);
  const maxY = Math.max(...boxes.map((b) => (b.y ?? 0) + (b.h ?? 0)), 1);
  const scale = Math.min(300 / (maxX - minX), 180 / (maxY - minY));
  for (const item of boxes) {
    ctx.globalAlpha = item.type === 'section' ? 0.35 : 1;
    ctx.fillStyle = fills[item.color ?? ''] ?? '#c9c9c9';
    ctx.fillRect(10 + ((item.x ?? 0) - minX) * scale, 10 + ((item.y ?? 0) - minY) * scale, (item.w ?? 0) * scale, (item.h ?? 0) * scale);
  }
  return canvas.toDataURL('image/png').slice('data:image/png;base64,'.length);
};

export const createFakeWhiteboards = (deps: FakeWhiteboardsDeps): { handlers: Partial<Record<RouteKey, Handler>>; wrap: (key: RouteKey, fallback: Handler | undefined) => Handler; hooks: FakeWhiteboardHooks } => {
  const routes = new Map<RouteKey, FakeRouteHandler>();
  const summaries = new Map<string, KnownArtifactSummary>();
  const versions = new Map<string, { list: VersionSummary[]; texts: Map<string, string | null> }>();
  const pictures = new Map<string, { key: string; png: string }>();
  let patchCount = 0;
  let lastPrompt: unknown = null;
  let uploadFailure: string | null = null;
  let missingNext: { count: number; message: string } | null = null;

  const lane: FakeLane = {
    on: (key, handler) => {
      if (routes.has(key)) throw new Error(`${key} is registered twice.`);
      routes.set(key, handler);
    },
    designs: new Map<string, FakeDesign>(),
    get: () => {
      throw new ServiceError('not-found', 'That design is no longer in your Designs folder.');
    },
    emit: (slug, kind, files, origin, written) => deps.emitEvent({ slug, kind, ...(files ? { files } : {}), ...(origin ? { origin } : {}), ...(written ? { writer: written.writer, sha: written.sha } : {}) }),
    takeUpload: () => null,
    fail: (code, message) => {
      throw new ServiceError(code, message);
    },
    notBuilt: () => {
      throw new ServiceError('internal', 'This route is not built yet.');
    },
  };
  const fakes = registerBoardRoutes(lane);

  const creates: CreateArtifactBody[] = [];
  let createFailure: string | null = null;

  const setLink = (slug: string, sessionId: string, projectDirectory?: string): void => {
    const summary = summaries.get(slug);
    if (summary === undefined) return;
    const next = { ...summary, sessionId, ...(projectDirectory === undefined ? {} : { projectDirectory }) };
    summaries.set(slug, next);
    deps.updateArtifact(next);
  };
  const boardComments = createFakeBoardComments({
    emitEvent: deps.emitEvent,
    sessionOf: (slug) => summaries.get(slug)?.sessionId ?? null,
    linkSession: setLink,
    onCount: (slug, open) => {
      const summary = summaries.get(slug);
      if (summary === undefined || summary.openComments === open) return;
      const next = { ...summary, openComments: open };
      summaries.set(slug, next);
      deps.updateArtifact(next);
    },
  });
  // The app registers no comments client yet (the service has no board anchor on its comment routes); the harness does.
  registerBoardComments(boardComments.client);
  const isBoard = (slug: string | undefined): slug is string => slug !== undefined && summaries.has(slug);

  const textOf = (slug: string): string | null => fakes.boards.get(slug) ?? null;

  const touch = (slug: string): void => {
    const summary = summaries.get(slug);
    if (summary === undefined) return;
    const text = textOf(slug);
    const rev = (Number(summary.thumb.key?.split(':')[1] ?? '0') || 0) + 1;
    const key = `${slug}:${rev}`;
    if (text !== null && text.length < 200_000) pictures.set(key, { key, png: pictureOf(text) });
    const next: KnownArtifactSummary = { ...summary, updated: new Date().toISOString(), pending: text === null, thumb: text !== null && text.length < 200_000 ? { state: 'ready', key } : { state: 'pending', key: null } };
    summaries.set(slug, next);
    deps.updateArtifact(next);
  };

  const add = (slug: string, title: string, text: string | null, extra: Partial<KnownArtifactSummary> = {}): void => {
    fakes.boards.set(slug, text);
    const summary: KnownArtifactSummary = {
      slug,
      type: 'whiteboard',
      title,
      created: UPDATED,
      updated: UPDATED,
      pending: text === null,
      sessionId: null,
      projectDirectory: null,
      openComments: 0,
      thumb: { state: 'pending', key: null },
      facts: { pending: text === null, counts: text === null ? [] : [{ label: 'board pages', n: 2 }, { label: 'items', n: 9 }], warnings: [] },
      warnings: [],
      ...extra,
    };
    summaries.set(slug, summary);
    const good = text !== null && text.length < 200_000 && text.startsWith('{') && !extra.pending;
    if (good) {
      const key = `${slug}:1`;
      pictures.set(key, { key, png: pictureOf(text) });
      summaries.set(slug, { ...summary, thumb: { state: 'ready', key } });
    }
    const v1: VersionSummary = { id: 'v1', n: 1, created: UPDATED, reason: 'turn', sessionId: null, treeHash: 'tree1', bytes: text?.length ?? 0, fileCount: 2 };
    versions.set(slug, { list: [v1], texts: new Map([['v1', slug === 'broken-board' ? retroBoard() : text]]) });
    deps.addArtifact(summaries.get(slug) ?? summary);
  };

  const ownHandlers: Partial<Record<RouteKey, Handler>> = {};
  for (const [key, handler] of routes) {
    ownHandlers[key] = (req) => {
      const answer = handler({ params: req.params, query: req.query, body: (req.body ?? {}) as Record<string, unknown> });
      if (key === 'POST /whiteboards/:slug/board/patch') {
        patchCount += 1;
        touch(req.params.slug ?? '');
      }
      return answer;
    };
  }
  // New dialog → Create blank, as the real route: the first free slug, one empty page, no chat.
  ownHandlers['POST /artifacts'] = (req) => {
    const body = req.body as CreateArtifactBody;
    creates.push(body);
    if (createFailure !== null) throw new ServiceError('bad-path', createFailure);
    const base = body.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    let slug = base;
    for (let n = 2; summaries.has(slug); n += 1) slug = `${base}-${n}`;
    const now = new Date().toISOString();
    add(slug, body.title, board([{ id: 'pg_1', title: 'Page 1', items: [] }]), { created: now, updated: now, projectDirectory: body.projectDirectory, sessionId: body.sessionId ?? null });
    versions.set(slug, { list: [], texts: new Map() });
    return { slug, summary: summaries.get(slug) };
  };

  // The real service names the newest version that reads when the file does not.
  const part = ownHandlers['PUT /whiteboards/:slug/media-uploads/:uploadId/:index'];
  ownHandlers['PUT /whiteboards/:slug/media-uploads/:uploadId/:index'] = (req) => {
    if (uploadFailure !== null) throw new ServiceError('internal', uploadFailure);
    return part?.(req);
  };

  const read = ownHandlers['GET /whiteboards/:slug/board'];
  ownHandlers['GET /whiteboards/:slug/board'] = (req) => {
    const answer = read?.(req) as { state: string; lastGood: unknown } | undefined;
    if (answer !== undefined && answer.state === 'invalid' && req.params.slug === 'broken-board') return { ...answer, lastGood: { versionId: 'v1', n: 1, created: UPDATED } };
    return answer;
  };

  const shared: Partial<Record<RouteKey, (req: Req, fallback: Handler | undefined) => unknown>> = {
    'GET /designs/:slug/versions': (req) => {
      const book = versions.get(req.params.slug ?? '');
      return { versions: book?.list ?? [], currentTreeHash: 'current', dirty: true };
    },
    'POST /designs/:slug/versions': (req) => {
      const slug = req.params.slug ?? '';
      const book = versions.get(slug);
      if (book === undefined) return { created: null };
      const n = (book.list[book.list.length - 1]?.n ?? 0) + 1;
      const created: VersionSummary = { id: `v${n}`, n, created: new Date().toISOString(), reason: 'manual', sessionId: null, treeHash: `tree${n}`, bytes: textOf(slug)?.length ?? 0, fileCount: 2 };
      book.list.push(created);
      book.texts.set(created.id, textOf(slug));
      deps.emitEvent({ slug, kind: 'versions' });
      return { created };
    },
    'GET /designs/:slug/versions/:vid/diff': () => ({ files: [{ path: BOARD_FILE, change: 'modified' }] }),
    'POST /designs/:slug/versions/:vid/restore': (req) => {
      const slug = req.params.slug ?? '';
      const book = versions.get(slug);
      const target = book?.list.find((version) => version.id === req.params.vid);
      if (book === undefined || target === undefined) throw new ServiceError('not-found', 'That version is no longer saved.');
      const n = (book.list[book.list.length - 1]?.n ?? 0) + 1;
      const before: VersionSummary = { id: `v${n}`, n, created: new Date().toISOString(), reason: 'restore-point', sessionId: null, treeHash: `tree${n}`, bytes: 0, fileCount: 2 };
      book.list.push(before);
      book.texts.set(before.id, textOf(slug));
      const restored: VersionSummary = { id: `v${n + 1}`, n: n + 1, created: new Date().toISOString(), reason: 'restored', sessionId: null, treeHash: target.treeHash, bytes: target.bytes, fileCount: 2 };
      book.list.push(restored);
      fakes.boards.set(slug, book.texts.get(target.id) ?? null);
      book.texts.set(restored.id, textOf(slug));
      touch(slug);
      // A restore is a `files` event with no file list (the doc merges it without an agent notice).
      deps.emitEvent({ slug, kind: 'files' });
      deps.emitEvent({ slug, kind: 'versions' });
      const missing = missingNext;
      missingNext = null;
      return missing === null ? { restored, before } : { restored, before, missingMedia: missing };
    },
    // As the real service: a board has no design detail; its chat link is on its library summary.
    'GET /designs/:slug': () => {
      throw new ServiceError('conflict', 'That item isn’t a design.');
    },
    'GET /designs/:slug/thumbnail': (req) => {
      const summary = summaries.get(req.params.slug ?? '');
      const picture = summary?.thumb.key ? pictures.get(summary.thumb.key) : undefined;
      return picture === undefined ? { state: 'pending', key: null } : { state: 'ready', key: picture.key, png: picture.png, width: 320, height: 200 };
    },
    'POST /designs/:slug/prompt': (req) => {
      const slug = req.params.slug ?? '';
      const summary = summaries.get(slug);
      const body = (req.body ?? {}) as { purpose?: string; text?: string; board?: unknown };
      lastPrompt = { purpose: body.purpose, text: body.text, board: body.board ?? null };
      const chip: DesignChip = { providerId: CHIP_PROVIDER_ID, id: `design:${slug}`, title: summary?.title ?? slug, url: chipUrlOf('design', slug, ''), text: 'Continue this whiteboard.', data: { slug, kind: 'whiteboard' } };
      const text = body.purpose === 'ask' ? `[Design Chamber] About the whiteboard "${summary?.title ?? slug}": ${body.text ?? ''}` : `[Design Chamber] Continue the whiteboard "${summary?.title ?? slug}".`;
      return { text, commentIds: [], omitted: [], chip, handEdits: null };
    },
    // A board's chat link, as the real route keeps it (in the item's own state, `.chamber/artifact-state.json`): it
    // answers the item with its new link and no design.
    'PATCH /designs/:slug': (req): PatchDesignResponse => {
      const slug = req.params.slug ?? '';
      const summary = summaries.get(slug);
      if (summary === undefined) throw new ServiceError('not-found', 'That board is no longer in the library.');
      const body = (req.body ?? {}) as { title?: string; sessionId?: string | null };
      const next = { ...summary, ...(body.title === undefined ? {} : { title: body.title }), ...(body.sessionId === undefined ? {} : { sessionId: body.sessionId }) };
      summaries.set(slug, next);
      deps.updateArtifact(next);
      return { design: null, artifact: next };
    },
  };

  shared['DELETE /designs/:slug'] = (req) => {
    const slug = req.params.slug ?? '';
    summaries.delete(slug);
    fakes.boards.delete(slug);
    deps.removeArtifact(slug);
    return { trashedTo: `.trash/${slug}` };
  };

  const wrap = (key: RouteKey, fallback: Handler | undefined): Handler => {
    const own = shared[key];
    if (own === undefined) return fallback ?? (() => { throw new ServiceError('internal', `The fake service does not implement ${key}.`); });
    return (req) => (isBoard(req.params.slug) ? own(req, fallback) : fallback?.(req));
  };

  const hooks: FakeWhiteboardHooks = {
    boards: fakes.boards,
    media: fakes.media,
    agentWrite: (slug, text) => {
      fakes.agentWrite(slug, text);
      touch(slug);
    },
    link: setLink,
    seed: () => {
      if (summaries.size > 0) return;
      add('sprint-retro', 'Sprint 14 retro', retroBoard());
      add('blank-board', 'Blank board', board([{ id: 'p_one', title: 'Page 1', items: [] }]));
      add('unwritten-board', 'Launch plan', null, { pending: true });
      add('broken-board', 'Broken board', '{ "schema": "design-chamber/board@1", "pages": [ { "id": "p_1", "title": "Oops", "items": [ ] }');
      add('newer-board', 'Board from a newer build', retroBoard().replace('design-chamber/board@1', 'design-chamber/board@2'));
      add('huge-board', 'Huge board', `{"schema":"design-chamber/board@1","pages":[{"id":"p_1","title":"Big","items":[]}],"pad":"${'x'.repeat(BOARD_FILE_BYTES_MAX + 10)}"}`);
      add('reference-board', 'Reference board', board([referencePage(3000, 7)]));
    },
    creates: () => creates,
    failCreates: (message) => void (createFailure = message),
    title: (slug) => summaries.get(slug)?.title ?? slug,
    board: (slug) => {
      try {
        const text = textOf(slug);
        return text === null ? null : (JSON.parse(text) as BoardFile);
      } catch {
        return null;
      }
    },
    seedMedia: () => {
      if (summaries.has('media-board')) return;
      add('media-board', 'Launch moodboard', mediaBoard());
      fakes.media.agentAdd('media-board', 'assets/sunset.png', pngBytes(960, 640, 20, 'sunset.png'));
      fakes.media.agentAdd('media-board', 'assets/tall.png', pngBytes(360, 640, 200, 'tall'));
      add('pictures-board', '200 pictures', picturesBoard());
      for (let n = 1; n <= PICTURES_200; n += 1) fakes.media.agentAdd('pictures-board', `assets/photo-${n}.png`, pngBytes(400, 300, (n * 37) % 360, `Photo ${n}`));
      add('table-board', 'Quarterly numbers', tableBoard());
    },
    seedOrganise: () => {
      if (summaries.has('find-board')) return;
      add('align-board', 'Scattered notes', alignBoard());
      add('find-board', 'Launch plan', findBoard());
      add('links-board', 'Linked board', linksBoard());
      add('pages-board', 'Nested pages', pagesBoard());
      add('many-board', 'Many notes', manyBoard());
      add('topic-board', 'Topics', topicBoard());
    },
    failUploads: (message) => {
      uploadFailure = message;
    },
    restoreMissing: (missing) => {
      missingNext = missing;
    },
    patches: () => patchCount,
    lastPrompt: () => lastPrompt,
    comments: boardComments.hooks,
  };

  return { handlers: ownHandlers, wrap, hooks };
};
