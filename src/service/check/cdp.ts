// A minimal Chrome DevTools Protocol client over `--remote-debugging-pipe`
// (documentation/specs/agent-render-and-check.md D4, §4.1). No listening socket another local
// process could attach to, and no dependency on a global WebSocket. The browser reads commands
// from fd 3 and writes answers and events to fd 4: JSON messages, each ended by a NUL byte.

import { spawn, type ChildProcess } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';

export class CdpError extends Error {
  readonly method: string;
  constructor(method: string, message: string) {
    super(`${method}: ${message}`);
    this.name = 'CdpError';
    this.method = method;
  }
}

/** The browser could not be started or driven (exited, refused the pipe, never answered). */
export class CdpUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CdpUnavailable';
  }
}

/**
 * A command got no answer in its window. Distinct from a `CdpError` the browser actually answered
 * with: for the launch handshake, "no answer yet" from a live process means it is still starting,
 * not that it cannot be driven.
 */
export class CdpTimeout extends CdpError {
  constructor(method: string, message: string) {
    super(method, message);
    this.name = 'CdpTimeout';
  }
}

// ---- framing (pure) ----

export const encodeMessage = (message: object): Buffer => Buffer.from(`${JSON.stringify(message)}\0`, 'utf8');

/** Collect chunks and hand out complete NUL-terminated messages as text. */
export const createFrameParser = (onMessage: (text: string) => void): ((chunk: Buffer) => void) => {
  let pending: Buffer = Buffer.alloc(0);
  return (chunk) => {
    pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk]);
    for (;;) {
      const end = pending.indexOf(0);
      if (end < 0) return;
      const text = pending.subarray(0, end).toString('utf8');
      pending = pending.subarray(end + 1);
      if (text !== '') onMessage(text);
    }
  };
};

// ---- browser command line (pure) ----

export type BrowserArgsInput = {
  /** Throwaway folder; the profile lives in `<workDir>/profile`. */
  workDir: string;
  platform: NodeJS.Platform;
  /** Chromium refuses its sandbox as root (Linux containers); only then it is switched off. */
  isRoot: boolean;
  /** Joined with the platform's separator by the caller's path module. */
  join: (...parts: string[]) => string;
};

/**
 * The command line of the check's browser. The network is cut four ways (spec §7): the document
 * is served from memory with a CSP, every other request is failed by the engine, host names do not
 * resolve, and the proxy is dead (which also stops IP-literal URLs; loopback is not exempt).
 */
/**
 * Cuts the network for a browser that opens untrusted design HTML (the check and the thumbnails):
 * no name resolves, the proxy is dead and loopback is not exempt from it, and WebRTC may not send UDP.
 * Chrome 157 honours `--webrtc-ip-handling-policy` (QA measured STUN packets reaching a listener with
 * only the `--force-` spelling), so both are given.
 */
export const OFFLINE_NETWORK_ARGS: readonly string[] = [
  '--host-resolver-rules=MAP * ~NOTFOUND',
  '--proxy-server=http://dc-check.invalid:1',
  '--proxy-bypass-list=<-loopback>',
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--webrtc-ip-handling-policy=disable_non_proxied_udp',
];

export const checkBrowserArgs = (input: BrowserArgsInput): string[] => [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  '--hide-scrollbars',
  '--mute-audio',
  '--disable-extensions',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-sync',
  '--disable-default-apps',
  '--password-store=basic',
  '--use-mock-keychain',
  '--remote-debugging-pipe',
  ...OFFLINE_NETWORK_ARGS,
  ...(input.platform === 'linux' && input.isRoot ? ['--no-sandbox'] : []),
  `--user-data-dir=${input.join(input.workDir, 'profile')}`,
  'about:blank',
];

export type CaptureBrowserArgsInput = BrowserArgsInput & {
  /** The egress proxy's port on 127.0.0.1 (`capture/egress-proxy.ts`): the browser's only route out. */
  proxyPort: number;
};

/** Chrome features the capture browser turns off: each one calls Google on its own (see `captureBrowserArgs`). */
const CAPTURE_DISABLED_FEATURES = [
  'AutofillServerCommunication',
  'DialMediaRouteProvider',
  'MediaRouter',
  'NetworkTimeServiceQuerying',
  'OptimizationGuideModelDownloading',
  'OptimizationHints',
  'OptimizationHintsFetching',
  'OptimizationTargetPrediction',
  'PreconnectToSearch',
  'SafeBrowsingHashPrefixRealTimeLookups',
  'SearchPrefetchServicePrefetching',
  'Translate',
];

/**
 * The URL capture browser (documentation/specs/phase-3-technical.md AD-17): a separate headless
 * browser on its own throwaway profile, never the check's or the thumbnails'. It resolves no name
 * itself (`MAP * ~NOTFOUND`, only the proxy's literal address is left alone) and every request,
 * loopback included (`<-loopback>`), goes through the egress proxy, which resolves, judges and
 * connects. No QUIC (UDP would skip the proxy), no WebRTC UDP outside it, no extensions, sync,
 * pop-ups, permission prompts denied. `OFFLINE_NETWORK_ARGS` is not used here: this browser has a
 * network, and the proxy is all of it.
 *
 * Chrome still calls Google on its own with only `--disable-background-networking` (measured,
 * Chrome 159, net log): network time, Gaia `ListAccounts`, search preconnect, Safe Browsing OHTTP
 * keys, autofill and optimization guide. The flags below stop all of those but the AI Mode
 * eligibility fetch (`www.google.com/async/folae`), which no flag found stops; the proxy refuses
 * every host the page did not ask for (`allowHost` in `capture/egress-proxy.ts`), so that one and
 * anything a later Chrome adds never leaves. Chrome reads one `--disable-features`: keep it one.
 */
export const captureBrowserArgs = (input: CaptureBrowserArgsInput): string[] => {
  if (!Number.isInteger(input.proxyPort) || input.proxyPort < 1 || input.proxyPort > 65_535) throw new Error('captureBrowserArgs: the proxy port is not a port.');
  return [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--hide-scrollbars',
    '--mute-audio',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-domain-reliability',
    '--disable-sync',
    '--disable-default-apps',
    '--disable-client-side-phishing-detection',
    '--no-pings',
    '--dns-prefetch-disable',
    '--disable-quic',
    '--block-new-web-contents',
    '--deny-permission-prompts',
    '--disable-component-extensions-with-background-pages',
    '--disable-breakpad',
    '--metrics-recording-only',
    '--no-service-autorun',
    '--allow-browser-signin=false',
    `--disable-features=${CAPTURE_DISABLED_FEATURES.join(',')}`,
    '--enable-features=SkipListAccountsWithoutGaiaCookies',
    '--password-store=basic',
    '--use-mock-keychain',
    '--remote-debugging-pipe',
    `--proxy-server=http://127.0.0.1:${input.proxyPort}`,
    '--proxy-bypass-list=<-loopback>',
    '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--webrtc-ip-handling-policy=disable_non_proxied_udp',
    ...(input.platform === 'linux' && input.isRoot ? ['--no-sandbox'] : []),
    `--user-data-dir=${input.join(input.workDir, 'profile')}`,
    'about:blank',
  ];
};

// ---- the session ----

export type CdpEvent = { method: string; params: Record<string, unknown>; sessionId?: string };

export type SendOptions = { sessionId?: string; timeoutMs?: number };

export type CdpSession = {
  send<T = Record<string, unknown>>(method: string, params?: object, options?: SendOptions): Promise<T>;
  /** Listen for an event by method name; answers the unsubscribe function. */
  on(method: string, listener: (event: CdpEvent) => void): () => void;
  /** Fires once when the browser process is gone. */
  onExit(listener: () => void): () => void;
  readonly exited: boolean;
  /** Ask the browser to close, then end the process (and its group on POSIX). Safe to call twice. */
  close(): Promise<void>;
};

export type OpenOptions = {
  /** One window of waiting for the first answer; a live browser that outlives it is asked again. */
  timeoutMs: number;
  /** Default timeout of one command. */
  commandTimeoutMs?: number;
  /** Whole launch budget while the process stays alive; defaults to `DEFAULT_LAUNCH_BUDGET_MS`. Test seam. */
  launchBudgetMs?: number;
  /** Aborting during the launch kills the browser and rejects at once (`CdpUnavailable`); after the launch the caller owns cancellation. */
  signal?: AbortSignal;
  /** Injectable for tests. */
  spawnImpl?: typeof spawn;
};

/** What a caller's `openBrowser` may be told: the run's abort signal, and a launch budget shorter than the default. */
export type OpenBrowserOptions = { signal?: AbortSignal; launchBudgetMs?: number };

/** `openBrowser`'s options as `openCdp`'s: the one place the optional fields are forwarded. */
export const launchOpenOptions = (launch: OpenBrowserOptions | undefined, timeoutMs: number): OpenOptions => ({
  timeoutMs,
  ...(launch?.signal ? { signal: launch.signal } : {}),
  ...(launch?.launchBudgetMs !== undefined ? { launchBudgetMs: launch.launchBudgetMs } : {}),
});

const DEFAULT_COMMAND_TIMEOUT_MS = 15_000;
const CLOSE_GRACE_MS = 1500;
/**
 * How long a live browser is given to answer the launch handshake. A cold first start on a loaded
 * machine can take tens of seconds (CI saw the first launch exceed 20 s while later launches were
 * fast); a process that exits fails at once regardless, so this only bounds a live-but-silent one.
 * A launch can be cancelled (`OpenOptions.signal`). The check run as a whole is held to a deadline
 * (render.ts `CHECK_RUN_DEADLINE_MS`): a launch this slow leaves the run less time, and the restart
 * launch is clipped to what is left, so the run ends before the check tool's 180 s kill.
 */
export const DEFAULT_LAUNCH_BUDGET_MS = 60_000;

const killTree = (child: ChildProcess, platform: NodeJS.Platform): void => {
  const { pid } = child;
  try {
    // POSIX: the browser leads its own process group (`detached`), so the zygote, GPU and renderer children go too.
    if (platform !== 'win32' && pid !== undefined) process.kill(-pid, 'SIGKILL');
    else child.kill('SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      /* already gone */
    }
  }
};

/** Start the browser with the pipe attached and prove it answers (`Browser.getVersion`). */
export const openCdp = async (browserPath: string, args: string[], options: OpenOptions): Promise<CdpSession> => {
  const platform = process.platform;
  // Already cancelled: do not start a browser at all.
  if (options.signal?.aborted === true) throw new CdpUnavailable('The launch was cancelled.');
  const child = (options.spawnImpl ?? spawn)(browserPath, args, {
    stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
    detached: platform !== 'win32',
    windowsHide: true,
  });
  // Safe: stdio entries 3 and 4 are pipes by the option above.
  const toBrowser = child.stdio[3] as Writable | null | undefined;
  const fromBrowser = child.stdio[4] as Readable | null | undefined;

  let exited = false;
  const exitListeners = new Set<() => void>();
  const pending = new Map<number, { method: string; resolve: (value: never) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
  const eventListeners = new Map<string, Set<(event: CdpEvent) => void>>();
  let seq = 0;

  const failAll = (reason: string): void => {
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      entry.reject(new CdpUnavailable(reason));
      pending.delete(id);
    }
  };
  const markExited = (): void => {
    if (exited) return;
    exited = true;
    failAll('The browser closed.');
    for (const listener of exitListeners) listener();
  };

  child.on('error', () => markExited());
  child.on('exit', () => markExited());
  toBrowser?.on('error', () => undefined);
  fromBrowser?.on('error', () => undefined);

  const parse = createFrameParser((text) => {
    let message: unknown;
    try {
      message = JSON.parse(text);
    } catch {
      return;
    }
    if (typeof message !== 'object' || message === null) return;
    const record = message as { id?: unknown; result?: unknown; error?: { message?: unknown }; method?: unknown; params?: unknown; sessionId?: unknown };
    if (typeof record.id === 'number') {
      const entry = pending.get(record.id);
      if (entry === undefined) return;
      pending.delete(record.id);
      clearTimeout(entry.timer);
      if (record.error !== undefined) entry.reject(new CdpError(entry.method, String(record.error.message ?? 'failed')));
      else entry.resolve((record.result ?? {}) as never);
      return;
    }
    if (typeof record.method === 'string') {
      const listeners = eventListeners.get(record.method);
      if (listeners === undefined) return;
      const event: CdpEvent = {
        method: record.method,
        params: typeof record.params === 'object' && record.params !== null ? (record.params as Record<string, unknown>) : {},
        ...(typeof record.sessionId === 'string' ? { sessionId: record.sessionId } : {}),
      };
      for (const listener of [...listeners]) listener(event);
    }
  });
  fromBrowser?.on('data', parse);

  const session: CdpSession = {
    send<T>(method: string, params: object = {}, sendOptions: SendOptions = {}): Promise<T> {
      if (exited || toBrowser === null || toBrowser === undefined) return Promise.reject(new CdpUnavailable('The browser closed.'));
      seq += 1;
      const id = seq;
      const timeoutMs = sendOptions.timeoutMs ?? options.commandTimeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new CdpTimeout(method, `no answer in ${timeoutMs} ms`));
        }, timeoutMs);
        pending.set(id, { method, resolve: resolve as (value: never) => void, reject, timer });
        toBrowser.write(encodeMessage({ id, method, params, ...(sendOptions.sessionId ? { sessionId: sendOptions.sessionId } : {}) }), (error) => {
          if (error) {
            clearTimeout(timer);
            pending.delete(id);
            reject(new CdpUnavailable('The browser closed.'));
          }
        });
      });
    },
    on(method, listener) {
      const set = eventListeners.get(method) ?? new Set();
      set.add(listener);
      eventListeners.set(method, set);
      return () => set.delete(listener);
    },
    onExit(listener) {
      exitListeners.add(listener);
      return () => exitListeners.delete(listener);
    },
    get exited() {
      return exited;
    },
    async close() {
      if (!exited) {
        await session.send('Browser.close', {}, { timeoutMs: CLOSE_GRACE_MS }).catch(() => undefined);
        await new Promise<void>((resolve) => {
          if (exited) return resolve();
          const timer = setTimeout(resolve, CLOSE_GRACE_MS);
          const off = session.onExit(() => {
            clearTimeout(timer);
            off();
            resolve();
          });
        });
      }
      // Whatever is left (a hung renderer, a browser that ignored Browser.close) goes now.
      killTree(child, platform);
      try {
        toBrowser?.destroy();
        fromBrowser?.destroy();
      } catch {
        /* already closed */
      }
    },
  };

  // Prove the browser answers (`Browser.getVersion`). A live process that has not answered yet is
  // still launching (a cold first start on a loaded machine can take tens of seconds), so it is
  // asked again until the launch budget is spent. Only a process that died (failAll rejects with
  // CdpUnavailable at once), one that answers with an error, or one silent for the whole budget is
  // "can't be driven". A slow launch is not.
  const launchBudgetMs = options.launchBudgetMs ?? DEFAULT_LAUNCH_BUDGET_MS;
  const launchDeadline = Date.now() + launchBudgetMs;
  // Cancelling during the launch ends the browser now (the handshake is rejected through `markExited`),
  // not after the wait window, so Ctrl-C and the tool's SIGTERM are honoured at once.
  let cancelled = false;
  const onAbort = (): void => {
    cancelled = true;
    killTree(child, platform);
    markExited();
  };
  options.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    for (;;) {
      const remaining = launchDeadline - Date.now();
      if (remaining <= 0) throw new CdpTimeout('Browser.getVersion', `no answer in ${launchBudgetMs} ms`);
      try {
        await session.send('Browser.getVersion', {}, { timeoutMs: Math.min(options.timeoutMs, remaining) });
        break;
      } catch (error) {
        if (exited || !(error instanceof CdpTimeout)) throw error;
        // Alive but silent: still starting. Wait another window.
      }
    }
  } catch (error) {
    await session.close();
    throw new CdpUnavailable(cancelled ? 'The launch was cancelled.' : error instanceof Error ? error.message : 'The browser did not answer.');
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
  }
  return session;
};
