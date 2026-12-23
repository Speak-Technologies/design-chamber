// Where the agent's pointer stands (documentation/specs/phase-5-watch.md, part 2 "The pointer and the glow"): on the
// thing it visits while that is on screen, else a button at the edge it lies beyond. Pure numbers, tested without a page.

/** A rectangle in px, measured from the top left of the pointer's own layer. */
export type WatchBox = { left: number; top: number; width: number; height: number };
export type WatchInsets = { top: number; right: number; bottom: number; left: number };
export type WatchSide = 'top' | 'right' | 'bottom' | 'left';
export type WatchPlace = { kind: 'on'; x: number; y: number } | { kind: 'edge'; side: WatchSide; x: number; y: number };

/** In a tall thing (a section, a screen) the pointer stands by its heading, this far down. */
const HEADING_PX = 28;
const TALL_PX = 160;
/** Room for the pointer and its label at the right and bottom edges. */
const LABEL_WIDTH_PX = 64;
const LABEL_HEIGHT_PX = 40;

const clamp = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), Math.max(low, high));

/** `insets`: the strips at the edges that something else covers (the bar, a toolbar, floating buttons). */
export const placeWatchPointer = (box: WatchBox, layer: { width: number; height: number }, insets: WatchInsets): WatchPlace => {
  const seen = { left: insets.left, top: insets.top, right: layer.width - insets.right, bottom: layer.height - insets.bottom };
  const x = box.left + box.width / 2;
  const y = box.top + (box.height > TALL_PX ? HEADING_PX : box.height / 2);
  const beyond: [WatchSide, number][] = [
    ['left', seen.left - (box.left + box.width)],
    ['right', box.left - seen.right],
    ['top', seen.top - (box.top + box.height)],
    ['bottom', box.top - seen.bottom],
  ];
  const [side, distance] = beyond.reduce((far, one) => (one[1] > far[1] ? one : far));
  if (distance >= 0) return { kind: 'edge', side, x: side === 'left' ? seen.left : side === 'right' ? seen.right : clamp(x, seen.left, seen.right), y: side === 'top' ? seen.top : side === 'bottom' ? seen.bottom : clamp(y, seen.top, seen.bottom) };
  return { kind: 'on', x: clamp(x, seen.left, seen.right - LABEL_WIDTH_PX), y: clamp(y, seen.top, seen.bottom - LABEL_HEIGHT_PX) };
};
