// The id of one open view of a board (whiteboard technical AD-7, AD-9): every save names it, and the change event
// that follows carries it back, so a view tells its own echo from another view's save and from the agent's write.
// A new one on every open: it never reaches a file.

import { BOARD_WRITER_ID_PATTERN } from '../../shared/limits.ts';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const LENGTH = 16;

/** `random` answers numbers in [0, 1); the default uses the platform's random bytes. */
export const newWriterId = (random?: () => number): string => {
  let out = 'w_';
  if (random === undefined && typeof globalThis.crypto?.getRandomValues === 'function') {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(LENGTH));
    for (const byte of bytes) out += ALPHABET[byte % ALPHABET.length] ?? 'A';
    return out;
  }
  const next = random ?? Math.random;
  for (let n = 0; n < LENGTH; n += 1) out += ALPHABET[Math.min(ALPHABET.length - 1, Math.floor(next() * ALPHABET.length))] ?? 'A';
  return out;
};

export const isWriterId = (value: unknown): value is string => typeof value === 'string' && BOARD_WRITER_ID_PATTERN.test(value);
