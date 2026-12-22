// package.json is the extension manifest (docs/SPEC.md §5). Parse it with the host's own
// parser so a broken manifest fails here, not at folder install.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import {
  GUEST_BLOCK_ARG_NAME,
  GUEST_BLOCK_ARGS_MAX,
  GUEST_BLOCK_DESCRIPTION_MAX,
  GUEST_BLOCK_HEIGHT_MAX,
  GUEST_BLOCK_NAME,
  GUEST_BLOCKS_MAX,
  GUEST_STATUS_SECTION_HEIGHT_MAX,
  GUEST_STATUS_SECTION_HEIGHT_MIN,
  GUEST_STATUS_SECTION_TITLE_MAX,
  GUEST_TOOL_MATCH,
  GUEST_ACTION_LABEL_MAX,
  GUEST_ACTIONS_MAX,
  GUEST_TOOLS_MAX,
} from '@openchamber/sdk';
import { parseManifestJson } from '@openchamber/sdk/schemas';

// The SDK declares this limit (manifest.d.ts) but does not export it from its index.
const GUEST_MENTIONS_LABEL_MAX = 40;

const text = readFileSync(new URL('../package.json', import.meta.url), 'utf8');

test('the manifest parses with the SDK host parser', () => {
  const result = parseManifestJson(text);
  assert.equal(result.ok, true, JSON.stringify(result));
  if (!result.ok) return;
  const { contributes } = result.manifest;
  assert.equal(result.manifest.apiVersion, 1);
  // Marks ship after 2.7.0; an older host would ignore the key and refuse the call (native-extras N16).
  assert.equal(result.manifest.engines?.openchamber, '>=2.8.0');
  assert.equal(contributes.panel.entry, 'dist/panel/index.html');
  assert.equal(contributes.background?.entry, 'dist/background/index.html');
  assert.equal(contributes.service?.entry, 'dist/service/main.js');
  assert.deepEqual(contributes.commands?.map((command) => command.name), ['design', 'page', 'board', 'data', 'design-system']);
  assert.deepEqual(contributes.actions?.map((action) => [action.id, action.label]), [
    ['open-as-page', 'Open as page'],
    ['open-file-as-page', 'Open as page in Design Chamber'],
  ]);
  assert.deepEqual(contributes.capabilities, ['prompt', 'sessions']);
});

test('the manifest carries every SDK 2.7 key, so users approve once', () => {
  const result = parseManifestJson(text);
  if (!result.ok) return assert.fail(JSON.stringify(result));
  const { contributes } = result.manifest;
  assert.deepEqual(contributes.statusSection, {
    entry: 'dist/status/index.html',
    title: 'Designs',
    height: 120,
    defaultExpanded: true,
    requiresProject: false,
  });
  assert.deepEqual(contributes.sessionEvents, { events: ['turn-started', 'turn-finished', 'turn-failed'] });
  // The refresh chat (phase-5-data-plan.md §5.3): start, send, status and stop. `content` would read the agent's answers and
  // `answers` would answer its permissions; neither is ever asked for.
  assert.deepEqual(contributes.sessionControl, {});
  assert.equal(contributes.instructions, true);
  assert.equal(contributes.skills, 'dist/skills');
  assert.equal(contributes.opencodePlugin, 'dist/plugin');
  assert.deepEqual(contributes.mentions, { label: 'Designs' });
  assert.deepEqual(contributes.tools?.map((tool) => tool.match), ['design_check', 'design_look', 'design_list', 'design_read']);
  assert.deepEqual(contributes.blocks?.map((block) => block.name), ['DesignCard', 'DirectionPick', 'SystemAsk', 'DataCard']);
  assert.deepEqual(contributes.blocks?.map((block) => block.entry), ['dist/blocks/index.html', 'dist/blocks/index.html', 'dist/blocks/index.html', 'dist/blocks/index.html']);
  // The fourth and last block slot (Phase 4 PR 7, T0-7): a data part, shown in the shared block frame.
  assert.equal(contributes.blocks?.length, GUEST_BLOCKS_MAX);
  const dataCard = contributes.blocks?.find((block) => block.name === 'DataCard');
  assert.deepEqual(dataCard?.args, ['slug', 'part']);
  assert.equal(dataCard?.answers, undefined);
  assert.ok((dataCard?.description.length ?? 0) > 0 && (dataCard?.description.length ?? 0) <= GUEST_BLOCK_DESCRIPTION_MAX);
  assert.equal(contributes.blocks?.find((block) => block.name === 'DirectionPick')?.answers, true);
  assert.equal(contributes.blocks?.find((block) => block.name === 'DesignCard')?.answers, undefined);
});

test('the new keys stay inside the SDK limits', () => {
  const result = parseManifestJson(text);
  if (!result.ok) return assert.fail(JSON.stringify(result));
  const { statusSection, mentions, tools, blocks } = result.manifest.contributes;
  assert.ok(statusSection && typeof statusSection === 'object');
  assert.ok((statusSection.title?.length ?? 0) >= 1 && (statusSection.title?.length ?? 0) <= GUEST_STATUS_SECTION_TITLE_MAX);
  assert.ok((statusSection.height ?? 0) >= GUEST_STATUS_SECTION_HEIGHT_MIN && (statusSection.height ?? 0) <= GUEST_STATUS_SECTION_HEIGHT_MAX);
  assert.ok((mentions?.label.length ?? 0) >= 1 && (mentions?.label.length ?? 0) <= GUEST_MENTIONS_LABEL_MAX);
  assert.ok((tools?.length ?? 0) <= GUEST_TOOLS_MAX);
  for (const tool of tools ?? []) assert.match(tool.match, GUEST_TOOL_MATCH);
  assert.ok((blocks?.length ?? 0) >= 1 && (blocks?.length ?? 0) <= GUEST_BLOCKS_MAX);
  for (const block of blocks ?? []) {
    assert.match(block.name, GUEST_BLOCK_NAME);
    assert.ok(block.description.length <= GUEST_BLOCK_DESCRIPTION_MAX, `${block.name} description is ${block.description.length} characters`);
    assert.ok((block.args?.length ?? 0) <= GUEST_BLOCK_ARGS_MAX);
    for (const arg of block.args ?? []) assert.match(arg, GUEST_BLOCK_ARG_NAME);
    assert.ok((block.height ?? 0) <= GUEST_BLOCK_HEIGHT_MAX);
  }
});

test('the SystemAsk block is scoped to /design-system chats (Phase 2.5 §8.12)', () => {
  const result = parseManifestJson(text);
  if (!result.ok) return assert.fail(JSON.stringify(result));
  const block = result.manifest.contributes.blocks?.find((entry) => entry.name === 'SystemAsk');
  if (!block) return assert.fail('SystemAsk is not declared');
  // The exact wording keeps other agents from using it for ordinary diffs; its length is part of the contract.
  assert.equal(block.description, 'Only in a /design-system chat: interview rounds and the diff to approve. kind: interview-1|interview-2|diff; see skill');
  assert.equal(block.description.length, 118);
  assert.deepEqual(block.args, ['kind', 'ticket', 'systemId', 'proposalId', 'calls']);
  assert.equal(block.entry, 'dist/blocks/index.html');
  assert.equal(block.height, 480);
  assert.equal(block.answers, true);
  const command = result.manifest.contributes.commands?.find((entry) => entry.name === 'design-system');
  assert.equal(command?.description, 'Build a design system: interview, then extract and document');
});

test('command and action text is short and plain (≤ 80 characters, no em dashes)', () => {
  const result = parseManifestJson(text);
  if (!result.ok) return assert.fail(JSON.stringify(result));
  const { contributes } = result.manifest;
  const strings = [...(contributes.commands ?? []).map((command) => command.description ?? ''), ...(contributes.actions ?? []).map((action) => action.label)];
  for (const value of strings) {
    assert.ok(value.length <= 80, `too long: ${value}`);
    assert.doesNotMatch(value, /—/, `em dash in: ${value}`);
  }
});

test('no string the user or an agent reads in the manifest has an em dash', () => {
  // The tool title uses a middle dot on purpose: the owner's copy rule bans the em dash everywhere.
  const result = parseManifestJson(text);
  if (!result.ok) return assert.fail(JSON.stringify(result));
  const { statusSection, mentions, tools, blocks } = result.manifest.contributes;
  const strings: string[] = [
    ...(typeof statusSection === 'object' && statusSection.title ? [statusSection.title] : []),
    ...(mentions ? [mentions.label] : []),
    ...(tools ?? []).flatMap((tool) => [tool.name ?? '', tool.title ?? '']),
    ...(blocks ?? []).map((block) => block.description),
  ];
  assert.ok(strings.length > 0);
  for (const value of strings) assert.doesNotMatch(value, /[—–]/, `dash in: ${value}`);
});

test('the native extras keys (documentation/specs/native-extras.md §2.1, §3.2, §4.1)', () => {
  const result = parseManifestJson(text);
  if (!result.ok) return assert.fail(JSON.stringify(result));
  const { contributes } = result.manifest;
  // Phone: the panel is a tab of the phone's workspace drawer (so every Open works there), the page is in More.
  assert.equal(contributes.panel.mobile, true);
  assert.deepEqual(contributes.page, { entry: 'dist/panel/index.html', title: 'Design Chamber', mobile: true });
  // Files rows: a background action, so it runs on the phone without the panel.
  const fileAction = contributes.actions?.find((action) => action.id === 'open-file-as-page');
  assert.deepEqual(fileAction, { id: 'open-file-as-page', label: 'Open as page in Design Chamber', icon: 'palette', where: 'file', mode: 'background' });
  assert.ok((fileAction?.label.length ?? 0) <= GUEST_ACTION_LABEL_MAX);
  assert.ok((contributes.actions?.length ?? 0) <= GUEST_ACTIONS_MAX);
  // The message action is unchanged.
  const messageAction = contributes.actions?.find((action) => action.id === 'open-as-page');
  assert.deepEqual(messageAction, { id: 'open-as-page', label: 'Open as page', icon: 'palette', where: 'message', roles: ['assistant'], mode: 'background' });
  // Sidebar marks need a service that stays up.
  assert.equal(contributes.marks, true);
  assert.equal(contributes.service?.keepRunning, true);
  assert.equal(contributes.service?.runtime, 'host');
});

test('the manifest never claims the browser role (it would fight Design Canvas)', () => {
  assert.doesNotMatch(text, /"provides"/);
});
