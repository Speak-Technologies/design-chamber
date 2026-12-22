// One writer of `test/service/core/paths-lock.test.ts`, a process of its own: told a file, the hash it read and a
// moment, it waits for that moment and replaces the file, so several of these start together.

import { replaceFileIfHashUnchanged } from '../../src/service/paths.ts';

process.on('message', (ask: { file: string; sha: string | null; at: number; text: string }) => {
  while (Date.now() < ask.at) {
    // Awake on purpose: a timer would spread the writers out.
  }
  replaceFileIfHashUnchanged(ask.file, ask.sha, Buffer.from(ask.text)).then(
    (outcome) => process.send?.(outcome),
    (error: unknown) => process.send?.(String(error)),
  );
});
process.send?.('ready');
