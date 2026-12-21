// The data type's entry for the type registry (`src/ui/types/registry.ts`): how a new data page is started and how
// one opens. The registry hides it while the type's `shipped` flag is false (`typeViewOf`); the main agent flips the
// flag in the last commit of the data slice, and the visual harness shows the type with `?ship=data`.
//
// Starting one: the Data tile's own flow (`data-new.ts`): a file, a question, Start. Opening one: `mountDataView`.

import type { TypeView } from '../types/registry.ts';
import { openDataNew } from './data-new.ts';
import { mountDataView } from './data-view.ts';

export const dataTypeView: TypeView = {
  id: 'data',
  newFlow: (ctx, prefill) => openDataNew(ctx, prefill),
  mount: mountDataView,
};
