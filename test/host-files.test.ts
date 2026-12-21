// Build step (9) (scripts/host-files.mjs): a frame may only name files OpenChamber serves. The host answers 404 for
// any other type, and its relay loader (the phone) then refuses the whole frame, so the panel never draws there.
// The last test reads the real dist/: run `npm run build` first.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { checkFrameFiles, cssReferences, htmlReferences, isHostServed, isLocalReference } from '../scripts/host-files.mjs';
import { useTmpRoot, type FileContent } from './helpers/tmp-root.ts';

const DIST = path.resolve(import.meta.dirname, '..', 'dist');
const PAGE = '<!doctype html><html><head><link rel="stylesheet" href="styles.css" /></head><body><script src="main.js"></script></body></html>';

const fixture = async (t: TestContext, files: Record<string, FileContent>) => {
  const tmp = await useTmpRoot(t, 'dc-host-files-');
  for (const [rel, content] of Object.entries(files)) await tmp.write(`dist/${rel}`, content);
  return { distDir: tmp.at('dist') };
};

test('the host serves html, js, css, svg, json and png, and nothing else', () => {
  for (const file of ['index.html', 'main.js', 'styles.css', 'icon.svg', 'a/b.json', 'shot.PNG', 'main.js?v=2', 'icon.svg#mark']) assert.equal(isHostServed(file), true, file);
  for (const file of ['fonts/inter/Inter-Regular.woff2', 'a.woff', 'a.ttf', 'a.jpg', 'a.webp', 'a.gif', 'a.wasm', 'a.txt', 'a.map', 'noext']) assert.equal(isHostServed(file), false, file);
});

test('a stylesheet: url() and @import are references, comments and plain strings are not', () => {
  const css = [
    '/* url("in-a-comment.woff2") */',
    '@import "base.css";',
    '.a { content: "url(in-a-string.woff2)"; background: url( "a.png" ); }',
    ".b { background: url('b.svg#mark'); mask: url(#clip); }",
    '@font-face { font-family: "X"; src: url(fonts/x.woff2) format("woff2"), url("data:font/woff2;base64,AAAA") format("woff2"); }',
  ].join('\n');
  assert.deepEqual(cssReferences(css), ['base.css', 'a.png', 'b.svg#mark', '#clip', 'fonts/x.woff2', 'data:font/woff2;base64,AAAA']);
  assert.deepEqual(cssReferences(css).filter(isLocalReference), ['base.css', 'a.png', 'b.svg#mark', 'fonts/x.woff2']);
});

test('an HTML file: src and href of the loaded tags and its style blocks, not comments', () => {
  const html = `<!-- <script src="old.js"></script> --><link rel="stylesheet" href="styles.css"><style>.a{background:url(a.jpg)}</style><img src='logo.png'><script src=main.js></script><a href="https://example.com">x</a>`;
  assert.deepEqual(htmlReferences(html), ['styles.css', 'logo.png', 'main.js', 'a.jpg']);
});

test('frames that name only served files that exist pass', async (t) => {
  const input = await fixture(t, {
    'panel/index.html': PAGE,
    'panel/styles.css': '@font-face { font-family: "X"; src: url("data:font/woff2;base64,AAAA") format("woff2"); } .a { background: url("icon.svg"); }',
    'panel/main.js': '',
    'panel/icon.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
    'panel/fonts/x/X.woff2': 'shipped for the service, never named by a frame',
    'service/main.js': '',
  });
  assert.deepEqual(await checkFrameFiles(input), []);
});

test('a font named by the panel stylesheet is refused: the host does not serve it, so the phone would lose the panel', async (t) => {
  const input = await fixture(t, {
    'panel/index.html': PAGE,
    'panel/styles.css': '@font-face { font-family: "X"; src: url("fonts/x/X.woff2") format("woff2"); }',
    'panel/main.js': '',
    'panel/fonts/x/X.woff2': 'wOF2',
  });
  const problems = await checkFrameFiles(input);
  assert.equal(problems.length, 1);
  assert.match(problems[0] ?? '', /^dist\/panel\/styles\.css points at fonts\/x\/X\.woff2, a file type OpenChamber does not serve/);
});

test('a missing file and a path out of the package are refused, in every frame folder', async (t) => {
  const input = await fixture(t, {
    'panel/index.html': PAGE,
    'panel/styles.css': '',
    'status/index.html': '<link rel="stylesheet" href="status.css"><script src="../panel/main.js"></script><script src="../../outside.js"></script>',
    'blocks/blocks.css': '.a { background: url("/abs.png"); }',
  });
  assert.deepEqual(await checkFrameFiles(input), [
    'dist/panel/index.html points at main.js, which is not in dist/.',
    'dist/status/index.html points at status.css, which is not in dist/.',
    'dist/status/index.html points at ../panel/main.js, which is not in dist/.',
    'dist/status/index.html points at ../../outside.js, which is outside the package.',
    'dist/blocks/blocks.css points at /abs.png, which is outside the package.',
  ]);
});

test('the built frames name only files OpenChamber serves, and the panel stylesheet carries the board fonts itself', async () => {
  assert.ok(existsSync(path.join(DIST, 'panel', 'styles.css')), 'dist/panel/styles.css is missing. Run `npm run build` first.');
  assert.deepEqual(await checkFrameFiles({ distDir: DIST }), []);
  const fonts = cssReferences(await readFile(path.join(DIST, 'panel', 'styles.css'), 'utf8')).filter((reference) => reference.startsWith('data:font/woff2;base64,'));
  assert.equal(fonts.length, 16, 'one data: URL per board face');
});
