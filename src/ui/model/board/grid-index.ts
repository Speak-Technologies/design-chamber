// The view's spatial index (WB AD-13): which items lie in a box, at a cost that follows what is asked for, not the
// board's size. It is the shared grid hash (`src/shared/board/spatial.ts`: cell 512 units, an item is filed in every
// cell its box touches, one that would touch more than 64 cells sits in an "oversize" list every query scans).
//
// `SpatialIndex` is the part of it the hit test, the marquee, the select tool and the renderer use.

import type { GridIndex } from '../../../shared/board/spatial.ts';

export type SpatialIndex = Pick<GridIndex, 'set' | 'remove' | 'query' | 'box' | 'clear' | 'size'>;
