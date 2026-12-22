// Windows refuses to rename or remove a folder while a file in it is open (EPERM, sometimes EACCES or EBUSY): the
// service under test reading it for a moment, an antivirus scan. A test that moves or removes a folder while such a
// reader may be running tries again for a few seconds. Linux never refuses, so this only matters on Windows.

import { setTimeout as sleep } from 'node:timers/promises';

const HELD = new Set(['EPERM', 'EACCES', 'EBUSY']);
const TRIES = 50;
const PAUSE_MS = 100;

/** `act` (a `rename` or an `rm`), tried again while it is refused because something has the folder open. */
export const retryHeld = async (act: () => Promise<unknown>): Promise<void> => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await act();
      return;
    } catch (error) {
      if (attempt >= TRIES || !HELD.has((error as NodeJS.ErrnoException).code ?? '')) throw error;
      await sleep(PAUSE_MS);
    }
  }
};
