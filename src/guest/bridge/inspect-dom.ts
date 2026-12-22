// The browser half of the inspect report's paint checks (WP-C5a, `notPlainOf` in inspect.ts): pseudo-element styles,
// the stack of elements at points of the part, its box on screen, and its size before any transform. The bridge and the
// real-Chrome test both use these, so the test runs what the frame runs.

import type { Rect } from '../../shared/types.ts';
import type { InspectEnv } from './inspect.ts';

type PaintEnv = Pick<InspectEnv<Element>, 'pseudo' | 'stacksAt' | 'viewBox' | 'viewport' | 'isPicture' | 'layoutSize'>;

const PICTURE_TAGS = new Set(['img', 'video', 'canvas', 'picture', 'object', 'embed', 'iframe', 'svg']);

/**
 * Lets `elementsFromPoint` see layers a design keeps out of the way of clicks (`pointer-events: none` still paints).
 * An adopted sheet, added and taken away in the same task: no DOM change for the design's own observers, nothing painted.
 */
const HIT_ALL = '*, *::before, *::after { pointer-events: auto !important; }';

export const paintEnvOf = (doc: Document): PaintEnv => {
  const win = doc.defaultView;
  let hitAll: CSSStyleSheet | null = null;
  return {
    pseudo: (element, which, prop) => (win === null ? '' : win.getComputedStyle(element, which).getPropertyValue(prop)),
    stacksAt: (points) => {
      if (typeof doc.elementsFromPoint !== 'function') return null;
      // A copy: `adoptedStyleSheets` is a live array, and the design's own sheets go back exactly as they were.
      const before = [...doc.adoptedStyleSheets];
      let added = false;
      try {
        if (hitAll === null && win !== null) {
          hitAll = new win.CSSStyleSheet();
          hitAll.replaceSync(HIT_ALL);
        }
        if (hitAll !== null) {
          doc.adoptedStyleSheets = [...before, hitAll];
          added = true;
        }
      } catch {
        // A browser without constructed sheets: the stacks as clicks see them.
      }
      try {
        return points.map((point) => doc.elementsFromPoint(point.x, point.y));
      } finally {
        if (added) doc.adoptedStyleSheets = before;
      }
    },
    viewBox: (element): Rect => {
      const box = element.getBoundingClientRect();
      return { x: box.left, y: box.top, w: Math.max(0, box.width), h: Math.max(0, box.height) };
    },
    viewport: () => ({ w: doc.documentElement.clientWidth, h: doc.documentElement.clientHeight }),
    isPicture: (element) => PICTURE_TAGS.has(element.localName) || (win !== null && element instanceof win.SVGElement),
    layoutSize: (element) => (win !== null && element instanceof win.HTMLElement ? { w: element.offsetWidth, h: element.offsetHeight } : null),
  };
};
