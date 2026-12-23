// The design font shelf (documentation/specs/design-fonts.md): eight open-licensed families the
// agent can copy into a design's `assets/fonts/` and load with `@font-face`, offline. The files
// live in `src/shared/agent/fonts/shelf/<folder>/` (each family with its OFL.txt) and
// `scripts/font-shelf.mjs` copies them into `dist/skills/design-chamber/fonts/`, beside the
// bundled skill. Pure data and header checks, no Node imports.

/** Total size cap for the shelf's font files (2 MB); the build refuses a shelf over it. */
export const FONT_SHELF_MAX_BYTES = 2_000_000;

/** Folder inside `dist/skills/design-chamber/` that holds the shelf. */
export const FONT_SHELF_FOLDER = 'fonts';

/** Unmodified Google Fonts woff2 subsets: the basic Latin range and its Latin Extended range. */
export const LATIN_UNICODE_RANGE =
  'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD';
export const LATIN_EXT_UNICODE_RANGE =
  'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF';

export type FontShelfSubset = 'latin' | 'latin-ext';
export type FontShelfWeight = '400' | '700' | '400 700';

export type FontShelfFace = {
  /** File name inside the family folder. */
  readonly file: string;
  readonly subset: FontShelfSubset;
  /** CSS font-weight value for this face: a single weight, or a variable range covering regular and bold. */
  readonly weight: FontShelfWeight;
};

export type FontShelfFamily = {
  readonly id: string;
  readonly family: string;
  /** Folder under `src/shared/agent/fonts/shelf/` and under the shipped `fonts/` folder. */
  readonly folder: string;
  /** One line: what this face is for. */
  readonly useFor: string;
  readonly faces: readonly FontShelfFace[];
};

const variable = (stem: string): readonly FontShelfFace[] => [
  { file: `${stem}-Latin.woff2`, subset: 'latin', weight: '400 700' },
  { file: `${stem}-Latin-Ext.woff2`, subset: 'latin-ext', weight: '400 700' },
];

const staticPair = (stem: string): readonly FontShelfFace[] => [
  { file: `${stem}-Regular-Latin.woff2`, subset: 'latin', weight: '400' },
  { file: `${stem}-Regular-Latin-Ext.woff2`, subset: 'latin-ext', weight: '400' },
  { file: `${stem}-Bold-Latin.woff2`, subset: 'latin', weight: '700' },
  { file: `${stem}-Bold-Latin-Ext.woff2`, subset: 'latin-ext', weight: '700' },
];

/** The shelf, in the order the guide lists it. Each family has regular and bold in latin and latin-ext. */
export const FONT_SHELF: readonly FontShelfFamily[] = Object.freeze([
  {
    id: 'instrument-sans',
    family: 'Instrument Sans',
    folder: 'instrument-sans',
    useFor: 'Neutral UI sans for product screens, forms, settings and dashboards; a clean default for most layouts.',
    faces: variable('InstrumentSans'),
  },
  {
    id: 'work-sans',
    family: 'Work Sans',
    folder: 'work-sans',
    useFor: 'Humanist sans for readable body copy, marketing pages and editorial layouts with a softer voice.',
    faces: variable('WorkSans'),
  },
  {
    id: 'bricolage-grotesque',
    family: 'Bricolage Grotesque',
    folder: 'bricolage-grotesque',
    useFor: 'Characterful display grotesque for headlines, hero type and playful brands; use at large sizes.',
    faces: variable('BricolageGrotesque'),
  },
  {
    id: 'big-shoulders',
    family: 'Big Shoulders',
    folder: 'big-shoulders',
    useFor: 'Condensed display sans for big headlines, posters, campaign stacks and tight editorial covers.',
    faces: variable('BigShoulders'),
  },
  {
    id: 'lora',
    family: 'Lora',
    folder: 'lora',
    useFor: 'Readable calligraphic serif for body text, articles, stories and warm editorial pages.',
    faces: variable('Lora'),
  },
  {
    id: 'fraunces',
    family: 'Fraunces',
    folder: 'fraunces',
    useFor: 'High-contrast display serif for expressive headlines, covers and luxury or heritage tones.',
    faces: variable('Fraunces'),
  },
  {
    id: 'ibm-plex-mono',
    family: 'IBM Plex Mono',
    folder: 'ibm-plex-mono',
    useFor: 'Monospace for code, labels, numbers, tables and technical layouts.',
    faces: staticPair('IBMPlexMono'),
  },
  {
    id: 'caveat',
    family: 'Caveat',
    folder: 'caveat',
    useFor: 'Handwritten marker for notes, annotations, callouts and personal touches; sparingly.',
    faces: variable('Caveat'),
  },
]);

const BY_ID: ReadonlyMap<string, FontShelfFamily> = new Map(FONT_SHELF.map((family) => [family.id, family]));

/** A shelf family by id, or null for anything else. */
export const fontShelfFamily = (id: string): FontShelfFamily | null => BY_ID.get(id) ?? null;

/** Every file name (faces only) of a family. */
export const fontShelfFiles = (family: FontShelfFamily): string[] => family.faces.map((face) => face.file);

/** The licence file beside every family's fonts. */
export const FONT_SHELF_LICENCE = 'OFL.txt';

/** Whether some face of `family` covers `weight` in `subset`. */
export const familyHasWeight = (family: FontShelfFamily, subset: FontShelfSubset, weight: 400 | 700): boolean =>
  family.faces.some((face) => face.subset === subset && face.weight.split(' ').map(Number).includes(weight));

// ---- WOFF2 header check (pure; used by the build and tests) ----

export type Woff2Header = {
  flavor: number;
  length: number;
  numTables: number;
  totalSfntSize: number;
  totalCompressedSize: number;
};

const UINT32_MAX = 0xffff_ffff;

const readBase128 = (bytes: Uint8Array, at: number): { value: number; next: number } | null => {
  let value = 0;
  let position = at;
  for (let i = 0; i < 5; i += 1) {
    const byte = bytes[position];
    if (byte === undefined) return null;
    if (i === 0 && byte === 0x80) return null; // leading zero
    if (value > (UINT32_MAX >>> 7)) return null;
    value = value * 128 + (byte & 0x7f);
    position += 1;
    if ((byte & 0x80) === 0) return { value, next: position };
  }
  return null;
};

const WOFF2_KNOWN_TAGS = 63; // 0..62 fixed tags; 63 means a 4-byte tag follows
const GLYF_TAG_INDEX = 10;
const LOCA_TAG_INDEX = 11;
const CFF_TAG_INDEX = 13;

/**
 * The header and table directory of a valid-looking WOFF2 file, or null when the bytes are not one:
 * matches `wOF2`, the declared length equals the byte length, a sane table count and reserved word,
 * and a table directory that fits in the file ahead of the compressed stream. Never throws.
 */
export const readWoff2Header = (bytes: Uint8Array): Woff2Header | null => {
  if (bytes.length < 48) return null;
  if (bytes[0] !== 0x77 || bytes[1] !== 0x4f || bytes[2] !== 0x46 || bytes[3] !== 0x32) return null; // "wOF2"
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const flavor = view.getUint32(4);
  const length = view.getUint32(8);
  const numTables = view.getUint16(12);
  const reserved = view.getUint16(14);
  const totalSfntSize = view.getUint32(16);
  const totalCompressedSize = view.getUint32(20);
  if (flavor === 0 || length !== bytes.length || numTables === 0 || reserved !== 0) return null;
  if (totalSfntSize === 0 || totalCompressedSize === 0) return null;
  if (numTables > 1_000) return null;
  let at = 48;
  for (let i = 0; i < numTables; i += 1) {
    const flags = bytes[at];
    if (flags === undefined) return null;
    at += 1;
    const tagIndex = flags & 0x3f;
    const transformVersion = (flags >>> 6) & 0x03;
    if (tagIndex === WOFF2_KNOWN_TAGS) {
      at += 4;
      if (at > bytes.length) return null;
    }
    const orig = readBase128(bytes, at);
    if (orig === null || orig.value === 0) return null;
    at = orig.next;
    const isGlyfOrLoca = tagIndex === GLYF_TAG_INDEX || tagIndex === LOCA_TAG_INDEX;
    const isTransform = isGlyfOrLoca ? transformVersion === 0 : transformVersion !== 0;
    if (isTransform && tagIndex !== CFF_TAG_INDEX) {
      const transformed = readBase128(bytes, at);
      // A transformed loca can be zero bytes when there are no index entries; only the read must succeed.
      if (transformed === null) return null;
      at = transformed.next;
    }
  }
  if (at + totalCompressedSize > bytes.length) return null;
  return { flavor, length, numTables, totalSfntSize, totalCompressedSize };
};

/** The one short guidance text shipped beside the shelf as `fonts/README.md`. */
export const fontShelfGuide = (): string => {
  const rows = FONT_SHELF.map((family) => `| \`${family.folder}/\` | ${family.family} | ${family.useFor} |`);
  const example = FONT_SHELF.find((family) => family.faces.some((face) => face.weight === '400 700')) ?? FONT_SHELF[0];
  const exampleName = example?.family ?? 'Instrument Sans';
  const exampleFolder = example?.folder ?? 'instrument-sans';
  const exampleStem = example?.faces[0]?.file.replace(/-(Latin|Latin-Ext)\.woff2$/, '') ?? 'InstrumentSans';
  return [
    '# Design fonts',
    '',
    'Eight open-licensed (SIL OFL 1.1) families for designs, shipped beside the design-chamber skill.',
    'Work offline: never use Google Fonts or another CDN. Copy only the family a design uses into',
    '`assets/fonts/<folder>/` together with its `OFL.txt`, then load it with `@font-face`. The design',
    'bundler inlines the woff2 files it references, so the viewer, canvas, check, look, thumbnails,',
    'single-file export and Present all draw the same face.',
    '',
    '| Folder | Family | Use for |',
    '|---|---|---|',
    ...rows,
    '',
    '## How to copy a family',
    '',
    'From this `fonts/` folder (next to the skill), copy the needed family folder as is into the',
    "design's `assets/fonts/`:",
    '',
    '```sh',
    `mkdir -p <design>/assets/fonts/${exampleFolder}`,
    `cp fonts/${exampleFolder}/* <design>/assets/fonts/${exampleFolder}/`,
    '```',
    '',
    'Keep `OFL.txt` beside the fonts. Each family carries latin (`*-Latin.woff2`) and latin-ext',
    '(`*-Latin-Ext.woff2`) files; declare both with their unicode ranges. Variable families cover',
    'regular and bold in one file (`font-weight: 400 700`); IBM Plex Mono has separate Regular and',
    'Bold files.',
    '',
    '## @font-face example',
    '',
    '```css',
    `@font-face { font-family: "${exampleName}"; font-style: normal; font-weight: 400 700;`,
    `  src: url("assets/fonts/${exampleFolder}/${exampleStem}-Latin.woff2") format("woff2");`,
    `  unicode-range: ${LATIN_UNICODE_RANGE}; }`,
    `@font-face { font-family: "${exampleName}"; font-style: normal; font-weight: 400 700;`,
    `  src: url("assets/fonts/${exampleFolder}/${exampleStem}-Latin-Ext.woff2") format("woff2");`,
    `  unicode-range: ${LATIN_EXT_UNICODE_RANGE}; }`,
    '```',
    '',
    'Then use `font-family: "' + exampleName + '", sans-serif;` (or the matching generic family) in',
    '`tokens.css` or the page styles. For IBM Plex Mono write one `@font-face` per weight',
    '(`font-weight: 400` and `font-weight: 700`) using its Regular and Bold files.',
    '',
  ].join('\n');
};
