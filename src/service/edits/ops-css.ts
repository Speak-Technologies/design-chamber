// Op `css` (documentation/specs/phase-4-library-and-canvas-technical.md AD-H4, the Code panel). T0 stub: it answers
// "not built yet" until WP-C5b replaces this module; the op map in `pipeline.ts` never moves.

import { ApiError } from '../http.ts';
import { NOT_BUILT_MESSAGE, type OpModule, type RequestOf } from './op-module.ts';

export const cssOp: OpModule<RequestOf<'css'>> = {
  async plan() {
    throw new ApiError('internal', NOT_BUILT_MESSAGE);
  },
};
