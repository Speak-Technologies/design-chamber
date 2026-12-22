// The pictures of the asset groups, for the panel's tiles and the cover (Phase 4 S1, S5). The service has no route for one
// file, and the specimen board already carries every logo and group picture as `<img src="data:image/…;base64,…">` (the
// bundler makes the data URL), so the panel reads those addresses as text, the way it reads the icons
// (`system-assets-model.ts`). The board is never parsed into the page: only a data URL of a picture type is ever kept,
// and it is only ever used as an `<img>`, so no markup or script of a file runs. Pure: no DOM.

export type PictureMap = ReadonlyMap<string, string>;

/** Only a base64 picture data URL is ever taken, so nothing else can reach an `src`. */
const DATA_URL = /^data:image\/(?:svg\+xml|png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
const IMG_TAG = /<img\b[^>]*>/g;
const CLASS = /\bclass="([^"]*)"/;
const SRC = /\bsrc="([^"]*)"/;
const VALUE = '<div class="dc-value">';
/** How far past a picture its file name is looked for: a card's own text, never the next card's. */
const NAME_REACH = 1200;

const ENTITIES: Readonly<Record<string, string>> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x27;': "'" };
const decode = (text: string): string => text.replace(/&(?:amp|lt|gt|quot|#39|#x27);/g, (entity) => ENTITIES[entity] ?? entity);

/**
 * The picture of each logo and group file the board drew, by the file's base name (the board prints it under the picture).
 * A file the board could not draw has no picture, and is missing from the map. The first picture of a name wins.
 */
export const assetPictures = (boardHtml: string): Map<string, string> => {
  const pictures = new Map<string, string>();
  for (const match of boardHtml.matchAll(IMG_TAG)) {
    const tag = match[0];
    const classes = CLASS.exec(tag)?.[1]?.split(/\s+/) ?? [];
    if (!classes.includes('dc-logo')) continue;
    const src = SRC.exec(tag)?.[1];
    if (src === undefined || !DATA_URL.test(src)) continue;
    const after = match.index + tag.length;
    const at = boardHtml.indexOf(VALUE, after);
    if (at < 0 || at - after > NAME_REACH) continue;
    const from = at + VALUE.length;
    const end = boardHtml.indexOf('</div>', from);
    if (end < 0) continue;
    const name = decode(boardHtml.slice(from, end));
    if (name !== '' && !pictures.has(name)) pictures.set(name, src);
  }
  return pictures;
};
