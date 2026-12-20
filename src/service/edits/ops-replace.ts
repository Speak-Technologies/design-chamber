// Op `replace-text` (documentation/specs/phase-4-library-and-canvas-technical.md AD-H7, find and replace). T0 stub: it answers
// "not built yet" until WP-C6 replaces this module; the op map in `pipeline.ts` never moves.

import { ApiError } from '../http.ts';
import { NOT_BUILT_MESSAGE, type OpModule, type RequestOf } from './op-module.ts';

export const replaceTextOp: OpModule<RequestOf<'replace-text'>> = {
  async plan() {
    throw new ApiError('internal', NOT_BUILT_MESSAGE);
  },
};
