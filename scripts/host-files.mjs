// Build step (9): what the frames reference must be a file OpenChamber serves.
//
// The host serves only a few file types out of an extension's package, and answers 404 for every other one
// (OpenChamber 2.11.1, `packages/web/server/lib/guests/package-assets.ts`, `MIME_BY_EXT`). A direct frame (the
// desktop) then just misses that file. A relay frame (the phone, a paired machine) is put together by the host's
// loader (`lib/guests/relay-document.ts`), which fetches every file the HTML and its CSS name and gives up on the
// whole frame when one of them fails: "This panel could not be loaded". So one `url()` to a font is enough to lose
// the panel on the phone. Anything else a frame needs is built into its CSS as a `data:` URL or into its script.
//
// Kept apart from build.mjs so a test can run it on a temp dist/, as board-fonts.mjs is.

import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

/** The extensions the host serves from a package, lower case. */
export const HOST_SERVED_EXTENSIONS = Object.freeze(['.html', '.js', '.css', '.svg', '.json', '.png']);

/** The folders under dist/ that hold a frame's HTML. */
export const FRAME_FOLDERS = Object.freeze(['panel', 'background', 'status', 'blocks', 'attach']);

// The host loader's own pattern for CSS: comments and strings are stepped over, `url(...)` and `@import "..."` are read.
const CSS_REFERENCE = /\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\burl\(\s*(?:"((?:\\[\s\S]|[^"\\])*)"|'((?:\\[\s\S]|[^'\\])*)'|((?:\\[\s\S]|[^)\\])*?))\s*\)|@import\s+(?:"((?:\\[\s\S]|[^"\\])*)"|'((?:\\[\s\S]|[^'\\])*)')/gi;
const HTML_COMMENT = /<!--[\s\S]*?-->/g;
const HTML_REFERENCE = /<(?:script|link|img|source|video|audio|iframe|embed|object|image|use)\b[^>]*?\s(?:src|href|data|poster|xlink:href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
const HTML_STYLE = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** Every reference in a stylesheet, as written, in order. Comments and plain strings are not references. */
export function cssReferences(css) {
  const out = [];
  for (const match of css.matchAll(CSS_REFERENCE)) {
    const value = match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5];
    if (value !== undefined) out.push(value.trim());
  }
  return out;
}

/** Every reference in an HTML file: the `src`/`href` of the tags the host loader reads, and its `<style>` blocks. */
export function htmlReferences(html) {
  const text = html.replace(HTML_COMMENT, '');
  const out = [];
  for (const match of text.matchAll(HTML_REFERENCE)) out.push((match[1] ?? match[2] ?? match[3] ?? '').trim());
  for (const match of text.matchAll(HTML_STYLE)) out.push(...cssReferences(match[1] ?? ''));
  return out;
}

/** A reference to a file of the package: not empty, not a fragment, no scheme (`data:`, `blob:`, `https:`), not `//host`. */
export const isLocalReference = (reference) => reference !== '' && !reference.startsWith('#') && !reference.startsWith('//') && !HAS_SCHEME.test(reference);

/** The path part of a local reference, without its query and fragment. */
export const referencePath = (reference) => reference.replace(/[?#].*$/, '');

/** Whether the host serves a file with this name. */
export const isHostServed = (file) => HOST_SERVED_EXTENSIONS.includes(path.posix.extname(referencePath(file)).toLowerCase());

const isFile = async (file) => {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
};

/**
 * Reads every `.html` and `.css` file at the top of each frame folder under `distDir` and answers one sentence per
 * reference the host would fail on: a file type it does not serve, a file that is not there, or a path that leaves
 * the package. Empty when every frame loads.
 */
export async function checkFrameFiles({ distDir }) {
  const problems = [];
  for (const folder of FRAME_FOLDERS) {
    const dir = path.join(distDir, folder);
    let names;
    try {
      names = (await readdir(dir, { withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => entry.name).sort();
    } catch {
      continue;
    }
    for (const name of names) {
      const kind = name.endsWith('.html') ? 'html' : name.endsWith('.css') ? 'css' : null;
      if (kind === null) continue;
      const text = await readFile(path.join(dir, name), 'utf8');
      const from = `dist/${folder}/${name}`;
      for (const reference of kind === 'html' ? htmlReferences(text) : cssReferences(text)) {
        if (!isLocalReference(reference)) continue;
        const rel = referencePath(reference);
        const target = path.resolve(dir, ...rel.split('/'));
        if (rel.startsWith('/') || rel.includes('\\') || !target.startsWith(path.resolve(distDir) + path.sep)) {
          problems.push(`${from} points at ${reference}, which is outside the package.`);
        } else if (!isHostServed(rel)) {
          problems.push(`${from} points at ${reference}, a file type OpenChamber does not serve (it serves ${HOST_SERVED_EXTENSIONS.join(', ')}). Build it into the CSS as a data: URL.`);
        } else if (!(await isFile(target))) {
          problems.push(`${from} points at ${reference}, which is not in dist/.`);
        }
      }
    }
  }
  return problems;
}
