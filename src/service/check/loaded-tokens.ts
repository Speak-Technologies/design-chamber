// What one screen loads that says what its tokens are worth (documentation/specs/borrowed-features.md, item 5b): read for
// the live file check, which offers "Use this token", and again for op `use-token` before it writes. Only files the bundler
// already read for this screen are read here, through the same contained source.

import path from 'node:path';

import { cssRegionsOf } from '../../shared/css-edit.ts';
import { scanHtml, startTagAttributes } from '../../shared/source-edit.ts';
import { COPY_DIR } from '../../shared/system-copy.ts';
import type { LoadedTokens } from '../../shared/token-use.ts';
import type { BundleInput, FileSource } from '../bundle.ts';

const DESIGN_TOKENS = 'tokens.css';
const SYSTEM_TOKENS = `${COPY_DIR}/tokens.css`;

/** An `@import` of a tokens.css with something after its address: a media query, a layer, a `supports()`. */
const CONDITIONAL_IMPORT = /@import\s+(?:url\(\s*)?["']?[^"')\s;]{0,200}tokens\.css["']?\s*\)?\s*[^;\s"')]/i;

const isLocalRef = (ref: string): boolean => !/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(ref);

/** The stylesheets a screen brings in itself, in order: its `<link>`s and the `@import`s of its `<style>`s. Null when one applies only sometimes. */
const directSheets = (html: string, folder: string): string[] | null => {
  const tree = scanHtml(html);
  const relOf = (ref: string): string => path.posix.normalize(path.posix.join(folder, ref.trim().split(/[?#]/)[0] ?? ''));
  const found: { at: number; rel: string }[] = [];
  for (const element of tree.elements) {
    if (element.tag !== 'link') continue;
    const attrs = startTagAttributes(html, element.startTag[0]) ?? [];
    const valueOf = (name: string): string | null => {
      const attr = attrs.find((one) => one.name === name);
      return attr === undefined ? null : attr.value === null ? '' : html.slice(attr.value[0], attr.value[1]);
    };
    const href = valueOf('href');
    if (href === null || !isLocalRef(href) || !(valueOf('rel') ?? '').toLowerCase().split(/\s+/).includes('stylesheet')) continue;
    for (let parent = element.parent; parent !== -1; parent = tree.elements[parent]?.parent ?? -1) if (['template', 'noscript'].includes(tree.elements[parent]?.tag ?? '')) return null;
    if (!['', 'all', 'screen'].includes((valueOf('media') ?? '').trim().toLowerCase()) || valueOf('disabled') !== null || /\balternate\b/i.test(valueOf('rel') ?? '')) return null;
    found.push({ at: element.startTag[0], rel: relOf(href) });
  }
  for (const [from, to] of cssRegionsOf(html, 'html', tree)) {
    for (const match of html.slice(from, to).matchAll(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?\s*([^;]{0,200});/gi)) {
      if ((match[2] ?? '').trim() !== '') return null;
      if (isLocalRef(match[1] ?? '')) found.push({ at: from + match.index, rel: relOf(match[1] ?? '') });
    }
  }
  return found.sort((a, b) => a.at - b.at).map((sheet) => sheet.rel);
};

/**
 * The token files among what a screen's bundle read, and the other stylesheets and scripts it read. Null when it can't be
 * said which tokens the screen has: it frames another page (whose files are among the same inputs), or a stylesheet applies only
 * sometimes.
 */
export const loadedTokensOf = async (source: FileSource, entryRel: string, html: string, inputs: readonly Pick<BundleInput, 'rel'>[]): Promise<LoadedTokens | null> => {
  const rels = inputs.map((input) => input.rel).filter((rel) => rel !== entryRel);
  if (rels.some((rel) => /\.x?html?$/i.test(rel))) return null;
  const hasSystem = rels.includes(SYSTEM_TOKENS);
  const hasDesign = rels.includes(DESIGN_TOKENS);
  if (!hasSystem && !hasDesign) return null;
  const direct = directSheets(html, path.posix.dirname(entryRel));
  if (direct === null) return null;
  const textOf = async (rel: string): Promise<string | null> => (await source.read(rel))?.bytes.toString('utf8') ?? null;
  const system = hasSystem ? await textOf(SYSTEM_TOKENS) : null;
  const design = hasDesign ? await textOf(DESIGN_TOKENS) : null;
  // Read when the bundle was made and gone now: nothing certain to say.
  if ((hasSystem && system === null) || (hasDesign && design === null)) return null;
  const others: string[] = [];
  for (const rel of rels) {
    if (rel === SYSTEM_TOKENS || rel === DESIGN_TOKENS || !/\.(?:css|m?js|svg)$/i.test(rel)) continue;
    const text = await textOf(rel);
    if (text === null) return null;
    others.push(text);
  }
  if ([design ?? '', ...others].some((text) => CONDITIONAL_IMPORT.test(text))) return null;
  // The system's tokens usually come through `system/system.css`, which imports them.
  const lastSystem = direct.map((rel) => rel.startsWith(`${COPY_DIR}/`)).lastIndexOf(true);
  const lastDesign = direct.lastIndexOf(DESIGN_TOKENS);
  // Its own file linked after the system's, or its own file importing the system's: an import comes before the rest of a file.
  const designLast = lastDesign !== -1 && (lastSystem !== -1 ? lastDesign > lastSystem : /@import[^;]*system\/tokens\.css/i.test((design ?? '').slice(0, 4_096)));
  return { system, design, designLast, others };
};
