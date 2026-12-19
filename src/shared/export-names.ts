// File names for every Phase 3 export (documentation/specs/phase-3-technical.md §7, §13; requirement
// spec "Shared rules for every new export"). Pure. Names are built only from ids the design.json
// parser already checked (slug, screen and viewport ids, direction letters, version numbers), then
// cleaned for every filesystem anyway: reserved characters and control characters become `-`, a
// Windows device name gets `-file`, trailing dots and spaces go, NFC, at most 120 characters before
// the extension. The caller adds ` (2)`, ` (3)` on a clash in the export folder.

/** Characters before the extension, after cleaning. */
export const EXPORT_NAME_STEM_MAX = 120;

/** Windows device names, with or without an extension (`CON`, `com1`, `LPT9`). */
const DEVICE_NAME = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

/**
 * One cleaned file stem: NFC; `<>:"/\|?*`, control characters and bidi controls to `-`; runs of `-`
 * folded; leading and trailing dots, spaces and dashes trimmed; cut to `EXPORT_NAME_STEM_MAX`; a device
 * name suffixed `-file`; an empty result `export`.
 */
export const cleanFileStem = (raw: string): string => {
  let stem = raw
    .normalize('NFC')
    // Reserved on Windows, separators everywhere, C0 and C1 controls, bidi controls.
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f-\u009f؜‎‏‪-‮⁦-⁩]/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[\s.-]+|[\s.-]+$/g, '');
  if (stem.length > EXPORT_NAME_STEM_MAX) stem = stem.slice(0, EXPORT_NAME_STEM_MAX).replace(/[\s.-]+$/g, '');
  if (stem === '') stem = 'export';
  if (DEVICE_NAME.test(stem)) stem = `${stem}-file`;
  return stem;
};

/** What a name is made of. `letter` names an unkept direction ("payment-b"); `version` a saved version (B14-3). */
export type ExportNameParts = {
  slug: string;
  screen?: string | null;
  viewport?: string | null;
  letter?: string | null;
  version?: number | null;
};

export type ExportNameKind =
  /** One picture: `<slug>-<screen>-<viewport>.png`, or `<slug>.png` for a page with one size. */
  | 'png'
  /** The whole wall: `<slug>-wall.png`. */
  | 'wall'
  /** Every screen: `<slug>.pdf`; one screen: `<slug>-<screen>-<viewport>.pdf`. */
  | 'pdf'
  /** Several pictures in one ZIP: `<slug>-pictures.zip`. */
  | 'pictures'
  | 'pptx'
  | 'handoff';

const versionPart = (version: number | null | undefined): string => (typeof version === 'number' && Number.isInteger(version) && version > 0 ? `-v${version}` : '');

/** `<screen>[-<letter>]-<viewport>`, the part every per-artboard name shares; the parts that are absent are left out. */
const boardPart = (parts: ExportNameParts): string =>
  [parts.screen ?? null, parts.letter ? parts.letter.toLowerCase() : null, parts.viewport ?? null].filter((part): part is string => typeof part === 'string' && part !== '').join('-');

/**
 * A file name for the export folder: cleaned stem plus the kind's extension. A saved version's
 * number follows the slug (`<slug>-v12-cart-laptop.png`, B14-3 "names the file `<slug>-v12…`"); a
 * direction letter sits before the size (`payment-b-laptop`, the requirement spec's example).
 */
export const exportFileName = (kind: ExportNameKind, parts: ExportNameParts): string => {
  const board = boardPart(parts);
  const head = `${parts.slug}${versionPart(parts.version)}`;
  switch (kind) {
    case 'png':
      return `${cleanFileStem(board === '' ? head : `${head}-${board}`)}.png`;
    case 'pdf':
      return `${cleanFileStem(board === '' ? head : `${head}-${board}`)}.pdf`;
    case 'wall':
      return `${cleanFileStem(`${head}-wall`)}.png`;
    case 'pictures':
      return `${cleanFileStem(`${head}-pictures`)}.zip`;
    case 'pptx':
      return `${cleanFileStem(head)}.pptx`;
    case 'handoff':
      return `${cleanFileStem(`${parts.slug}-handoff`)}.zip`;
  }
};

/** A picture's entry name inside `<slug>-pictures.zip`: `<screen>[-<letter>]-<viewport>@<scale>x.png`. */
export const pictureEntryName = (parts: Omit<ExportNameParts, 'slug' | 'version'>, scale: number): string =>
  `${cleanFileStem(boardPart({ slug: '', ...parts }) || 'picture')}@${scale}x.png`;
