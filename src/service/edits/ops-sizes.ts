// Op `size` (documentation/specs/phase-4-library-and-canvas-technical.md AD-C7, sizes). T0 stub: it answers
// "not built yet" until WP-C4 replaces this module; the op map in `pipeline.ts` never moves.

import { ApiError } from '../http.ts';
import { NOT_BUILT_MESSAGE, type OpModule, type RequestOf } from './op-module.ts';

export const sizeOp: OpModule<RequestOf<'size'>> = {
  async plan() {
    throw new ApiError('internal', NOT_BUILT_MESSAGE);
  },
};
