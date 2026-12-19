// The web page capture panel's pure decisions (documentation/specs/phase-3-technical.md AD-17, phase-3-ways-out.md
// item 14): what the person typed becomes an address, what the check answered becomes the next step, and the words for
// each state. The service checks every address again (DNS, private ranges, redirects) before it loads anything; this
// only saves a round trip for a typo and says things in the person's words.

import type { CaptureCheckResponse, ExportJobView } from '../../shared/api.ts';
import { stripDisplayControls } from '../../shared/display-text.ts';
import { CAPTURE_SIZES_MAX, CAPTURE_URL_MAX, CAPTURE_WIDTH } from '../../shared/limits.ts';
import { clip, oneLine } from '../../shared/agent/context.ts';
import { curlyApostrophes } from './format.ts';
import type { Viewport } from '../../shared/types.ts';
import { NO_BROWSER_REASON } from './export-sheet-model.ts';

export const CAPTURE_COPY = {
  title: 'Capture a web page',
  lede: 'Saves a picture of the page as a reference. Only the picture is kept, never the page itself.',
  addressLabel: 'Web address',
  placeholder: 'example.com or localhost:3000',
  help: 'Public pages, or a page on this computer such as your running app.',
  sizeLabel: 'Size',
  sizeDefault: `One picture, ${CAPTURE_WIDTH} px wide`,
  start: 'Capture page',
  checking: 'Checking the address…',
  confirmLocal: 'This is a page on this computer, like your running app. Capture it?',
  confirmYes: 'Capture it',
  cancel: 'Cancel',
  close: 'Close',
  /** The service's own sentence (it names the address and why) goes under this. */
  failedTitle: 'That page wasn’t captured',
  stop: 'Cancel capture',
  retry: 'Try again',
  changeAddress: 'Change address',
  stopping: 'Cancelling…',
  again: 'Capture another',
  empty: 'Type the web address to capture.',
  tooLong: `That address is too long. Web addresses here can be up to ${CAPTURE_URL_MAX} characters.`,
  spaces: 'A web address has no spaces.',
  scheme: 'Only web addresses (http or https) can be captured.',
  notAnAddress: 'That doesn’t look like a web address.',
  noService: 'Design Chamber couldn’t check the address. Try again.',
  lost: 'The capture stopped because Design Chamber restarted. Capture again.',
  silent: 'Design Chamber’s service isn’t answering, so the progress can’t be shown. The capture may still finish.',
  cancelled: 'Capture cancelled. Nothing was added.',
  emptyPage: 'The page was empty, so nothing was captured.',
  atLimit: 'This design already has the most references it can hold. Remove one to capture a page.',
  noBrowser: NO_BROWSER_REASON,
} as const;

/** `https://` unless it is the person's own machine, which is almost always plain http. */
const LOCAL_START = /^(localhost|127(?:\.\d{1,3}){3}|\[[0-9a-f:]+\])(?::\d{1,5})?(?:[/?#]|$)/i;
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
/** Something with a scheme but no slashes, such as `mailto:x` or `javascript:alert(1)`. */
const ODD_SCHEME = /^[a-z][a-z0-9+.-]*:(?!\d+(?:[/?#]|$))/i;

export type Address = { ok: true; url: string } | { ok: false; message: string };

/** What was typed, as an address to send for the check; or the sentence that says what to fix. */
export const normalizeAddress = (text: string): Address => {
  const typed = text.trim();
  if (typed === '') return { ok: false, message: CAPTURE_COPY.empty };
  if (typed.length > CAPTURE_URL_MAX) return { ok: false, message: CAPTURE_COPY.tooLong };
  if (/\s/.test(typed)) return { ok: false, message: CAPTURE_COPY.spaces };
  let candidate = typed;
  if (!HAS_SCHEME.test(typed)) {
    if (ODD_SCHEME.test(typed) && !LOCAL_START.test(typed)) return { ok: false, message: CAPTURE_COPY.scheme };
    candidate = `${LOCAL_START.test(typed) ? 'http' : 'https'}://${typed}`;
  }
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, message: CAPTURE_COPY.notAnAddress };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { ok: false, message: CAPTURE_COPY.scheme };
  if (parsed.hostname === '' || (!parsed.hostname.includes('.') && !LOCAL_START.test(typed) && !parsed.hostname.startsWith('['))) return { ok: false, message: CAPTURE_COPY.notAnAddress };
  return { ok: true, url: candidate };
};

/** The host for a heading or a progress line: one line, no control characters, and never the path or query. */
export const hostOf = (url: string): string => {
  try {
    return clip(stripDisplayControls(oneLine(new URL(url).host)), 80);
  } catch {
    return clip(stripDisplayControls(oneLine(url)), 80);
  }
};

export type SizeChoice = 'default' | 'design';

/** The size choice is offered only when the design has more than one size; the service caps the pictures at `CAPTURE_SIZES_MAX`. */
export const sizeOptions = (viewports: readonly Viewport[]): { value: SizeChoice; label: string; hint: string | null }[] | null => {
  if (viewports.length < 2) return null;
  const shown = viewports.slice(0, CAPTURE_SIZES_MAX);
  const names = shown.map((one) => `${clip(oneLine(one.label), 24)} ${one.width}`).join(', ');
  const more = viewports.length > shown.length ? ` and ${viewports.length - shown.length} more` : '';
  return [
    { value: 'default', label: CAPTURE_COPY.sizeDefault, hint: null },
    { value: 'design', label: `One for each size of this design`, hint: `${names}${more}` },
  ];
};

/** What the check's answer means for the panel. `ask`: show the localhost question; `refuse`: say why and stay put; `go`: start. */
export type CheckStep = { step: 'go' } | { step: 'ask' } | { step: 'refuse'; message: string };

export const afterCheck = (answer: CaptureCheckResponse): CheckStep => {
  if (answer.verdict === 'ok') return { step: 'go' };
  if (answer.verdict === 'confirm-local') return { step: 'ask' };
  return { step: 'refuse', message: answer.message ?? CAPTURE_COPY.notAnAddress };
};

/** Capture is off while no browser is set (null: Settings has not been read yet, so it stays on and the service says). */
export const captureOffReason = (input: { browser: boolean | null; atLimit: boolean }): string | null => (input.browser === false ? CAPTURE_COPY.noBrowser : input.atLimit ? CAPTURE_COPY.atLimit : null);

export type CaptureLine = {
  tone: 'info' | 'success' | 'warning' | 'error';
  title: string;
  body: string | null;
  progress: number | null;
  /** Queued or running with nothing done yet: the bar is not a measure yet, so the panel shows it moving, never stalled. */
  waiting: boolean;
  /** `retry`: the same address and size again. `again`: back to the form (after a success or a cancel it is "Capture another"; after a failure, "Change address"). */
  actions: ('cancel' | 'again' | 'retry' | 'recheck' | 'open')[];
};

/** What the panel and the notice say about a capture job. `names` are the references it saved. */
export const captureLine = (tracked: { job: ExportJobView; lost: boolean; silent: boolean; cancelling: boolean }, address: string): CaptureLine => {
  const { job } = tracked;
  const host = hostOf(address);
  if (tracked.lost) return { tone: 'warning', title: 'Capture stopped', body: CAPTURE_COPY.lost, progress: null, waiting: false, actions: ['retry', 'again'] };
  const running = job.state === 'running' || job.state === 'queued';
  if (running && tracked.silent) return { tone: 'warning', title: `Capturing ${host}…`, body: CAPTURE_COPY.silent, progress: null, waiting: false, actions: ['recheck'] };
  switch (job.state) {
    case 'queued':
      return { tone: 'info', title: `Capturing ${host}…`, body: null, progress: 0, waiting: !tracked.cancelling, actions: ['cancel'] };
    case 'running': {
      const { done, total } = job.progress;
      return {
        tone: 'info',
        title: tracked.cancelling ? CAPTURE_COPY.stopping : `Capturing ${host}…`,
        body: total > 1 ? `Picture ${Math.min(total, done + 1)} of ${total}` : null,
        progress: total > 0 ? Math.min(1, done / total) : null,
        waiting: done === 0 && !tracked.cancelling,
        actions: ['cancel'],
      };
    }
    case 'cancelled':
      return { tone: 'info', title: CAPTURE_COPY.cancelled, body: null, progress: null, waiting: false, actions: ['again'] };
    case 'failed':
      return { tone: 'error', title: CAPTURE_COPY.failedTitle, body: curlyApostrophes(job.error ?? 'The capture didn’t finish. Try again.'), progress: null, waiting: false, actions: ['retry', 'again'] };
    case 'done': {
      const failed = job.result?.failed ?? [];
      const notes = job.result?.notes ?? [];
      const total = job.progress.total > 0 ? job.progress.total : 1;
      const made = Math.max(1, total - failed.length);
      const title = made === 1 ? `Captured ${host}` : `Captured ${host} in ${made} sizes`;
      const lines = [...failed.map((one) => `${one.viewport}: ${one.reason}`), ...notes];
      return { tone: failed.length > 0 ? 'warning' : 'success', title, body: lines.length > 0 ? lines.join(' ') : 'The picture is in References.', progress: null, waiting: false, actions: ['open', 'again'] };
    }
  }
};
