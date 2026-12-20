// The host UI never parses markup (Phase 4 technical §A.7): every node is built with `h()` and text goes in as
// `textContent` or an attribute, so agent-written titles, notes and type names can't become elements. This scans
// every file under src/ui for the HTML sinks by their syntax (comments and string text are not code and are
// skipped): `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `DOMParser` and
// `createContextualFragment`, plus `setHTMLUnsafe` and `parseHTMLUnsafe`, which do the same job.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

const uiDir = fileURLToPath(new URL('../../src/ui/', import.meta.url));

const SINK_NAMES = new Set(['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'createContextualFragment', 'setHTMLUnsafe', 'parseHTMLUnsafe', 'DOMParser']);

/** `file:line: what` for every HTML sink in `text`. */
const htmlSinks = (file: string, text: string): string[] => {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const at = (node: ts.Node, what: string): void => {
    found.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}: ${what}`);
  };
  const visit = (node: ts.Node): void => {
    // el.innerHTML, el['innerHTML'], range.createContextualFragment(...), new DOMParser(), { innerHTML: … }.
    if (ts.isPropertyAccessExpression(node) && SINK_NAMES.has(node.name.text)) at(node, node.name.text);
    else if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression) && SINK_NAMES.has(node.argumentExpression.text)) at(node, node.argumentExpression.text);
    else if (ts.isIdentifier(node) && node.text === 'DOMParser' && !ts.isPropertyAccessExpression(node.parent)) at(node, 'DOMParser');
    else if (ts.isPropertyAssignment(node) && (ts.isIdentifier(node.name) || ts.isStringLiteralLike(node.name)) && SINK_NAMES.has(node.name.text)) at(node, node.name.text);
    // document.write / document.writeln, however `document` is reached.
    if (ts.isPropertyAccessExpression(node) && (node.name.text === 'write' || node.name.text === 'writeln') && /\bdocument$/.test(node.expression.getText(source))) at(node, `document.${node.name.text}`);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

test('the scanner finds each sink in code and ignores comments and string text', () => {
  const sample = [
    '// a comment about innerHTML is fine',
    "const note = 'set innerHTML here';",
    'el.innerHTML = value;',
    'el.outerHTML = value;',
    "el.insertAdjacentHTML('beforeend', value);",
    'document.write(value);',
    'frame.contentWindow.document.writeln(value);',
    'const parser = new DOMParser();',
    'range.createContextualFragment(value);',
    "el['innerHTML'] = value;",
    'el.setHTMLUnsafe(value);',
    "h('div', { innerHTML: value });",
  ].join('\n');
  const found = htmlSinks('sample.ts', sample);
  assert.deepEqual(
    found.map((line) => line.split(': ')[1]),
    ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'document.writeln', 'DOMParser', 'createContextualFragment', 'innerHTML', 'setHTMLUnsafe', 'innerHTML'],
  );
  assert.equal(found[0], 'sample.ts:3: innerHTML', 'the comment and the string on lines 1 and 2 are not code');
  assert.deepEqual(htmlSinks('ok.ts', "el.textContent = value;\nel.setAttribute('title', value);\nwriter.write(chunk);\n"), [], 'text, attributes and other writers are fine');
});

test('no file under src/ui parses markup', () => {
  const files = readdirSync(uiDir, { recursive: true, encoding: 'utf8' })
    .map((entry) => entry.split(path.sep).join('/'))
    .filter((entry) => /\.(ts|tsx|js|mjs)$/.test(entry) && !entry.endsWith('.d.ts'));
  assert.ok(files.length > 50, `the scan reached the UI (${files.length} files)`);
  const found = files.flatMap((file) => htmlSinks(`src/ui/${file}`, readFileSync(path.join(uiDir, file), 'utf8')));
  assert.deepEqual(found, [], `HTML sinks in host UI code:\n${found.join('\n')}`);
});
