// The data type's entry for the type registry (`src/ui/types/registry.ts`): how a new data page is started and how
// one opens. Not registered yet: the main agent adds it to the registry's views and flips `shipped` in the last
// commit of the data slice. Until then the visual harness registers it (`registerTypeView`) and shows the type with
// `?ship=data`.
//
// Starting one: the agent writes the data page, so the flow is the New dialog with no type ("Something else"): the
// user describes what they want to see and the agent picks the data type. Opening one: `mountDataView`.

import { openNewDialog } from '../components/new-dialog.ts';
import type { TypeView } from '../types/registry.ts';
import { mountDataView } from './data-view.ts';

export const dataTypeView: TypeView = {
  id: 'data',
  newFlow: (ctx) => openNewDialog(ctx.host, { kind: 'any', onCreated: ctx.onCreated, onSystems: ctx.onSystems }),
  mount: mountDataView,
};
