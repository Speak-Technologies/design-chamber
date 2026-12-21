// What a design frame did on its way to showing a screen, step by step, so a frame that never starts on a device we cannot
// inspect (issue #54, the Android app) says where it stopped, and "Copy details" hands the reporter a plain-text block to
// paste. Pure except `probeFrameKinds`, which makes three tiny frames of our own to see which kind of frame this device starts.
//
// The block holds no design content, no file or folder path, no address and no token: step timings, the browser's user
// agent, whether the page is a secure context, how the host mounted the panel (a srcdoc or a served file, never its URL,
// which carries a grant), how the frame was fed (blob, or srcdoc after blob did not start) and the self-test result.

/** The steps in order: the render asked for, its answer read, the frame given its document, the frame's `load`, the bridge's `ready`, its first size. */
export const FRAME_STEPS = ['asked', 'read', 'created', 'loaded', 'answered', 'sized'] as const;
export type FrameStep = (typeof FRAME_STEPS)[number];

const STEP_NAMES: Record<FrameStep, string> = {
  asked: 'design file asked for',
  read: 'design file read',
  created: 'frame created',
  loaded: 'frame loaded',
  answered: 'frame answered ready',
  sized: 'first paint reported',
};

export type FrameTrace = {
  /** Milliseconds after `asked` at which each step first came; a missing step never came. */
  readonly at: Partial<Record<FrameStep, number>>;
  /** How many `load` events the frame fired for this document (an error page fires one too). */
  readonly loads: number;
  /** How the frame was last given its document (`frame-feed.ts`); absent until it was given one. */
  readonly feed?: FrameFeedNote;
};

/** `fallback`: a srcdoc document that replaced a blob one that did not start, `atMs` after `asked`. A srcdoc without it started that way, because blob did not start earlier on this page. */
export type FrameFeedNote = { kind: 'blob' | 'srcdoc'; fallback: boolean; atMs: number };

export type FrameTracer = {
  mark: (step: FrameStep) => void;
  /** Counts a `load` event and marks `loaded` the first time; one before `created` is the previous page's and is ignored. */
  load: () => void;
  /** Notes the document the frame was just given: a blob one, or a srcdoc one (`fallback` when it replaces a blob that did not start). */
  feed: (kind: 'blob' | 'srcdoc', fallback: boolean) => void;
  get: () => FrameTrace;
};

/** A fresh trace, started at `asked`. `now` is injectable for tests. */
export const createFrameTracer = (now: () => number = () => Date.now()): FrameTracer => {
  const start = now();
  const at: Partial<Record<FrameStep, number>> = { asked: 0 };
  let loads = 0;
  let feed: FrameFeedNote | undefined;
  const mark = (step: FrameStep): void => {
    if (at[step] === undefined) at[step] = Math.max(0, Math.round(now() - start));
  };
  return {
    mark,
    load: () => {
      if (at.created === undefined) return;
      loads += 1;
      mark('loaded');
    },
    feed: (kind, fallback) => {
      feed = { kind, fallback, atMs: Math.max(0, Math.round(now() - start)) };
    },
    get: () => ({ at: { ...at }, loads, ...(feed ? { feed: { ...feed } } : {}) }),
  };
};

/** The last step reached in order: a later step never counts without the ones before it. */
export const lastStep = (trace: FrameTrace): FrameStep => {
  let last: FrameStep = 'asked';
  for (const step of FRAME_STEPS) {
    if (trace.at[step] === undefined) break;
    last = step;
  }
  return last;
};

/** The step that never came after the last one reached; null when every step came. */
export const stalledStep = (trace: FrameTrace): FrameStep | null => {
  const next = FRAME_STEPS[FRAME_STEPS.indexOf(lastStep(trace)) + 1];
  return next ?? null;
};

/** The sentence a stalled screen shows: the step it is stuck at, in plain words (the report lists every step with its time). */
export const stallSentence = (trace: FrameTrace): string => {
  switch (lastStep(trace)) {
    case 'asked':
      return 'Taking too long: the design file has not come back from the service.';
    case 'read':
      return 'The design file was read but its frame was never made.';
    case 'created':
      return 'The frame was created but has not loaded on this device.';
    case 'loaded':
      return 'The frame loaded but has not answered.';
    case 'answered':
    case 'sized':
      return 'The screen started late. Try again to show it.';
  }
};

/** How long Copy details waits for the service's version before it says "unknown". */
export const VERSION_WAIT_MS = 1_500;

/** The service version, or null when it fails or does not answer within `ms` (a host that holds requests must not hold the report). */
export const versionWithin = (ask: () => Promise<{ version: string }>, ms: number = VERSION_WAIT_MS): Promise<string | null> =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    ask().then(
      (answer) => {
        clearTimeout(timer);
        resolve(answer.version);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });

/** The self-test: each kind of tiny frame and how many ms it took to answer, or null when it never did. */
export type FrameKindResult = { blob: number | null; srcdoc: number | null; data: number | null };

export type FrameEnvironment = {
  extensionVersion: string | null;
  surface: string | null;
  formFactor: string | null;
  userAgent: string;
  secureContext: boolean;
  /** How the host mounted our panel: `srcdoc` (OpenChamber's inline or relay mode) or `served` (a file URL). */
  panelDocument: 'srcdoc' | 'served' | 'other';
};

export type FrameReport = {
  trace: FrameTrace;
  waitedMs: number;
  environment: FrameEnvironment;
  /** Null while the self-test runs or when it could not run. */
  probe: FrameKindResult | null;
};

const msOf = (value: number | null | undefined): string => (value === null || value === undefined ? 'never' : `${value} ms`);

/** The report's feed line: how the frame got its document. */
export const feedLine = (feed: FrameFeedNote | undefined): string => {
  if (!feed) return 'Feed: none yet';
  if (feed.kind === 'blob') return 'Feed: blob';
  return feed.fallback ? `Feed: srcdoc (fallback at ${feed.atMs} ms, the blob frame did not answer)` : 'Feed: srcdoc (a blob frame did not answer earlier)';
};

/** How the panel's own document was loaded, from its URL scheme only (the URL itself carries a grant and never leaves). */
export const panelDocumentOf = (href: string): FrameEnvironment['panelDocument'] => {
  if (href === 'about:srcdoc') return 'srcdoc';
  if (href.startsWith('http:') || href.startsWith('https:')) return 'served';
  return 'other';
};

/** The plain-text block "Copy details" puts on the clipboard. */
export const frameReportText = (report: FrameReport): string => {
  const { trace, environment, probe } = report;
  const steps = FRAME_STEPS.map((step) => `  ${STEP_NAMES[step]}: ${msOf(trace.at[step])}`);
  const stalled = stalledStep(trace);
  return [
    'Design Chamber frame report (issue #54)',
    `Extension: ${environment.extensionVersion ?? 'unknown'}`,
    `Surface: ${environment.surface ?? 'unknown'}, ${environment.formFactor ?? 'unknown'}`,
    `Panel document: ${environment.panelDocument}`,
    `Secure context: ${environment.secureContext ? 'yes' : 'no'}`,
    `User agent: ${environment.userAgent}`,
    `Stopped at: ${stalled === null ? 'none' : `before ${STEP_NAMES[stalled]}`}`,
    `Waited: ${report.waitedMs} ms`,
    `Frame load events: ${trace.loads}`,
    feedLine(trace.feed),
    'Steps:',
    ...steps,
    probe === null
      ? 'Self-test: not run'
      : `Self-test (tiny frames made the same way): blob ${msOf(probe.blob)}, srcdoc ${msOf(probe.srcdoc)}, data ${msOf(probe.data)}`,
  ].join('\n');
};

// ---------------------------------------------------------------- the self-test (DOM)

export const FRAME_PROBE_TIMEOUT_MS = 4_000;

/** The probe document: one script that answers its parent with the kind and the nonce, nothing else. */
export const probeDocument = (kind: keyof FrameKindResult, nonce: string): string =>
  `<!doctype html><html><head><script>parent.postMessage({dcFrameProbe:${JSON.stringify(nonce)},kind:${JSON.stringify(kind)}},"*")</script></head><body></body></html>`;

/** Whether a message is the probe answer for `nonce`; returns its kind. */
export const probeAnswerOf = (data: unknown, nonce: string): keyof FrameKindResult | null => {
  if (typeof data !== 'object' || data === null) return null;
  const record = data as { dcFrameProbe?: unknown; kind?: unknown };
  if (record.dcFrameProbe !== nonce) return null;
  return record.kind === 'blob' || record.kind === 'srcdoc' || record.kind === 'data' ? record.kind : null;
};

let probeOnce: Promise<FrameKindResult> | null = null;

/**
 * Makes one hidden `sandbox="allow-scripts"` frame of each kind (blob URL, srcdoc, data URL) with a document of our own,
 * and resolves with how long each took to answer. Run once per page load (the answer does not change), only after a frame
 * stalled. Each frame is checked by `event.source`, removed after, and its blob URL revoked.
 */
export const probeFrameKinds = (doc: Document = document): Promise<FrameKindResult> => {
  if (probeOnce) return probeOnce;
  probeOnce = new Promise<FrameKindResult>((resolve) => {
    const win = doc.defaultView;
    const result: FrameKindResult = { blob: null, srcdoc: null, data: null };
    if (!win || !doc.body) {
      resolve(result);
      return;
    }
    const bytes = new Uint8Array(8);
    win.crypto.getRandomValues(bytes);
    const nonce = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    const started = Date.now();
    const frames = new Map<keyof FrameKindResult, HTMLIFrameElement>();
    let blobUrl: string | null = null;
    const finish = (): void => {
      win.removeEventListener('message', onMessage);
      for (const frame of frames.values()) frame.remove();
      if (blobUrl !== null) URL.revokeObjectURL(blobUrl);
      clearTimeout(timer);
      resolve(result);
    };
    const onMessage = (event: MessageEvent): void => {
      const kind = probeAnswerOf(event.data, nonce);
      if (kind === null || event.source !== frames.get(kind)?.contentWindow) return;
      if (result[kind] === null) result[kind] = Date.now() - started;
      if (result.blob !== null && result.srcdoc !== null && result.data !== null) finish();
    };
    win.addEventListener('message', onMessage);
    const timer = setTimeout(finish, FRAME_PROBE_TIMEOUT_MS);
    for (const kind of ['blob', 'srcdoc', 'data'] as const) {
      const frame = doc.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.setAttribute('aria-hidden', 'true');
      frame.setAttribute('tabindex', '-1');
      frame.style.cssText = 'position:fixed;left:-10px;top:-10px;width:1px;height:1px;border:0;opacity:0;pointer-events:none;';
      frames.set(kind, frame);
      doc.body.append(frame);
      const html = probeDocument(kind, nonce);
      try {
        if (kind === 'blob') {
          blobUrl = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
          frame.src = blobUrl;
        } else if (kind === 'srcdoc') frame.srcdoc = html;
        else frame.src = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
      } catch (error) {
        console.warn(`Design Chamber: the ${kind} frame self-test could not start`, error);
      }
    }
  });
  return probeOnce;
};
