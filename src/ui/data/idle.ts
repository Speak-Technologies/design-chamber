// Work that can wait for an idle moment (the browser's idle callback, or a short timer where there is none): the
// data page draws what is in view first and the rest after. Returns a cancel function.

const IDLE_TIMEOUT_MS = 1000;
const FALLBACK_DELAY_MS = 50;

export const whenIdle = (fn: () => void): (() => void) => {
  if (typeof requestIdleCallback === 'function') {
    const handle = requestIdleCallback(fn, { timeout: IDLE_TIMEOUT_MS });
    return () => cancelIdleCallback(handle);
  }
  const handle = window.setTimeout(fn, FALLBACK_DELAY_MS);
  return () => window.clearTimeout(handle);
};
