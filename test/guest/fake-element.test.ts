// The guest fake answers op `element` (library and canvas AD-H5, WP-C5a) with the service's own planner
// (src/shared/element-edit.ts), so the Properties panel can be built against it in the harness: move,
// group, ungroup and delete, each one change with Undo, the service's labels, and the refusals the
// user can reach.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { elementTargetOf } from '../../src/guest/bridge/edit-probe.ts';
import { createFakeService, fakeHash } from '../../src/guest/fake-services.ts';
import { createServiceClient, ServiceError } from '../../src/guest/service-client.ts';
import type { EditRequest } from '../../src/shared/api.ts';
import { screenFileOf } from '../../src/shared/design-json.ts';
import {
  CANT_GROUP_HERE_MESSAGE,
  ELEMENT_BAD_EDIT_MESSAGE,
  ELEMENT_NO_CHANGE_MESSAGE,
  ELEMENT_NOT_EXACT_MESSAGE,
  ELEMENT_TOO_LARGE_MESSAGE,
  NOT_A_GROUP_MESSAGE,
  NOT_SIBLINGS_MESSAGE,
} from '../../src/shared/element-edit.ts';
import { SCRIPT_MADE_MESSAGE } from '../../src/shared/element-target.ts';
import type { ElementTarget } from '../../src/shared/types.ts';
import { fakeDocument, h, type FakeElement } from './fake-dom.ts';

const slug = 'coffee-subscription';
const ROW = '<!doctype html><html><body><div class="row"><a class="x">One</a> <a class="y">Two</a> <a class="z">Three</a></div><ul><li>i</li></ul></body></html>';

const targetOf = (element: FakeElement): ElementTarget => {
  const target = elementTargetOf(element);
  assert.ok(target);
  return target;
};

/** The frame's view of ROW: a row of three links and a list. */
const rowDom = () => {
  const one = h('a', { class: 'x' }, 'One');
  const two = h('a', { class: 'y' }, 'Two');
  const three = h('a', { class: 'z' }, 'Three');
  const row = h('div', { class: 'row' }, one, ' ', two, ' ', three);
  const item = h('li', {}, 'i');
  fakeDocument(h('body', {}, row, h('ul', {}, item)));
  return { one, two, three, row, item };
};

const rig = (html: string = ROW) => {
  const service = createFakeService();
  const entry = service.designs.get(slug);
  assert.ok(entry);
  const screen = entry.design.screens[0];
  assert.ok(screen);
  const rel = screenFileOf(screen.id);
  entry.files[rel] = html;
  const client = createServiceClient({ serviceRequest: (request) => service.handle(request) });
  const text = (): string => entry.files[rel] ?? '';
  const element = (ask: { action: string; targets: ElementTarget[]; neighbour?: ElementTarget }, base = fakeHash(text())) =>
    client.call('POST /designs/:slug/edits', { params: { slug }, body: { op: 'element', screen: screen.id, base, ...ask } as EditRequest });
  const undo = (id: string) => client.call('POST /designs/:slug/edits/:id/undo', { params: { slug, id }, body: {} });
  return { text, element, undo, where: screen.title, entry };
};

const rejectsWith = (message: string) => (error: unknown): boolean => error instanceof ServiceError && error.message === message;

test('element in the fake: a move writes the sibling in its new place, with the service label; Undo puts it back', async () => {
  const { text, element, undo, where } = rig();
  const { one, three } = rowDom();
  const moved = await element({ action: 'after', targets: [targetOf(one)], neighbour: targetOf(three) });
  assert.equal(moved.edit.label, `Element moved in ${where}`);
  assert.match(text(), /<a class="y">Two<\/a> <a class="z">Three<\/a><a class="x">One<\/a><\/div>/);
  await undo(moved.edit.id);
  assert.equal(text(), ROW);
});

test('element in the fake: group wraps side-by-side siblings, ungroup unwraps it, delete removes one', async () => {
  const { text, element } = rig();
  const { one, two } = rowDom();
  const grouped = await element({ action: 'group', targets: [targetOf(one), targetOf(two)] });
  assert.equal(grouped.edit.label.startsWith('Elements grouped in '), true);
  assert.match(text(), /<div class="row"><div data-dc-group=""><a class="x">One<\/a> <a class="y">Two<\/a><\/div> <a class="z">Three<\/a>/);

  const group = h('div', { 'data-dc-group': '' }, h('a', { class: 'x' }, 'One'), ' ', h('a', { class: 'y' }, 'Two'));
  const zed = h('a', { class: 'z' }, 'Three');
  fakeDocument(h('body', {}, h('div', { class: 'row' }, group, ' ', zed), h('ul', {}, h('li', {}, 'i'))));
  const ungrouped = await element({ action: 'ungroup', targets: [targetOf(group)] });
  assert.equal(ungrouped.edit.label.startsWith('Group removed in '), true);
  assert.equal(text(), ROW);

  const { two: again } = rowDom();
  const deleted = await element({ action: 'delete', targets: [targetOf(again)] });
  assert.equal(deleted.edit.label.startsWith('Element deleted in '), true);
  assert.equal(text(), ROW.replace(' <a class="y">Two</a>', ''));
});

test('element in the fake: the service refusals, each with nothing written', async () => {
  const { text, element } = rig();
  const { one, two, three, row, item } = rowDom();
  const cases: [Promise<unknown>, string][] = [
    [element({ action: 'group', targets: [targetOf(one), targetOf(three)] }), NOT_SIBLINGS_MESSAGE],
    [element({ action: 'after', targets: [targetOf(one)], neighbour: targetOf(item) }), NOT_SIBLINGS_MESSAGE],
    [element({ action: 'group', targets: [targetOf(item)] }), CANT_GROUP_HERE_MESSAGE],
    [element({ action: 'ungroup', targets: [targetOf(row)] }), NOT_A_GROUP_MESSAGE],
    [element({ action: 'before', targets: [targetOf(two)], neighbour: targetOf(three) }), ELEMENT_NO_CHANGE_MESSAGE],
    [element({ action: 'delete', targets: [{ ...targetOf(two), textHead: 'Changed by a script' }] }), SCRIPT_MADE_MESSAGE],
    [element({ action: 'delete', targets: [targetOf(one), targetOf(two)] }), ELEMENT_BAD_EDIT_MESSAGE],
    [element({ action: 'after', targets: [targetOf(one)] }), ELEMENT_BAD_EDIT_MESSAGE],
    [element({ action: 'delete', targets: [targetOf(one)], neighbour: targetOf(two) }), ELEMENT_BAD_EDIT_MESSAGE],
    [element({ action: 'delete', targets: [targetOf(one)] }, fakeHash('an older file')), 'This file changed while you were editing. Nothing was saved.'],
  ];
  for (const [call, message] of cases) await assert.rejects(call, rejectsWith(message), message);
  assert.equal(text(), ROW);
});

test('element in the fake: a change the re-scan does not read back as planned is refused as the service does', async () => {
  const trap = '<html><body><div class="row">a < <b class="m">B</b>!-- <p class="z">Z</p> --></div></body></html>';
  const { text, element } = rig(trap);
  const b = h('b', { class: 'm' }, 'B');
  fakeDocument(h('body', {}, h('div', { class: 'row' }, 'a < ', b, '!-- ', h('p', { class: 'z' }, 'Z'), ' -->')));
  await assert.rejects(element({ action: 'delete', targets: [targetOf(b)] }), rejectsWith(ELEMENT_NOT_EXACT_MESSAGE));
  assert.equal(text(), trap);
});

test('element in the fake: a part longer than Undo can keep is refused as too large', async () => {
  const words = 'w'.repeat(40_001);
  const html = `<html><body><p class="big">${words}</p><p class="s">s</p></body></html>`;
  const { text, element } = rig(html);
  const big = h('p', { class: 'big' }, words);
  fakeDocument(h('body', {}, big, h('p', { class: 's' }, 's')));
  await assert.rejects(element({ action: 'delete', targets: [targetOf(big)] }), rejectsWith(ELEMENT_TOO_LARGE_MESSAGE));
  assert.equal(text(), html);
});
