// The guard on a canvas's screens and tokens.css and on a data page, on the real composed service (documentation/specs/
// phase-5-watch.md, C5): the real watcher, the hand-edit routes, the host's turn events. The agent is a plain `writeFile`.

import assert from 'node:assert/strict';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { ensureArtifactStore } from '../../../src/service/artifacts/store.ts';
import { composeService } from '../../../src/service/compose.ts';
import type { Logger } from '../../../src/service/context.ts';
import { createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import type { EditResponse, KeptResponse } from '../../../src/shared/api.ts';
import type { ChangeEvent } from '../../../src/shared/types.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { sha256 } from '../whiteboard/board-fixtures.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const TOKEN = 'guard-owned-token-0001';
const CHAT = 'ses_guard_owned_0001';
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (what: string, done: () => boolean | Promise<boolean>): Promise<void> => {
  for (let waited = 0; waited < 8000; waited += 20) {
    if (await done()) return;
    await sleep(20);
  }
  assert.fail(`never happened: ${what}`);
};

const HOME = '\ufeff<!doctype html>\r\n<html>\r\n<head><link rel="stylesheet" href="../tokens.css"></head>\r\n<body>\r\n  <h1>Fish &amp; chips</h1>\r\n  <p>Open on Friday</p>\r\n</body>\r\n</html>\r\n';
const TOKENS = ':root {\n  --radius: 4px;\n  --gap: 8px;\n}\n';
const chart = (id: string, title: string) => ({ id, kind: 'bar', title, summary: 'What it shows', dataset: 'sales', x: { column: 'region' }, y: [{ measure: { expr: 'sum(amount)' } }] });
const dataOf = (...parts: object[]): string => `${JSON.stringify({ schema: 'design-chamber/data@1', datasets: [{ id: 'sales', title: 'Sales', columns: [{ name: 'region', type: 'text' }, { name: 'amount', type: 'number' }], source: { kind: 'file', path: 'sources/sales.csv' } }], parts }, null, 2)}\n`;
/** With a dataset whose rows the user types in, `saved/targets.json`. */
const withTargets = (): string => {
  const page = JSON.parse(DATA) as { datasets: object[] };
  return `${JSON.stringify({ ...page, datasets: [...page.datasets, { id: 'targets', title: 'Targets', columns: [{ name: 'region', type: 'text' }, { name: 'goal', type: 'number' }], source: { kind: 'saved' } }] }, null, 2)}\n`;
};
const DATA = dataOf(chart('one', 'First'), chart('two', 'Second'));

const scratch = async (t: TestContext): Promise<TmpRoot> => {
  const tmp = await useTmpRoot(t, 'dc-guard-owned-');
  await mkdir(tmp.at('designs/shop/screens'), { recursive: true });
  await mkdir(tmp.at('designs/numbers/sources'), { recursive: true });
  await tmp.write('settings.json', { version: 1, root: tmp.at('designs') });
  await tmp.write('designs/shop/design.json', {
    schema: 'design-chamber/design@1',
    kind: 'canvas',
    title: 'Shop',
    sessionId: CHAT,
    screens: [{ id: 'home', title: 'Home', file: 'screens/home.html' }, { id: 'about', title: 'About', file: 'screens/about.html' }],
    tweaks: [{ kind: 'number', var: '--radius', label: 'Corners', min: 0, max: 40, step: 1, unit: 'px' }],
  });
  await writeFile(tmp.at('designs/shop/screens/home.html'), HOME);
  await writeFile(tmp.at('designs/shop/screens/about.html'), HOME);
  await writeFile(tmp.at('designs/shop/tokens.css'), TOKENS);
  await tmp.write('designs/numbers/artifact.json', { schema: 'design-chamber/artifact@1', type: 'data', title: 'Numbers' });
  await writeFile(tmp.at('designs/numbers/data.json'), DATA);
  await writeFile(tmp.at('designs/numbers/sources/sales.csv'), 'region,amount\nNorth,1\nSouth,2\n');
  return tmp;
};

const start = async (t: TestContext, tmp: TmpRoot) => {
  const logs: string[] = [];
  const push = (event: string, fields?: unknown): void => void logs.push(JSON.stringify({ event, fields }));
  const log: Logger = { info: push, warn: push, error: push };
  const service = await composeService({ token: TOKEN, log, packageRoot: REPO_ROOT, version: '0.0.0-test', env: { DC_SETTINGS_PATH: tmp.at('settings.json') }, homeDir: tmp.at('home'), watch: { debounceMs: 40, pollMs: 300 } });
  const events: ChangeEvent[] = [];
  service.ctx.hub.subscribe((event) => void events.push(event));
  const server = createServiceServer(service.router);
  await listenLoopback(server, 0);
  let closed = false;
  const stop = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await service.dispose();
  };
  t.after(stop);
  const { port } = server.address() as AddressInfo;
  const call = async <T>(method: string, route: string, body?: unknown): Promise<T> => {
    const answer = await fetch(`http://127.0.0.1:${port}${route}`, { method, headers: { authorization: `Bearer ${TOKEN}`, connection: 'close' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const json: unknown = await answer.json();
    assert.equal(answer.status, 200, `${route} ${JSON.stringify(json)}`);
    return json as T;
  };
  const at = (rel: string): string => tmp.at(`designs/${rel}`);
  const text = (rel: string): Promise<string> => readFile(at(rel), 'utf8');
  await ensureArtifactStore(service.ctx).patch('numbers', { sessionId: CHAT });
  await until('the chat is known', () => service.ctx.designIndex.bySession(CHAT).length > 1);
  // The watcher's baseline: a write before it would be part of what was always there.
  await sleep(150);
  return {
    logs,
    stop,
    call,
    text,
    path: at,
    turn: async (type: 'turn-started' | 'turn-finished') => {
      await call('POST', '/session-events', { v: 1, requestId: 'r', event: { id: 'e', type, at: Date.now(), session: { id: CHAT, parentId: null }, project: { directory: null }, linked: [] } });
      await until(type, () => service.ctx.activity.of(CHAT)?.state === (type === 'turn-started' ? 'working' : 'done'));
    },
    /** The agent's save, and what the first event about it finds. */
    agent: async (rel: string, bytes: string): Promise<string> => {
      const [slug = '', ...file] = rel.split('/');
      const before = events.length;
      await writeFile(at(rel), bytes);
      await until(`the event of ${rel}`, () => events.slice(before).some((event) => event.kind === 'files' && event.slug === slug && event.origin !== 'user' && event.files?.includes(file.join('/')) === true));
      return text(rel);
    },
    words: async (screen: string, tag: string, before: string, after: string) =>
      call<EditResponse>('POST', '/designs/shop/edits', { op: 'text', screen, base: sha256(await readFile(at(`shop/screens/${screen}.html`))), target: { tag, id: null, text: before, sameIndex: 0, sameCount: 1 }, before, after }),
    kept: (slug: string) => call<KeptResponse>('GET', `/designs/${slug}/kept`),
    versions: async (slug: string, rel: string): Promise<string[]> => {
      const index = JSON.parse(await text(`${slug}/.versions/index.json`)) as { versions: { files: Record<string, string> }[] };
      return Promise.all(index.versions.flatMap(({ files }) => (files[rel] === undefined ? [] : [text(`${slug}/.versions/objects/${files[rel].slice(0, 2)}/${files[rel]}`)])));
    },
  };
};

test("a screen and tokens.css rewritten from the old copy keep the user's words and value, byte for byte the agent's elsewhere", { timeout: 40_000 }, async (t) => {
  const rig = await start(t, await scratch(t));
  await rig.turn('turn-started');
  await rig.words('home', 'h1', 'Fish & chips', 'Fish & peas <today>');
  await rig.call('POST', '/designs/shop/edits', { op: 'tokens', base: sha256(TOKENS), values: [{ var: '--radius', value: 12 }] });
  const theirs = HOME.replace('Open on Friday', 'Open on Monday').replace('</body>', '  <footer>New</footer>\r\n</body>');
  assert.equal(await rig.agent('shop/screens/home.html', theirs), theirs.replace('Fish &amp; chips', 'Fish &amp; peas &lt;today&gt;'), 'the first event already finds it');
  assert.equal(await rig.agent('shop/tokens.css', TOKENS.replace('--gap: 8px', '--gap: 10px')), ':root {\n  --radius: 12px;\n  --gap: 10px;\n}\n');
  const { entries } = await rig.kept('shop');
  assert.deepEqual(entries.map((entry) => [entry.state, entry.what.kind, entry.what.where, entry.what.words, entry.canUseAgents]).sort(), [['kept', 'text', 'Home', 'Fish & peas <today>', true], ['kept', 'token', 'tokens.css', '12px', true]]);
  assert.ok(!rig.logs.some((line) => line.includes('peas')), 'no words in a log line');

  const one = entries.find((entry) => entry.what.kind === 'text');
  await rig.call('POST', '/designs/shop/kept', { id: one?.id, action: 'use-agents' });
  assert.equal(await rig.text('shop/screens/home.html'), theirs);
  assert.match(await rig.text('shop/.chamber/edits.json'), /"kind":\s*"text"[^}]*"before":\s*"[^"]*peas/);
});

test("an Undo is kept as the user's last word, and after the turn the agent's save wins", { timeout: 40_000 }, async (t) => {
  const rig = await start(t, await scratch(t));
  await rig.turn('turn-started');
  const { edit } = await rig.words('home', 'p', 'Open on Friday', 'Closed on Friday');
  const read = await rig.text('shop/screens/home.html');
  await rig.call('POST', `/designs/shop/edits/${edit.id}/undo`, {});
  assert.equal(await rig.agent('shop/screens/home.html', read.replace('Fish', 'Cod')), HOME.replace('Fish', 'Cod'));
  await rig.turn('turn-finished');
  await until('nothing is held', async () => (await rig.text('shop/.chamber/held.json')).includes('"held":{}'));
  assert.equal(await rig.agent('shop/screens/home.html', read), read);
});

test("the agent's own new words stay; the user's go to Versions and are listed", { timeout: 40_000 }, async (t) => {
  const rig = await start(t, await scratch(t));
  await rig.turn('turn-started');
  await rig.words('home', 'h1', 'Fish & chips', 'Mine alone');
  const theirs = HOME.replace('Fish &amp; chips', 'Pie');
  assert.equal(await rig.agent('shop/screens/home.html', theirs), theirs);
  assert.deepEqual((await rig.kept('shop')).entries.map((entry) => [entry.state, entry.what.words]), [['lost', 'Mine alone']]);
  assert.ok((await rig.versions('shop', 'screens/home.html')).some((one) => one.includes('Mine alone')));
});

test('a service that stopped in the middle of a turn still knows: the words come back, or go to Versions', { timeout: 60_000 }, async (t) => {
  const tmp = await scratch(t);
  const first = await start(t, tmp);
  await first.turn('turn-started');
  await first.words('home', 'h1', 'Fish & chips', 'Mine at home');
  await first.words('about', 'h1', 'Fish & chips', 'Mine about');
  await first.stop();
  const rig = await start(t, tmp);
  await rig.turn('turn-started').catch(() => undefined);
  const about = HOME.replace('Fish &amp; chips', 'Pie');
  await rig.agent('shop/screens/about.html', about);
  await rig.agent('shop/screens/home.html', HOME);
  const [home, kept] = [await rig.text('shop/screens/home.html'), await rig.versions('shop', 'screens/home.html')];
  assert.ok(home.includes('Mine at home') || kept.some((one) => one.includes('Mine at home')));
  assert.equal(await rig.text('shop/screens/about.html'), about);
  assert.ok((await rig.versions('shop', 'screens/about.html')).some((one) => one.includes('Mine about')));
  assert.ok((await rig.kept('shop')).entries.some((entry) => entry.state === 'lost' && entry.what.words === 'Mine about'));
});

test("a data page rewritten from the old copy keeps the user's title and hidden part, and Use the agent's gives one back", { timeout: 40_000 }, async (t) => {
  const rig = await start(t, await scratch(t));
  await rig.turn('turn-started');
  await rig.call('POST', '/data/numbers/edits', { baseSha: sha256(DATA), ops: [{ op: 'set-text', part: 'one', field: 'title', value: 'Mine' }, { op: 'hide', part: 'two', hidden: true }] });
  const after = JSON.parse(await rig.agent('numbers/data.json', dataOf(chart('one', 'First'), chart('two', 'Second'), chart('three', 'Third')))) as { parts: { title: string; hidden?: boolean }[] };
  assert.deepEqual(after.parts.map((part) => [part.title, part.hidden]), [['Mine', undefined], ['Second', true], ['Third', undefined]]);
  const { entries } = await rig.kept('numbers');
  assert.deepEqual(entries.map((entry) => [entry.state, entry.what.kind, entry.what.words]).sort(), [['kept', 'part', 'Second'], ['kept', 'text', 'Mine']]);
  await rig.call('POST', '/designs/numbers/kept', { id: entries.find((entry) => entry.what.words === 'Mine')?.id, action: 'use-agents' });
  assert.match(await rig.text('numbers/data.json'), /"First"/);
  assert.match(await rig.text('numbers/.chamber/edits.json'), /data-text/);
});

test('a screen moved to the trash is no longer held', { timeout: 40_000 }, async (t) => {
  const rig = await start(t, await scratch(t));
  await rig.turn('turn-started');
  await rig.words('home', 'h1', 'Fish & chips', 'Mine for a while');
  const { stamps } = await rig.words('home', 'p', 'Open on Friday', 'And this');
  assert.ok(stamps.file !== undefined);
  const design = await rig.call<{ screensStamp: string }>('GET', '/designs/shop');
  const info = await stat(rig.path('shop/screens/home.html'));
  await rig.call('POST', '/designs/shop/edits', { op: 'trash-screen', screens: design.screensStamp, id: 'home', file: { size: info.size, mtime: info.mtime.toISOString() } });
  assert.doesNotMatch(await rig.text('shop/.chamber/held.json').catch(() => ''), /Mine for a while/);
  assert.equal(await rig.agent('shop/screens/home.html', HOME), HOME);
});

test('a title the agent saved over twice: the line has the last words the user typed there', { timeout: 40_000 }, async (t) => {
  const rig = await start(t, await scratch(t));
  await rig.turn('turn-started');
  const title = async (value: string): Promise<unknown> => rig.call('POST', '/data/numbers/edits', { baseSha: sha256(await rig.text('numbers/data.json')), ops: [{ op: 'set-text', part: 'one', field: 'title', value }] });
  const lost = async (): Promise<string[]> => (await rig.kept('numbers')).entries.map((entry) => `${entry.state} ${entry.what.words}`);
  await title('Mine');
  await rig.agent('numbers/data.json', dataOf(chart('one', 'Agent'), chart('two', 'Second')));
  assert.deepEqual(await lost(), ['lost Mine']);
  await title('Mine again');
  await rig.agent('numbers/data.json', dataOf(chart('one', 'Agent once more'), chart('two', 'Second')));
  assert.deepEqual(await lost(), ['lost Mine again']);
  assert.ok((await rig.versions('numbers', 'data.json')).some((one) => one.includes('Mine again')));
});

test("rows the user typed stay when the agent saves its older copy of them; the agent's own value stays, with the user's in Versions", { timeout: 40_000 }, async (t) => {
  const tmp = await scratch(t);
  await writeFile(tmp.at('designs/numbers/data.json'), withTargets());
  const row = (id: string, region: string, goal: number) => ({ id, values: { region, goal }, updated: '2026-12-01T00:00:00.000Z' });
  const file = (...rows: object[]): string => `${JSON.stringify({ schema: 'design-chamber/saved@1', dataset: 'targets', rows }, null, 2)}\n`;
  const [north, south] = [row('s_aaaaaaaaaa', 'North', 1), row('s_bbbbbbbbbb', 'South', 2)];
  await mkdir(tmp.at('designs/numbers/saved'));
  await writeFile(tmp.at('designs/numbers/saved/targets.json'), file(north, south));
  const rig = await start(t, tmp);
  const rel = 'numbers/saved/targets.json';
  const type = async (...ops: object[]): Promise<unknown> => rig.call('PATCH', '/data/numbers/saved/targets', { baseSha: sha256(await rig.text(rel)), ops });
  const values = (text: string): unknown[] => (JSON.parse(text) as { rows: { values: { region: string; goal: number } }[] }).rows.map((one) => [one.values.region, one.values.goal]);
  await rig.turn('turn-started');
  await type({ op: 'set', row: north.id, column: 'goal', value: 10 }, { op: 'add', values: { region: 'East', goal: 3 } });
  assert.deepEqual(values(await rig.agent(rel, file(north, { ...south, values: { region: 'South', goal: 20 } }))), [['North', 10], ['South', 20], ['East', 3]]);
  const { entries } = await rig.kept('numbers');
  assert.deepEqual(entries.map((entry) => [entry.state, entry.what.words, entry.canUseAgents]).sort(), [['kept', 'East, 3', true], ['kept', 'North, 10', true]]);
  await rig.call('POST', '/designs/numbers/kept', { id: entries.find((entry) => entry.what.words === 'East, 3')?.id, action: 'use-agents' });
  assert.deepEqual(values(await rig.text(rel)), [['North', 10], ['South', 20]]);
  assert.match(await rig.text('numbers/.chamber/edits.json'), /saved-rows/);

  const theirs = file({ ...north, values: { region: 'North', goal: 99 } }, south);
  assert.equal(await rig.agent(rel, theirs), theirs);
  assert.ok((await rig.kept('numbers')).entries.some((entry) => entry.state === 'lost' && entry.what.words === 'North, 10'));
  assert.ok((await rig.versions('numbers', 'saved/targets.json')).some((one) => values(one).some((pair) => String(pair) === 'North,10')));
});

test("the user's words, moved by the agent while the old ones stand in their place, go to Versions first", { timeout: 40_000 }, async (t) => {
  const rig = await start(t, await scratch(t));
  await rig.turn('turn-started');
  await rig.words('home', 'h1', 'Fish & chips', 'Mine alone');
  await rig.agent('shop/screens/home.html', HOME.replace('<p>Open on Friday</p>', '<p>Mine alone</p>'));
  assert.ok((await rig.versions('shop', 'screens/home.html')).some((one) => one.includes('<h1>Mine alone</h1>')));
  assert.equal((await rig.kept('shop')).entries.length, 1, 'and it is listed');
});

const SHOP = `<!doctype html>
<html>
<head><link rel="stylesheet" href="../tokens.css"></head>
<body>
<nav class="top"><a href="menu.html">Menu</a><a href="pricing.html">Pricing</a><a href="about.html">About</a></nav>
<section class="hero"><h1>Fresh fish</h1><p>Landed at six</p><a class="btn" href="order.html">Order now</a></section>
<section class="plans">
  <article class="card"><h3>Small</h3><p class="price">£12</p><a class="btn" href="order.html">Learn more</a></article>
  <article class="card"><h3>Medium</h3><p class="price">£20</p><a class="btn" href="order.html">Learn more</a></article>
  <article class="card"><h3>Large</h3><p class="price">£28</p><a class="btn" href="order.html">Learn more</a></article>
</section>
</body>
</html>
`;
const DAILY: readonly (readonly [string, string, string, string, string, string])[] = [
  ['a nav label, and the agent adds a nav link', 'a', 'Pricing', 'Prices', '</nav>', '<a href="blog.html">Blog</a></nav>'],
  ['the hero heading, and the agent rewrites the hero text', 'h1', 'Fresh fish', 'Fresh from the sea', 'Landed at six', 'On your table by noon'],
  ['a price, and the agent renames the card next to it', 'p', '£12', '£14', 'Medium', 'Regular'],
  ['a price, and the agent adds a card after it', 'p', '£12', '£14', '  <article class="card"><h3>Medium', '  <article class="card"><h3>Duo</h3><p class="price">£16</p><a class="btn" href="order.html">Learn more</a></article>\n  <article class="card"><h3>Medium'],
  ['a price, and the agent adds a badge to that card', 'p', '£20', '£22', '<h3>Medium</h3>', '<h3>Medium</h3><span class="badge">Popular</span>'],
];
for (const [name, tag, before, after, find, now] of DAILY)
  test(`the user changes ${name}: both are in the file`, { timeout: 40_000 }, async (t) => {
    const tmp = await scratch(t);
    await writeFile(tmp.at('designs/shop/screens/home.html'), SHOP);
    const rig = await start(t, tmp);
    await rig.turn('turn-started');
    await rig.words('home', tag, before, after);
    const theirs = SHOP.replace(find, now);
    assert.equal(await rig.agent('shop/screens/home.html', theirs), theirs.replace(`>${before}<`, `>${after}<`));
    assert.deepEqual((await rig.kept('shop')).entries.map((entry) => [entry.state, entry.what.words]), [['kept', after]]);
  });

test("the user changes Medium's price and the agent raises every old one: no other row gets the user's, and it is listed", { timeout: 40_000 }, async (t) => {
  const tmp = await scratch(t);
  await writeFile(tmp.at('designs/shop/screens/home.html'), SHOP);
  const rig = await start(t, tmp);
  await rig.turn('turn-started');
  await rig.words('home', 'p', '£20', '£22');
  // Small is £20 now, as Medium was.
  const theirs = SHOP.replace(/£(\d+)/g, (_, price) => `£${Number(price) + 8}`);
  assert.equal(await rig.agent('shop/screens/home.html', theirs), theirs);
  await rig.turn('turn-finished');
  await until('the line', async () => (await rig.kept('shop')).entries.length > 0);
  assert.deepEqual((await rig.kept('shop')).entries.map((entry) => [entry.state, entry.what.words]), [['lost', '£22']]);
  assert.equal(await rig.text('shop/screens/home.html'), theirs);
  assert.ok((await rig.versions('shop', 'screens/home.html')).some((text) => text.includes('>£22<')), 'with its copy in Versions');
});

test('a nav label still goes back after the service stopped in the middle of the turn', { timeout: 60_000 }, async (t) => {
  const tmp = await scratch(t);
  await writeFile(tmp.at('designs/shop/screens/home.html'), SHOP);
  const first = await start(t, tmp);
  await first.turn('turn-started');
  await first.words('home', 'a', 'Pricing', 'Prices');
  assert.match(await first.text('shop/.chamber/held.json'), /"by":\s*"home"/, 'found by the nav it is in');
  await first.stop();
  const rig = await start(t, tmp);
  const theirs = SHOP.replace('</nav>', '<a href="blog.html">Blog</a></nav>');
  await rig.agent('shop/screens/home.html', theirs);
  await until('the label is back', async () => (await rig.text('shop/screens/home.html')) === theirs.replace('>Pricing<', '>Prices<'));
});

test('a row whose delete the user undid stays, with the value they typed in it', { timeout: 40_000 }, async (t) => {
  const tmp = await scratch(t);
  await writeFile(tmp.at('designs/numbers/data.json'), withTargets());
  const row = (id: string, region: string, goal: number) => ({ id, values: { region, goal }, updated: '2026-12-01T00:00:00.000Z' });
  const old = `${JSON.stringify({ schema: 'design-chamber/saved@1', dataset: 'targets', rows: [row('s_aaaaaaaaaa', 'North', 1), row('s_bbbbbbbbbb', 'South', 2)] }, null, 2)}\n`;
  await mkdir(tmp.at('designs/numbers/saved'));
  await writeFile(tmp.at('designs/numbers/saved/targets.json'), old);
  const rig = await start(t, tmp);
  const rel = 'numbers/saved/targets.json';
  const type = async (op: object): Promise<{ undoId: string | null }> => rig.call('PATCH', '/data/numbers/saved/targets', { baseSha: sha256(await rig.text(rel)), ops: [op] });
  await rig.turn('turn-started');
  await type({ op: 'set', row: 's_aaaaaaaaaa', column: 'goal', value: 777 });
  const { undoId } = await type({ op: 'delete', row: 's_aaaaaaaaaa' });
  await rig.call('POST', '/data/numbers/saved/targets/undo', { undoId });
  const { rows } = JSON.parse(await rig.agent(rel, old.replace('South', 'Deep south'))) as { rows: { values: unknown }[] };
  assert.deepEqual(rows.map((one) => one.values), [{ region: 'North', goal: 777 }, { region: 'Deep south', goal: 2 }]);
});
