// Something else (documentation/specs/phase-4-library-and-canvas-technical.md AD-L4): `POST /chip` with
// `anyType: true` and no kind makes NO folder and answers a chip whose text lists the shipped types one line each,
// names the designs folder and the contract file, and asks the agent to pick a type and say which in one line.
// The chip is never a design's (`design:<slug>`), so no reconciliation or session event can link it to anything.
// Against the real service process on a scratch root.

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { buildAnyTypeChip, buildAnyTypeChipText } from '../../../src/shared/agent/chip.ts';
import type { ChipResponse } from '../../../src/shared/api.ts';
import { ARTIFACT_TYPES } from '../../../src/shared/artifact-types.ts';
import { BRIEF_MAX, CHIP_TEXT_HARD_MAX } from '../../../src/shared/limits.ts';
import { assertHostAcceptsChip } from '../../helpers/host-accepts-chip.ts';
import { useServiceProcess } from '../../helpers/service-process.ts';
import { beforeBoardTypes } from './fake-types.ts';

const start = async (t: TestContext) => {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'dc-any-type-')));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  const root = path.join(dir, 'designs');
  await mkdir(root, { recursive: true });
  const settings = path.join(dir, 'settings.json');
  await writeFile(settings, JSON.stringify({ version: 1, root, downloadsDir: path.join(dir, 'downloads') }));
  return { root, service: await useServiceProcess(t, { DC_SETTINGS_PATH: settings }) };
};

test('Something else answers a chip that asks the agent to pick a type, and makes no folder', async (t) => {
  const { root, service } = await start(t);
  const answer = await service.request('/chip', {
    method: 'POST',
    body: { anyType: true, brief: 'A board to plan our team offsite. Ideas, a rough schedule, who brings what.', projectDirectory: null, sessionId: 'ses_offsite01' },
  });
  const json = (await answer.json()) as ChipResponse;
  assert.equal(answer.status, 200, JSON.stringify(json));
  assert.equal(json.slug, '');
  const { chip } = json;
  assert.equal(chip.providerId, 'design-chamber');
  assert.ok(!chip.id.startsWith('design:') && !chip.id.startsWith('system') && !chip.id.startsWith('handoff:'), chip.id);
  assert.deepEqual(chip.data, { slug: '', kind: 'canvas' });
  // Issue #54: an https link OpenChamber 2.10 and newer take, never the designs folder's file: URL; no marker, no item yet.
  assert.match(chip.url, /^https:\/\/design-chamber\.invalid\/any\/[0-9a-f]{12}$/, chip.url);
  assert.equal(chip.url, `https://design-chamber.invalid/any/${chip.id.slice('any:'.length)}`, 'the link names the chip, nothing else');
  assertHostAcceptsChip(chip, 'Something else');
  assert.match(chip.title, /team offsite/i);
  const text = chip.text;
  assert.match(text, /^\[Design Chamber\] Something new/);
  assert.ok(text.includes('A board to plan our team offsite.'), text);
  // One line per shipped type: every type ships in this build (Data since Phase 4 PR 4).
  assert.match(text, /^- Page: /m);
  assert.match(text, /^- Canvas: /m);
  assert.match(text, /^- Design system: /m);
  assert.match(text, /^- Whiteboard: /m);
  assert.match(text, /^- Data page: /m);
  assert.match(text, /For any other type, write artifact\.json first\./);
  assert.match(text, /say which in one line/i);
  assert.ok(text.includes(root), 'names the designs folder');
  assert.ok(text.includes(path.join(root, 'AGENTS.md')), 'points at the guide');
  assert.match(text, /design\.json first/);
  assert.ok(text.includes('"sessionId": "ses_offsite01"'), 'the chat id the contract carries');
  assert.ok(!text.includes('—'), 'no em dash');
  assert.deepEqual(await readdir(root).then((names) => names.filter((name) => !name.startsWith('.') && name !== 'AGENTS.md')), []);

  // The agent follows the chip: a folder with design.json carrying the chat id is adopted and linked to that chat.
  await mkdir(path.join(root, 'team-offsite'));
  await writeFile(path.join(root, 'team-offsite', 'design.json'), JSON.stringify({ version: 1, kind: 'canvas', title: 'Team offsite', sessionId: 'ses_offsite01' }));
  const detail = await service.request('/designs/team-offsite');
  assert.equal(detail.status, 200);
  const { design } = (await detail.json()) as { design: { sessionId: string | null } };
  assert.equal(design.sessionId, 'ses_offsite01');
});

test('Something else needs a brief and refuses a kind beside it', async (t) => {
  const { root, service } = await start(t);
  const empty = await service.request('/chip', { method: 'POST', body: { anyType: true, brief: '   ', projectDirectory: null } });
  assert.equal(empty.status, 400);
  assert.deepEqual(await empty.json(), { error: 'bad-request', message: 'Say what you want made, so the agent can pick the type.' });
  const both = await service.request('/chip', { method: 'POST', body: { anyType: true, kind: 'canvas', brief: 'x' } });
  assert.equal(both.status, 400);
  const notBool = await service.request('/chip', { method: 'POST', body: { anyType: 'yes', brief: 'x' } });
  assert.equal(notBool.status, 400);
  assert.deepEqual(await readdir(root).then((names) => names.filter((name) => !name.startsWith('.') && name !== 'AGENTS.md')), []);
});

test('a build that ships only the design types names no artifact.json; with a new type, its line and artifact.json, under the host cap', () => {
  // A build from before Phase 4 PR 3: neither the whiteboard nor data shipped.
  const before = beforeBoardTypes();
  const designsOnly = buildAnyTypeChipText({ brief: 'x', designsRoot: '/d', sessionId: null, checkCommand: null, types: before });
  assert.doesNotMatch(designsOnly, /^- Whiteboard: /m);
  assert.doesNotMatch(designsOnly, /artifact\.json/);
  assert.match(designsOnly, /Leave "sessionId" out of design\.json\. /);
  const types = ARTIFACT_TYPES;
  const text = buildAnyTypeChipText({ brief: 'x'.repeat(BRIEF_MAX + 50), designsRoot: `C:\\${'d'.repeat(400)}`, sessionId: 'ses_"quoted"\nline', checkCommand: null, types });
  assert.match(text, /^- Whiteboard: /m);
  assert.match(text, /^- Data page: /m);
  assert.match(text, /For any other type, write artifact\.json first\./);
  assert.match(text, /design\.json or artifact\.json: "sessionId": "ses_\\"quoted\\"\\nline"/);
  assert.ok(text.length <= CHIP_TEXT_HARD_MAX, String(text.length));
  const chip = buildAnyTypeChip({ brief: 'x', designsRoot: `C:\\${'d'.repeat(4000)}`, sessionId: null, checkCommand: null, nonce: 'abc' });
  assert.equal(chip.url, 'https://design-chamber.invalid/any/abc', 'a long designs folder never reaches the link');
  assertHostAcceptsChip(chip, 'Something else with a long designs folder');
});

test('Something else from a new chat (no chat id yet) leaves the chat id out of the contract', async (t) => {
  const { service } = await start(t);
  const answer = await service.request('/chip', { method: 'POST', body: { anyType: true, brief: 'Quarterly numbers for the board', projectDirectory: null, sessionId: null } });
  assert.equal(answer.status, 200);
  const { chip } = (await answer.json()) as ChipResponse;
  assert.doesNotMatch(chip.text, /"sessionId": /);
  // Nothing links an `any:` chip, so the text promises no link; the agent names its folder instead.
  assert.match(chip.text, /Leave "sessionId" out of design\.json or artifact\.json\. Design Chamber can't link this chat to what you make, so tell the user the folder's name when you finish\./);
  assert.doesNotMatch(chip.text, /links the chat later/);
  assertHostAcceptsChip(chip, 'Something else from a new chat');
});
