// Visual harness entry (shoot.mjs bundles it in place of src/ui/main.ts): the real UI on the
// real guest core, talking to the mock host page for theme, toasts, clipboard and storage, with
// service requests answered in memory by the fake backend (fake-host.ts). Never part of a production bundle.
// The Work Status and chat block frames run their own real entry points instead (fake-sdk.ts).

import { connectHost } from '@openchamber/sdk';

import { createGuestHost } from '../../../src/guest/host.ts';
import { createServiceClient } from '../../../src/guest/service-client.ts';
import { ARTIFACT_TYPES } from '../../../src/shared/artifact-types.ts';
import { startApp } from '../../../src/ui/app.ts';
import { startBoardEditor, type BoardEditorHandle } from '../../../src/ui/whiteboard/editor/board-editor.ts';
import { registerBoardEditor } from '../../../src/ui/whiteboard/type-view.ts';
import { registerTypeView } from '../../../src/ui/types/registry.ts';
import { liveKinds } from '../../../src/ui/data/add-source.ts';
import { openApprovalSheet } from '../../../src/ui/data/approval-sheet.ts';
import { dataTypeView } from '../../../src/ui/data/type-view.ts';
import { installFakeHost } from './fake-host.ts';
import { installWatchBench } from './watch-bench.ts';

// `?ship=whiteboard`: the registry's type shows for this run only (the board editor scenario), as it will once the
// main agent flips `shipped`. The registry array is frozen; its entries are plain objects, so the flag can change here.
for (const id of new URLSearchParams(location.search).getAll('ship')) {
  const spec = ARTIFACT_TYPES.find((entry) => entry.id === id);
  if (spec === undefined || Object.isFrozen(spec)) console.error(`design chamber harness: ?ship=${id} names no type that can be shipped here`);
  // Safe: harness only; the spec is a plain object (checked just above) and nothing has read the flag yet.
  else (spec as { shipped: boolean }).shipped = true;
}

// The board editor scenario reaches the open board's view, tools and doc here (the app keeps them to itself), and can
// unmount the board the way a host that closes the frame does: no Back, no beforeLeave, no blur first.
const boardWindow = window as Window & { __dcBoardEditor?: BoardEditorHandle['parts'] | null; __dcBoardUnmount?: (() => void) | null };
registerBoardEditor((ctx, host) => {
  const handle = startBoardEditor(ctx, host);
  if (handle === null) return null;
  boardWindow.__dcBoardEditor = handle.parts;
  boardWindow.__dcBoardUnmount = () => handle.dispose();
  return {
    beforeLeave: handle.beforeLeave,
    dispose: () => {
      handle.dispose();
      if (boardWindow.__dcBoardEditor === handle.parts) boardWindow.__dcBoardEditor = null;
    },
  };
});

// The data type's view is in the registry (WP-D1e E2) but hidden while `shipped` is false; `?ship=data` above shows it.
// Registering it again is harmless and keeps this harness working on a build whose registry lacks it.
registerTypeView(dataTypeView);

// Without `?sources`, the source kinds this build ships. `?sources=live`: web addresses only, `?sources=all`: queries
// through the agent too; either one also gives a way to open the approval sheet without the Sources panel.
const sourcesOn = new URLSearchParams(location.search).get('sources');
if (sourcesOn === 'live' || sourcesOn === 'all') {
  liveKinds.web = true;
  liveKinds.agent = sourcesOn === 'all';
  (window as Window & { __dcApprove?: typeof openApprovalSheet }).__dcApprove = openApprovalSheet;
}

const hybrid = installFakeHost(connectHost());
const guestHost = createGuestHost(hybrid);
startApp(guestHost, createServiceClient(hybrid));
installWatchBench();
