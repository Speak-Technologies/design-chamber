// The whiteboard's file, `board.json` (documentation/specs/phase-4-whiteboard-technical.md AD-4): the types of
// schema `design-chamber/board@1`, the operations a save sends (AD-7), and the closed lists of names they use.
// Types and constants only; parsing, writing and merging live beside this file (parse.ts, serialize.ts,
// ops.ts, rebase.ts). Pure, no Node imports: the service, the guest, the UI and the `dc` CLI import it.
//
// Unknown keys and unknown item types are kept (AD-4): every object below is "open", so a key this build
// does not name reads as `unknown` and is written back in its original order. An item whose `type` is not
// in `BOARD_ITEM_TYPES` is an `UnknownBoardItem`; narrow on `type` only after checking it is a known one.
//
// Ids follow `BOARD_ID_PATTERN` (limits.ts) and are unique across pages, items and topics; writer ids follow
// `BOARD_WRITER_ID_PATTERN`. Every number and length is capped in limits.ts, section "Phase 4: whiteboard".

import type { JsonObject, JsonValue, Rect } from '../types.ts';

// ---- closed names ----

/** Every item type of schema @1, by the slice that draws it (W1 sticky to connector, W2 media and tables, W3 ink, ...). */
export const BOARD_ITEM_TYPES = Object.freeze([
  'sticky',
  'text',
  'shape',
  'section',
  'group',
  'connector',
  'mindmap',
  'image',
  'video',
  'table',
  'stroke',
  'sticker',
  'emoji',
  'dot',
  'linkcard',
  'illustration',
  'widget',
  'embed',
  'data-part',
] as const);
export type BoardItemType = (typeof BOARD_ITEM_TYPES)[number];

/** `schema` of any version: `design-chamber/board@<n>`. A number above 1 opens read only (AD-4 Versions of the format). */
export const BOARD_SCHEMA_PATTERN = /^design-chamber\/board@([1-9][0-9]{0,5})$/;

/** Shapes: W1 draws the first four, W3 the full menu. */
export const BOARD_SHAPES_W1 = Object.freeze(['rect', 'rounded', 'ellipse', 'diamond'] as const);
export type BoardShapeKind = (typeof BOARD_SHAPES_W1)[number] | (string & {});

export const BOARD_SECTION_PRESETS = Object.freeze(['free', '16:9', '4:3', '1:1', '4:5', '9:16', 'a4', 'letter', 'phone'] as const);
export type BoardSectionPreset = (typeof BOARD_SECTION_PRESETS)[number];

/** How a section places the children that have no position (AD-6). */
export const BOARD_ARRANGE_RULES = Object.freeze(['grid', 'row', 'column', 'flow-down', 'flow-right'] as const);
export type BoardArrange = (typeof BOARD_ARRANGE_RULES)[number];

export const BOARD_CONNECTOR_ROUTES = Object.freeze(['straight', 'elbow', 'curved'] as const);
export type BoardConnectorRoute = (typeof BOARD_CONNECTOR_ROUTES)[number];

export const BOARD_CONNECTOR_HEADS = Object.freeze(['none', 'arrow', 'filled', 'circle', 'diamond', 'bar'] as const);
export type BoardConnectorHead = (typeof BOARD_CONNECTOR_HEADS)[number];

export const BOARD_SIDES = Object.freeze(['auto', 'top', 'right', 'bottom', 'left'] as const);
export type BoardSide = (typeof BOARD_SIDES)[number];

export const BOARD_FONTS = Object.freeze(['sans', 'serif', 'mono', 'hand'] as const);
export type BoardFont = (typeof BOARD_FONTS)[number];

/** Named text sizes; a number between `BOARD_TEXT_SIZE_MIN` and `BOARD_TEXT_SIZE_MAX` is a size in board units. */
export const BOARD_TEXT_SIZES = Object.freeze(['s', 'm', 'l', 'xl', 'xxl'] as const);
export type BoardTextSize = (typeof BOARD_TEXT_SIZES)[number] | number;

export const BOARD_RICH_BLOCK_TYPES = Object.freeze(['p', 'li', 'oli', 'check'] as const);
export type BoardRichBlockType = (typeof BOARD_RICH_BLOCK_TYPES)[number];

export const BOARD_MAP_LAYOUTS = Object.freeze(['right', 'both', 'down'] as const);
export type BoardMapLayout = (typeof BOARD_MAP_LAYOUTS)[number];

export const BOARD_WIDGETS = Object.freeze(['counter', 'checklist', 'timer'] as const);
export type BoardWidgetKind = (typeof BOARD_WIDGETS)[number];

export const BOARD_GRIDS = Object.freeze(['none', 'dots', 'lines'] as const);
export type BoardGrid = (typeof BOARD_GRIDS)[number];

// ---- open objects ----

/** Keys this build does not name: kept as read, in their order, and written back after the known keys. */
export type Open = { readonly [unknownKey: string]: unknown };

/** A page, item or topic id (`BOARD_ID_PATTERN`). */
export type BoardId = string;

/** A palette name (block or ink palette, `scene/look.ts`), `"#rrggbb"` (custom) or `"token:<--name>"` (W5). */
export type BoardColor = string;

/** A link target: `#page:<id>`, `#item:<id>` or an http(s) URL. Anything else stays text. */
export type BoardLink = string;

// ---- text (AD-15) ----

export type BoardRichRun = {
  t: string;
  b?: boolean;
  i?: boolean;
  u?: boolean;
  s?: boolean;
  code?: boolean;
  link?: BoardLink;
  mention?: { page?: BoardId; item?: BoardId };
} & Open;

export type BoardRichBlock = {
  type: BoardRichBlockType;
  checked?: boolean;
  /** 0 to 4. */
  indent?: number;
  runs: BoardRichRun[];
} & Open;

/** A plain string (line breaks as `\n`, markup never interpreted) or rich blocks. */
export type RichText = string | ({ blocks: BoardRichBlock[] } & Open);

export type BoardLine = { color?: BoardColor; weight?: 1 | 2 | 4; style?: 'solid' | 'dashed' | 'dotted' } & Open;

// ---- items ----

/** What every item has. Position and size are optional for the agent: Design Chamber places the rest (AD-6). */
export type BoardItemBase = {
  id: BoardId;
  type: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  /** Degrees, -360 to 360. */
  rotation?: number;
  /** The section or group that holds it. Membership is written on the child only. */
  in?: BoardId;
  /** Not drawn, exported or presented, nor is what a group holds. On a section: what it holds is hidden, its title stays (visible.ts). */
  hidden?: boolean;
  /** Its name in the layers list, at most `BOARD_TITLE_MAX`; a section and a widget go by their `title`. */
  layerName?: string;
  lock?: boolean;
  /** Author mark; the editor sets `user` when the user edits the text. */
  by?: 'agent' | 'user';
  link?: BoardLink;
} & Open;

export type StickyItem = BoardItemBase & {
  type: 'sticky';
  text?: RichText;
  color?: BoardColor;
  size?: 's' | 'm' | 'l';
  /** `auto` shrinks then grows; `fixed` clips. */
  fit?: 'auto' | 'fixed';
};

export type TextItem = BoardItemBase & {
  type: 'text';
  text?: RichText;
  size?: BoardTextSize;
  font?: BoardFont;
  color?: BoardColor;
  align?: 'left' | 'center' | 'right';
  /** `auto` width, or fixed by `w`. */
  width?: 'auto' | 'fixed';
};

export type ShapeItem = BoardItemBase & {
  type: 'shape';
  shape?: BoardShapeKind;
  fill?: 'fill' | 'outline' | 'hollow';
  color?: BoardColor;
  line?: BoardLine;
  text?: RichText;
  align?: 'left' | 'center' | 'right';
  valign?: 'top' | 'middle' | 'bottom';
  textSize?: BoardTextSize;
};

export type SectionItem = BoardItemBase & {
  type: 'section';
  title?: string;
  color?: BoardColor;
  preset?: BoardSectionPreset;
  arrange?: BoardArrange;
};

/** W5: bounds come from its members. */
export type GroupItem = BoardItemBase & { type: 'group' };

/** A connector end: attached to an item (a side and a point along it) or free at a point. */
export type BoardConnectorEnd = ({ item: BoardId; side?: BoardSide; at?: number } & Open) | ({ x: number; y: number } & Open);

export type ConnectorItem = BoardItemBase & {
  type: 'connector';
  from: BoardConnectorEnd;
  to: BoardConnectorEnd;
  route?: BoardConnectorRoute;
  heads?: { start?: BoardConnectorHead; end?: BoardConnectorHead } & Open;
  line?: BoardLine;
  label?: string;
  /** 0 to 1 along the path. */
  labelAt?: number;
  /** Elbow only: 1 to `BOARD_LANE_MAX`, how many steps further out than usual it passes the shapes it goes round. */
  lane?: number;
};

/** A mind-map topic (AD-16): an entity of its own for merge and undo. `x`, `y` only in free mode, relative to the root. */
export type Topic = {
  id: BoardId;
  text: RichText;
  color?: BoardColor;
  collapsed?: boolean;
  shape?: string;
  x?: number;
  y?: number;
  children?: Topic[];
} & Open;

export type MindmapItem = BoardItemBase & {
  type: 'mindmap';
  layout?: BoardMapLayout;
  free?: boolean;
  branchStyle?: string;
  topicShape?: string;
  root: Topic;
};

/** A box in 0..1 of the source picture. */
export type BoardUnitRect = { x: number; y: number; w: number; h: number };

export type ImageItem = BoardItemBase & {
  type: 'image';
  /** `assets/<name>`. */
  src: string;
  alt?: string;
  crop?: BoardUnitRect;
  radius?: number;
  frame?: string;
  flipX?: boolean;
  flipY?: boolean;
};

export type VideoItem = BoardItemBase & {
  type: 'video';
  src: string;
  alt?: string;
  /** Seconds into the video the poster is taken from. */
  poster?: number;
  loop?: boolean;
  trim?: { start?: number; end?: number } & Open;
};

/** A table cell: plain text, a number, or rich text. */
export type BoardCell = string | number | null | ({ text: RichText } & Open);

export type TableItem = BoardItemBase & {
  type: 'table';
  rows: BoardCell[][];
  cols?: ({ w?: number; align?: 'left' | 'center' | 'right' } & Open)[];
  header?: { row?: boolean; col?: boolean } & Open;
  heat?: { axis: 'row' | 'col'; index: number; scale: string } & Open;
};

export type StrokeItem = BoardItemBase & {
  type: 'stroke';
  brush?: string;
  color?: BoardColor;
  width?: number;
  /** Flat `[x, y, pressure, x, y, pressure, ...]`, relative to the item's `x`, `y`. */
  points: number[];
};

export type StickerItem = BoardItemBase & { type: 'sticker'; name: string };
export type EmojiItem = BoardItemBase & { type: 'emoji'; char: string };
export type DotItem = BoardItemBase & { type: 'dot'; color?: BoardColor; initials?: string };

/** W5: a card that opens a design (by slug) or a web address. */
export type LinkCardItem = BoardItemBase & { type: 'linkcard'; design?: string; url?: string };

/** W7: one vector path (`d` in the W7 path grammar). */
export type VectorPath = { d: string; fill?: BoardColor; stroke?: BoardColor; width?: number } & Open;
export type IllustrationLayer = { name: string; visible: boolean; recolor?: BoardColor; paths: VectorPath[] } & Open;
export type IllustrationItem = BoardItemBase & { type: 'illustration'; layers: IllustrationLayer[] };

/**
 * W8: a built-in widget; its own keys follow `widget`. A `widget` this version doesn't have is kept as it is and drawn
 * as a placeholder.
 */
export type WidgetItem = BoardItemBase & {
  type: 'widget';
  widget: BoardWidgetKind;
  title?: string;
  /** Counter: count only in this section (by id). */
  section?: BoardId;
  /** Counter: count only sticky notes of this block colour. */
  countColor?: BoardColor;
  /** Checklist. */
  tasks?: ({ text: string; done?: boolean } & Open)[];
  /** Timer: its length. The countdown itself is never in the file. */
  seconds?: number;
};

/** W8: an agent embed, `embeds/<id>/index.html`, with an optional snapshot asset. */
export type EmbedItem = BoardItemBase & { type: 'embed'; src: string; snapshot?: string };

/** A part of a data page (Phase 4 Data AD-D18): `<slug>#<part>`, a link only. Nothing the part shows is ever in board.json. */
export type DataPartItem = BoardItemBase & { type: 'data-part'; ref: string };

export type KnownBoardItem =
  | StickyItem
  | TextItem
  | ShapeItem
  | SectionItem
  | GroupItem
  | ConnectorItem
  | MindmapItem
  | ImageItem
  | VideoItem
  | TableItem
  | StrokeItem
  | StickerItem
  | EmojiItem
  | DotItem
  | LinkCardItem
  | IllustrationItem
  | WidgetItem
  | EmbedItem
  | DataPartItem;

/** An item whose `type` this build does not know: kept as read, drawn as "Unknown item: <type>". */
export type UnknownBoardItem = BoardItemBase;

export type BoardItem = KnownBoardItem | UnknownBoardItem;

// ---- pages and the file ----

export type BoardPage = {
  id: BoardId;
  /** ≤ `BOARD_TITLE_MAX`. */
  title: string;
  /** Nesting ≤ `BOARD_PAGE_DEPTH_MAX`. */
  parent?: BoardId | null;
  /** Section ids in present order; absent = reading order. */
  present?: BoardId[];
  /** Array order is z-order, bottom first. */
  items: BoardItem[];
} & Open;

/** W7: the drawing style the agent pins for illustrations. Its keys are W7's; kept open until then. */
export type PinnedStyle = JsonObject;

export type BoardSettings = { agentMarks?: boolean; grid?: BoardGrid } & Open;

export type BoardFile = {
  schema: 'design-chamber/board@1';
  /** 1 to `BOARD_PAGES_MAX`; array order is menu order among siblings. */
  pages: BoardPage[];
  style?: PinnedStyle | null;
  settings?: BoardSettings;
  /** W3: the user's initials on dots, at most 3 letters. */
  dots?: { initials: string } & Open;
} & Open;

// ---- entity keys (AD-10, AD-16): what merge and undo count as one thing ----

export type EntityKey = `item:${string}` | `topic:${string}/${string}` | `page:${string}` | 'board';

// ---- operations (AD-7) ----
// Typed here so api.ts can name a patch body; applying them is ops.ts. Values a guest sends are re-validated by
// `parseOps` in the route, never trusted from these types.

/** Top-level keys of an item, topic, page or the board; `null` deletes an optional key. */
export type BoardProps = Record<string, JsonValue | null>;

export type BoardOp =
  | { op: 'add'; page: BoardId; item: JsonObject; index?: number }
  | { op: 'set'; id: BoardId; props: BoardProps }
  | { op: 'remove'; id: BoardId }
  | { op: 'z'; id: BoardId; index: number }
  | { op: 'move-to-page'; id: BoardId; page: BoardId; index?: number }
  | { op: 'topic-add'; map: BoardId; parent: BoardId; index: number; topic: JsonObject }
  | { op: 'topic-set'; map: BoardId; id: BoardId; props: BoardProps }
  | { op: 'topic-remove'; map: BoardId; id: BoardId }
  | { op: 'topic-move'; map: BoardId; id: BoardId; parent: BoardId; index: number }
  | { op: 'cells'; id: BoardId; cells: { r: number; c: number; value: JsonValue }[] }
  | { op: 'rows' | 'cols'; id: BoardId; at: number; insert: number; remove: number; data?: JsonValue[] }
  | { op: 'page-add'; page: { id: BoardId; title: string; parent: BoardId | null }; index: number }
  | { op: 'page-set'; id: BoardId; props: BoardProps }
  | { op: 'page-remove'; id: BoardId }
  | { op: 'page-move'; id: BoardId; parent: BoardId | null; index: number }
  | { op: 'board-set'; props: BoardProps };

export type BoardOpName = BoardOp['op'];

/** `system`: Design Chamber's own placement (AD-6), never in undo or the hand-changes ledger. */
export type BoardOpMeta = { system?: true };

// ---- anchors and pictures (AD-20, AD-26) ----

/** A comment's place on a board, in board units at capture. `point` is 0..1 inside `rect`. */
export type BoardAnchor = {
  kind: 'item' | 'point' | 'area';
  page: BoardId;
  id?: BoardId;
  /** Area only, ≤ `BOARD_ANCHOR_IDS_MAX`. */
  ids?: BoardId[];
  rect: Rect;
  point: { x: number; y: number };
  /** ≤ `ANCHOR_TEXT_MAX`. */
  text: string;
};
