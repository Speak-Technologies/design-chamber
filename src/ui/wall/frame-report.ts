// "Copy details" on a screen that never started (issue #54): the plain-text report from `guest/frame-trace.ts`, with what
// this page knows about where it runs, on the host's clipboard. Nothing in it names the design, a file, a folder or an address.

import { frameReportText, panelDocumentOf, probeFrameKinds, type FrameEnvironment, type FrameTrace } from '../../guest/frame-trace.ts';
import { client, host } from '../guest.ts';
import { toast } from '../components/actions.ts';

const environment = async (): Promise<FrameEnvironment> => {
  const ready = host.snapshot();
  const version = await client.call('GET /health').then(
    (health) => health.version,
    () => null,
  );
  return {
    extensionVersion: version,
    surface: ready?.surface ?? null,
    formFactor: ready?.device?.formFactor ?? null,
    userAgent: navigator.userAgent,
    secureContext: window.isSecureContext,
    panelDocument: panelDocumentOf(location.href),
  };
};

/** Builds the report (waiting for the frame self-test, at most a few seconds) and copies it; a toast says how it went. */
export const copyFrameReport = async (stall: { trace: FrameTrace; waitedMs: number }): Promise<void> => {
  const [env, probe] = await Promise.all([environment(), probeFrameKinds().catch(() => null)]);
  const text = frameReportText({ trace: stall.trace, waitedMs: stall.waitedMs, environment: env, probe });
  // Also in the log, for whoever can read it (chrome://inspect on a phone with USB debugging).
  console.warn(`Design Chamber: frame report\n${text}`);
  if (await host.writeClipboard(text)) toast('success', 'Details copied. Paste them into your bug report.');
  else toast('error', 'Couldn’t copy the details. Use Copy on this message instead.', text);
};
