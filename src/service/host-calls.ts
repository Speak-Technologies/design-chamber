// Calls from the service into OpenChamber (documentation/specs/phase-1-5-sdk-2-7.md §3.3), through
// the SDK's `createServiceHost`. It authenticates with the service token from the environment;
// the token stays in this process and is never logged (only the refusal code is).
//
// Without `OPENCHAMBER_HOST_CALLBACK_URL` (tests, an older host) every call answers `unavailable`
// without trying, logged once. Calls never throw: callers wait for their next trigger.

import { createServiceHost, OPENCHAMBER_HOST_CALLBACK_URL_ENV, ServiceHostError, type ServiceHost } from '@openchamber/sdk';

import type { HostCalls, HostSessionProblem, Logger } from './context.ts';

export type HostCallsDeps = {
  /** The service's environment (`process.env` in production). */
  env: Record<string, string | undefined>;
  log: Logger;
  /** Test seam: the host client; defaults to the SDK's `createServiceHost`. */
  connect?: (env: Record<string, string | undefined>) => HostClient;
};

/**
 * What this file uses of the SDK's client. Reading an answer, answering the agent and `retry` stay out of reach.
 * Without `sessions` (a test of the other calls) the session calls answer `unavailable`.
 */
export type HostClient = Pick<ServiceHost, 'setInstructions' | 'setMark'> & { sessions?: Pick<ServiceHost['sessions'], 'start' | 'send' | 'status' | 'stop'> };

/**
 * What a failed session call means. The SDK answers a timeout and a dropped connection alike (status 0), and a 5xx can
 * come after the message was sent, so each of those is `no-answer`: it may have worked. `gone` is only OpenChamber's own
 * "Session not found" (404 `SESSION_FAILED`), never a 404 from something in between.
 */
const sessionProblem = (error: unknown): HostSessionProblem => {
  if (!(error instanceof ServiceHostError)) return 'no-answer';
  if (error.status === 404 && error.code === 'SESSION_FAILED') return 'gone';
  if (error.status === 429) return 'limited';
  return error.status >= 400 && error.status < 500 ? 'refused' : 'no-answer';
};

export const createHostCalls = ({ env, log, connect = (callEnv) => createServiceHost({ env: callEnv }) }: HostCallsDeps): HostCalls => {
  const callback = env[OPENCHAMBER_HOST_CALLBACK_URL_ENV];
  const available = typeof callback === 'string' && callback !== '';
  const host = available ? connect(env) : null;
  // Without the token the SDK refuses before it calls, which would read as a call nobody answered.
  const sessions = env.OPENCHAMBER_SERVICE_TOKEN ? host?.sessions : undefined;
  let loggedUnavailable = false;

  /** One session call. Only its name and the refusal's code are logged. */
  const ask = async <T>(call: string, run: (client: NonNullable<HostClient['sessions']>) => Promise<T>): Promise<T | HostSessionProblem> => {
    if (sessions === undefined) return 'unavailable';
    try {
      return await run(sessions);
    } catch (error) {
      const problem = sessionProblem(error);
      log.warn('host-calls.session-failed', { call, problem, code: error instanceof ServiceHostError ? error.code : error instanceof Error ? error.name : 'unknown' });
      return problem;
    }
  };

  return {
    // `directory` null: every session; a project folder: the sessions under it, added to the
    // global text (SP-2, additive). The caller passes the same resolved path on write and removal.
    async setInstructions(text, directory = null) {
      if (host === null) {
        if (!loggedUnavailable) {
          loggedUnavailable = true;
          log.info('host-calls.unavailable', { reason: 'no host callback address' });
        }
        return 'unavailable';
      }
      try {
        await host.setInstructions(directory, text);
        return 'saved';
      } catch (error) {
        const code = error instanceof ServiceHostError ? error.code : error instanceof Error ? error.name : 'unknown';
        if (code === 'HOST_UNAVAILABLE') {
          log.warn('host-calls.unavailable', { call: 'setInstructions', code });
          return 'unavailable';
        }
        log.warn('host-calls.refused', { call: 'setInstructions', code });
        return 'refused';
      }
    },
    // One chat's sidebar mark (native-extras §4.2). Same rules as setInstructions: never throws,
    // only the error code is logged (never the mark's text, the host message or the token).
    async setMark(target, mark) {
      if (host === null) {
        if (!loggedUnavailable) {
          loggedUnavailable = true;
          log.info('host-calls.unavailable', { reason: 'no host callback address' });
        }
        return 'unavailable';
      }
      try {
        await host.setMark(target, mark);
        return 'saved';
      } catch (error) {
        const code = error instanceof ServiceHostError ? error.code : error instanceof Error ? error.name : 'unknown';
        // The host's limits: 429 `TOO_MANY_EVENTS` (rate) and 409 `TOO_MANY_MARKS` (cap), also when a
        // proxy answered the status without the code.
        const status = error instanceof ServiceHostError ? error.status : 0;
        if (code === 'TOO_MANY_EVENTS' || code === 'TOO_MANY_MARKS' || status === 429 || status === 409) {
          log.warn('host-calls.limited', { call: 'setMark', code });
          return 'limited';
        }
        if (code === 'HOST_UNAVAILABLE') {
          log.warn('host-calls.unavailable', { call: 'setMark', code });
          return 'unavailable';
        }
        log.warn('host-calls.refused', { call: 'setMark', code });
        return 'refused';
      }
    },
    // The refresh chat (phase-5-data-plan.md §4.4, §5.3), under the manifest's `sessionControl`. The one place in Design
    // Chamber that calls the host's `sessions.*`; `agent-refresh.ts` is the one caller.
    async startSession({ prompt, directory, title, agent }) {
      const answer = await ask('sessions.start', (client) => client.start({ prompt, directory, title, ...(agent === null ? {} : { agent }) }));
      if (typeof answer !== 'string') return { code: 'started', sessionId: answer.sessionId };
      // There is no chat to be gone yet: a 404 here is a project folder OpenChamber doesn't know.
      return { code: answer === 'gone' ? 'refused' : answer };
    },
    async sendToSession(sessionId, prompt) {
      const answer = await ask('sessions.send', (client) => client.send(sessionId, prompt));
      return typeof answer === 'string' ? answer : 'sent';
    },
    async sessionStatus(sessionId) {
      const answer = await ask('sessions.status', (client) => client.status(sessionId));
      return typeof answer === 'string' ? answer : answer.status;
    },
    async stopSession(sessionId) {
      const answer = await ask('sessions.stop', (client) => client.stop(sessionId));
      return typeof answer === 'string' ? answer : answer.stopped ? 'stopped' : 'not-running';
    },
  };
};
