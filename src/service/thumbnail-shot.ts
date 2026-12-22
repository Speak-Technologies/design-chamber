// A design's thumbnail on a driven browser: the page is loaded from its own file, as the one-shot command
// line loads it (thumbnails.ts), with the same network cut, its animations are taken to their end
// (check/still.ts) and it is pictured. The one-shot `--screenshot` cannot do that: it takes the page as its
// entrances start, and moving its virtual clock on does not help a page that keeps asking for frames.

import path from 'node:path';

import type { Viewport } from '../shared/types.ts';
import { checkBrowserArgs, openCdp, type CdpSession } from './check/cdp.ts';
import { isMainDocument, renderMediaFeatures, SETTLE_EXPRESSION, STAY_ON_PAGE } from './check/render.ts';
import { STILL_EXPRESSION } from './check/still.ts';

/**
 * How long after the load a thumbnail waits for what a script brings in on a timer, as the one-shot command's
 * virtual time budget does. Waited for in the page, so closing the browser ends it.
 */
const LATE_CONTENT_MS = 1500;
const LATE_CONTENT_EXPRESSION = `new Promise((resolve) => setTimeout(resolve, ${LATE_CONTENT_MS}))`;

export type DrivenShotInput = {
  browserPath: string;
  /** The capture's throwaway folder; this browser's profile goes in a folder of its own inside it. */
  workDir: string;
  url: string;
  viewport: Viewport;
  /** Output pixels per CSS px. */
  scale: number;
  platform: NodeJS.Platform;
  isRoot: boolean;
  /** The whole shot, launch included. */
  timeoutMs: number;
  signal: AbortSignal;
};

/** `unavailable`: this browser cannot be driven, so the caller uses the one-shot command. */
export type DrivenShot = { state: 'shot'; png: Buffer } | { state: 'unavailable' } | { state: 'failed'; timedOut: boolean };

const picture = async (session: CdpSession, input: DrivenShotInput): Promise<Buffer> => {
  const { width, height } = input.viewport;
  await session.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => undefined);
  const { targetId } = await session.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await session.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
  const send = <T = Record<string, unknown>>(method: string, params: object = {}): Promise<T> => session.send<T>(method, params, { sessionId, timeoutMs: input.timeoutMs });

  let loaded: () => void = () => undefined;
  const loadFired = new Promise<void>((resolve) => {
    loaded = resolve;
  });
  session.on('Page.loadEventFired', (event) => {
    if (event.sessionId === sessionId) loaded();
  });
  // A dialog would hold the page: it is dismissed, as the one-shot command does.
  session.on('Page.javascriptDialogOpening', (event) => {
    if (event.sessionId === sessionId) send('Page.handleJavaScriptDialog', { accept: false }).catch(() => undefined);
  });
  // Only documents are paused, and the first one in the tab is the design: it, and every frame's, goes on as it would.
  let served = false;
  let stayed = false;
  session.on('Fetch.requestPaused', (event) => {
    if (event.sessionId !== sessionId) return;
    const { requestId } = event.params;
    const main = isMainDocument(event.params, targetId);
    const stay = main && served;
    served ||= main;
    stayed ||= stay;
    send(stay ? 'Fetch.fulfillRequest' : 'Fetch.continueRequest', stay ? { requestId, ...STAY_ON_PAGE } : { requestId }).catch(() => undefined);
  });
  // Asked to leave while it was still loading: the load event never comes (`STAY_ON_PAGE`).
  session.on('Page.frameStoppedLoading', (event) => {
    if (event.sessionId === sessionId && event.params.frameId === targetId && stayed) loaded();
  });
  await send('Page.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: 'Document' }] });
  await send('Emulation.setEmulatedMedia', { features: renderMediaFeatures('light') });
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const navigation = await send<{ frameId: string; errorText?: string }>('Page.navigate', { url: input.url });
  if (navigation.errorText) throw new Error(navigation.errorText);
  // A load that never comes is waited for half the time; what the page shows by then is pictured.
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([loadFired, new Promise<void>((resolve) => (timer = setTimeout(resolve, input.timeoutMs / 2)))]);
  clearTimeout(timer);

  // A world that is gone (the page wrote itself anew) or a script cut short: the page is pictured as it is.
  try {
    const { executionContextId } = await send<{ executionContextId: number }>('Page.createIsolatedWorld', { frameId: navigation.frameId, worldName: 'dc-thumb' });
    for (const expression of [LATE_CONTENT_EXPRESSION, SETTLE_EXPRESSION, STILL_EXPRESSION]) {
      await send('Runtime.evaluate', { expression, contextId: executionContextId, awaitPromise: true, returnByValue: true });
    }
  } catch {
    // The screenshot below says whether the browser is still there.
  }
  const shot = await send<{ data: string }>('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width, height, scale: input.scale } });
  return Buffer.from(shot.data, 'base64');
};

export const drivenShot = async (input: DrivenShotInput): Promise<DrivenShot> => {
  const deadline = Date.now() + input.timeoutMs;
  let session: CdpSession;
  try {
    const args = checkBrowserArgs({ workDir: path.join(input.workDir, 'driven'), platform: input.platform, isRoot: input.isRoot, join: path.join });
    session = await openCdp(input.browserPath, args, { timeoutMs: input.timeoutMs, launchBudgetMs: input.timeoutMs, signal: input.signal });
  } catch {
    return input.signal.aborted ? { state: 'failed', timedOut: false } : { state: 'unavailable' };
  }
  let timedOut = false;
  const stop = (): void => void session.close();
  // Closing the browser fails whatever it is being asked, so neither a stuck page nor a shutdown is waited out.
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
  }, Math.max(0, deadline - Date.now()));
  input.signal.addEventListener('abort', stop, { once: true });
  try {
    if (input.signal.aborted) return { state: 'failed', timedOut: false };
    return { state: 'shot', png: await picture(session, input) };
  } catch {
    return { state: 'failed', timedOut };
  } finally {
    clearTimeout(timer);
    input.signal.removeEventListener('abort', stop);
    await session.close();
  }
};
