// Attach dialog entry (documentation/specs/phase-3-technical.md AD-16), the + menu's "Design Chamber" window.
//
// T0 placeholder: the manifest names this entry so the package installs, but the dialog is WP-G's. Until
// then it closes itself as soon as the host is ready, so the window never sits open and empty.

import { connectHost } from '@openchamber/sdk';

const host = connectHost();
host.onReady(() => {
  void host.close().catch(() => undefined);
});
