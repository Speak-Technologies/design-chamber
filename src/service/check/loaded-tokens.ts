// What one screen loads that says what its tokens are worth (documentation/specs/borrowed-features.md, item 5b): read for
// the live file check, which offers "Use this token", and again for op `use-token` before it writes. Only files the bundler
// already read for this screen are read here, through the same contained source.

import path from 'node:path';

import { cssRegionsOf } from '../../shared/css-edit.ts';
import { BUNDLE_CSS_DEPTH_MAX } from '../../shared/limits.ts';
import { scanHtml, startTagAttributes } from '../../shared/source-edit.ts';
import { COPY_DIR } from '../../shared/system-copy.ts';
import type { LoadedTokens } from '../../shared/token-use.ts';
import { classifyRef, cssInertSpans, IMPORT_RE, type BundleInput, type FileSource } from '../bundle.ts';

const DESIGN_TOKENS = 'tokens.css';
const SYSTEM_TOKENS = `${COPY_DIR}/tokens.css`;

/** Sheets one screen may pull in, counted each time one is imported; past it nothing is said. */
const SHEETS_MAX = 1_000;

/** A `media` attribute that is always on for a screen. */
const isAlwaysOn = (media: string | null): boolean => ['', 'all', 'screen'].includes((media ?? '').trim().toLowerCase());

type Import = { at: number; rel: string; plain: boolean };
type Imports = { found: Import[]; /** Its blocks and comments all end inside it, so the sheet that imports it goes on as written. */ closed: boolean };

/** The design files a stylesheet imports, as the bundler finds them (none inside a comment or a string). `plain`: not in a block, without a condition or a layer. */
const importsOf = (css: string, folder: string, root: string): Imports => {
  const found: Import[] = [];
  const inert = cssInertSpans(css);
  const pattern = new RegExp(IMPORT_RE.source, IMPORT_RE.flags);
  let span = 0;
  // Braces outside comments and strings, read once as the imports come in order.
  let depth = 0;
  let stray = false;
  let readTo = 0;
  let readSpan = 0;
  const readUntil = (end: number): void => {
    while (readTo < end) {
      const [from, to] = inert[readSpan] ?? [css.length, css.length];
      for (; readTo < Math.min(from, end); readTo += 1) {
        const char = css.charAt(readTo);
        if (char === '\\') readTo += 1;
        else if (char === '{') depth += 1;
        else if (char === '}') {
          depth -= 1;
          if (depth < 0) stray = true;
        }
      }
      if (readTo >= from && readTo < end) {
        readTo = Math.max(readTo, to);
        readSpan += 1;
      }
    }
  };
  for (let match = pattern.exec(css); match !== null; match = pattern.exec(css)) {
    while (span < inert.length && (inert[span]?.[1] ?? 0) <= match.index) span += 1;
    const around = inert[span];
    if (around !== undefined && around[0] <= match.index) {
      pattern.lastIndex = around[1];
      continue;
    }
    const ref = classifyRef(match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5] ?? '', folder, root);
    readUntil(match.index);
    if (ref.kind === 'local') found.push({ at: match.index, rel: ref.rel, plain: depth === 0 && !stray && (match[6] ?? '').trim() === '' });
  }
  readUntil(css.length);
  const last = inert.at(-1);
  const openComment = last !== undefined && last[1] === css.length && css.startsWith('/*', last[0]) && (last[1] - last[0] < 4 || !css.endsWith('*/'));
  return { found, closed: depth === 0 && !stray && !openComment };
};

const folderOf = (rel: string): string => {
  const dir = path.posix.dirname(rel);
  return dir === '.' ? '' : dir;
};

/** The stylesheets a screen brings in itself, in order: its `<link>`s and the `@import`s of its `<style>`s. Null when one applies only sometimes. */
const directSheets = (html: string, folder: string, root: string): string[] | null => {
  const tree = scanHtml(html);
  const attrsOf = (index: number): ((name: string) => string | null) => {
    const attrs = startTagAttributes(html, tree.elements[index]?.startTag[0] ?? 0) ?? [];
    return (name) => {
      const attr = attrs.find((one) => one.name === name);
      return attr === undefined ? null : attr.value === null ? '' : html.slice(attr.value[0], attr.value[1]);
    };
  };
  const found: { at: number; rel: string }[] = [];
  const styleAt = new Map<number, number>();
  for (const [index, element] of tree.elements.entries()) {
    if (element.tag === 'style') styleAt.set(element.inner[0], index);
    if (element.tag !== 'link') continue;
    const valueOf = attrsOf(index);
    const rels = (valueOf('rel') ?? '').toLowerCase().split(/\s+/);
    const ref = classifyRef(valueOf('href') ?? '', folder, root);
    if (ref.kind !== 'local' || !rels.includes('stylesheet')) continue;
    for (let parent = element.parent; parent !== -1; parent = tree.elements[parent]?.parent ?? -1) if (['template', 'noscript'].includes(tree.elements[parent]?.tag ?? '')) return null;
    if (!isAlwaysOn(valueOf('media')) || valueOf('disabled') !== null || rels.includes('alternate')) return null;
    found.push({ at: element.startTag[0], rel: ref.rel });
  }
  for (const [from, to] of cssRegionsOf(html, 'html', tree)) {
    const imports = importsOf(html.slice(from, to), folder, root).found;
    if (imports.length === 0) continue;
    if (!isAlwaysOn(attrsOf(styleAt.get(from) ?? -1)('media')) || imports.some((one) => !one.plain)) return null;
    for (const one of imports) found.push({ at: from + one.at, rel: one.rel });
  }
  return found.sort((a, b) => a.at - b.at).map((sheet) => sheet.rel);
};

/** Every stylesheet of the screen in the order it applies, each import before the sheet that imports it. Null when one applies only sometimes, or there are too many. */
const sheetsInOrder = (direct: readonly string[], texts: ReadonlyMap<string, string>, root: string): string[] | null => {
  const importsIn = new Map<string, Imports>();
  const order: string[] = [];
  let visits = 0;
  const visit = (rel: string, stack: readonly string[]): boolean => {
    visits += 1;
    if (visits > SHEETS_MAX || stack.length > BUNDLE_CSS_DEPTH_MAX) return false;
    const css = texts.get(rel);
    if (css === undefined || stack.includes(rel)) return true;
    const imports = importsIn.get(rel) ?? importsOf(css, folderOf(rel), root);
    importsIn.set(rel, imports);
    if ((stack.length > 0 && !imports.closed) || imports.found.some((one) => !one.plain) || !imports.found.every((one) => visit(one.rel, [...stack, rel]))) return false;
    order.push(rel);
    return true;
  };
  return direct.every((rel) => visit(rel, [])) ? order : null;
};

/**
 * The token files a screen applies as stylesheets, and the other stylesheets and scripts its bundle read. Null when it can't be
 * said which tokens the screen has: it frames another page (whose files are among the same inputs), a stylesheet applies only
 * sometimes, or a token file was read but is no stylesheet of this screen (a preload).
 */
export const loadedTokensOf = async (source: FileSource, entryRel: string, html: string, inputs: readonly Pick<BundleInput, 'rel'>[]): Promise<LoadedTokens | null> => {
  const rels = inputs.map((input) => input.rel).filter((rel) => rel !== entryRel);
  if (rels.some((rel) => /\.x?html?$/i.test(rel))) return null;
  const tokenFiles = [SYSTEM_TOKENS, DESIGN_TOKENS].filter((rel) => rels.includes(rel));
  if (tokenFiles.length === 0) return null;
  const direct = directSheets(html, folderOf(entryRel), source.root);
  if (direct === null) return null;
  const texts = new Map<string, string>();
  for (const rel of rels) {
    if (!/\.(?:css|m?js|svg)$/i.test(rel)) continue;
    const file = await source.read(rel);
    // Read when the bundle was made and gone now: nothing certain to say.
    if (file === null) return null;
    texts.set(rel, file.bytes.toString('utf8'));
  }
  const order = sheetsInOrder(direct, texts, source.root);
  if (order === null || !tokenFiles.every((rel) => order.includes(rel))) return null;
  return {
    system: texts.get(SYSTEM_TOKENS) ?? null,
    design: texts.get(DESIGN_TOKENS) ?? null,
    designLast: order.lastIndexOf(DESIGN_TOKENS) > order.lastIndexOf(SYSTEM_TOKENS),
    others: [...texts].filter(([rel]) => !tokenFiles.includes(rel)).map(([, text]) => text),
  };
};
