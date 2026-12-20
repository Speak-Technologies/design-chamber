// One apostrophe style in the UI's own sentences: the curly one (’), as 400 of them already use. A straight one inside a
// word ("isn't") next to a curly one ("didn’t") on the same screen reads as a mistake. Text from the service passes
// through `curlyApostrophes` (model/format.ts) before it is shown. `attach/attach-styles.ts` is CSS, not copy.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

import { curlyApostrophes } from '../../src/ui/model/format.ts';

const uiDir = fileURLToPath(new URL('../../src/ui/', import.meta.url));
const SKIPPED = new Set(['attach/attach-styles.ts']);
const STRAIGHT_IN_WORD = /[A-Za-z]'[a-z]/;

/** `file:line: text` for every string piece in `text` with a straight apostrophe inside a word. */
const straightStrings = (file: string, text: string): string[] => {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    const isText = ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node);
    if (isText && STRAIGHT_IN_WORD.test(node.text)) found.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}: ${node.text.slice(0, 100)}`);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

test('the scanner finds a straight apostrophe in a word and ignores quotes and curly ones', () => {
  assert.equal(straightStrings('s.ts', "const a = \"can't\"; const b = 'didn\\'t';").length, 2);
  assert.equal(straightStrings('s.ts', "const a = 'didn’t'; const b = \"[data-x='y']\"; const c = 'say \"hi\"';").length, 0);
});

test('no UI string has a straight apostrophe inside a word', () => {
  const files = readdirSync(uiDir, { recursive: true, encoding: 'utf8' })
    .map((entry) => entry.split(path.sep).join('/'))
    .filter((entry) => entry.endsWith('.ts') && !SKIPPED.has(entry));
  assert.ok(files.length > 50, 'the UI tree was found');
  const found = files.flatMap((entry) => straightStrings(entry, readFileSync(path.join(uiDir, entry), 'utf8')));
  assert.deepEqual(found, [], 'use the curly apostrophe (’) in these sentences');
});

test('curlyApostrophes turns a straight apostrophe between letters into the curly one and leaves quotes alone', () => {
  assert.equal(curlyApostrophes("brief.mov isn't a picture, so it wasn't added."), 'brief.mov isn’t a picture, so it wasn’t added.');
  assert.equal(curlyApostrophes("Use 'quotes' here"), "Use 'quotes' here");
});
