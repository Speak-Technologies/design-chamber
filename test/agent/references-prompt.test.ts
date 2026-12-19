// The references block on the next message and in a mention (documentation/specs/phase-3-technical.md
// AD-15, §17 chat and mention rows, B17-3): after the hand-edit block, `references.upTo` on every
// purpose but continue, dropped before any comment when the message is tight, and the list in `@`.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { REVISION_TEXT_MAX } from '../../src/shared/limits.ts';
import type { ChecksResponse } from '../../src/shared/api.ts';
import type { HandEdit } from '../../src/shared/types.ts';
import { buildRevisionPrompt } from '../../src/shared/agent/revision-prompt.ts';
import { resolveMention } from '../../src/service/mentions.ts';
import { appendChange, emptyRecord, serializeReferencesRecord } from '../../src/service/references/record.ts';
import { REFERENCES_BLOCK_HEADER } from '../../src/shared/agent/references-block.ts';
import { useTmpRoot, type TmpRoot } from '../helpers/tmp-root.ts';
import { comment, createChatContext, seedDesign, serveRoutes } from './helpers.ts';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

/** A reference file and its record, the ledger saying it was added with `note`. */
const seedReference = async (tmp: TmpRoot, slug: string, name: string, note: string): Promise<void> => {
  await tmp.write(`${slug}/references/${name}`, PNG);
  const record = appendChange({ ...emptyRecord(), files: { [name]: { note, source: null, added: '2026-12-01T10:00:00.000Z' } } }, 'added', name, note);
  await tmp.write(`${slug}/.chamber/references.json`, serializeReferencesRecord(record));
};

const hand = (seq: number): HandEdit => ({ seq, at: '2026-11-11T10:00:00.000Z', editId: `e_${String(seq).padStart(8, '0')}`, kind: 'reorder', moved: 'Checkout', above: 'Pricing' });

describe('the references block on the next message', () => {
  test('revision: hand edits, then references, then the message; references carries upTo', async (t) => {
    const tmp = await useTmpRoot(t);
    await seedDesign(tmp, 'd', { comments: [comment('c_aaaa1')] });
    await tmp.write('d/.chamber/edits.json', { v: 1, seq: 1, ledger: [hand(1)], dropped: 0, undo: [] });
    await seedReference(tmp, 'd', 'logo.png', 'the mark');
    const { call } = await serveRoutes(t, createChatContext(tmp));
    const reply = await call('/designs/d/prompt', { body: { purpose: 'revision' } });
    assert.equal(reply.status, 200, JSON.stringify(reply.json));
    const text = reply.json.text as string;
    const handAt = text.indexOf('Hand edits since my last message.');
    const refsAt = text.indexOf(REFERENCES_BLOCK_HEADER);
    const messageAt = text.indexOf('[Design Chamber] Revise');
    assert.ok(handAt === 0 && refsAt > handAt && messageAt > refsAt, text.slice(0, 600));
    assert.ok(text.includes('- Added references/logo.png, note: "the mark"'));
    assert.ok(!text.includes(tmp.root + '/d/references'), 'no absolute path in the block');
    assert.deepEqual(reply.json.references, { upTo: 1 });
    assert.deepEqual(reply.json.handEdits, { upTo: 1, count: 1 });
  });

  test('ask, checks and offline carry it; continue never does', async (t) => {
    const tmp = await useTmpRoot(t);
    await seedDesign(tmp, 'd', { comments: [comment('c_aaaa1')] });
    await seedReference(tmp, 'd', 'logo.png', '');
    const { call } = await serveRoutes(t, createChatContext(tmp));
    const ask = await call('/designs/d/prompt', { body: { purpose: 'ask', text: 'Warmer' } });
    assert.ok((ask.json.text as string).startsWith(REFERENCES_BLOCK_HEADER));
    assert.deepEqual(ask.json.references, { upTo: 1 });
    const checks = await call('/designs/d/prompt', { body: { purpose: 'checks' } });
    assert.equal(checks.status, 200, JSON.stringify(checks.json));
    assert.deepEqual(checks.json.references, { upTo: 1 });
    const cont = await call('/designs/d/prompt', { body: { purpose: 'continue' } });
    assert.equal(cont.json.references, null);
    assert.ok(!(cont.json.text as string).includes(REFERENCES_BLOCK_HEADER));
  });

  test('a file the agent dropped into references/ is found and told', async (t) => {
    const tmp = await useTmpRoot(t);
    await seedDesign(tmp, 'd');
    await tmp.write('d/references/agent.md', '# notes');
    const { call } = await serveRoutes(t, createChatContext(tmp));
    const reply = await call('/designs/d/prompt', { body: { purpose: 'ask', text: 'Go' } });
    assert.ok((reply.json.text as string).includes('- Added references/agent.md'));
    assert.deepEqual(reply.json.references, { upTo: 1 });
  });

  test('no references: no block, references null', async (t) => {
    const tmp = await useTmpRoot(t);
    await seedDesign(tmp, 'd');
    const { call } = await serveRoutes(t, createChatContext(tmp));
    const reply = await call('/designs/d/prompt', { body: { purpose: 'ask', text: 'Go' } });
    assert.equal(reply.json.references, null);
    assert.ok(!(reply.json.text as string).includes('references/'));
  });

  test('a tight revision drops the references block before any comment is left out; the ledger stays', async (t) => {
    const tmp = await useTmpRoot(t);
    // A same-length slug to measure on, so the folder path in the message is as long.
    await seedDesign(tmp, 'e');
    const ctx = createChatContext(tmp);
    const design = (await ctx.store.get('e')).design;
    // Nine comments (bodies under COMMENT_BODY_MAX) sized so the message alone lands about 100 characters under the cap: no references block fits beside it.
    const commentsOf = (length: number) => Array.from({ length: 9 }, (_, i) => comment(`c_tight${i}`, { body: `${i}: ${'w'.repeat(length)}` }));
    // The length in the shortest form that still sends every comment (below level 3): what the route falls back to before a block goes.
    const lengthOf = (body: number): number => {
      const input = { title: design.title, kind: design.kind, folder: tmp.at('d'), screens: design.screens, viewports: design.viewports, comments: commentsOf(body) };
      let shortest = buildRevisionPrompt({ ...input, maxChars: Number.MAX_SAFE_INTEGER });
      for (;;) {
        const next = buildRevisionPrompt({ ...input, maxChars: shortest.text.length - 1 });
        if (next.level === 3) return shortest.text.length;
        shortest = next;
      }
    };
    const perChar = (lengthOf(1100) - lengthOf(1000)) / 100;
    const body = 1000 + Math.floor((REVISION_TEXT_MAX - 100 - lengthOf(1000)) / perChar);
    const many = commentsOf(body);
    assert.ok(REVISION_TEXT_MAX - lengthOf(body) < 200 && lengthOf(body) <= REVISION_TEXT_MAX, String(lengthOf(body)));
    await seedDesign(tmp, 'd', { comments: many });
    await seedReference(tmp, 'd', 'logo.png', 'the mark');

    const { call } = await serveRoutes(t, ctx);
    const tight = await call('/designs/d/prompt', { body: { purpose: 'revision' } });
    assert.equal(tight.status, 200, JSON.stringify(tight.json));
    assert.deepEqual(tight.json.omitted, [], 'every comment went');
    assert.deepEqual(tight.json.commentIds, many.map((c) => c.id));
    assert.equal(tight.json.references, null, 'the block was dropped, so nothing is marked told');
    assert.ok(!(tight.json.text as string).includes('references/logo.png'));

    // With room again the same change is still there to tell.
    const ask = await call('/designs/d/prompt', { body: { purpose: 'ask', text: 'Go' } });
    assert.ok((ask.json.text as string).includes('- Added references/logo.png, note: "the mark"'));
  });
});

describe('the reference list in an @ mention', () => {
  test('lists each reference path and note', async (t) => {
    const tmp = await useTmpRoot(t);
    await seedDesign(tmp, 'd');
    await seedReference(tmp, 'd', 'logo.png', 'the teal mark');
    const ctx = createChatContext(tmp);
    const { text } = await resolveMention(ctx, 'd', { checks: { get: async () => ({ counts: null }) as unknown as ChecksResponse } });
    assert.ok(text.includes('- references/logo.png, note: "the teal mark"'), text);
    assert.ok(text.includes('Read them before your next change.'));
  });
});
