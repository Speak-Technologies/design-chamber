// QA round 2 of WP-D7 (AD-D18): attacks on `POST /open-request` now that it takes every known item, and on the frame's
// click routing (a link around or on a part wins; anything else on a part asks to open it).

import assert from 'node:assert/strict';
import { mkdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test } from 'node:test';

import { composeService } from '../../../src/service/compose.ts';
import { createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { routeClick } from '../../../src/guest/bridge/parts.ts';
import { retryHeld } from '../../helpers/retry-held.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { definitionWith } from '../data/data-fixtures.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };

const dataPage = async (dir: string, schema = 'design-chamber/artifact@1', type = 'data'): Promise<void> => {
  await mkdir(path.join(dir, 'sources'), { recursive: true });
  await writeFile(path.join(dir, 'artifact.json'), JSON.stringify({ schema, type, title: 'X' }));
  await writeFile(path.join(dir, 'data.json'), JSON.stringify(definitionWith()));
};

test('qa r2: POST /open-request refuses every item this build can’t open, and leaves nothing', async (t) => {
  const tmp = await useTmpRoot(t);
  const root = tmp.at('designs');
  await dataPage(path.join(root, 'sales'));
  await dataPage(path.join(root, 'newer-data'), 'design-chamber/artifact@9');
  await dataPage(path.join(root, 'hologram'), 'design-chamber/artifact@1', 'hologram');
  await dataPage(path.join(root, 'board'), 'design-chamber/artifact@1', 'whiteboard');
  await dataPage(path.join(tmp.at('outside'), 'secret'));
  await symlink(path.join(tmp.at('outside'), 'secret'), path.join(root, 'linked'), 'dir');
  await dataPage(path.join(root, 'going'));
  await dataPage(path.join(root, 'moving'));
  const settingsPath = tmp.at('settings.json');
  await writeFile(settingsPath, `${JSON.stringify({ version: 1, root })}\n`, 'utf8');
  const token = 'qa-r2-token';
  const service = await composeService({ token, log: quiet, packageRoot: REPO_ROOT, version: '0.0.0-test', env: { DC_SETTINGS_PATH: settingsPath }, homeDir: tmp.at('home') });
  t.after(() => service.dispose());
  const server = createServiceServer(service.router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const post = async (body: unknown): Promise<number> =>
    (await fetch(`http://127.0.0.1:${port}/open-request`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) })).status;
  const taken = async (): Promise<unknown> =>
    ((await (await fetch(`http://127.0.0.1:${port}/open-request`, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } })).json()) as { request: unknown }).request;

  // An artifact.json schema this build does not read is shown with a warning (artifact-types.ts), not refused.
  assert.equal(await post({ slug: 'newer-data' }), 200, 'another artifact.json schema reads with a warning');
  assert.equal((await taken() as { slug: string }).slug, 'newer-data');
  assert.equal(await post({ slug: 'hologram' }), 409, 'a type this build does not ship');
  assert.equal(await post({ slug: 'board' }), 200, 'a whiteboard opens from its card in a chat');
  assert.equal((await taken() as { slug: string }).slug, 'board');
  const linked = await post({ slug: 'linked' });
  assert.ok(linked === 404 || linked === 409 || linked === 400, `a folder link to outside the root: ${linked}`);
  for (const slug of ['sales\u0000', 'a'.repeat(10_000), '\\\\server\\share', 'C:sales', '%2e%2e', 'sales/', ' sales', 'SALES']) {
    assert.equal(await post({ slug }), 400, JSON.stringify(slug).slice(0, 40));
  }
  assert.equal(await post({ slug: 'sales', intent: 'delete' }), 400);
  // Pre-existing: unknown keys are ignored (bodyOf); only the page calls this route, with slug and intent.
  assert.equal(await post({ slug: 'sales', extra: 1 }), 200);
  assert.equal((await taken() as { slug: string }).slug, 'sales');
  assert.equal(await post(['sales']), 400);
  // Mid-delete: the folder is there without its artifact.json; after a rename, the old name is gone.
  await rm(path.join(root, 'going', 'artifact.json'));
  assert.equal(await post({ slug: 'going' }), 404);
  await retryHeld(() => rename(path.join(root, 'moving'), path.join(root, 'moved')));
  assert.equal(await post({ slug: 'moving' }), 404);
  assert.equal(await taken(), null, 'nothing refused was left for the rail');
  assert.equal(await post({ slug: 'moved' }), 200);
  assert.equal((await taken() as { slug: string }).slug, 'moved');
});

type Fake = { attrs: Record<string, string>; parent: Fake | null; tag: string };
const el = (tag: string, attrs: Record<string, string>, parent: Fake | null = null): Fake => ({ tag, attrs, parent });
const matches = (node: Fake, selector: string): boolean =>
  selector.split(',').some((one) => {
    const s = one.trim();
    const m = /^([a-z]*)(?:\[([a-z-]+)\])?$/.exec(s);
    if (!m) throw new Error(s);
    const [, tag, attr] = m;
    return (tag === '' || tag === node.tag) && (attr === undefined || Object.hasOwn(node.attrs, attr));
  });
type Wrapped = { closest(selector: string): Wrapped | null; getAttribute(name: string): string | null; node: Fake };
const wrap = (node: Fake): Wrapped => ({
  node,
  getAttribute: (name) => node.attrs[name] ?? null,
  closest: (selector) => {
    for (let at: Fake | null = node; at; at = at.parent) if (matches(at, selector)) return wrap(at);
    return null;
  },
});

test('qa r2: click routing: a link around or on a part wins, a part in a button or an editable still asks to open', () => {
  const yes = (): boolean => true;
  const part = (parent: Fake | null, extra: Record<string, string> = {}): Wrapped => wrap(el('img', {}, el('picture', { 'data-dc-part': 'sales#revenue', ...extra }, parent)));
  assert.equal(routeClick(part(el('a', { href: '#x' })), 'play', yes).kind, 'link');
  assert.equal(routeClick(part(el('area', { href: '#x' })), 'present', yes).kind, 'link');
  assert.equal(routeClick(part(el('div', { 'data-dc-goto': 'home' })), 'play', yes).kind, 'link');
  assert.equal(routeClick(part(null, { 'data-dc-goto': 'home' }), 'play', yes).kind, 'link', 'goto on the part itself');
  // An anchor with no href is not a link: the part asks.
  assert.deepEqual(routeClick(part(el('a', {})), 'play', yes), { kind: 'part', action: 'send', ref: 'sales#revenue' });
  assert.deepEqual(routeClick(part(el('button', {})), 'play', yes), { kind: 'part', action: 'send', ref: 'sales#revenue' });
  assert.deepEqual(routeClick(part(el('div', { contenteditable: '' })), 'present', yes), { kind: 'part', action: 'send', ref: 'sales#revenue' });
  // Edit mode: the click is the wall's (a link is still classified as before, no part message).
  assert.equal(routeClick(part(null), 'edit', yes).kind, 'none');
  assert.equal(routeClick(part(el('a', { href: '#x' })), 'edit', yes).kind, 'link');
  // Too soon: dropped, nothing sent; the throttle is not consulted for a link.
  let asked = 0;
  const no = (): boolean => {
    asked += 1;
    return false;
  };
  assert.deepEqual(routeClick(part(null), 'play', no), { kind: 'part', action: 'drop' });
  routeClick(part(el('a', { href: '#x' })), 'play', no);
  assert.equal(asked, 1, 'a link click spends no part interval');
  assert.equal(routeClick(null, 'play', yes).kind, 'none');
});
