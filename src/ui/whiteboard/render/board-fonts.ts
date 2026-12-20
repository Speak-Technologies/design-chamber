// Loading the board's bundled faces for the canvas (WB AD-2). A canvas draws with a face only once the browser has it,
// and it never asks for one on its own: the `@font-face` rules are in `styles/whiteboard-fonts.css`, and this asks
// the document's font set to fetch each face the first time an item's text uses it. When a face arrives the set
// fires `loadingdone` and the view redraws (the layout was measured from the font tables, so nothing moves).

import { faceInfo, type FaceId } from '../../../shared/board/fonts/faces.ts';

const asked = new WeakMap<Document, Set<FaceId>>();

/** Start loading every face in `faces` that this document has not asked for yet. Never throws; a missing file leaves the fallback font. */
export const ensureFaces = (doc: Document, faces: Iterable<FaceId>): void => {
  const fonts = doc.fonts;
  if (!fonts || typeof fonts.load !== 'function') return;
  let known = asked.get(doc);
  if (!known) {
    known = new Set();
    asked.set(doc, known);
  }
  for (const id of faces) {
    if (known.has(id)) continue;
    known.add(id);
    const info = faceInfo(id);
    if (info === null) continue;
    fonts.load(`${info.italic ? 'italic ' : ''}${info.weight} 16px "${info.family}"`).catch(() => undefined);
  }
};
