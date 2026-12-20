// Op `style` (documentation/specs/phase-4-library-and-canvas-technical.md AD-H2, hand styling). T0 stub: it answers
// "not built yet" until WP-C5a replaces this module; the op map in `pipeline.ts` never moves.

import { ApiError } from '../http.ts';
import { NOT_BUILT_MESSAGE, type OpModule, type RequestOf } from './op-module.ts';

export const styleOp: OpModule<RequestOf<'style'>> = {
  async plan() {
    throw new ApiError('internal', NOT_BUILT_MESSAGE);
  },
};
