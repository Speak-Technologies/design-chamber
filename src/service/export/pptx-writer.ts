// A slide deck as a minimal PresentationML package, written by hand on the repo's ZIP writer
// (documentation/specs/phase-3-technical.md AD-6, B15-3; requirement spec §15 "PPTX export", owner
// decision D9). Each slide is one full-bleed picture of a screen; under it, hidden by it, a title
// placeholder holding the screen title, so the outline, the slide sorter and screen readers name the
// slide; speaker notes hold the screen title and its description when asked for; a link in the
// picture to another screen in the deck is a transparent hotspot that jumps to that slide.
//
// No dependency: every part is a string built here, every text through `xmlText`, part names fixed
// (never from design content), and every part the relationships name is in the list with a content
// type. The pictures are not held here: each `ZipSource.read` reads its staged PNG only when the
// writer reaches that entry, so memory holds one picture at a time.

import {
  PPTX_NOTES_MAX,
  PPTX_SLIDE_EMU_MIN,
  PPTX_SLIDE_LONG_EMU,
  PPTX_SLIDES_MAX,
  PPTX_TITLE_MAX,
} from '../../shared/limits.ts';
import type { ZipSource } from '../zip.ts';
import type { CssRect } from './contracts.ts';

/** A link on a slide: where it sits in the picture (CSS px of the viewport) and the slide it opens (0-based). */
export type PptxLink = { rect: CssRect; slide: number };

export type PptxSlide = {
  /** The screen title: the slide's title (outline, sorter, screen readers). */
  title: string;
  /** The picture's alt text: "<Design title>, <screen title>". */
  alt: string;
  /** The staged PNG of the visible area; null makes a placeholder slide that says `placeholder`. */
  picture: { read: () => Promise<Buffer> } | null;
  /** Shown on a slide with no picture: "Couldn't render Payment at Laptop". */
  placeholder: string;
  /** The screen's description from design.json (notes only); empty when it has none. */
  description: string;
  links: readonly PptxLink[];
};

export type PptxDeck = {
  /** The design title: the deck's title in its properties. */
  title: string;
  /** The viewport's CSS size: the slide's aspect, and the space link rects are in. */
  cssWidth: number;
  cssHeight: number;
  /** Speaker notes on (each slide gets a notes page) or off (no notes part at all). */
  notes: boolean;
  slides: readonly PptxSlide[];
  /** When the deck was made (core properties). */
  now: Date;
};

// ---- text ----

/**
 * Characters that never go into the file: those XML 1.0 forbids (C0 controls but tab, newline and
 * carriage return; U+FFFE and U+FFFF; lone surrogates) and the bidi controls a title could use to
 * reorder what a reader sees.
 */
const FORBIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿؜‎‏‪-‮⁦-⁩]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/** At most `max` characters, never cutting a surrogate pair in half. */
const capChars = (text: string, max: number): string => {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
};

const escapeXml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/** Text cleaned for the file: forbidden characters removed; with `lines`, line breaks kept as `\n`, else every run of white space one space. */
const cleanText = (value: string, max: number, lines: boolean): string => {
  const stripped = value.replace(FORBIDDEN, '');
  const shaped = lines
    ? stripped
        .replace(/\r\n?/g, '\n')
        .replace(/[\t ]+/g, ' ')
        .split('\n')
        .map((line) => line.trim())
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
    : stripped.replace(/\s+/g, ' ').trim();
  return capChars(shaped, max);
};

/**
 * One line of text ready for an XML attribute or element (pure): forbidden and bidi characters
 * removed, white space collapsed, at most `max` characters (default `PPTX_TITLE_MAX`), escaped.
 */
export const xmlText = (value: string, max: number = PPTX_TITLE_MAX): string => escapeXml(cleanText(value, max, false));

// ---- geometry ----

/** EMU: 914 400 per inch. */
export type EmuRect = { x: number; y: number; cx: number; cy: number };

/**
 * The slide size for a viewport (pure, AD-6): the long side `PPTX_SLIDE_LONG_EMU`, the short side by
 * the viewport's aspect, at least `PPTX_SLIDE_EMU_MIN`. `letterboxed` says the aspect was more
 * extreme than that allows, so the picture does not fill the slide.
 */
export const slideSize = (cssWidth: number, cssHeight: number): { cx: number; cy: number; letterboxed: boolean } => {
  const w = Math.max(1, cssWidth);
  const h = Math.max(1, cssHeight);
  const short = Math.round((PPTX_SLIDE_LONG_EMU * Math.min(w, h)) / Math.max(w, h));
  const clamped = Math.max(PPTX_SLIDE_EMU_MIN, short);
  return w >= h ? { cx: PPTX_SLIDE_LONG_EMU, cy: clamped, letterboxed: clamped !== short } : { cx: clamped, cy: PPTX_SLIDE_LONG_EMU, letterboxed: clamped !== short };
};

/** Where the picture sits: as large as fits with its own aspect, centred (full bleed unless letterboxed). */
export const pictureRect = (slide: { cx: number; cy: number }, cssWidth: number, cssHeight: number): EmuRect => {
  const w = Math.max(1, cssWidth);
  const h = Math.max(1, cssHeight);
  const scale = Math.min(slide.cx / w, slide.cy / h);
  const cx = Math.min(slide.cx, Math.round(w * scale));
  const cy = Math.min(slide.cy, Math.round(h * scale));
  return { x: Math.round((slide.cx - cx) / 2), y: Math.round((slide.cy - cy) / 2), cx, cy };
};

/** A link's hotspot on the slide: its CSS rect scaled into the picture's place; null when nothing is left. */
const linkRect = (link: CssRect, picture: EmuRect, cssWidth: number, cssHeight: number): EmuRect | null => {
  const sx = picture.cx / Math.max(1, cssWidth);
  const sy = picture.cy / Math.max(1, cssHeight);
  const x = Math.round(picture.x + link.x * sx);
  const y = Math.round(picture.y + link.y * sy);
  const right = Math.min(picture.x + picture.cx, Math.round(picture.x + (link.x + link.width) * sx));
  const bottom = Math.min(picture.y + picture.cy, Math.round(picture.y + (link.y + link.height) * sy));
  if (!(right > x && bottom > y)) return null;
  return { x, y, cx: right - x, cy: bottom - y };
};

const xfrm = (rect: EmuRect): string => `<a:xfrm><a:off x="${rect.x}" y="${rect.y}"/><a:ext cx="${rect.cx}" cy="${rect.cy}"/></a:xfrm>`;

// ---- parts ----

const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const PML_NS = `xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"`;
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const CT = 'application/vnd.openxmlformats-officedocument.presentationml';

const REL_TYPES = {
  officeDocument: `${REL}/officeDocument`,
  core: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties',
  app: `${REL}/extended-properties`,
  slideMaster: `${REL}/slideMaster`,
  slideLayout: `${REL}/slideLayout`,
  slide: `${REL}/slide`,
  notesMaster: `${REL}/notesMaster`,
  notesSlide: `${REL}/notesSlide`,
  theme: `${REL}/theme`,
  presProps: `${REL}/presProps`,
  viewProps: `${REL}/viewProps`,
  tableStyles: `${REL}/tableStyles`,
  image: `${REL}/image`,
} as const;

/** Content types by part name (Overrides); `.png`, `.xml` and `.rels` are Defaults. */
const CONTENT_TYPES = {
  presentation: `${CT}.presentation.main+xml`,
  slideMaster: `${CT}.slideMaster+xml`,
  slideLayout: `${CT}.slideLayout+xml`,
  slide: `${CT}.slide+xml`,
  notesMaster: `${CT}.notesMaster+xml`,
  notesSlide: `${CT}.notesSlide+xml`,
  presProps: `${CT}.presProps+xml`,
  viewProps: `${CT}.viewProps+xml`,
  tableStyles: `${CT}.tableStyles+xml`,
  theme: 'application/vnd.openxmlformats-officedocument.theme+xml',
  core: 'application/vnd.openxmlformats-package.core-properties+xml',
  app: 'application/vnd.openxmlformats-officedocument.extended-properties+xml',
} as const;

type Rel = { id: string; type: string; target: string };

const relsXml = (rels: readonly Rel[]): string =>
  `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.map((rel) => `<Relationship Id="${rel.id}" Type="${rel.type}" Target="${rel.target}"/>`).join('')}</Relationships>`;

/** The first slide id; PowerPoint wants 256 or more. */
export const FIRST_SLIDE_ID = 256;
/** Master and layout ids share one space from 2^31. */
const MASTER_ID = 2147483648;
const LAYOUT_ID = 2147483649;

const GROUP_HEAD = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const WHITE_BG = '<p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>';
const CLR_MAP = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';
const MASTER_MAPPING = '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>';

const level1 = (size: number, bold: boolean): string =>
  `<a:lvl1pPr algn="l"><a:defRPr sz="${size}"${bold ? ' b="1"' : ''}><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl1pPr>`;

const paragraphs = (lines: readonly string[]): string =>
  lines.map((line) => (line === '' ? '<a:p><a:endParaRPr lang="en-US" dirty="0"/></a:p>' : `<a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>${escapeXml(line)}</a:t></a:r></a:p>`)).join('') || '<a:p><a:endParaRPr lang="en-US" dirty="0"/></a:p>';

const titleShape = (id: number, rect: EmuRect | null, text: string | null): string =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Title ${id}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>` +
  `<p:spPr>${rect === null ? '' : `${xfrm(rect)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`}</p:spPr>` +
  `<p:txBody><a:bodyPr anchor="t"/><a:lstStyle/>${text === null ? '<a:p><a:endParaRPr lang="en-US" dirty="0"/></a:p>' : paragraphs([text])}</p:txBody></p:sp>`;

/** The title's place: a band at the top of the picture, so the picture covers it and it never shows beside a letterboxed one. */
const titleRect = (picture: EmuRect): EmuRect => ({ x: picture.x, y: picture.y, cx: picture.cx, cy: Math.max(1, Math.min(picture.cy, Math.round(picture.cy / 6))) });

/** The theme: fonts and colours only, with the format scheme every consumer expects (three of each style). */
const themeXml = (name: string): string => {
  const solid = (clr: string): string => `<a:solidFill><a:schemeClr val="${clr}"/></a:solidFill>`;
  const line = (w: number): string => `<a:ln w="${w}" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/><a:miter lim="800000"/></a:ln>`;
  const font = (face: string): string => `<a:latin typeface="${face}"/><a:ea typeface=""/><a:cs typeface=""/>`;
  return (
    `${XML_HEAD}<a:theme xmlns:a="${NS_A}" name="${name}"><a:themeElements>` +
    '<a:clrScheme name="Design Chamber"><a:dk1><a:srgbClr val="18181B"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="3F3F46"/></a:dk2><a:lt2><a:srgbClr val="F4F4F5"/></a:lt2>' +
    '<a:accent1><a:srgbClr val="2563EB"/></a:accent1><a:accent2><a:srgbClr val="16A34A"/></a:accent2><a:accent3><a:srgbClr val="D97706"/></a:accent3><a:accent4><a:srgbClr val="DC2626"/></a:accent4><a:accent5><a:srgbClr val="7C3AED"/></a:accent5><a:accent6><a:srgbClr val="0891B2"/></a:accent6>' +
    '<a:hlink><a:srgbClr val="2563EB"/></a:hlink><a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink></a:clrScheme>' +
    `<a:fontScheme name="Design Chamber"><a:majorFont>${font('Calibri')}</a:majorFont><a:minorFont>${font('Calibri')}</a:minorFont></a:fontScheme>` +
    '<a:fmtScheme name="Design Chamber">' +
    `<a:fillStyleLst>${solid('phClr')}${solid('phClr')}${solid('phClr')}</a:fillStyleLst>` +
    `<a:lnStyleLst>${line(6350)}${line(12700)}${line(19050)}</a:lnStyleLst>` +
    '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>' +
    `<a:bgFillStyleLst>${solid('phClr')}${solid('phClr')}${solid('phClr')}</a:bgFillStyleLst>` +
    '</a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>'
  );
};

/** W3CDTF without fractions: `2026-12-19T10:00:00Z`. */
const w3cdtf = (date: Date): string => {
  const valid = Number.isFinite(date.getTime()) ? date : new Date(0);
  return `${valid.toISOString().slice(0, 19)}Z`;
};

/** The notes text: the screen title, a blank line, the description (AD-6), within `PPTX_NOTES_MAX`. */
export const notesLines = (title: string, description: string): string[] => {
  const head = cleanText(title, PPTX_TITLE_MAX, false);
  const body = cleanText(description, Math.max(0, PPTX_NOTES_MAX - head.length - 2), true);
  return body === '' ? [head] : [head, '', ...body.split('\n')];
};

/** A sentence for a slide whose picture could not be made, as plain lines. */
const placeholderLines = (text: string): string[] => [cleanText(text, PPTX_TITLE_MAX, false)];

export class PptxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PptxError';
  }
}

/**
 * The package's entries in writing order, for `writeZipFile` (AD-6). Pure apart from each picture's
 * `read`, which is called by the ZIP writer when it reaches that entry. Throws `PptxError` for a deck
 * no consumer could open (no slides, more than `PPTX_SLIDES_MAX`, a link to a slide that is not in it).
 */
export const buildPptxEntries = (deck: PptxDeck): ZipSource[] => {
  const count = deck.slides.length;
  if (count === 0) throw new PptxError('A deck needs at least one slide.');
  if (count > PPTX_SLIDES_MAX) throw new PptxError(`A deck holds at most ${PPTX_SLIDES_MAX} slides.`);
  for (const slide of deck.slides) for (const link of slide.links) if (!Number.isInteger(link.slide) || link.slide < 0 || link.slide >= count) throw new PptxError('A slide links to a slide that is not in the deck.');

  const size = slideSize(deck.cssWidth, deck.cssHeight);
  const picture = pictureRect(size, deck.cssWidth, deck.cssHeight);
  const full: EmuRect = { x: 0, y: 0, cx: size.cx, cy: size.cy };
  const text = (name: string, xml: string): ZipSource => ({ name, read: async () => Buffer.from(xml, 'utf8') });
  const entries: ZipSource[] = [];
  const overrides: { part: string; type: string }[] = [];
  const add = (name: string, type: string | null, xml: string): void => {
    entries.push(text(name, xml));
    if (type !== null) overrides.push({ part: `/${name}`, type });
  };

  // Images are numbered by slide; a placeholder slide has none.
  const imageOf = deck.slides.map((slide, index) => (slide.picture === null ? null : `image${index + 1}.png`));

  // ---- package level ----
  add('_rels/.rels', null, relsXml([
    { id: 'rId1', type: REL_TYPES.officeDocument, target: 'ppt/presentation.xml' },
    { id: 'rId2', type: REL_TYPES.core, target: 'docProps/core.xml' },
    { id: 'rId3', type: REL_TYPES.app, target: 'docProps/app.xml' },
  ]));
  add('docProps/core.xml', CONTENT_TYPES.core,
    `${XML_HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
    `<dc:title>${xmlText(deck.title)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${w3cdtf(deck.now)}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${w3cdtf(deck.now)}</dcterms:modified></cp:coreProperties>`);
  add('docProps/app.xml', CONTENT_TYPES.app,
    `${XML_HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Slides>${count}</Slides><Notes>${deck.notes ? count : 0}</Notes><Application>Design Chamber</Application></Properties>`);

  // ---- presentation ----
  const presRels: Rel[] = [{ id: 'rId1', type: REL_TYPES.slideMaster, target: 'slideMasters/slideMaster1.xml' }];
  if (deck.notes) presRels.push({ id: 'rId2', type: REL_TYPES.notesMaster, target: 'notesMasters/notesMaster1.xml' });
  const slideRelId = (index: number): string => `rId${10 + index}`;
  deck.slides.forEach((_, index) => presRels.push({ id: slideRelId(index), type: REL_TYPES.slide, target: `slides/slide${index + 1}.xml` }));
  presRels.push(
    { id: 'rId3', type: REL_TYPES.presProps, target: 'presProps.xml' },
    { id: 'rId4', type: REL_TYPES.viewProps, target: 'viewProps.xml' },
    { id: 'rId5', type: REL_TYPES.theme, target: 'theme/theme1.xml' },
    { id: 'rId6', type: REL_TYPES.tableStyles, target: 'tableStyles.xml' },
  );
  add('ppt/presentation.xml', CONTENT_TYPES.presentation,
    `${XML_HEAD}<p:presentation ${PML_NS} saveSubsetFonts="1">` +
    `<p:sldMasterIdLst><p:sldMasterId id="${MASTER_ID}" r:id="rId1"/></p:sldMasterIdLst>` +
    (deck.notes ? '<p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst>' : '') +
    `<p:sldIdLst>${deck.slides.map((_, index) => `<p:sldId id="${FIRST_SLIDE_ID + index}" r:id="${slideRelId(index)}"/>`).join('')}</p:sldIdLst>` +
    `<p:sldSz cx="${size.cx}" cy="${size.cy}"/><p:notesSz cx="6858000" cy="9144000"/>` +
    `<p:defaultTextStyle>${level1(1800, false)}</p:defaultTextStyle></p:presentation>`);
  add('ppt/_rels/presentation.xml.rels', null, relsXml(presRels));
  add('ppt/presProps.xml', CONTENT_TYPES.presProps, `${XML_HEAD}<p:presentationPr ${PML_NS}/>`);
  add('ppt/viewProps.xml', CONTENT_TYPES.viewProps, `${XML_HEAD}<p:viewPr ${PML_NS}><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>`);
  add('ppt/tableStyles.xml', CONTENT_TYPES.tableStyles, `${XML_HEAD}<a:tblStyleLst xmlns:a="${NS_A}" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`);
  add('ppt/theme/theme1.xml', CONTENT_TYPES.theme, themeXml('Design Chamber'));

  // ---- master and layout: one title placeholder where the slides put theirs ----
  const masterTitle = titleRect(picture);
  add('ppt/slideMasters/slideMaster1.xml', CONTENT_TYPES.slideMaster,
    `${XML_HEAD}<p:sldMaster ${PML_NS}><p:cSld>${WHITE_BG}<p:spTree>${GROUP_HEAD}${titleShape(2, masterTitle, null)}</p:spTree></p:cSld>${CLR_MAP}` +
    `<p:sldLayoutIdLst><p:sldLayoutId id="${LAYOUT_ID}" r:id="rId1"/></p:sldLayoutIdLst>` +
    `<p:txStyles><p:titleStyle>${level1(2800, true)}</p:titleStyle><p:bodyStyle>${level1(1800, false)}</p:bodyStyle><p:otherStyle>${level1(1800, false)}</p:otherStyle></p:txStyles></p:sldMaster>`);
  add('ppt/slideMasters/_rels/slideMaster1.xml.rels', null, relsXml([
    { id: 'rId1', type: REL_TYPES.slideLayout, target: '../slideLayouts/slideLayout1.xml' },
    { id: 'rId2', type: REL_TYPES.theme, target: '../theme/theme1.xml' },
  ]));
  add('ppt/slideLayouts/slideLayout1.xml', CONTENT_TYPES.slideLayout,
    `${XML_HEAD}<p:sldLayout ${PML_NS} type="titleOnly" preserve="1"><p:cSld name="Title Only"><p:spTree>${GROUP_HEAD}${titleShape(2, null, null)}</p:spTree></p:cSld>${MASTER_MAPPING}</p:sldLayout>`);
  add('ppt/slideLayouts/_rels/slideLayout1.xml.rels', null, relsXml([{ id: 'rId1', type: REL_TYPES.slideMaster, target: '../slideMasters/slideMaster1.xml' }]));

  // ---- notes master (only with notes), on its own theme as consumers expect ----
  if (deck.notes) {
    const imageArea: EmuRect = { x: 685800, y: 685800, cx: 5486400, cy: 3429000 };
    const bodyArea: EmuRect = { x: 685800, y: 4343400, cx: 5486400, cy: 4114800 };
    add('ppt/theme/theme2.xml', CONTENT_TYPES.theme, themeXml('Design Chamber Notes'));
    add('ppt/notesMasters/notesMaster1.xml', CONTENT_TYPES.notesMaster,
      `${XML_HEAD}<p:notesMaster ${PML_NS}><p:cSld>${WHITE_BG}<p:spTree>${GROUP_HEAD}` +
      `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr><p:spPr>${xfrm(imageArea)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr></p:sp>` +
      `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" sz="quarter" idx="3"/></p:nvPr></p:nvSpPr><p:spPr>${xfrm(bodyArea)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US" dirty="0"/></a:p></p:txBody></p:sp>` +
      `</p:spTree></p:cSld>${CLR_MAP}<p:notesStyle>${level1(1200, false)}</p:notesStyle></p:notesMaster>`);
    add('ppt/notesMasters/_rels/notesMaster1.xml.rels', null, relsXml([{ id: 'rId1', type: REL_TYPES.theme, target: '../theme/theme2.xml' }]));
  }

  // ---- slides ----
  deck.slides.forEach((slide, index) => {
    const n = index + 1;
    const rels: Rel[] = [{ id: 'rId1', type: REL_TYPES.slideLayout, target: '../slideLayouts/slideLayout1.xml' }];
    const title = cleanText(slide.title, PPTX_TITLE_MAX, false) || `Slide ${n}`;
    const shapes: string[] = [];
    // The title first, so everything after it is drawn over it (z-order is document order).
    shapes.push(titleShape(2, slide.picture === null ? titleRect(full) : titleRect(picture), title));
    let nextId = 3;
    const image = imageOf[index];
    if (image !== null && image !== undefined) {
      rels.push({ id: 'rId2', type: REL_TYPES.image, target: `../media/${image}` });
      shapes.push(
        `<p:pic><p:nvPicPr><p:cNvPr id="${nextId}" name="Picture ${nextId}" descr="${xmlText(slide.alt)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>` +
          `<p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>` +
          `<p:spPr>${xfrm(picture)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`,
      );
      nextId += 1;
      // B15-3: a hotspot over each link to another slide. A fill at full transparency, not no fill:
      // PowerPoint only takes a click inside a shape that has a fill.
      const targetRel = new Map<number, string>();
      for (const link of slide.links) {
        if (link.slide === index) continue;
        const rect = linkRect(link.rect, picture, deck.cssWidth, deck.cssHeight);
        if (rect === null) continue;
        let relId = targetRel.get(link.slide);
        if (relId === undefined) {
          relId = `rId${10 + targetRel.size}`;
          targetRel.set(link.slide, relId);
          rels.push({ id: relId, type: REL_TYPES.slide, target: `slide${link.slide + 1}.xml` });
        }
        shapes.push(
          `<p:sp><p:nvSpPr><p:cNvPr id="${nextId}" name="Link ${nextId}"><a:hlinkClick r:id="${relId}" action="ppaction://hlinksldjump"/></p:cNvPr><p:cNvSpPr/><p:nvPr/></p:nvSpPr>` +
            `<p:spPr>${xfrm(rect)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="FFFFFF"><a:alpha val="0"/></a:srgbClr></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>`,
        );
        nextId += 1;
      }
    } else {
      const box: EmuRect = { x: Math.round(size.cx / 10), y: Math.round(size.cy / 3), cx: Math.round((size.cx * 8) / 10), cy: Math.round(size.cy / 3) };
      shapes.push(
        `<p:sp><p:nvSpPr><p:cNvPr id="${nextId}" name="Text ${nextId}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>` +
          `<p:txBody><a:bodyPr wrap="square" anchor="ctr"/><a:lstStyle/>${paragraphs(placeholderLines(slide.placeholder))}</p:txBody></p:sp>`,
      );
      nextId += 1;
    }
    if (deck.notes) rels.push({ id: 'rId3', type: REL_TYPES.notesSlide, target: `../notesSlides/notesSlide${n}.xml` });
    add(`ppt/slides/slide${n}.xml`, CONTENT_TYPES.slide, `${XML_HEAD}<p:sld ${PML_NS}><p:cSld><p:spTree>${GROUP_HEAD}${shapes.join('')}</p:spTree></p:cSld>${MASTER_MAPPING}</p:sld>`);
    add(`ppt/slides/_rels/slide${n}.xml.rels`, null, relsXml(rels));

    if (deck.notes) {
      add(`ppt/notesSlides/notesSlide${n}.xml`, CONTENT_TYPES.notesSlide,
        `${XML_HEAD}<p:notes ${PML_NS}><p:cSld><p:spTree>${GROUP_HEAD}` +
        '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>' +
        `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${paragraphs(notesLines(title, slide.description))}</p:txBody></p:sp>` +
        `</p:spTree></p:cSld>${MASTER_MAPPING}</p:notes>`);
      add(`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`, null, relsXml([
        { id: 'rId1', type: REL_TYPES.notesMaster, target: '../notesMasters/notesMaster1.xml' },
        { id: 'rId2', type: REL_TYPES.slide, target: `../slides/slide${n}.xml` },
      ]));
    }
  });

  // ---- pictures last: each read only when the ZIP writer reaches it ----
  deck.slides.forEach((slide, index) => {
    const image = imageOf[index];
    if (slide.picture === null || image === null || image === undefined) return;
    const source = slide.picture;
    entries.push({ name: `ppt/media/${image}`, read: () => source.read() });
  });

  // [Content_Types].xml first, as consumers read it before anything else.
  const types =
    `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>' +
    `${overrides.map((entry) => `<Override PartName="${entry.part}" ContentType="${entry.type}"/>`).join('')}</Types>`;
  return [text('[Content_Types].xml', types), ...entries];
};
