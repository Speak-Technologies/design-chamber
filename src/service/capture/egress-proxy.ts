// The capture browser's only way out (documentation/specs/phase-3-technical.md AD-17 point 6, §11
// vectors 1 and 2). The capture Chrome resolves no names and has this proxy as its only route
// (`captureBrowserArgs`); every connection it asks for, the page's own, every redirect hop and
// every subresource, arrives here as `CONNECT host:port` (https, wss) or an absolute-form request
// (`GET http://host/path`). For each one the proxy:
//
// 1. canonicalises the host with WHATWG parsing (numeric IPv4 spellings become the address),
// 2. resolves it itself, once (`lookup`), or takes the IP literal as it is,
// 3. judges every answer with `judgeConnection` (all public on a usual port, or all this computer
//    for the one confirmed host and port),
// 4. connects to an address it judged, by IP, so the address checked is the address used: no
//    second lookup anywhere, no rebinding window.
//
// Before step 2, a host the capture's pages never asked for is refused without a lookup
// (`allowHost`, fed by the job from the browser's own request interception): Chrome's background
// traffic (time, sign-in, search, Safe Browsing, autofill) never leaves, whatever its flags miss.
// A plain-http GET for a certificate file passes that gate, since Chrome fetches a missing
// intermediate certificate (AIA) itself, outside any page; it is still judged by the policy.
//
// TLS stays end to end (Chrome checks the certificate against the host name). Plain http requests
// are rewritten to origin form with `Connection: close`. The proxy listens on 127.0.0.1 only, for
// one capture job, and closes every socket when the job ends. Caps: concurrent connections, total
// bytes in, idle sockets. Refusals and failures are kept in memory as events (no URL, no path) so
// the job can say which address was refused; nothing here writes a file or logs a URL.

import { lookup as dnsLookup } from 'node:dns/promises';
import { createServer, connect as netConnect, isIP, type Server, type Socket } from 'node:net';

import { CAPTURE_BYTES_IN_MAX, CAPTURE_CONNECTIONS_MAX, CAPTURE_SOCKET_IDLE_MS } from '../../shared/limits.ts';
import { judgeConnection, normalizeHost, notFoundSentence, type AllowedLoopback } from './address-policy.ts';

/** A lookup answer, as `dns.promises.lookup(host, { all: true })` gives it. */
export type LookupAnswer = { address: string; family: number };
export type Lookup = (host: string) => Promise<LookupAnswer[]>;
/** Open a TCP connection to an address the policy passed. Test seam: production connects by IP. */
export type Connect = (address: string, port: number) => Socket;

export type ProxyFailure = 'blocked' | 'not-asked' | 'not-found' | 'refused' | 'timeout' | 'limit' | 'bad-request';

export type ProxyEvent =
  | { kind: 'connected'; host: string; port: number; address: string }
  | { kind: 'failed'; host: string; port: number; reason: ProxyFailure; rule: string | null; message: string };

export type EgressProxyOptions = {
  allowLoopback: AllowedLoopback | null;
  /** Design Chamber's own port: never reached, also under the confirm. */
  servicePort: number | null;
  /**
   * Whether a page of the capture asked for this host (canonical, as `canonicalHost` gives it).
   * Absent: every host may be judged. Consulted before any lookup; refusals are not kept as events
   * (they are the browser's own traffic, not the page's).
   */
  allowHost?: (host: string) => boolean;
  signal?: AbortSignal;
  lookup?: Lookup;
  connect?: Connect;
  maxBytesIn?: number;
  maxConnections?: number;
  idleMs?: number;
  /** Called once when the bytes-in cap is passed (the job stops). */
  onLimit?: () => void;
};

export type EgressProxy = {
  readonly port: number;
  /** What happened, oldest first (at most `EVENTS_MAX`). */
  events: () => readonly ProxyEvent[];
  bytesIn: () => number;
  overLimit: () => boolean;
  /** Stop listening and end every socket. Safe to call twice. */
  close: () => Promise<void>;
};

/** A header block longer than this is refused (Chrome's are a few hundred bytes). */
const HEAD_MAX = 16 * 1024;
/** A response header block longer than this ends the connection. */
const RESPONSE_HEAD_MAX = 64 * 1024;
const LOOKUP_TIMEOUT_MS = 5_000;
const ADDRESSES_TRIED_MAX = 4;
const EVENTS_MAX = 200;
/** Marks an answer the proxy made itself, so the job can tell it from the site's own error page. */
export const PROXY_MARK_HEADER = 'x-design-chamber-proxy';

const DNS_NAME = /^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?)*$/;

const defaultLookup: Lookup = async (host) => {
  const answers = await dnsLookup(host, { all: true, verbatim: true });
  return answers.map((answer) => ({ address: answer.address, family: answer.family }));
};

const defaultConnect: Connect = (address, port) => netConnect({ host: address, port, family: isIP(address), noDelay: true });

/** `host:port` of a CONNECT line, or `null`. Brackets for IPv6; the port is required and plain digits. */
export const parseAuthority = (text: string): { host: string; port: number } | null => {
  let hostText: string;
  let portText: string;
  if (text.startsWith('[')) {
    const end = text.indexOf(']');
    if (end < 0 || text[end + 1] !== ':') return null;
    hostText = text.slice(0, end + 1);
    portText = text.slice(end + 2);
  } else {
    const colon = text.lastIndexOf(':');
    if (colon <= 0) return null;
    hostText = text.slice(0, colon);
    portText = text.slice(colon + 1);
  }
  if (!/^[0-9]{1,5}$/.test(portText)) return null;
  const port = Number(portText);
  if (port < 1 || port > 65_535) return null;
  const host = canonicalHost(hostText);
  return host === null ? null : { host, port };
};

/** WHATWG's host for `text` (IPv4 spellings canonicalised, IDN to punycode), normalised; null when it isn't a host. */
export const canonicalHost = (text: string): string | null => {
  if (text === '' || /[\s/?#@\\]/.test(text)) return null;
  try {
    const url = new URL(`http://${text}/`);
    if (url.username !== '' || url.password !== '' || url.port !== '') return null;
    const host = normalizeHost(url.hostname);
    if (host === '') return null;
    if (isIP(host) === 0 && !DNS_NAME.test(host)) return null;
    return host;
  } catch {
    return null;
  }
};

export type ParsedRequest =
  | { kind: 'connect'; host: string; port: number }
  | { kind: 'http'; host: string; port: number; method: string; path: string; headers: [string, string][] }
  | { kind: 'bad' };

/** The request line and headers of one proxy request (the head without its final blank line). */
export const parseProxyRequest = (head: string): ParsedRequest => {
  const lines = head.split('\r\n');
  const requestLine = lines[0] ?? '';
  const match = /^([A-Z]{3,10}) (\S+) HTTP\/1\.[01]$/.exec(requestLine);
  if (match === null) return { kind: 'bad' };
  const method = match[1] ?? '';
  const target = match[2] ?? '';
  if (method === 'CONNECT') {
    const authority = parseAuthority(target);
    return authority === null ? { kind: 'bad' } : { kind: 'connect', ...authority };
  }
  if (!/^http:\/\//i.test(target)) return { kind: 'bad' };
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return { kind: 'bad' };
  }
  if (url.protocol !== 'http:' || url.username !== '' || url.password !== '') return { kind: 'bad' };
  const host = canonicalHost(url.hostname);
  if (host === null) return { kind: 'bad' };
  const headers: [string, string][] = [];
  for (const line of lines.slice(1)) {
    if (line === '') continue;
    const colon = line.indexOf(':');
    if (colon <= 0) return { kind: 'bad' };
    headers.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
  }
  return { kind: 'http', host, port: url.port === '' ? 80 : Number(url.port), method, path: `${url.pathname}${url.search}`, headers };
};

/** Headers that belong to the proxy hop, never forwarded. */
const HOP_HEADERS = new Set(['connection', 'proxy-connection', 'proxy-authorization', 'keep-alive', 'te', 'trailer', 'upgrade', 'host']);

/** The origin-form request sent upstream: the same method, path and headers, our Host, `Connection: close`. */
export const originRequestHead = (request: Extract<ParsedRequest, { kind: 'http' }>): string => {
  const authority = `${isIP(request.host) === 6 ? `[${request.host}]` : request.host}${request.port === 80 ? '' : `:${request.port}`}`;
  const kept = request.headers.filter(([name]) => !HOP_HEADERS.has(name.toLowerCase()));
  return [`${request.method} ${request.path} HTTP/1.1`, `Host: ${authority}`, ...kept.map(([name, value]) => `${name}: ${value}`), 'Connection: close', '', ''].join('\r\n');
};

/** The upstream response head with its connection headers replaced by `Connection: close`. */
export const closingResponseHead = (head: string): string => {
  const lines = head.split('\r\n').filter((line, index) => index === 0 || !/^(connection|proxy-connection|keep-alive)\s*:/i.test(line));
  return [...lines, 'Connection: close', '', ''].join('\r\n');
};

const STATUS_TEXT: Record<number, string> = { 400: 'Bad Request', 403: 'Forbidden', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout' };

const proxyAnswer = (status: number, reason: ProxyFailure, message: string): Buffer => {
  const body = Buffer.from(message, 'utf8');
  return Buffer.concat([
    Buffer.from(
      `HTTP/1.1 ${status} ${STATUS_TEXT[status] ?? 'Error'}\r\nContent-Type: text/plain; charset=utf-8\r\n${PROXY_MARK_HEADER}: ${reason}\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: ${body.length}\r\n\r\n`,
      'latin1',
    ),
    body,
  ]);
};

const errorCode = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;

export const NOT_ASKED_SENTENCE = 'The capture only connects to addresses the page asked for.';

/** A certificate file (AIA intermediate), by the path's extension, query left out. */
const CERTIFICATE_PATH = /\.(crt|cer|der|p7c|p7b)$/i;

/** Plain-http GET for a certificate file: what Chrome's own AIA fetch sends, never a tunnel. */
export const isCertificateFetch = (request: ParsedRequest): boolean => request.kind === 'http' && request.method === 'GET' && CERTIFICATE_PATH.test(request.path.split('?')[0] ?? '');

/** Start the proxy on 127.0.0.1 at a free port. */
export const startEgressProxy = async (options: EgressProxyOptions): Promise<EgressProxy> => {
  const lookup = options.lookup ?? defaultLookup;
  const connect = options.connect ?? defaultConnect;
  const maxBytesIn = options.maxBytesIn ?? CAPTURE_BYTES_IN_MAX;
  const maxConnections = options.maxConnections ?? CAPTURE_CONNECTIONS_MAX;
  const idleMs = options.idleMs ?? CAPTURE_SOCKET_IDLE_MS;
  const sockets = new Set<Socket>();
  const events: ProxyEvent[] = [];
  let bytesIn = 0;
  let limited = false;
  let closed = false;
  let open = 0;
  let proxyPort: number | null = null;

  const record = (event: ProxyEvent): void => {
    if (events.length < EVENTS_MAX) events.push(event);
  };

  const track = (socket: Socket): void => {
    sockets.add(socket);
    socket.setTimeout(idleMs, () => socket.destroy());
    socket.on('error', () => socket.destroy());
    socket.on('close', () => sockets.delete(socket));
  };

  const endAll = (): void => {
    for (const socket of sockets) socket.destroy();
    sockets.clear();
  };

  const countIn = (chunk: Buffer): boolean => {
    bytesIn += chunk.length;
    if (bytesIn <= maxBytesIn) return true;
    if (!limited) {
      limited = true;
      options.onLimit?.();
      endAll();
    }
    return false;
  };

  const fail = (client: Socket, host: string, port: number, status: number, reason: ProxyFailure, rule: string | null, message: string): void => {
    record({ kind: 'failed', host, port, reason, rule, message });
    if (!client.destroyed) client.end(proxyAnswer(status, reason, message));
  };

  /** Resolve once and judge every answer. Answers the addresses to try, or null after answering the client. */
  const authorise = async (client: Socket, host: string, port: number): Promise<string[] | null> => {
    let addresses: string[];
    if (isIP(host) !== 0) {
      addresses = [host];
    } else {
      try {
        const answers = await Promise.race([
          lookup(host),
          new Promise<never>((_, reject) => {
            setTimeout(() => reject(Object.assign(new Error('lookup timed out'), { code: 'ETIMEOUT' })), LOOKUP_TIMEOUT_MS).unref();
          }),
        ]);
        addresses = answers.map((answer) => answer.address);
      } catch {
        fail(client, host, port, 502, 'not-found', null, notFoundSentence(host));
        return null;
      }
    }
    if (closed || client.destroyed) return null;
    const verdict = judgeConnection({ host, port, addresses, allowLoopback: options.allowLoopback, servicePort: options.servicePort, proxyPort });
    if (!verdict.ok) {
      fail(client, host, port, 403, 'blocked', verdict.rule, verdict.message);
      return null;
    }
    return verdict.addresses;
  };

  /** Connect to the first judged address that answers (by IP: nothing is looked up again). */
  const connectChecked = async (addresses: readonly string[], port: number): Promise<{ socket: Socket; address: string } | { error: 'refused' | 'timeout' }> => {
    let last: 'refused' | 'timeout' = 'refused';
    for (const address of addresses.slice(0, ADDRESSES_TRIED_MAX)) {
      if (closed) return { error: 'refused' };
      const socket = connect(address, port);
      track(socket);
      const outcome = await new Promise<'ok' | 'refused' | 'timeout'>((resolve) => {
        const timer = setTimeout(() => resolve('timeout'), idleMs);
        timer.unref();
        socket.once('connect', () => {
          clearTimeout(timer);
          resolve('ok');
        });
        socket.once('error', (error) => {
          clearTimeout(timer);
          resolve(errorCode(error) === 'ETIMEDOUT' ? 'timeout' : 'refused');
        });
        socket.once('close', () => {
          clearTimeout(timer);
          resolve('refused');
        });
      });
      if (outcome === 'ok') return { socket, address };
      socket.destroy();
      last = outcome;
    }
    return { error: last };
  };

  const upstreamFailure = (client: Socket, host: string, port: number, error: 'refused' | 'timeout'): void => {
    const shown = isIP(host) === 6 ? `[${host}]` : host;
    if (error === 'timeout') fail(client, host, port, 504, 'timeout', null, `${shown} took too long to answer.`);
    else fail(client, host, port, 502, 'refused', null, `${shown} refused the connection.`);
  };

  const handle = async (client: Socket, head: string, rest: Buffer): Promise<void> => {
    const request = parseProxyRequest(head);
    if (request.kind === 'bad') {
      fail(client, '', 0, 400, 'bad-request', null, "That isn't a request the capture proxy takes.");
      return;
    }
    const { host, port } = request;
    if (limited) {
      fail(client, host, port, 503, 'limit', null, 'The page is too large to capture.');
      return;
    }
    if (options.allowHost !== undefined && !options.allowHost(host) && !isCertificateFetch(request)) {
      if (!client.destroyed) client.end(proxyAnswer(403, 'not-asked', NOT_ASKED_SENTENCE));
      return;
    }
    const addresses = await authorise(client, host, port);
    if (addresses === null) return;
    const opened = await connectChecked(addresses, port);
    if ('error' in opened) {
      upstreamFailure(client, host, port, opened.error);
      return;
    }
    const { socket: upstream, address } = opened;
    if (closed || client.destroyed) {
      upstream.destroy();
      return;
    }
    record({ kind: 'connected', host, port, address });
    upstream.on('close', () => client.destroy());
    client.on('close', () => upstream.destroy());

    if (request.kind === 'connect') {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (rest.length > 0) upstream.write(rest);
      upstream.on('data', (chunk: Buffer) => {
        if (countIn(chunk)) client.write(chunk);
      });
      upstream.on('end', () => client.end());
      client.pipe(upstream);
      return;
    }

    upstream.write(originRequestHead(request));
    if (rest.length > 0) upstream.write(rest);
    client.pipe(upstream);
    let responseHead: Buffer | null = Buffer.alloc(0);
    upstream.on('data', (chunk: Buffer) => {
      if (!countIn(chunk)) return;
      if (responseHead === null) {
        client.write(chunk);
        return;
      }
      responseHead = Buffer.concat([responseHead, chunk]);
      const end = responseHead.indexOf('\r\n\r\n');
      if (end < 0) {
        if (responseHead.length > RESPONSE_HEAD_MAX) {
          upstream.destroy();
          client.destroy();
        }
        return;
      }
      const headText = responseHead.subarray(0, end).toString('latin1');
      const body = responseHead.subarray(end + 4);
      responseHead = null;
      client.write(Buffer.from(closingResponseHead(headText), 'latin1'));
      if (body.length > 0) client.write(body);
    });
    upstream.on('end', () => client.end());
  };

  const server: Server = createServer((client) => {
    if (closed || open >= maxConnections) {
      client.destroy();
      return;
    }
    open += 1;
    client.on('close', () => {
      open -= 1;
    });
    track(client);
    let buffered = Buffer.alloc(0);
    const onData = (chunk: Buffer): void => {
      buffered = Buffer.concat([buffered, chunk]);
      const end = buffered.indexOf('\r\n\r\n');
      if (end < 0) {
        if (buffered.length > HEAD_MAX) {
          client.off('data', onData);
          fail(client, '', 0, 400, 'bad-request', null, "That isn't a request the capture proxy takes.");
        }
        return;
      }
      client.off('data', onData);
      client.pause();
      const head = buffered.subarray(0, end).toString('latin1');
      const rest = buffered.subarray(end + 4);
      void handle(client, head, rest)
        .catch(() => client.destroy())
        .finally(() => {
          if (!client.destroyed) client.resume();
        });
    };
    client.on('data', onData);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  // Safe: a server listening on a TCP port answers an AddressInfo, never a pipe name.
  proxyPort = typeof address === 'object' && address !== null ? address.port : null;
  if (proxyPort === null) {
    server.close();
    throw new Error('The capture proxy did not get a port.');
  }

  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    endAll();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  if (options.signal !== undefined) {
    if (options.signal.aborted) await close();
    else options.signal.addEventListener('abort', () => void close(), { once: true });
  }

  const port = proxyPort;
  return {
    port,
    events: () => events,
    bytesIn: () => bytesIn,
    overLimit: () => limited,
    close,
  };
};
