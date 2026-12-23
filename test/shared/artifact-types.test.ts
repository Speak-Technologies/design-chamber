// The artifact type contract (documentation/specs/phase-4-library-and-canvas-technical.md §A.1 to §A.3): the
// registry, the `classifyFolder` precedence table row by row, and the tolerant readers of artifact.json and
// .chamber/artifact-state.json. Pure: no files.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  ARTIFACT_SCHEMA,
  ARTIFACT_TYPES,
  artifactTypeOf,
  classifyFolder,
  parseArtifactJson,
  parseArtifactState,
  type ArtifactTypeSpec,
  type FolderFacts,
} from '../../src/shared/artifact-types.ts';
import { ARTIFACT_JSON_MAX_BYTES, COMMENTS_MAX } from '../../src/shared/limits.ts';

const NOW = '2026-12-20T10:00:00.000Z';
const facts = (over: Partial<FolderFacts>): FolderFacts => ({ designMarker: false, validState: false, artifactJson: null, ...over });
const artifact = (value: unknown): { text: string } => ({ text: JSON.stringify(value) });
/** This build's registry: Data ships (Phase 4 PR 4). */
const WITH_DATA: readonly ArtifactTypeSpec[] = ARTIFACT_TYPES;
/** The registry as a build before data pages' release had it: data named but not shipped. */
const BEFORE_DATA: readonly ArtifactTypeSpec[] = ARTIFACT_TYPES.map((spec) => (spec.id === 'data' ? { ...spec, shipped: false } : spec));
/** The registry as a build before the whiteboard's release had it: the whiteboard and data named, neither shipped. */
const BEFORE_BOARD: readonly ArtifactTypeSpec[] = ARTIFACT_TYPES.map((spec) => (spec.id === 'whiteboard' || spec.id === 'data' ? { ...spec, shipped: false } : spec));

describe('the registry (§A.3)', () => {
  test('five types in library order, every one shipped (data since Phase 4 PR 4)', () => {
    assert.deepEqual(ARTIFACT_TYPES.map((spec) => spec.id), ['canvas', 'page', 'system', 'data', 'whiteboard']);
    assert.deepEqual(ARTIFACT_TYPES.map((spec) => spec.order), [1, 2, 3, 4, 5]);
    assert.deepEqual(ARTIFACT_TYPES.filter((spec) => spec.shipped).map((spec) => spec.id), ['canvas', 'page', 'system', 'data', 'whiteboard']);
    assert.deepEqual(ARTIFACT_TYPES.map((spec) => spec.contract), ['design-json', 'design-json', 'system-json', 'artifact-json', 'artifact-json']);
  });

  test('every hint fits the tile (40 characters); every artifact-json type can be trashed and renamed', () => {
    for (const spec of ARTIFACT_TYPES) {
      assert.ok(spec.hint.length > 0 && spec.hint.length <= 40, spec.id);
      assert.doesNotMatch(`${spec.hint} ${spec.name.one} ${spec.name.many}`, /[–—]/, spec.id);
      if (spec.contract === 'artifact-json') assert.ok(spec.capabilities.trash && spec.capabilities.rename, spec.id);
    }
  });

  test('a page offers no wall export; a canvas does', () => {
    assert.ok(artifactTypeOf('canvas')?.capabilities.exports.includes('wall'));
    assert.ok(!artifactTypeOf('page')?.capabilities.exports.includes('wall'));
    assert.equal(artifactTypeOf('sketch'), undefined);
  });

  test('the whiteboard entry carries the WB §3.1 column and ships in this build', () => {
    const spec = artifactTypeOf('whiteboard');
    assert.ok(spec);
    assert.deepEqual({ ...spec, capabilities: { ...spec.capabilities } }, {
      id: 'whiteboard',
      contract: 'artifact-json',
      name: { one: 'Whiteboard', many: 'Whiteboards' },
      hint: 'Ideas, maps and flows on one board',
      mark: 'whiteboard',
      order: 5,
      shipped: true,
      capabilities: {
        create: { page: true, rail: true, phone: false },
        surfaces: { page: 'edit', rail: 'edit', phone: 'edit' },
        versions: 'turn+manual',
        comments: 'type-anchor',
        checks: 'type',
        exports: ['board-png', 'board-pdf', 'board-svg', 'board-zip'],
        present: true,
        handoff: false,
        systems: 'none',
        thumbnail: 'render-trusted',
        projectsAndFolders: 'both',
        linkedChat: true,
        references: false,
        mentions: true,
        trash: true,
        rename: true,
      },
    });
  });

  test('the registry is frozen', () => {
    assert.ok(Object.isFrozen(ARTIFACT_TYPES));
  });
});

describe('classifyFolder: the §A.1 precedence table', () => {
  test('a design marker and no artifact.json is a page or canvas as today, with no warning', () => {
    assert.deepEqual(classifyFolder(facts({ designMarker: true, designJson: { kind: 'canvas' } }), 'shop'), { as: 'design', warnings: [] });
    assert.deepEqual(classifyFolder(facts({ designMarker: true }), 'shop'), { as: 'design', warnings: [] }, 'index.html or screens/ alone');
  });

  test('a design marker and artifact.json: the design wins, artifact.json is ignored with a warning', () => {
    for (const artifactJson of [artifact({ type: 'data', title: 'Sales' }), { tooLarge: true as const }, { text: 'not json' }]) {
      assert.deepEqual(classifyFolder(facts({ designMarker: true, designJson: { kind: 'page' }, validState: true, artifactJson }), 'shop', WITH_DATA), {
        as: 'design',
        warnings: [{ code: 'artifact-json-ignored', field: 'artifact.json', message: 'This folder has design.json, so artifact.json is ignored.' }],
      });
    }
  });

  test('artifact.json with a type this build ships, no design marker: that type', () => {
    const result = classifyFolder(facts({ artifactJson: artifact({ schema: ARTIFACT_SCHEMA, type: 'data', title: 'Sales' }) }), 'sales', WITH_DATA);
    assert.equal(result.as, 'artifact');
    assert.ok(result.as === 'artifact');
    assert.equal(result.type, 'data');
    assert.deepEqual(result.parsed.contract, { schema: ARTIFACT_SCHEMA, type: 'data', title: 'Sales' });
  });

  test('a type this build names but has not shipped yet is a newer one: nothing is read past the card', () => {
    assert.deepEqual(classifyFolder(facts({ artifactJson: artifact({ type: 'data', title: 'Board' }) }), 'board', BEFORE_DATA), { as: 'unknown', reason: 'newer', declared: 'data', title: 'Board' });
    assert.deepEqual(classifyFolder(facts({ artifactJson: artifact({ type: 'whiteboard', title: 'Board' }) }), 'board', BEFORE_BOARD), { as: 'unknown', reason: 'newer', declared: 'whiteboard', title: 'Board' });
  });

  test('a data folder is the data type in this build, and the inert newer card in a build before its release', () => {
    const page = facts({ artifactJson: artifact({ schema: ARTIFACT_SCHEMA, type: 'data', title: 'Sales' }) });
    assert.deepEqual(classifyFolder(page, 'sales', BEFORE_DATA), { as: 'unknown', reason: 'newer', declared: 'data', title: 'Sales' });
    const shipped = classifyFolder(page, 'sales');
    assert.ok(shipped.as === 'artifact' && shipped.type === 'data');
  });

  test('a whiteboard folder is the whiteboard type in this build, and the inert newer card in a build before its release', () => {
    const board = facts({ artifactJson: artifact({ schema: ARTIFACT_SCHEMA, type: 'whiteboard', title: 'Ideas' }) });
    assert.deepEqual(classifyFolder(board, 'ideas', BEFORE_BOARD), { as: 'unknown', reason: 'newer', declared: 'whiteboard', title: 'Ideas' });
    const shipped = classifyFolder(board, 'ideas');
    assert.ok(shipped.as === 'artifact' && shipped.type === 'whiteboard');
  });

  test('an unknown well-formed type id is the newer-build card', () => {
    assert.deepEqual(classifyFolder(facts({ artifactJson: artifact({ type: 'mood-board', title: 'Moods' }) }), 'moods'), { as: 'unknown', reason: 'newer', declared: 'mood-board', title: 'Moods' });
  });

  test('a design or system id in artifact.json is not a usable type: unreadable', () => {
    for (const type of ['canvas', 'page', 'system']) {
      assert.deepEqual(classifyFolder(facts({ artifactJson: artifact({ type, title: 'X' }) }), 'x'), { as: 'unknown', reason: 'unreadable', declared: type, title: 'X' }, type);
    }
  });

  test('artifact.json that is not JSON, not an object, too large or has no usable type is unreadable', () => {
    assert.deepEqual(classifyFolder(facts({ artifactJson: { text: '{ nope' } }), 'x'), { as: 'unknown', reason: 'unreadable', declared: null, title: null });
    assert.deepEqual(classifyFolder(facts({ artifactJson: { text: '[1, 2]' } }), 'x'), { as: 'unknown', reason: 'unreadable', declared: null, title: null });
    assert.deepEqual(classifyFolder(facts({ artifactJson: { tooLarge: true } }), 'x'), { as: 'unknown', reason: 'unreadable', declared: null, title: null });
    assert.deepEqual(classifyFolder(facts({ artifactJson: artifact({ type: 'Not A Type', title: '  Kept  ' }) }), 'x'), { as: 'unknown', reason: 'unreadable', declared: null, title: 'Kept' });
    assert.deepEqual(classifyFolder(facts({ artifactJson: artifact({ title: 'No type' }) }), 'x'), { as: 'unknown', reason: 'unreadable', declared: null, title: 'No type' });
  });

  test('the hardening row: no valid state and a design.json kind that is not a design is the conflict card', () => {
    assert.deepEqual(classifyFolder(facts({ designMarker: true, designJson: { kind: ' Whiteboard ', title: 'Ideas' } }), 'ideas'), {
      as: 'unknown',
      reason: 'conflict',
      declared: 'whiteboard',
      title: 'Ideas',
    });
    assert.deepEqual(classifyFolder(facts({ designMarker: true, designJson: { kind: 'Not a type!' } }), 'x'), { as: 'unknown', reason: 'conflict', declared: null, title: null });
  });

  test('a valid state keeps today\'s rule (state wins), and a design kind in any case is still a design', () => {
    assert.deepEqual(classifyFolder(facts({ designMarker: true, validState: true, designJson: { kind: 'whiteboard' } }), 'x'), { as: 'design', warnings: [] });
    for (const kind of ['page', ' Canvas ', 'ARTIFACT']) {
      assert.deepEqual(classifyFolder(facts({ designMarker: true, designJson: { kind } }), 'x'), { as: 'design', warnings: [] }, kind);
    }
    for (const kind of [undefined, 3, null]) {
      assert.deepEqual(classifyFolder(facts({ designMarker: true, designJson: { kind } }), 'x'), { as: 'design', warnings: [] }, String(kind));
    }
  });

  test('neither contract is not an item', () => {
    assert.deepEqual(classifyFolder(facts({}), 'x'), { as: 'none' });
  });
});

describe('parseArtifactJson (§A.2)', () => {
  test('bad agent fields are dropped with a warning, unknown keys stay in raw, the slug stands in for the title', () => {
    const parsed = parseArtifactJson(JSON.stringify({ schema: 'design-chamber/artifact@9', type: 'data', title: '', updated: 'yesterday', extra: { keep: true } }), 'sales');
    assert.ok(parsed.ok);
    assert.deepEqual(parsed.contract, { schema: ARTIFACT_SCHEMA, type: 'data', title: 'sales' });
    assert.deepEqual(parsed.warnings.map((warning) => warning.code), ['unsupported-schema', 'invalid-title', 'invalid-updated']);
    assert.deepEqual(parsed.raw.extra, { keep: true });
  });

  test('an unsupported schema is repeated cleaned and clipped, never whole', () => {
    const parsed = parseArtifactJson(JSON.stringify({ schema: `v9\u202e\n${'x'.repeat(5000)}`, type: 'data', title: 'Sales' }), 'sales');
    assert.ok(parsed.ok);
    const message = parsed.warnings.find((warning) => warning.code === 'unsupported-schema')?.message ?? '';
    assert.match(message, /^artifact\.json says schema v9x+…; this Design Chamber reads /);
    assert.ok(message.length < 200, String(message.length));
  });

  test('a valid file reads whole; a BOM is skipped', () => {
    const parsed = parseArtifactJson(`﻿${JSON.stringify({ schema: ARTIFACT_SCHEMA, type: 'whiteboard', title: 'Ideas', updated: NOW })}`, 'x');
    assert.ok(parsed.ok);
    assert.deepEqual(parsed.contract, { schema: ARTIFACT_SCHEMA, type: 'whiteboard', title: 'Ideas', updated: NOW });
    assert.deepEqual(parsed.warnings, []);
  });

  test('a file over the cap is too large before it is parsed', () => {
    const big = JSON.stringify({ type: 'data', title: 'x', pad: 'x'.repeat(ARTIFACT_JSON_MAX_BYTES) });
    assert.deepEqual(parseArtifactJson(big, 'x'), { ok: false, reason: 'too-large', declared: null, title: null });
  });

  test('a card title loses display controls before it is shown', () => {
    const parsed = parseArtifactJson(JSON.stringify({ type: 'BAD', title: 'Sa‮les' }), 'x');
    assert.deepEqual(parsed, { ok: false, reason: 'no-type', declared: null, title: 'Sales' });
  });
});

describe('parseArtifactState (§A.2)', () => {
  const comment = (id: string, over: Record<string, unknown> = {}) => ({ id, anchor: { cell: 'A1' }, body: 'Make it bigger', status: 'open', created: NOW, ...over });

  test('an unusable state is null, so the store seeds a provisional one', () => {
    for (const raw of [null, [], { version: 2, type: 'data', created: NOW }, { version: 1, type: 'data' }, { version: 1, type: 'BAD', created: NOW }]) {
      assert.equal(parseArtifactState(raw), null, JSON.stringify(raw));
    }
  });

  test('a usable state keeps its known fields and drops each bad optional one alone', () => {
    const state = parseArtifactState({
      version: 1,
      type: 'data',
      created: NOW,
      brief: 'Sales by month',
      sessionId: '',
      projectDirectory: '/work/app',
      provisional: true,
      systemDecision: 'maybe',
      systemChoiceSeen: 'acme',
      folderRequestSeen: 'not-a-hash',
      comments: [comment('c_aaaa1'), comment('c_aaaa1'), comment('c_aaaa2', { status: 'gone' }), comment('c_aaaa3', { sentAt: NOW, sentVersion: 2 }), comment('c_1')],
    });
    assert.deepEqual(state, {
      version: 1,
      type: 'data',
      created: NOW,
      brief: 'Sales by month',
      sessionId: null,
      projectDirectory: '/work/app',
      provisional: true,
      systemChoiceSeen: 'acme',
      comments: [
        { id: 'c_aaaa1', anchor: { cell: 'A1' }, body: 'Make it bigger', status: 'open', created: NOW, sentAt: null, sentVersion: null },
        { id: 'c_aaaa3', anchor: { cell: 'A1' }, body: 'Make it bigger', status: 'open', created: NOW, sentAt: NOW, sentVersion: 2 },
      ],
    });
  });

  test('comments past the cap are not read', () => {
    const comments = Array.from({ length: COMMENTS_MAX + 5 }, (_, n) => comment(`c_n${String(n).padStart(4, '0')}`));
    assert.equal(parseArtifactState({ version: 1, type: 'data', created: NOW, comments })?.comments.length, COMMENTS_MAX);
  });
});
