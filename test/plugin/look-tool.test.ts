// The `design_look` tool (documentation/specs/phase-4-agent-playbook.md C.3, C.4): input checked with the CLI's
// own grammar before anything runs, every option passed to the child as one `--name=value` word, and the child's
// answer read back as the agent should see it.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';

import { buildLookArgs, createDesignLookTool, LOOK_TOOL_DESCRIPTION, LOOK_TOOL_NAME, lookToolResult, parseLookInput, runDesignLook } from '../../src/plugin/look-tool.ts';
import type { SpawnedChild, ToolDeps } from '../../src/plugin/run-cli.ts';
import { useTmpRoot } from '../helpers/tmp-root.ts';

describe('parseLookInput', () => {
  test('a design with targets and options', () => {
    assert.deepEqual(parseLookInput({ design: 'shop', what: ['home', 'row:Plans, monthly'], size: 'phone', width: 600, from: '1600', element: '.pay', frames: [0, 300], scheme: 'dark' }), {
      ok: true,
      design: 'shop',
      what: ['home', 'row:Plans, monthly'],
      size: 'phone',
      width: 600,
      from: 1600,
      element: '.pay',
      frames: [0, 300],
      scheme: 'dark',
    });
    assert.deepEqual(parseLookInput({ design: 'shop', what: '["home"]', frames: '0,250' }), { ok: true, design: 'shop', what: ['home'], size: null, width: null, from: null, element: null, frames: [0, 250], scheme: null });
    assert.deepEqual(parseLookInput({ design: 'shop' }), { ok: true, design: 'shop', what: [], size: null, width: null, from: null, element: null, frames: null, scheme: null });
  });

  test('a design system with its targets', () => {
    assert.deepEqual(parseLookInput({ system: 'acme', what: ['components/button', 'screen:home'], width: 'narrow' }), { ok: true, system: 'acme', what: ['components/button', 'screen:home'], width: 'narrow', scheme: null });
  });

  test('one wall by its id is a target (WP-C3); the plugin passes it on as written', () => {
    assert.deepEqual(parseLookInput({ design: 'shop', what: ['wall:main', 'wall'] }), { ok: true, design: 'shop', what: ['wall:main', 'wall'], size: null, width: null, from: null, element: null, frames: null, scheme: null });
  });

  test('refusals, each with its sentence', () => {
    const refused = (input: unknown): string => {
      const parsed = parseLookInput(input);
      assert.equal(parsed.ok, false, JSON.stringify(input));
      return parsed.ok ? '' : parsed.message;
    };
    assert.match(refused({ design: '../etc' }), /^That is not a design folder name\./);
    assert.match(refused({ design: 'shop', system: 'acme' }), /not both/);
    assert.equal(refused({ design: 'shop', what: ['a', 'b', 'c', 'd', 'e'] }), 'Look at up to 4 targets at a time.');
    // A wall id must be a usable id; whether the canvas has that wall is the service's answer ("No wall ...").
    assert.equal(refused({ design: 'shop', what: ['wall:../x'] }), 'wall: needs a wall id, such as wall:main.');
    assert.equal(refused({ design: 'shop', what: ['wall:'] }), 'wall: needs a wall id, such as wall:main.');
    assert.match(refused({ design: 'shop', what: ['../x'] }), /isn't a look target/);
    assert.equal(refused({ design: 'shop', what: [1] }), 'what takes a list of targets, such as ["home", "row:Plans"].');
    assert.equal(refused({ design: 'shop', width: 100 }), 'width needs a width from 320 to 1920 (CSS px).');
    assert.equal(refused({ design: 'shop', frames: [0, 10_001] }), 'frames takes up to 6 times in ms, each 0 to 10000, such as 0,300,600.');
    assert.equal(refused({ design: 'shop', element: 'a\nb' }), 'element needs a CSS selector of up to 300 characters on one line.');
    assert.equal(refused({ design: 'shop', element: 'a'.repeat(301) }), 'element needs a CSS selector of up to 300 characters on one line.');
    assert.equal(refused({ design: 'shop', scheme: 'both' }), 'scheme takes light or dark for a look.');
    assert.equal(refused({ system: 'acme', what: ['components'], from: 10 }), 'A design system takes only what, width (wide or narrow) and scheme (light or dark).');
    assert.equal(refused({ system: 'acme', what: ['components'], width: 900 }), 'width takes wide or narrow with system.');
    assert.match(refused({ system: 'acme' }), /^Say what to look at/);
    assert.match(refused({ system: '../x', what: ['components'] }), /^That is not a design system id\./);
    assert.match(refused('shop'), /^Give the tool its input as an object/);
  });
});

test('every option is one --name=value word, so a value that starts with a dash is never an option', () => {
  const parsed = parseLookInput({ design: 'shop', what: ['home'], element: '--root=/etc', frames: [0, 500], width: 600 });
  assert.ok(parsed.ok);
  assert.deepEqual(buildLookArgs('/x/dc.mjs', parsed), ['/x/dc.mjs', 'look', 'shop', 'home', '--width=600', '--element=--root=/etc', '--frames=0,500']);
  const system = parseLookInput({ system: 'acme', what: ['brand'], scheme: 'dark' });
  assert.ok(system.ok);
  assert.deepEqual(buildLookArgs('/x/dc.mjs', system), ['/x/dc.mjs', 'look', '--system=acme', 'brand', '--scheme=dark']);
});

test('the answer: stdout on exit 0; on exit 2 the text when there is one, else the refusal', () => {
  assert.deepEqual(lookToolResult({ kind: 'exit', code: 0, stdout: 'pictures\n', stderr: '', stdoutCut: false }), { content: 'pictures\n', metadata: { designChamber: { exit: 0 } } });
  assert.deepEqual(lookToolResult({ kind: 'exit', code: 2, stdout: 'No pictures were saved.\n', stderr: '', stdoutCut: false }), { content: 'No pictures were saved.\n', metadata: { designChamber: { exit: 2 } } });
  assert.deepEqual(lookToolResult({ kind: 'exit', code: 2, stdout: '', stderr: 'No screen "hom". Screens: home.\n', stdoutCut: false }), { content: 'No screen "hom". Screens: home.', metadata: { designChamber: { exit: 2 } } });
  assert.equal(lookToolResult({ kind: 'timeout' }).content, 'The look took longer than 3 minutes and was stopped. Look at fewer targets at a time.');
  assert.equal(lookToolResult({ kind: 'exit', code: null, stdout: '', stderr: '', stdoutCut: false }).content, 'The look was stopped before it finished, so no pictures were kept.');
});

test('the tool: its name, description and input schema', () => {
  const tool = createDesignLookTool(() => {
    throw new Error('unused');
  });
  assert.equal(tool.name, LOOK_TOOL_NAME);
  assert.equal(LOOK_TOOL_NAME, 'design_look');
  assert.equal(
    tool.description,
    'Picture one screen, row, wall, section, part or element of a design at a size you can read, and save the PNGs to look at. Use it after design_check when a picture is too small to read.',
  );
  assert.equal(tool.description, LOOK_TOOL_DESCRIPTION);
  assert.deepEqual(Object.keys(tool.input.properties), ['design', 'system', 'what', 'size', 'width', 'from', 'element', 'frames', 'scheme']);
});

// ---- runDesignLook with a fake spawn ----

type FakeChild = SpawnedChild & EventEmitter & { stdout: EventEmitter; stderr: EventEmitter };

const fakeChild = (): FakeChild => {
  const child = new EventEmitter() as FakeChild;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => true;
  return child;
};

test('a bad input never reaches the runtime record or a child; a good one runs the CLI with an allowlisted env', async (t) => {
  const tmp = await useTmpRoot(t, 'dc-plugin-look-');
  const opencode = await tmp.write('inst/resources/opencode-cli/opencode', 'bin');
  const openchamber = await tmp.write('inst/openchamber', 'bin');
  const cliPath = await tmp.write('inst/resources/app/dist/cli/dc.mjs', '// cli');
  const home = tmp.at('home');
  const recordFile = path.join(home, '.config', 'design-chamber', 'runtime.json');
  await mkdir(path.dirname(recordFile), { recursive: true });
  await writeFile(recordFile, JSON.stringify({ v: 1, execPath: openchamber, electron: true, version: '0.2.0', updated: '2026-11-10T00:00:00.000Z' }));
  const calls: { command: string; args: readonly string[]; env: Record<string, string> }[] = [];
  let reads = 0;
  const deps: ToolDeps = {
    platform: 'linux',
    path,
    env: { PATH: '/usr/bin', HOME: home, OPENCODE_SERVER_PASSWORD: 'hunter2', XDG_CONFIG_HOME: tmp.at('xdg') },
    homeDir: home,
    opencodeExecPath: opencode,
    opencodeRunsOnNode: false,
    cliPath,
    readText: async (file, maxBytes) => {
      reads += 1;
      try {
        const text = await readFile(file, 'utf8');
        return text.length > maxBytes ? '' : text;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
    },
    realpath: (file) => realpath(file).catch(() => null),
    isFile: (file) => stat(file).then((info) => info.isFile(), () => false),
    spawn: (command, args, options) => {
      calls.push({ command, args, env: options.env });
      const child = fakeChild();
      queueMicrotask(() => {
        child.stdout.emit('data', Buffer.from('Open each picture:\n  /d/shop/.chamber/look/r/home-phone.png  home at Phone\n'));
        child.emit('close', 0, null);
      });
      return child;
    },
    timeoutMs: 1000,
    killGraceMs: 50,
  };

  const refused = await runDesignLook({ design: 'shop', element: 'a\u0000b' }, undefined, deps);
  assert.equal(refused.metadata.designChamber.exit, 2);
  assert.equal(reads, 0, 'refused before the runtime record is read');
  assert.equal(calls.length, 0);

  const ran = await runDesignLook({ design: 'shop', what: ['home'], size: 'phone' }, undefined, deps);
  assert.deepEqual(ran, { content: 'Open each picture:\n  /d/shop/.chamber/look/r/home-phone.png  home at Phone\n', metadata: { designChamber: { exit: 0 } } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.command, await realpath(openchamber));
  assert.deepEqual(calls[0]?.args, [cliPath, 'look', 'shop', 'home', '--size=phone']);
  assert.deepEqual(calls[0]?.env, { PATH: '/usr/bin', HOME: home, ELECTRON_RUN_AS_NODE: '1' });

  // Current OpenChamber runs OpenCode on its own program: the look runs on that very program, not on the one the record names.
  const own = await tmp.write('new/openchamber', 'bin');
  await runDesignLook({ design: 'shop' }, undefined, { ...deps, opencodeExecPath: own, opencodeRunsOnNode: true });
  assert.equal(calls[1]?.command, await realpath(own));
  assert.deepEqual(calls[1]?.env, { PATH: '/usr/bin', HOME: home, ELECTRON_RUN_AS_NODE: '1' });
});
