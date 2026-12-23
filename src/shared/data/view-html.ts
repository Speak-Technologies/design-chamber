// The check's document of a data view (documentation/specs/phase-4-data-technical.md AD-D24 item 2): `viewPlanHtml`
// draws `planDataView`'s plan as one script-free HTML document, so the agent sees the page as the user does with no
// Design Chamber window and no service (the `dc` CLI draws it in offline Chrome). The window's `data-view.ts` draws the
// same plan with the DOM backend; nothing here decides a box, a column or a size of its own.
//
// What the document holds, and why it is safe to serve as a trusted document:
// - our own markup only: a closed list of tags and attribute names (`write` throws on any other, a programming error),
//   every text and attribute value through the board backend's escapers (`xmlText` / `xmlAttr`, which also remove
//   control, bidi and noncharacter code points); a `style` attribute only ever holds numbers we computed;
// - the charts as inline SVG from the scene's string backend (`sceneToSvg`: its own closed writer, colours resolved
//   from the palette as checked hex);
// - a `<meta>` CSP that blocks everything but our inline style (`DATA_VIEW_DOCUMENT_CSP`); no script, no link, no
//   `href`, no `src`, no `url()`, no import, no font file (the system sans the scene's estimator assumes);
// - part ids reach an attribute only when they match `DATA_ID_PATTERN`; probe markers are fixed `data-dc-k` names.
// Where the window has a control (a part's ⋯ menu, a state's one action, a number's button), the document has the
// words only: a picture cannot be pressed. Everything else is the window's markup and classes, styled by the window's
// own rules (`view-css.ts`).
//
// Pure, no DOM, no Node, no clock: the same plan, results and options give the same string.

import type { PartResult } from '../api.ts';
import { DATA_ID_PATTERN } from '../limits.ts';
import { xmlAttr, xmlText } from '../board/scene/svg-backend.ts';
import { DATA_CHECK_STAND_IN_TOKENS, paletteHostOf, type ChromeTokens } from './chrome-tokens.ts';
import { resultNotes, sceneInputOf, textNodesOf } from './result-read.ts';
import { formatValue } from './scene/format.ts';
import { layoutPart } from './scene/layout.ts';
import { chartPalette, type PaletteScheme, type PaletteSystemToken } from './scene/palette.ts';
import { sceneToSvg } from './scene/scene-svg.ts';
import { textWidth } from './scene/text-width.ts';
import type { Scene, SceneMeasures } from './scene/types.ts';
import type { TextNode } from './types.ts';
import { dataViewCss } from './view-css.ts';
import { DATA_VIEW_METRICS, planFingerprint, type PlannedPart, type ViewPlan } from './view-plan.ts';

/** The document's own CSP: nothing loads and nothing runs; only our inline style applies (no picture, no font file). */
export const DATA_VIEW_DOCUMENT_CSP = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src 'none'; font-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'";

export type ViewHtmlOptions = {
  scheme: PaletteScheme;
  /** The chrome tokens to draw with; none: the scheme's stand-in set (`DATA_CHECK_STAND_IN_TOKENS`). */
  tokens?: ChromeTokens | null;
  /** The page's design system copy as palette tokens (AD-D16 rule 1); none: the series come from the tokens. */
  system?: readonly PaletteSystemToken[] | null;
  /** The locale and zone the plan was made with (numbers and dates in the scenes). */
  locale?: string;
  timeZone?: string;
};

// ---- the writer ----

const TAGS: ReadonlySet<string> = new Set(['html', 'head', 'meta', 'title', 'style', 'body', 'div', 'header', 'main', 'section', 'h1', 'h2', 'h3', 'p', 'span', 'ul', 'li', 'strong', 'em', 'br']);
const VOID: ReadonlySet<string> = new Set(['meta', 'br']);
const ATTRS: ReadonlySet<string> = new Set([
  'lang',
  'charset',
  'http-equiv',
  'name',
  'content',
  'class',
  'role',
  'aria-label',
  'data-scheme',
  'data-view',
  'data-dc-part',
  'data-dc-row',
  'data-dc-k',
  'data-kind',
  'data-state',
  'data-tone',
  'data-style',
  'data-tight',
  'style',
]);

type Attr = readonly [string, string];

/** The one place HTML is written: the tag and every attribute name checked, every value escaped. */
const write = (tag: string, attrs: readonly Attr[], children = ''): string => {
  if (!TAGS.has(tag)) throw new Error(`view-html: tag ${tag} is not allowed`);
  let out = `<${tag}`;
  for (const [name, value] of attrs) {
    if (!ATTRS.has(name)) throw new Error(`view-html: attribute ${name} is not allowed`);
    out += ` ${name}="${xmlAttr(value)}"`;
  }
  return VOID.has(tag) ? `${out}>` : `${out}>${children}</${tag}>`;
};

/** Text for the page: line breaks and tabs read as spaces (as the window's text does), then escaped. */
const text = (value: string): string => xmlText(value.replace(/[\t\n\r]+/g, ' '));

const num = (n: number): string => {
  const rounded = Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
  return String(Object.is(rounded, -0) ? 0 : rounded);
};
/** A `style` value from numbers only. */
const box = (entries: readonly (readonly ['left' | 'top' | 'width' | 'height', number, 'px' | '%'])[]): Attr => ['style', entries.map(([k, v, unit]) => `${k}: ${num(v)}${unit}`).join('; ')];

// ---- what each part draws ----

/** A body shorter than this has room for one line of a state's sentence (the window's `MESSAGE_ROOM`). */
const MESSAGE_ROOM = 100;
/** A part whose numbers came back in a shape this build can't read (the window imports it: one text for both). */
export const SHAPE_UNREADABLE = 'Couldn’t draw this part: its numbers came back in a shape Design Chamber can’t read yet.';
const CANT_DRAW = 'Couldn’t draw this part.';

type Body =
  | { kind: 'skeleton' }
  | { kind: 'message'; text: string; tight: boolean }
  | { kind: 'text'; nodes: TextNode[] | null }
  | { kind: 'scene'; scene: Scene; notes: string[] };

type DrawnPart = { part: PlannedPart; body: Body; ownAsOf: string | null; cut: boolean };

/** Each part's body, as the window's part card decides it (`src/ui/data/part-card.ts` `update`). */
const drawParts = (plan: ViewPlan, results: readonly PartResult[] | null, options: Pick<ViewHtmlOptions, 'locale' | 'timeZone'>): DrawnPart[] => {
  // As the window merges an answer: by part id, a later result for the same part wins.
  const byPart = new Map<string, PartResult>();
  for (const result of Array.isArray(results) ? results : []) if (typeof result?.part === 'string') byPart.set(result.part, result);
  return plan.parts.map((part): DrawnPart => {
    const data = byPart.get(part.id)?.data ?? null;
    const ownAsOf = part.asOf !== null && part.asOf !== plan.header.asOf ? part.asOf : null;
    const message = (words: string): Body => ({ kind: 'message', text: words, tight: part.scene.height < MESSAGE_ROOM });
    if (part.state === 'loading') return { part, body: { kind: 'skeleton' }, ownAsOf, cut: false };
    if (part.kind === 'text' && part.state === 'ok') return { part, body: { kind: 'text', nodes: textNodesOf(data) }, ownAsOf, cut: false };
    if (part.state !== 'ok') return { part, body: message(part.message ?? CANT_DRAW), ownAsOf, cut: false };
    const input = sceneInputOf(part, data);
    if (input === null) return { part, body: message(SHAPE_UNREADABLE), ownAsOf, cut: false };
    const scene = layoutPart(input, { width: part.scene.width, height: part.scene.height, ...(options.locale ? { locale: options.locale } : {}), ...(options.timeZone ? { timeZone: options.timeZone } : {}) });
    const notes = resultNotes(data);
    return { part, body: { kind: 'scene', scene, notes }, ownAsOf, cut: notes.length > 0 };
  });
};

// ---- drawing ----

const SKELETON_BARS = [40, 65, 50, 80, 60, 90, 70, 55, 75, 45];

/** The window's skeleton of a part's shape (`part-card.ts` `skeletonOf`). */
const skeletonHtml = (part: PlannedPart): string => {
  let inner = '';
  switch (part.kind) {
    case 'number':
      inner = write('span', [['class', 'dc-skel dc-data-skel-value']]) + write('span', [['class', 'dc-skel dc-data-skel-line']]);
      if (part.sparkline) inner += write('span', [['class', 'dc-skel dc-data-skel-spark']]);
      break;
    case 'donut':
      inner = write('span', [['class', 'dc-data-skel-ring']]);
      break;
    case 'table':
    case 'text': {
      const lines = Math.max(1, Math.min(8, Math.floor(part.scene.height / 32)));
      for (let i = 0; i < lines; i += 1) inner += write('span', [['class', 'dc-skel dc-data-skel-row'], box([['width', i % 3 === 2 ? 60 : 100, '%']])]);
      break;
    }
    default:
      for (const height of SKELETON_BARS) inner += write('span', [['class', 'dc-skel dc-data-skel-bar'], box([['height', height, '%']])]);
  }
  return write('div', [['class', 'dc-data-skel'], ['data-kind', part.kind]], inner);
};

const styled = (node: Exclude<TextNode, { t: 'break' }>, inner: string): string => {
  let out = inner;
  if (node.italic) out = write('em', [], out);
  if (node.bold) out = write('strong', [], out);
  return out;
};

/** One text node as the window draws it, with words where the window has a link or a value button. */
const nodeHtml = (node: TextNode, options: Pick<ViewHtmlOptions, 'locale' | 'timeZone'>): string => {
  switch (node.t) {
    case 'break':
      return write('br', []);
    case 'text':
      return styled(node, text(node.text));
    case 'link':
      return styled(node, write('span', [['class', 'dc-data-link']], text(node.text)));
    case 'value': {
      const shown = formatValue(node.value, node.format, { locale: options.locale ?? 'en-US', ...(options.timeZone ? { timeZone: options.timeZone } : {}) });
      return styled(node, write('span', [['class', 'dc-data-mark dc-data-text-value'], ['data-dc-k', 'value']], text(shown)));
    }
    default:
      return '';
  }
};

const bodyHtml = (drawn: DrawnPart, palette: ReturnType<typeof chartPalette>, options: Pick<ViewHtmlOptions, 'locale' | 'timeZone'>): string => {
  const { part, body } = drawn;
  switch (body.kind) {
    case 'skeleton':
      return skeletonHtml(part);
    case 'message':
      return write('div', [['class', 'dc-data-part-message'], ['data-tight', String(body.tight)], ['data-dc-k', 'message']], write('p', [['class', 'dc-data-part-text']], text(body.text)));
    case 'text': {
      const style = part.textStyle ?? 'body';
      const tag = style === 'heading' ? 'h3' : 'p';
      const lines = body.nodes === null ? part.text.map((line) => write(tag, [], text(line))).join('') : write(tag, [], body.nodes.map((node) => nodeHtml(node, options)).join(''));
      return write('div', [['class', 'dc-data-text'], ['data-style', style]], lines);
    }
    case 'scene':
      return write('div', [['class', 'dc-data-scene'], ['data-kind', body.scene.kind], box([['width', Math.max(1, body.scene.width), 'px'], ['height', Math.max(1, body.scene.height), 'px']])], sceneToSvg(body.scene, palette));
  }
};

const partHtml = (drawn: DrawnPart, palette: ReturnType<typeof chartPalette>, options: Pick<ViewHtmlOptions, 'locale' | 'timeZone'>): string => {
  const { part } = drawn;
  const attrs: Attr[] = [['class', 'dc-data-part']];
  if (DATA_ID_PATTERN.test(part.id)) attrs.push(['data-dc-part', part.id]);
  attrs.push(['data-dc-row', String(part.row)], ['data-kind', part.kind], ['data-state', part.state], ['role', 'group'], ['aria-label', part.label]);
  attrs.push(box([['left', part.box.x, 'px'], ['top', part.box.y, 'px'], ['width', part.box.width, 'px'], ['height', part.box.height, 'px']]));
  let head = '';
  if (part.kind !== 'text') {
    head = write(
      'header',
      [['class', 'dc-data-part-head']],
      write('h2', [['class', 'dc-data-part-title'], ['data-dc-k', 'title']], text(part.title)) +
        (drawn.ownAsOf !== null ? write('span', [['class', 'dc-data-part-asof']], text(drawn.ownAsOf)) : '') +
        (part.stale ? write('span', [['class', 'dc-data-chip'], ['data-tone', 'warning']], 'Stale') : '') +
        (drawn.cut ? write('span', [['class', 'dc-data-chip'], ['data-tone', 'info']], 'Not all shown') : ''),
    );
  }
  const body = write('div', [['class', 'dc-data-part-body'], box([['height', part.scene.height, 'px']])], bodyHtml(drawn, palette, options));
  return write('section', attrs, head + body);
};

const headerHtml = (plan: ViewPlan): string => {
  const { header } = plan;
  const meta =
    (plan.view.kind !== 'dashboard' ? write('span', [['class', 'dc-data-viewname']], text(header.viewName)) : '') +
    (header.asOf !== null ? write('span', [['class', 'dc-data-asof']], text(header.asOf)) : '') +
    (header.staleChip !== null ? write('span', [['class', 'dc-data-chip'], ['data-tone', 'warning']], text(header.staleChip)) : '');
  const bar = write(
    'header',
    [['class', 'dc-toolbar dc-data-bar'], ['data-dc-k', 'header']],
    write('div', [['class', 'dc-toolbar-group']], write('h1', [['class', 'dc-title-text dc-data-title']], text(header.title))) + (meta === '' ? '' : write('div', [['class', 'dc-toolbar-group']], write('div', [['class', 'dc-data-meta']], meta))),
  );
  const chips =
    header.filters.length === 0
      ? ''
      : write(
          'ul',
          [['class', 'dc-data-chips'], ['data-dc-k', 'chips'], ['aria-label', 'Filters on this page']],
          header.filters.map((chip) => write('li', [['class', 'dc-data-filter']], text(`${chip.label}: ${chip.value}`))).join(''),
        );
  const story =
    header.story === null
      ? ''
      : write(
          'div',
          [['class', 'dc-data-story']],
          (header.story.title !== null ? write('p', [['class', 'dc-data-story-title']], text(header.story.title)) : '') +
            header.story.text
              .split('\n')
              .filter(Boolean)
              .map((line) => write('p', [], text(line)))
              .join(''),
        );
  return bar + chips + story;
};

/** The sentence under the grid when the plan left parts out (the window imports it: one text for both). */
export const omittedNote = (left: number): string => `${left} ${left === 1 ? 'part of this page is' : 'parts of this page are'} not shown: a newer Design Chamber is needed for ${left === 1 ? 'it' : 'them'}, or the page has more than it can show.`;

/**
 * The plan as one HTML document (AD-D24). `results` are the ones the plan was made from (`null` while loading: every
 * part is its skeleton). The document is `plan.width` wide; its grid is `plan.height` tall under the header.
 */
export const viewPlanHtml = (plan: ViewPlan, results: readonly PartResult[] | null, options: ViewHtmlOptions): string =>
  documentHtml([{ plan, results }], options, { title: plan.header.title, fingerprint: planFingerprint(plan), notes: [] });

/** What `documentHtml` draws: each view's plan and the results it was made from. */
export type DrawnView = { plan: ViewPlan; results: readonly PartResult[] | null };

/** One view's block: its header and its grid (or its one sentence), `plan.width` wide. */
const viewHtml = (view: DrawnView, scheme: PaletteScheme, palette: ReturnType<typeof chartPalette>, drawOptions: Pick<ViewHtmlOptions, 'locale' | 'timeZone'>): string => {
  const { plan, results } = view;
  let main: string;
  if (plan.empty !== null) {
    main = write('div', [['class', 'dc-data-screen'], ['data-dc-k', 'message']], write('p', [['class', 'dc-data-screen-text']], text(plan.empty.message)));
  } else {
    const parts = drawParts(plan, results, drawOptions)
      .map((drawn) => partHtml(drawn, palette, drawOptions))
      .join('');
    main = write('main', [['class', 'dc-data-grid'], box([['height', plan.height, 'px']])], parts);
    if (plan.omitted.parts > 0) main += write('p', [['class', 'dc-data-note']], text(omittedNote(plan.omitted.parts)));
  }
  return write('div', [['class', 'dc-app dc-data-view'], ['data-scheme', scheme], ['data-view', plan.view.kind], box([['width', plan.width, 'px']])], headerHtml(plan) + main);
};

/**
 * One document of one or more views, in order, with the same head, CSP and style as `viewPlanHtml` (which is this with
 * one view and its plan fingerprint). `notes` are our own sentences, drawn above the first view as page notes.
 */
const documentHtml = (views: readonly DrawnView[], options: ViewHtmlOptions, extra: { title: string; fingerprint: string | null; notes: readonly string[] }): string => {
  const scheme: PaletteScheme = options.scheme === 'dark' ? 'dark' : 'light';
  const tokens = options.tokens ?? DATA_CHECK_STAND_IN_TOKENS[scheme];
  const palette = chartPalette({ system: options.system ?? null, host: paletteHostOf(tokens), scheme });
  const drawOptions = { ...(options.locale ? { locale: options.locale } : {}), ...(options.timeZone ? { timeZone: options.timeZone } : {}) };
  const head =
    write('meta', [['charset', 'utf-8']]) +
    write('meta', [['http-equiv', 'Content-Security-Policy'], ['content', DATA_VIEW_DOCUMENT_CSP]]) +
    write('meta', [['name', 'color-scheme'], ['content', scheme]]) +
    (extra.fingerprint !== null ? write('meta', [['name', 'dc-plan'], ['content', extra.fingerprint]]) : '') +
    write('title', [], text(extra.title)) +
    write('style', [], dataViewCss({ tokens, scheme }));
  const notes = extra.notes.map((note) => write('p', [['class', 'dc-data-note'], ['role', 'note']], text(note))).join('');
  const body = notes + views.map((view) => viewHtml(view, scheme, palette, drawOptions)).join('');
  return `<!doctype html>${write('html', [['lang', 'en'], ['data-scheme', scheme]], write('head', [], head) + write('body', [], body))}`;
};

/**
 * The single-file snapshot (AD-D19 `data-html`, the static variant): every view in `views` (the dashboard, then the
 * story steps) as one script-free document under the same CSP as the check's, with `notes` (the snapshot's date line)
 * above them. Nothing loads and nothing runs: no script, no link, no address, the charts inline SVG.
 */
export const snapshotHtml = (views: readonly DrawnView[], options: ViewHtmlOptions, extra: { title: string; notes: readonly string[] }): string =>
  documentHtml(views, options, { title: extra.title, fingerprint: null, notes: extra.notes });

// ---- estimates ----

export type DataPartEstimate = {
  id: string;
  ref: string | null;
  kind: PlannedPart['kind'];
  state: PlannedPart['state'];
  row: number;
  title: string;
  /** What the part's body draws. */
  drawn: Body['kind'];
  /** The card's title row: the title does not fit beside its As of and chips (CSS cuts it with an ellipsis). */
  titleCut: boolean;
  /** The scene's own estimates (cut labels, legend lines, hidden columns, clipped numbers); null when no scene. */
  measures: SceneMeasures | null;
  /** The scene's cap sentences and the engine's notes. */
  notes: string[];
  /** A text part with more lines than its box holds. */
  textClipped: boolean;
  /** A state's sentence on a short card that is cut to one line. */
  messageCut: boolean;
};

export type DataViewEstimates = {
  width: number;
  columns: ViewPlan['columns'];
  header: { titleCut: boolean; chips: number; chipLines: number };
  parts: DataPartEstimate[];
};

/** What one text part's words come to, as one string per paragraph (a value as it is shown). */
const textParagraphs = (part: PlannedPart, nodes: TextNode[] | null, options: Pick<ViewHtmlOptions, 'locale' | 'timeZone'>): string[] => {
  if (nodes === null) return part.text;
  const out: string[] = [''];
  for (const node of nodes) {
    if (node.t === 'break') out.push('');
    else {
      const words = node.t === 'value' ? formatValue(node.value, node.format, { locale: options.locale ?? 'en-US', ...(options.timeZone ? { timeZone: options.timeZone } : {}) }) : node.text;
      out[out.length - 1] += words;
    }
  }
  return out;
};

/** Lines a paragraph list wraps to at `width`, with the plan's own estimator (the average advance of a character). */
const linesAt = (paragraphs: readonly string[], width: number, size: number): number => {
  const perLine = Math.max(1, Math.floor(width / (size * DATA_VIEW_METRICS.text.advance)));
  let lines = 0;
  for (const paragraph of paragraphs) lines += Math.max(1, Math.ceil(Array.from(paragraph.slice(0, 200_000)).length / perLine));
  return lines;
};

/**
 * The layout estimates the check turns into findings when there is no browser (AD-D24 "Findings"): per part, in the
 * plan's order, whether its title is cut, what its scene measured, whether its words overflow; and for the header,
 * how many lines the filter chips take. `fontSize` is the root size the document is drawn at (default 14 px).
 */
export const dataViewEstimates = (plan: ViewPlan, results: readonly PartResult[] | null, options: Pick<ViewHtmlOptions, 'locale' | 'timeZone'> & { fontSize?: number }): DataViewEstimates => {
  const fs = typeof options.fontSize === 'number' && options.fontSize >= 8 && options.fontSize <= 32 ? options.fontSize : 14;
  const drawOptions = { ...(options.locale ? { locale: options.locale } : {}), ...(options.timeZone ? { timeZone: options.timeZone } : {}) };
  const chipPad = 16 + 2;
  const chipGap = 8;
  const chipRoom = Math.max(1, plan.width - 24);
  let chipLines = plan.header.filters.length === 0 ? 0 : 1;
  let used = 0;
  for (const chip of plan.header.filters) {
    const w = Math.min(chipRoom, textWidth(`${chip.label}: ${chip.value}`, 0.75 * fs) + chipPad);
    if (used > 0 && used + chipGap + w > chipRoom) {
      chipLines += 1;
      used = w;
    } else used += (used > 0 ? chipGap : 0) + w;
  }
  const metaW = (plan.header.asOf !== null ? textWidth(plan.header.asOf, 0.75 * fs) + 8 : 0) + (plan.header.staleChip !== null ? 60 : 0);
  const headerTitleCut = textWidth(plan.header.title, 0.9375 * fs, 700) > plan.width - 24 - (metaW > 0 ? metaW + 16 : 0);

  const parts = plan.empty !== null ? [] : drawParts(plan, results, drawOptions);
  return {
    width: plan.width,
    columns: plan.columns,
    header: { titleCut: headerTitleCut, chips: plan.header.filters.length, chipLines },
    parts: parts.map(({ part, body, ownAsOf, cut }): DataPartEstimate => {
      const inner = part.scene.width;
      // The title row: the As of shows on a card wider than 340 px inside (the window's container query); chips keep their size.
      const chipW = (words: string): number => textWidth(words, 0.6875 * fs, 700) + 16 + 8;
      const reserved = (ownAsOf !== null && inner > 340 ? textWidth(ownAsOf, 0.6875 * fs) + 8 : 0) + (part.stale ? chipW('Stale') + 10 : 0) + (cut ? chipW('Not all shown') : 0);
      const titleW = textWidth(part.title, 0.8125 * fs, 700);
      const titleRoom = Math.max(Math.min(inner * 0.55, titleW), inner - reserved);
      const style = DATA_VIEW_METRICS.text[part.textStyle ?? 'body'];
      const textClipped = body.kind === 'text' && linesAt(textParagraphs(part, body.nodes, drawOptions), Math.max(1, inner), style.size) * style.line > part.scene.height + 0.5;
      const messageCut = body.kind === 'message' && body.tight && textWidth(body.text, 0.8125 * fs) > inner;
      return {
        id: part.id,
        ref: part.ref,
        kind: part.kind,
        state: part.state,
        row: part.row,
        title: part.title,
        drawn: body.kind,
        titleCut: part.kind !== 'text' && titleW > titleRoom + 0.5,
        measures: body.kind === 'scene' ? { ...body.scene.measures } : null,
        notes: body.kind === 'scene' ? [...body.scene.notes, ...body.notes] : [],
        textClipped,
        messageCut,
      };
    }),
  };
};
