// The export probe (documentation/specs/phase-3-technical.md AD-7). Built as an IIFE
// (`__dcExportProbe`, scripts/build.mjs) and embedded in the service as `__DC_EXPORT_PROBE__`; the
// export job evaluates `__dcExportProbe.collect(options)` in an ISOLATED WORLD of each rendered
// artboard (its own globals, the page's DOM), after the page settled and before it is pictured.
//
// It only reads the DOM and answers plain data: the document height, the links (rects in document
// px with where they go, classified by the bridge's own rules), the visible copy text in DOM order,
// and the rect each asked-for comment anchor resolves to (the bridge's anchoring). The page is
// untrusted and runs in the same document, so it can lie about its own links and text; the service
// re-validates and caps everything (`src/service/export/probe-sanitize.ts`).

import type { AnchorQuery } from '../../shared/bridge-protocol.ts';
import { normalizeText, resolveAnchor } from '../bridge/anchor.ts';
import { classifyGoto, classifyLink } from '../bridge/links.ts';

/** What the job asks for. `file` is the design-relative document, so relative links resolve as on the wall. */
export type ExportProbeOptions = {
  file: string;
  links: boolean;
  copy: boolean;
  anchors: { id: string; selector: string; text: string; html: string }[];
};

type Rect = { x: number; y: number; width: number; height: number };
export type ExportProbeAnswer = {
  docHeight: number;
  links: { rect: Rect; kind: 'screen' | 'web'; target: string }[];
  copy: string[];
  anchors: { id: string; rect: Rect }[];
};

// The probe's own caps keep the answer small; the service caps again (probe-sanitize.ts).
const LINKS_MAX = 500;
const COPY_ENTRIES_MAX = 2000;
const COPY_CHARS_MAX = 20_000;
const SCAN_MAX = 20_000;
const SKIPPED_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TITLE', 'HEAD', 'OPTION']);
const BLOCK_DISPLAYS = new Set(['block', 'flex', 'grid', 'list-item', 'table', 'table-cell', 'table-caption', 'flow-root']);

const docRect = (rect: DOMRect): Rect => ({ x: rect.left + window.scrollX, y: rect.top + window.scrollY, width: rect.width, height: rect.height });

const isShown = (element: Element): boolean => {
  const check = (element as Element & { checkVisibility?: (options?: object) => boolean }).checkVisibility;
  if (typeof check === 'function') return check.call(element, { checkOpacity: true, checkVisibilityCSS: true });
  const style = getComputedStyle(element);
  return style.display !== 'none' && style.visibility !== 'hidden' && element.getClientRects().length > 0;
};

const documentHeight = (): number => Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0, document.documentElement.getBoundingClientRect().height);

const collectLinks = (file: string): ExportProbeAnswer['links'] => {
  const out: ExportProbeAnswer['links'] = [];
  const elements = document.querySelectorAll('a[href], area[href], [data-dc-goto]');
  for (let index = 0; index < elements.length && out.length < LINKS_MAX; index += 1) {
    const element = elements[index];
    if (element === undefined || !isShown(element)) continue;
    const goto = element.getAttribute('data-dc-goto');
    const action = goto !== null ? classifyGoto(goto.trim()) : classifyLink(element.getAttribute('href') ?? '', file);
    if (action.kind !== 'navigate' && action.kind !== 'external') continue;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    out.push(action.kind === 'navigate' ? { rect: docRect(rect), kind: 'screen', target: action.href } : { rect: docRect(rect), kind: 'web', target: action.url });
  }
  return out;
};

/** Visible text in DOM order, one entry per block element; labels and values of controls and pictures too. */
const collectCopy = (): string[] => {
  const out: string[] = [];
  let chars = 0;
  let line = '';
  const push = (text: string): void => {
    const clean = normalizeText(text);
    if (clean === '' || out.length >= COPY_ENTRIES_MAX || chars >= COPY_CHARS_MAX) return;
    const kept = clean.slice(0, COPY_CHARS_MAX - chars);
    out.push(kept);
    chars += kept.length;
  };
  const endLine = (): void => {
    push(line);
    line = '';
  };
  const root = document.body ?? document.documentElement;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let seen = 0;
  for (let node: Node | null = walker.currentNode; node !== null && seen < SCAN_MAX; node = walker.nextNode()) {
    seen += 1;
    if (node.nodeType === Node.TEXT_NODE) {
      const parent = node.parentElement;
      if (parent !== null && !SKIPPED_TAGS.has(parent.tagName) && isShown(parent)) line += ` ${node.textContent ?? ''}`;
      continue;
    }
    const element = node as Element;
    if (SKIPPED_TAGS.has(element.tagName)) continue;
    if (BLOCK_DISPLAYS.has(getComputedStyle(element).display)) endLine();
    if (!isShown(element)) continue;
    for (const name of ['alt', 'aria-label', 'placeholder', 'title']) {
      const value = element.getAttribute(name);
      if (value !== null) {
        endLine();
        push(value);
      }
    }
    if (element instanceof HTMLInputElement && ['button', 'submit', 'reset', 'text', 'email', 'search'].includes(element.type) && element.value !== '') {
      endLine();
      push(element.value);
    }
  }
  endLine();
  return out;
};

const collectAnchors = (anchors: ExportProbeOptions['anchors']): ExportProbeAnswer['anchors'] => {
  const out: ExportProbeAnswer['anchors'] = [];
  for (const anchor of anchors.slice(0, 200)) {
    const query: Pick<AnchorQuery, 'selector' | 'text' | 'html'> = { selector: anchor.selector, text: anchor.text, html: anchor.html };
    let match;
    try {
      match = resolveAnchor(document, query);
    } catch {
      continue; // a selector the page's DOM refuses
    }
    if (!match.found || match.element === null) continue;
    out.push({ id: anchor.id, rect: docRect(match.element.getBoundingClientRect()) });
  }
  return out;
};

/** The probe's one entry point. Never throws: a part that fails answers empty. */
export const collect = (options: ExportProbeOptions): ExportProbeAnswer => {
  const safe = <T>(work: () => T, fallback: T): T => {
    try {
      return work();
    } catch {
      return fallback;
    }
  };
  return {
    docHeight: safe(documentHeight, 0),
    links: options.links ? safe(() => collectLinks(options.file), []) : [],
    copy: options.copy ? safe(collectCopy, []) : [],
    anchors: Array.isArray(options.anchors) && options.anchors.length > 0 ? safe(() => collectAnchors(options.anchors), []) : [],
  };
};
