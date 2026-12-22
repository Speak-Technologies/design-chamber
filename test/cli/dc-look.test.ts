// `dc look` as an agent runs it (documentation/specs/phase-4-agent-playbook.md C.3): the real CLI bundled the way
// scripts/build.mjs does (the probe embedded), spawned against a scratch designs root. Refusals exit 2 with their
// sentence before anything is drawn; with a browser it prints one line per picture with its absolute path, writes
// only under .chamber/look/, and exits 0 with a picture, 2 without.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { build } from 'esbuild';

import { findTestBrowser } from '../helpers/chrome-or-skip.ts';
import { probeSource } from '../helpers/probe-source.ts';
import { useTmpRoot, type TmpRoot } from '../helpers/tmp-root.ts';

const REPO = path.resolve(import.meta.dirname, '..', '..');

let built: Promise<string> | null = null;
const cliPath = (): Promise<string> => {
  built ??= (async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dc-cli-look-build-'));
    process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
    const out = path.join(dir, 'dc.mjs');
    await build({
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: ['node20'],
      logLevel: 'warning',
      entryPoints: [path.join(REPO, 'src', 'cli', 'dc.ts')],
      outfile: out,
      banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
      define: { __DC_PROBE__: JSON.stringify(await probeSource()) },
    });
    return out;
  })();
  return built;
};

const dc = async (tmp: TmpRoot, args: string[]): Promise<{ code: number | null; out: string; err: string }> => {
  const result = spawnSync(process.execPath, [await cliPath(), '--root', tmp.root, ...args], {
    encoding: 'utf8',
    timeout: 120_000,
    cwd: tmp.root,
    env: { ...process.env, DC_SETTINGS_PATH: tmp.at('settings.json') },
  });
  return { code: result.status, out: result.stdout, err: result.stderr };
};

const LAPTOP = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 };
const PHONE = { id: 'phone', label: 'Phone', width: 390, height: 844 };
const SCREEN = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>x</title></head><body style="margin:0"><button class="pay">Pay</button><div style="height:2400px"></div></body></html>';

const shop = (tmp: TmpRoot): Promise<string> =>
  tmp.writeDesign('shop', {
    'design.json': { version: 1, kind: 'canvas', title: 'Shop', viewports: [LAPTOP, PHONE], screens: ['home', 'pricing', 'checkout'].map((id) => ({ id, title: id, file: `screens/${id}.html` })) },
    'screens/home.html': SCREEN,
    'screens/pricing.html': SCREEN,
    'screens/checkout.html': SCREEN,
  });

test('help lists look and --from-screen', async (t) => {
  const tmp = await useTmpRoot(t);
  const help = await dc(tmp, ['--help']);
  assert.equal(help.code, 0);
  assert.match(help.out, /dc \[--root <designs folder>\] look <design> \[<what>\]\.\.\./);
  assert.match(help.out, /look --system <id>/);
  assert.match(help.out, /--from-screen/);
});

test('refusals exit 2 with their sentence before anything is drawn or written', async (t) => {
  const tmp = await useTmpRoot(t);
  const dir = await shop(tmp);
  const cases: [string[], string][] = [
    [['look', 'shop', 'hom'], 'No screen "hom". Screens: home, pricing, checkout.'],
    [['look', 'shop', 'home', 'pricing', 'checkout', 'wall', 'open'], 'Look at up to 4 targets at a time.'],
    [['look', 'shop', 'wall:gone'], 'No wall "gone". Walls: main.'],
    [['look', 'shop', 'wall:../x'], 'wall: needs a wall id, such as wall:main.'],
    [['look', 'shop', 'home', '--frames', '0,10001'], '--frames takes up to 6 times in ms, each 0 to 10000, such as 0,300,600.'],
    [['look', 'shop', 'home', '--frames', '1,2,3,4,5,6,7'], '--frames takes up to 6 times in ms, each 0 to 10000, such as 0,300,600.'],
    [['look', 'shop', 'home', '--width', '2000'], '--width needs a width from 320 to 1920 (CSS px).'],
    [['look', 'shop', 'home', '--element', 'a'.repeat(301)], '--element needs a CSS selector of up to 300 characters on one line.'],
    [['look', 'shop', 'home', '--scheme', 'both'], '--scheme takes light or dark for a look.'],
    [['look', 'shop', 'home', '--size', 'tablet'], 'No viewport "tablet". Viewports: laptop, phone.'],
    [['look', 'shop', 'wall', '--from', '100'], '--size, --width, --from, --element and --frames work on a page or a screen. A row, a flow and the wall are drawn as the wall shows them.'],
    [['look', '--system', 'acme', 'components', '--size', 'phone'], '--system takes only --width wide or narrow and --scheme light or dark.'],
    [['look', '--system', 'acme'], 'Say what to look at: foundations, components, patterns or brand, <area>/<entry id>, or screen:<id>.'],
    [['look', 'shop', 'open'], "The user doesn't have shop open now. Name what to look at instead."],
    [['look', '../shop'], `That is not a design in ${tmp.root}.`],
  ];
  for (const [args, sentence] of cases) {
    const ran = await dc(tmp, args);
    assert.equal(ran.code, 2, `${args.join(' ')}: ${ran.out}${ran.err}`);
    assert.equal(ran.err.trim(), sentence, args.join(' '));
  }
  assert.equal(existsSync(path.join(dir, '.chamber', 'look')), false, 'nothing was written');
});

test('an item of a type this build cannot picture exits 2 and writes nothing', async (t) => {
  const tmp = await useTmpRoot(t);
  // Every type this build names ships (data pages since Phase 4 PR 4), so the item is of a type from a newer build.
  const dir = await tmp.writeDesign('sales', { 'artifact.json': { type: 'hologram', title: 'Sales' } });
  const ran = await dc(tmp, ['look', 'sales']);
  assert.equal(ran.code, 2);
  assert.match(ran.err.trim(), /^This Design Chamber (can't picture a hologram yet\.|doesn't know the type "hologram"\. Use canvas or page\.)$/);
  assert.equal(existsSync(path.join(dir, '.chamber')), false);
});

test('a whiteboard with no board.json yet exits 2 with the sentence to run dc check, and writes nothing', async (t) => {
  const tmp = await useTmpRoot(t);
  const dir = await tmp.writeDesign('board', { 'artifact.json': { type: 'whiteboard', title: 'Board' } });
  const ran = await dc(tmp, ['look', 'board']);
  assert.equal(ran.code, 2);
  assert.equal(ran.err.trim(), "board.json can't be read right now (it may be mid-write, or it has a problem). Run dc check to see which, then try again.");
  assert.equal(existsSync(path.join(dir, '.chamber')), false);
});

test('with a browser: one line per picture with its absolute path, JSON on --json, only .chamber/look written', { timeout: 180_000 }, async (t) => {
  const browser = findTestBrowser();
  if (browser === null) {
    t.skip('Chrome/Edge/Chromium not found: install one or set DC_TEST_CHROME to run this test.');
    return;
  }
  const tmp = await useTmpRoot(t);
  await tmp.write('settings.json', { version: 1, chromePath: browser });
  const dir = await shop(tmp);

  const text = await dc(tmp, ['look', 'shop', 'home', '--size', 'phone']);
  assert.equal(text.code, 0, text.err);
  const lines = text.out.split('\n').filter((line) => line.startsWith('  /') || /^ {2}[A-Za-z]:\\/.test(line));
  assert.equal(lines.length, 2, text.out);
  for (const line of lines) {
    const file = line.trim().split('  ')[0] ?? '';
    assert.ok(path.isAbsolute(file) && existsSync(file), line);
    assert.ok(file.startsWith(path.join(dir, '.chamber', 'look')), line);
  }
  assert.match(text.out, /home at Phone 390×844, 1 of 2, y 0 to 1,600/);

  const json = await dc(tmp, ['look', 'shop', 'home', '--size', 'laptop', '--element', '.pay', '--json']);
  assert.equal(json.code, 0, json.err);
  const parsed = JSON.parse(json.out) as { pictures: { path: string; target: string; viewport: string; from: number; to: number; frame: null }[]; notes: string[] };
  assert.equal(parsed.pictures.length, 1);
  assert.deepEqual(Object.keys(parsed.pictures[0] ?? {}).slice(0, 6), ['path', 'target', 'viewport', 'from', 'to', 'frame']);
  assert.equal(parsed.pictures[0]?.target, 'home');

  const injected = await dc(tmp, ['look', 'shop', 'home', '--size', 'laptop', '--element', "'); alert(1); ('"]);
  assert.equal(injected.code, 2, injected.out);
  assert.match(injected.out, /That isn't a CSS selector the browser accepts\./);
  assert.doesNotMatch(injected.out, /dialog/);

  assert.deepEqual((await readdir(path.join(dir, '.chamber'))).sort(), ['look'], 'no check.json, no check folder');
});
