// A data page's web address, fetched safely (documentation/specs/phase-5-data-plan.md §5.1, T4; phase-4-data-technical.md
// AD-D9). The second and last place the service reaches the internet, after page capture, and it uses capture's address
// policy (`../capture/address-policy.ts`). For EVERY hop, the first address and each redirect:
//
// 1. the address is parsed by `checkCaptureUrl`: http or https, no user name or password, no local-only name;
// 2. an IP address is its own only answer; a name is looked up once, and every answer counts;
// 3. `judgeConnection` judges those answers: one private answer refuses the lot;
// 4. the socket is opened here, by IP, to a judged address, and Node's HTTP client is handed that open socket. It never
//    connects on its own, so it can't look a name up again, skip the check for an IP address (Node never calls a
//    `lookup` option for one) or go through a proxy set in the environment. TLS checks the certificate against the name;
// 5. the open socket's far end must be the address that was dialled, or it is closed before a byte is sent.
//
// Redirects are followed here, by hand. Nothing is logged: an address can hold values from the user's data, so messages
// name the host only. Callers decide who may start a fetch and how many run at once.

import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { connect as netConnect, isIP, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { promisify } from 'node:util';
import { brotliDecompress, gunzip, inflate, inflateRaw } from 'node:zlib';

import { OPENCHAMBER_HOST_CALLBACK_URL_ENV } from '@openchamber/sdk';

import type { WebSource } from '../../shared/data/types.ts';
import { DATA_FETCH_CONNECT_MS, DATA_FETCH_REDIRECTS_MAX, DATA_FETCH_TIMEOUT_MS, DATA_REFRESH_BYTES_MAX } from '../../shared/limits.ts';
import { checkCaptureUrl, judgeAnswers, judgeConnection, parseIpv4, parseIpv6, type AllowedLoopback, type CaptureUrl } from '../capture/address-policy.ts';
import type { Connect, Lookup } from '../capture/egress-proxy.ts';
import { servicePortFromEnv } from '../capture/run.ts';

/**
 * `confirm-local`: the address is on this computer and nobody confirmed that yet (never for a redirect, nor for
 * OpenChamber's own ports). `blocked`: an address class that is refused whatever the user says. `offline`: this
 * computer has no network, so the caller may say "You're offline" and how old its rows are (AD-D9).
 */
export type FetchSourceCode =
  | 'bad-address'
  | 'blocked'
  | 'confirm-local'
  | 'own-address'
  | 'redirect'
  | 'not-found'
  | 'offline'
  | 'unreachable'
  | 'insecure'
  | 'timeout'
  | 'status'
  | 'sign-in'
  | 'web-page'
  | 'empty'
  | 'too-large'
  | 'unreadable'
  | 'cancelled';

export type FetchSourceInput = {
  /** The approved address with its values filled in. */
  url: string;
  format: WebSource['format'];
  /** The one host and port on this computer the user confirmed for this source, or null. */
  loopback: AllowedLoopback | null;
  /** Aborting it drops the connection. */
  signal?: AbortSignal;
};

export type FetchSourceDeps = {
  /** Every address of a name. */
  lookup?: Lookup;
  /** Open a TCP connection to a judged IP address. */
  connect?: Connect;
  /** Ports on this computer that are never fetched, also when confirmed (`ownPortsFromEnv`). */
  ownPorts: readonly number[];
  now?: () => number;
  connectMs?: number;
  totalMs?: number;
  /** Test seam: the certificate authority to trust in place of Node's own list. */
  ca?: string;
};

/** `finalHost`: the host that answered, after redirects. Never a path or a query. */
export type FetchSourceResult = { ok: true; bytes: Uint8Array; finalHost: string } | { ok: false; code: FetchSourceCode; message: string };

/** The service's own port and OpenChamber's callback port. */
export const ownPortsFromEnv = (env: NodeJS.ProcessEnv = process.env): number[] => {
  const ports: number[] = [];
  const service = servicePortFromEnv(env);
  if (service !== null) ports.push(service);
  const callback = env[OPENCHAMBER_HOST_CALLBACK_URL_ENV] ?? '';
  if (URL.canParse(callback)) {
    const url = new URL(callback);
    ports.push(url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port));
  }
  return ports;
};

/** Connections tried for one hop. A name may list any number of addresses, and every one is judged first. */
const ADDRESSES_TRIED_MAX = 16;
const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
/** The start of a body that is searched for a web page and a sign-in form. */
const PAGE_HEAD_BYTES = 256 * 1024;

const ACCEPT: Record<WebSource['format'], string> = {
  csv: 'text/csv, text/tab-separated-values;q=0.9, text/plain;q=0.8, */*;q=0.1',
  tsv: 'text/tab-separated-values, text/csv;q=0.9, text/plain;q=0.8, */*;q=0.1',
  json: 'application/json, text/plain;q=0.8, */*;q=0.1',
};

const defaultLookup: Lookup = (host) => dnsLookup(host, { all: true, verbatim: true });
const defaultConnect: Connect = (address, port) => netConnect({ host: address, port, family: isIP(address), noDelay: true });

/** Ends the fetch with the code and sentence the caller gets. */
class Refusal extends Error {
  readonly code: FetchSourceCode;
  constructor(code: FetchSourceCode, message: string) {
    super(message);
    this.code = code;
  }
}

const OFFLINE_ERRORS: ReadonlySet<string> = new Set(['EAI_AGAIN', 'ENETUNREACH', 'ENETDOWN']);
/** `cause`: the system's error code, when there is one. */
const unreachable = (host: string, cause = ''): Refusal => new Refusal(OFFLINE_ERRORS.has(cause) ? 'offline' : 'unreachable', `Couldn't reach ${host}.`);
const tooSlow = (host: string): Refusal => new Refusal('timeout', `${host} took too long to answer.`);
const tooLarge = (): Refusal => new Refusal('too-large', 'The answer was too large. Design Chamber reads up to 20 MB from a web address.');
const unreadable = (host: string): Refusal => new Refusal('unreadable', `${host} sent an answer Design Chamber can't read.`);
const signIn = (host: string): Refusal => new Refusal('sign-in', `${host} asked for a sign-in. Design Chamber can only use addresses that open without one.`);

const errorCode = (error: unknown): string => {
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  return typeof code === 'string' ? code : '';
};

/** `checkCaptureUrl`'s refusal in this feature's words; `from` is the host that redirected here, null for the first hop. */
const addressRefusal = (rule: string, from: string | null): Refusal => {
  const written = ['empty', 'too-long', 'not-url', 'scheme', 'credentials'].includes(rule);
  if (from !== null) return new Refusal(written ? 'redirect' : 'blocked', `${from} sent Design Chamber on to an address it can't use${written ? '' : ` (${rule})`}.`);
  switch (rule) {
    case 'empty':
      return new Refusal('bad-address', 'Type the web address of the data.');
    case 'too-long':
      return new Refusal('bad-address', 'That address is too long.');
    case 'not-url':
      return new Refusal('bad-address', "That isn't a web address.");
    case 'scheme':
      return new Refusal('bad-address', 'Only web addresses (http or https) can be used.');
    case 'credentials':
      return new Refusal('bad-address', "Addresses with a user name or password can't be used.");
    default:
      return new Refusal('blocked', `That's a private network address (${rule}), so Design Chamber won't fetch it.`);
  }
};

/** Step 3: the addresses this hop may connect to, or a refusal. */
const judgeHop = (target: CaptureUrl, addresses: readonly string[], loopback: AllowedLoopback | null, ownPorts: readonly number[], from: string | null): string[] => {
  const local = judgeAnswers(addresses).kind === 'loopback';
  if (local && ownPorts.includes(target.port)) throw new Refusal('own-address', "That's an address OpenChamber uses itself, so it can't be a data source.");
  const verdict = judgeConnection({ host: target.host, port: target.port, addresses, allowLoopback: loopback, servicePort: null, proxyPort: null });
  if (verdict.ok) return verdict.addresses;
  if (from !== null) throw new Refusal('blocked', `${from} sent Design Chamber on to ${target.display}, which it won't fetch (${verdict.rule === 'port' ? 'not a usual web port' : verdict.rule}).`);
  if (local) throw new Refusal('confirm-local', 'This address is on this computer. Confirm it before Design Chamber fetches from it.');
  if (verdict.rule === 'port') throw new Refusal('blocked', 'Only the usual web ports can be used, unless the address is on this computer.');
  throw new Refusal('blocked', `${target.display} is a private network address (${verdict.rule}), so Design Chamber won't fetch it.`);
};

/** An address as bytes, an IPv4 address inside IPv6 (`::ffff:1.2.3.4`) as its four, so two spellings of one compare equal. */
const addressKey = (address: string): string | null => {
  const bytes = isIP(address) === 6 ? parseIpv6(address) : parseIpv4(address);
  if (bytes === null) return null;
  const mapped = bytes.length === 16 && bytes[10] === 0xff && bytes[11] === 0xff && bytes.slice(0, 10).every((byte) => byte === 0);
  return (mapped ? bytes.slice(12) : bytes).join('.');
};

/** Resolves on `event`; rejects when the socket fails or closes first, or after `ms`. */
const opened = (socket: Socket, event: 'connect' | 'secureConnect', ms: number): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' })), ms);
    const settle = (error: Error | null): void => {
      clearTimeout(timer);
      if (error === null) resolve();
      else reject(error);
    };
    socket.once(event, () => settle(null));
    socket.once('error', settle);
    socket.once('close', () => settle(new Error('closed')));
  });

/** The body, counted as it arrives. */
const readBody = async (answer: IncomingMessage, host: string): Promise<Buffer> => {
  if (Number(answer.headers['content-length'] ?? 0) > DATA_REFRESH_BYTES_MAX) throw tooLarge();
  let kept = Buffer.allocUnsafe(64 * 1024);
  let total = 0;
  try {
    for await (const chunk of answer as AsyncIterable<Buffer>) {
      const end = total + chunk.length;
      if (end > DATA_REFRESH_BYTES_MAX) throw tooLarge();
      if (end > kept.length) {
        const larger = Buffer.allocUnsafe(Math.min(Math.max(kept.length * 2, end), DATA_REFRESH_BYTES_MAX));
        kept.copy(larger, 0, 0, total);
        kept = larger;
      }
      chunk.copy(kept, total);
      total = end;
    }
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal('unreachable', `${host} stopped before the whole answer arrived.`);
  }
  return kept.subarray(0, total);
};

/** The body unpacked. `maxOutputLength` stops the work at the cap, block by block, so a bomb never fills memory. */
const unpack = async (body: Buffer, encoding: string, host: string): Promise<Buffer> => {
  if (encoding === '' || encoding === 'identity' || body.length === 0) return body;
  const options = { maxOutputLength: DATA_REFRESH_BYTES_MAX };
  try {
    if (encoding === 'gzip' || encoding === 'x-gzip') return await promisify(gunzip)(body, options);
    if (encoding === 'br') return await promisify(brotliDecompress)(body, options);
    // "deflate" means a zlib stream, and some servers send it without the zlib header (low four bits 8).
    if (encoding === 'deflate') return await (((body[0] ?? 0) & 0x0f) === 8 ? promisify(inflate)(body, options) : promisify(inflateRaw)(body, options));
  } catch (error) {
    throw errorCode(error) === 'ERR_BUFFER_TOO_LARGE' ? tooLarge() : unreadable(host);
  }
  throw unreadable(host);
};

const isHtmlType = (answer: IncomingMessage): boolean => /^\s*(text\/html|application\/xhtml\+xml)\b/i.test(answer.headers['content-type'] ?? '');
const SIGN_IN_ADDRESS = /(^|[/._-])(log-?in|sign-?in|sso|saml|oauth2?)([/._-]|$)/i;

/** Refuses a web page and an answer with nothing in it. `redirectedTo` is the page's host and path after a redirect, or null. */
const checkContent = (body: Buffer, html: boolean, host: string, redirectedTo: string | null): void => {
  // NULs out and a byte order mark off, so a UTF-16 page reads like any other.
  const head = body.subarray(0, PAGE_HEAD_BYTES).toString('latin1').replace(/\0/g, '').replace(/^(\xef\xbb\xbf|\xff\xfe|\xfe\xff)/, '');
  if (head.trim() === '' && body.length <= PAGE_HEAD_BYTES) throw new Refusal('empty', `${host} answered with no data.`);
  if (!html && !/^\s*<(!doctype|html)\b/i.test(head)) return;
  if (/<input[^>]{0,500}type\s*=\s*["']?password/i.test(head) || (redirectedTo !== null && SIGN_IN_ADDRESS.test(redirectedTo))) throw signIn(host);
  throw new Refusal('web-page', 'That address answered a web page, not CSV or JSON.');
};

/**
 * Fetches one approved web address. Never throws: every failure is a code and a sentence that names a host at most.
 * The bytes are the unpacked body, not yet read as a table.
 */
export const fetchSource = async (input: FetchSourceInput, deps: FetchSourceDeps): Promise<FetchSourceResult> => {
  const { lookup = defaultLookup, connect = defaultConnect, now = Date.now, connectMs = DATA_FETCH_CONNECT_MS, totalMs = DATA_FETCH_TIMEOUT_MS } = deps;
  const sockets: Socket[] = [];
  /** The host in use, for the sentence of a failure that has none of its own. */
  let host = 'The address';
  let stop: (refusal: Refusal) => void = () => undefined;
  const stopped = new Promise<never>((_, reject) => {
    stop = reject;
  });
  // Every step races it; this keeps a stop between two steps from counting as unhandled.
  stopped.catch(() => undefined);
  const orStop = <T>(step: Promise<T>): Promise<T> => Promise.race([stopped, step]);

  const track = (socket: Socket): Socket => {
    sockets.push(socket);
    // Failures are read by whoever waits on the socket; without a listener a late one would end the process.
    socket.on('error', () => undefined);
    return socket;
  };

  /** Step 2. One lookup per hop, never repeated. */
  const resolve = async (target: CaptureUrl, ms: number): Promise<string[]> => {
    if (target.literal !== null) return [target.host];
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(tooSlow(host)), ms);
    });
    try {
      const answers = await orStop(Promise.race([lookup(target.host), late]));
      if (answers.length > 0) return answers.map((answer) => answer.address);
    } catch (error) {
      if (error instanceof Refusal) throw error;
      if (!['ENOTFOUND', 'ENODATA'].includes(errorCode(error))) throw unreachable(host, errorCode(error));
    } finally {
      clearTimeout(timer);
    }
    throw new Refusal('not-found', `Couldn't find ${host}.`);
  };

  /** Steps 4 and 5: the first judged address that answers. Each gets an even share of the time left. */
  const dial = async (addresses: readonly string[], port: number, deadline: number): Promise<Socket> => {
    const tried = addresses.slice(0, ADDRESSES_TRIED_MAX);
    let last: string | null = null;
    for (const [index, address] of tried.entries()) {
      const socket = track(connect(address, port));
      try {
        await orStop(opened(socket, 'connect', Math.max(deadline - now(), 0) / (tried.length - index)));
      } catch (error) {
        if (error instanceof Refusal) throw error;
        socket.destroy();
        // An address with no route from here says nothing about the others, so any other failure is the one told.
        const code = errorCode(error);
        if (last === null || !OFFLINE_ERRORS.has(code)) last = code;
        continue;
      }
      const far = socket.remoteAddress;
      if (far !== undefined && addressKey(far) === addressKey(address)) return socket;
      socket.destroy();
      if (far !== undefined) throw new Refusal('blocked', `The connection to ${host} went somewhere else, so Design Chamber closed it.`);
    }
    if (last === 'ETIMEDOUT') throw tooSlow(host);
    throw last === 'ECONNREFUSED' ? new Refusal('unreachable', `${host} refused the connection.`) : unreachable(host, last ?? '');
  };

  const secure = async (raw: Socket, target: CaptureUrl, deadline: number): Promise<Socket> => {
    // `rejectUnauthorized` is spelled out so an environment variable can't turn the check off.
    const socket = track(tlsConnect({ socket: raw, host: target.host, ...(target.literal === null ? { servername: target.host } : {}), rejectUnauthorized: true, ALPNProtocols: ['http/1.1'], ...(deps.ca === undefined ? {} : { ca: deps.ca }) }));
    try {
      await orStop(opened(socket, 'secureConnect', Math.max(deadline - now(), 0)));
    } catch (error) {
      if (error instanceof Refusal) throw error;
      throw errorCode(error) === 'ETIMEDOUT' ? tooSlow(host) : new Refusal('insecure', `Couldn't make a secure connection to ${host}.`);
    }
    return socket;
  };

  const ask = (socket: Socket, url: URL): Promise<IncomingMessage> =>
    new Promise((resolveAnswer, reject) => {
      const headers = { Host: url.host, 'User-Agent': 'DesignChamber', Accept: ACCEPT[input.format], 'Accept-Encoding': 'gzip, deflate, br' };
      const request = httpRequest({ method: 'GET', path: `${url.pathname}${url.search}`, headers, createConnection: () => socket });
      request.once('response', resolveAnswer);
      request.on('error', (error) => reject(errorCode(error).startsWith('HPE_') ? unreadable(host) : unreachable(host)));
      // A connection that ends with neither (a protocol switch); after an answer this does nothing.
      request.once('close', () => reject(unreachable(host)));
      request.end();
    });

  const run = async (): Promise<FetchSourceResult> => {
    let address = input.url;
    let from: string | null = null;
    // Only while every hop so far was that confirmed address: a public address never leads back to this computer.
    let loopback = input.loopback;
    let wasSecure = false;
    for (let hop = 0; hop <= DATA_FETCH_REDIRECTS_MAX; hop += 1) {
      const checked = checkCaptureUrl(address);
      if (!checked.ok) throw addressRefusal(checked.rule, from);
      const { target } = checked;
      const url = new URL(target.href);
      const isSecure = url.protocol === 'https:';
      if (wasSecure && !isSecure) throw new Refusal('redirect', `${from ?? host} sent Design Chamber on to an address that isn't secure (http), so it stopped.`);
      wasSecure = isSecure;
      host = target.display;

      const deadline = now() + connectMs;
      const answers = await resolve(target, connectMs);
      const addresses = judgeHop(target, answers, loopback, deps.ownPorts, from);
      if (judgeAnswers(addresses).kind !== 'loopback') loopback = null;
      const raw = await dial(addresses, target.port, deadline);
      const socket = isSecure ? await secure(raw, target, deadline) : raw;
      const answer = await orStop(ask(socket, url));
      // Read or not, an answer whose connection drops must not raise an unheard error.
      answer.on('error', () => undefined);

      const status = answer.statusCode ?? 0;
      const location = answer.headers.location;
      if (REDIRECT_STATUSES.has(status) && location !== undefined) {
        raw.destroy();
        // Header bytes arrive as latin1; an address written in UTF-8 is read back as UTF-8.
        const next = Buffer.from(location, 'latin1').toString('utf8');
        if (!URL.canParse(next, url)) throw addressRefusal('not-url', host);
        address = new URL(next, url).href;
        from = host;
        continue;
      }
      if (status === 401) throw signIn(host);
      // 206 is a piece of the data, and none was asked for.
      if (status < 200 || status > 299 || status === 206) throw new Refusal('status', `${host} answered ${status}.`);

      const html = isHtmlType(answer);
      const body = await orStop(readBody(answer, host));
      const bytes = await orStop(unpack(body, (answer.headers['content-encoding'] ?? '').trim().toLowerCase(), host));
      checkContent(bytes, html, host, hop > 0 ? `${url.hostname}${url.pathname}` : null);
      return { ok: true, bytes, finalHost: host };
    }
    throw new Refusal('redirect', `${host} kept sending Design Chamber on to other addresses.`);
  };

  const cancel = (): void => stop(new Refusal('cancelled', 'Stopped.'));
  if (input.signal?.aborted === true) return { ok: false, code: 'cancelled', message: 'Stopped.' };
  input.signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(() => stop(tooSlow(host)), totalMs);
  try {
    return await run();
  } catch (error) {
    // Anything unforeseen ends here too: Node's own messages can hold the address, and callers log what is thrown.
    const refusal = error instanceof Refusal ? error : unreachable(host);
    return { ok: false, code: refusal.code, message: refusal.message };
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener('abort', cancel);
    for (const socket of sockets) socket.destroy();
  }
};
