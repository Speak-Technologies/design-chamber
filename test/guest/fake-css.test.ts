// The guest fake answers shared rule edits (op `style` with a rule `where`) and the Code panel's Save (op `css`)
// with the service's own rule planner (src/shared/css-edit.ts; library and canvas AD-H2, AD-H4, WP-C5b), and
// serves a design stylesheet from `GET /designs/:slug/source?file=`, so the Layers and Code panels can be built
// against it in the harness: one change with Undo, the service's labels, and the refusals the user can reach.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { elementTargetOf } from '../../src/guest/bridge/edit-probe.ts';
import { createFakeService, fakeHash } from '../../src/guest/fake-services.ts';
import { createServiceClient, ServiceError } from '../../src/guest/service-client.ts';
import type { EditRequest } from '../../src/shared/api.ts';
import { RULE_NESTED_MESSAGE, RULE_NOT_FOUND_MESSAGE, STYLESHEET_NOT_ALLOWED_MESSAGE, TOKENS_FILE_MESSAGE } from '../../src/shared/css-edit.ts';
import { screenFileOf } from '../../src/shared/design-json.ts';
import { SYSTEM_FILE_MESSAGE } from '../../src/shared/style-edit.ts';
import type { ElementTarget } from '../../src/shared/types.ts';
import { fakeDocument, h } from './fake-dom.ts';

const slug = 'coffee-subscription';
const HTML = '<!doctype html><html><head><style>\n  .lead { color: red; }\n</style></head><body><p class="lead" style="margin: 0">Hi</p></body></html>';
const SITE = '.lead {\n  font-size: 16px;\n}\n';
const STALE = 'This file changed while you were editing. Nothing was saved.';

const lead = (): ElementTarget => {
  const p = h('p', { class: 'lead', style: 'margin: 0' }, 'Hi');
  fakeDocument(h('body', {}, p));
  const target = elementTargetOf(p);
  assert.ok(target);
  return target;
};

const rig = () => {
  const service = createFakeService();
  const entry = service.designs.get(slug);
  assert.ok(entry);
  const screen = entry.design.screens[0];
  assert.ok(screen);
  const rel = screenFileOf(screen.id);
  entry.files[rel] = HTML;
  entry.files['css/site.css'] = SITE;
  entry.files['css/nested.css'] = '.lead { color: red; &:hover { color: blue } }';
  entry.files['system/base.css'] = 'p { color: navy }';
  entry.files['tokens.css'] = ':root { --a: 1px }';
  const client = createServiceClient({ serviceRequest: (request) => service.handle(request) });
  const file = (name: string): string => entry.files[name] ?? '';
  const edit = (body: Record<string, unknown>) =>
    client.call('POST /designs/:slug/edits', { params: { slug }, body: { screen: screen.id, base: fakeHash(file(rel)), target: lead(), ...body } as EditRequest });
  const rule = (name: string, selector: string, set: { prop: string; value: string }[], base = fakeHash(file(name))) =>
    edit({ op: 'style', where: { file: name, base, selector, index: 0 }, set, remove: [] });
  const undo = (id: string) => client.call('POST /designs/:slug/edits/:id/undo', { params: { slug, id }, body: {} });
  const source = (query: Record<string, string>) => client.call('GET /designs/:slug/source', { params: { slug }, query });
  return { rel, file, edit, rule, undo, source, where: screen.title };
};

const rejectsWith = (message: string) => (error: unknown): boolean => error instanceof ServiceError && error.message === message;

test('fake rule edit: a design stylesheet changes, the ledger names the rule, Undo puts it back', async () => {
  const { file, rule, undo } = rig();
  const answer = await rule('css/site.css', '.lead', [{ prop: 'font-size', value: '18px' }]);
  assert.equal(answer.edit.label, 'Style rule updated in css/site.css');
  assert.equal(file('css/site.css'), '.lead {\n  font-size: 18px;\n}\n');
  await undo(answer.edit.id);
  assert.equal(file('css/site.css'), SITE);
});

test('fake rule edit: the artboard\'s own <style>', async () => {
  const { rel, file, rule } = rig();
  await rule(rel, '.lead', [{ prop: 'color', value: 'blue' }], fakeHash(HTML));
  assert.equal(file(rel), HTML.replace('color: red;', 'color: blue;'));
});

test('fake rule edit: the service\'s refusals', async () => {
  const { file, rule } = rig();
  await assert.rejects(rule('system/base.css', 'p', [{ prop: 'color', value: 'red' }]), rejectsWith(SYSTEM_FILE_MESSAGE));
  await assert.rejects(rule('tokens.css', ':root', [{ prop: 'color', value: 'red' }]), rejectsWith(TOKENS_FILE_MESSAGE));
  await assert.rejects(rule('../x.css', 'p', [{ prop: 'color', value: 'red' }]), rejectsWith(STYLESHEET_NOT_ALLOWED_MESSAGE));
  await assert.rejects(rule('css/site.css', '.lead', [{ prop: 'color', value: 'red' }], 'a'.repeat(64)), rejectsWith(STALE));
  await assert.rejects(rule('css/site.css', '.gone', [{ prop: 'color', value: 'red' }]), rejectsWith(RULE_NOT_FOUND_MESSAGE));
  await assert.rejects(rule('css/nested.css', '.lead', [{ prop: 'color', value: 'blue' }]), rejectsWith(RULE_NESTED_MESSAGE));
  await assert.rejects(rule('css/site.css', '.lead', [{ prop: 'color', value: 'red } body { x: y' }]), (error: unknown) => error instanceof ServiceError && error.message.startsWith('The value for color'));
  assert.equal(file('css/site.css'), SITE);
});

test('fake op css: own style and a rule, typed text refused by line', async () => {
  const { rel, file, edit } = rig();
  await edit({ op: 'css', where: 'own', text: 'margin: 4px;\npadding: 2px' });
  assert.equal(file(rel), HTML.replace('style="margin: 0"', 'style="margin: 4px; padding: 2px"'));
  await edit({ op: 'css', where: { file: 'css/site.css', base: fakeHash(SITE), selector: '.lead', index: 0 }, text: 'font-size: 20px;\ngap: 1px;' });
  assert.equal(file('css/site.css'), '.lead {\n  font-size: 20px;\n  gap: 1px;\n}\n');
  await assert.rejects(edit({ op: 'css', where: 'own', text: 'color: red;\ncolor: red }' }), rejectsWith('Line 2: a value can\'t contain "}".'));
});

test('fake source?file=: a design stylesheet, never system/, tokens.css or a path out', async () => {
  const { source } = rig();
  const read = await source({ file: 'css/site.css' });
  assert.equal(read.text, SITE);
  assert.equal(read.sha256, fakeHash(SITE));
  for (const file of ['system/base.css', 'tokens.css', '../x.css', 'design.json']) {
    await assert.rejects(source({ file }), (error: unknown) => error instanceof ServiceError && error.code === 'bad-request', file);
  }
  await assert.rejects(source({ file: 'css/gone.css' }), (error: unknown) => error instanceof ServiceError && error.code === 'not-found');
});
