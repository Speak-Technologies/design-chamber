// When a notice or banner appears above the wall (or goes), the wall's top edge moves by its height. The layout
// changes at once; the edge eases from where it was to where it is, so nothing jumps, while the boards stay put (the
// camera follows the edge frame by frame). Pure arithmetic here; `wall/shift-ease.ts` does the drawing.

/** How long the wall takes to settle (styles.css animates the same 160 ms elsewhere), none under reduced motion. */
export const SHIFT_EASE_MS = 160;
/** A change this big is the view being rebuilt (another design, a rotation), not a notice: it is not eased. */
const SHIFT_MAX_PX = 400;

/**
 * Where the wall's top edge should start, as a vertical offset in px, when what sits above it went from `before` to `after`
 * px tall. The wall already sits at its new place, so it starts `before - after` away from it and moves to zero. Null when
 * the change is too small to see, or too big to be a notice.
 */
export const shiftStart = (before: number, after: number): number | null => {
  const offset = Math.round(before - after);
  return offset === 0 || Math.abs(offset) > SHIFT_MAX_PX ? null : offset;
};
