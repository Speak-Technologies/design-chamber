// A stand-in for a disk that ignores letter case (Windows, macOS), for tests that run on Linux: the test makes the file
// under both names, so both open, and the folder's listing hides the names that such a disk would not list.

import { readdir } from 'node:fs/promises';

import type { ReadNames } from '../../../src/service/whiteboard/letter-case.ts';

export const ignoresCase = ({ hide }: { hide: readonly string[] }): { readNames: ReadNames } => ({
  readNames: async (folder) => (await readdir(folder)).filter((name) => !hide.includes(name)),
});
