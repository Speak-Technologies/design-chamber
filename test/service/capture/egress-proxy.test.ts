// The capture egress proxy (documentation/specs/phase-3-technical.md AD-17 point 6, §17 row
// "egress-proxy"). Driven over raw sockets as Chrome drives it. "Public" upstreams are local test
// servers reached through the `connect` seam: the policy judges the public address the fake lookup
// answered, then the seam maps that address to the test server, so nothing leaves the machine.

import assert from 'node:assert/strict';
import { connect as netConnect, createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { describe, test, type TestContext } from 'node:test';

import { OWN_ADDRESS_SENTENCE } from '../../../src/service/capture/address-policy.ts';
import {
  closingResponseHead,
  NOT_ASKED_SENTENCE,
  originRequestHead,
  parseAuthority,
  parseProxyRequest,
  PROXY_MARK_HEADER,
  startEgressProxy,
  type Connect,
  type EgressProxyOptions,
  type Lookup,
} from '../../../src/service/capture/egress-proxy.ts';

/** A raw upstream that records each request head and answers `answer`. */
const upstream = async (t: TestContext, answer: string | Buffer = 'HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: keep-alive\r\n\r\nok'): Promise<{ port: number; heads: string[]; hits: () => number }> => {
  const heads: string[] = [];
  let hits = 0;
  const server: Server = createServer((socket) => {
    hits += 1;
    let buffered = '';
    socket.on('data', (chunk: Buffer) => {
      buffered += chunk.toString('latin1');
      const end = buffered.indexOf('\r\n\r\n');
      if (end >= 0 && heads.length < 100) {
        heads.push(buffered.slice(0, end));
        buffered = '';
        socket.end(answer);
      }
    });
    socket.on('error', () => undefined);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { port: (server.address() as AddressInfo).port, heads, hits: () => hits };
};

/** Send one raw request to the proxy and read everything it answers until it closes. */
const send = (port: number, request: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const socket: Socket = netConnect({ host: '127.0.0.1', port });
    let text = '';
    socket.on('data', (chunk: Buffer) => {
      text += chunk.toString('latin1');
    });
    socket.on('close', () => resolve(text));
    socket.on('error', reject);
    socket.setTimeout(5000, () => socket.destroy());
    socket.write(request);
  });

/** Open a CONNECT tunnel; answers the proxy's reply line and the socket (still open on success). */
const tunnel = (port: number, authority: string): Promise<{ reply: string; socket: Socket }> =>
  new Promise((resolve, reject) => {
    const socket = netConnect({ host: '127.0.0.1', port });
    let text = '';
    const onData = (chunk: Buffer): void => {
      text += chunk.toString('latin1');
      if (text.includes('\r\n\r\n')) {
        socket.off('data', onData);
        resolve({ reply: text, socket });
      }
    };
    socket.on('data', onData);
    socket.on('error', reject);
    socket.on('close', () => resolve({ reply: text, socket }));
    socket.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`);
  });

type Harness = { port: number; lookups: string[]; connects: { address: string; port: number }[]; proxy: Awaited<ReturnType<typeof startEgressProxy>> };

/** A proxy whose lookup answers from `dns` and whose public addresses are mapped to local ports. */
const proxyWith = async (t: TestContext, dns: (host: string, call: number) => string[], routes: Record<string, number>, extra: Partial<EgressProxyOptions> = {}): Promise<Harness> => {
  const lookups: string[] = [];
  const connects: { address: string; port: number }[] = [];
  const lookup: Lookup = async (host) => {
    lookups.push(host);
    const answers = dns(host, lookups.filter((one) => one === host).length);
    if (answers.length === 0) throw Object.assign(new Error('not found'), { code: 'ENOTFOUND' });
    return answers.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  };
  const connect: Connect = (address, port) => {
    connects.push({ address, port });
    const mapped = routes[address];
    // An address with no route would be a real connection: the tests never let one through.
    if (mapped === undefined) {
      if (address === '127.0.0.1' || address === '::1') return netConnect({ host: address, port });
      throw new Error(`test proxy tried to reach ${address}:${port}`);
    }
    return netConnect({ host: '127.0.0.1', port: mapped });
  };
  const proxy = await startEgressProxy({ allowLoopback: null, servicePort: null, lookup, connect, ...extra });
  t.after(() => proxy.close());
  return { port: proxy.port, lookups, connects, proxy };
};

describe('egress proxy', () => {
  test('DNS rebinding: one lookup per connection, and the connection goes to the address that lookup answered', async (t) => {
    const site = await upstream(t);
    // First answer public, every later one private: a second lookup before connecting would be caught here.
    const h = await proxyWith(t, (_host, call) => (call === 1 ? ['93.184.216.34'] : ['169.254.169.254']), { '93.184.216.34': site.port });
    const first = await send(h.port, 'GET http://rebind.test/a HTTP/1.1\r\nHost: rebind.test\r\n\r\n');
    assert.match(first, /^HTTP\/1\.1 200 OK/);
    assert.deepEqual(h.connects, [{ address: '93.184.216.34', port: 80 }]);
    assert.deepEqual(h.lookups, ['rebind.test']);
    const second = await send(h.port, 'GET http://rebind.test/b HTTP/1.1\r\nHost: rebind.test\r\n\r\n');
    assert.match(second, /^HTTP\/1\.1 403/);
    assert.match(second, /cloud metadata and link-local/);
    assert.ok(second.toLowerCase().includes(`${PROXY_MARK_HEADER}: blocked`));
    assert.equal(h.connects.length, 1, 'the refused connection never opened a socket');
    assert.equal(site.hits(), 1);
  });

  test('any private answer among public ones refuses the connection', async (t) => {
    const site = await upstream(t);
    const h = await proxyWith(t, () => ['93.184.216.34', '10.0.0.1'], { '93.184.216.34': site.port });
    const reply = await tunnel(h.port, 'mixed.test:443');
    assert.match(reply.reply, /^HTTP\/1\.1 403/);
    reply.socket.destroy();
    assert.equal(h.connects.length, 0);
    const event = h.proxy.events().at(-1);
    assert.ok(event?.kind === 'failed' && event.reason === 'blocked' && event.rule === 'private network');
  });

  test('CONNECT to a refused literal is 403 without any lookup, in every spelling', async (t) => {
    const h = await proxyWith(t, () => ['93.184.216.34'], {});
    for (const authority of ['169.254.169.254:80', '2852039166:443', '0xa9fea9fe:443', '[::ffff:169.254.169.254]:443', '[fe80::1]:443', '10.0.0.1:443', '2130706433:443', '[::1]:443', '0.0.0.0:443']) {
      const reply = await tunnel(h.port, authority);
      assert.match(reply.reply, /^HTTP\/1\.1 403/, authority);
      reply.socket.destroy();
    }
    assert.deepEqual(h.lookups, []);
    assert.equal(h.connects.length, 0);
  });

  test('a name resolving to the metadata address is refused', async (t) => {
    const h = await proxyWith(t, () => ['169.254.169.254'], {});
    const answer = await send(h.port, 'GET http://metadata.test/latest/meta-data/ HTTP/1.1\r\nHost: metadata.test\r\n\r\n');
    assert.match(answer, /^HTTP\/1\.1 403/);
    assert.match(answer, /metadata\.test is a private network address \(cloud metadata and link-local\)/);
    assert.equal(h.connects.length, 0);
  });

  test('a public CONNECT tunnels bytes both ways to the checked address', async (t) => {
    const site = await upstream(t, 'pong');
    const h = await proxyWith(t, () => ['93.184.216.34'], { '93.184.216.34': site.port });
    const { reply, socket } = await tunnel(h.port, 'public.test:443');
    assert.match(reply, /^HTTP\/1\.1 200 Connection Established/);
    const echoed = await new Promise<string>((resolve) => {
      let text = '';
      socket.on('data', (chunk: Buffer) => {
        text += chunk.toString();
      });
      socket.on('close', () => resolve(text));
      socket.write('ping\r\n\r\n');
    });
    assert.equal(echoed, 'pong');
    assert.deepEqual(h.connects, [{ address: '93.184.216.34', port: 443 }]);
  });

  test('plain http is rewritten to origin form with Connection: close, both ways', async (t) => {
    const site = await upstream(t);
    const h = await proxyWith(t, () => ['93.184.216.34'], { '93.184.216.34': site.port });
    const answer = await send(h.port, 'GET http://public.test/path?q=1 HTTP/1.1\r\nHost: evil.test\r\nProxy-Connection: keep-alive\r\nProxy-Authorization: Basic x\r\nAccept: text/html\r\n\r\n');
    assert.match(answer, /^HTTP\/1\.1 200 OK\r\n/);
    assert.match(answer, /\r\nConnection: close\r\n/);
    assert.doesNotMatch(answer, /keep-alive/i);
    const head = site.heads[0] ?? '';
    assert.match(head, /^GET \/path\?q=1 HTTP\/1\.1\r\n/);
    assert.match(head, /\r\nHost: public\.test\r\n/);
    assert.match(head, /\r\nConnection: close$/);
    assert.match(head, /\r\nAccept: text\/html\r\n/);
    assert.doesNotMatch(head, /proxy-/i);
    assert.doesNotMatch(head, /evil\.test/);
  });

  test('a public address on another port is refused', async (t) => {
    const h = await proxyWith(t, () => ['93.184.216.34'], {});
    assert.match(await send(h.port, 'GET http://public.test:8080/ HTTP/1.1\r\n\r\n'), /^HTTP\/1\.1 403/);
    const { reply, socket } = await tunnel(h.port, 'public.test:22');
    socket.destroy();
    assert.match(reply, /^HTTP\/1\.1 403/);
    assert.equal(h.connects.length, 0);
  });

  test('loopback only for the confirmed host and port; the service port never', async (t) => {
    const app = await upstream(t);
    const other = await upstream(t);
    const loop = (host: string): string[] => (host === 'localhost' ? ['127.0.0.1'] : ['93.184.216.34']);
    const h = await proxyWith(t, loop, {}, { allowLoopback: { host: 'localhost', port: app.port }, servicePort: other.port });
    assert.match(await send(h.port, `GET http://localhost:${app.port}/ HTTP/1.1\r\n\r\n`), /^HTTP\/1\.1 200/);
    assert.match(await send(h.port, `GET http://127.0.0.1:${app.port}/ HTTP/1.1\r\n\r\n`), /^HTTP\/1\.1 403/, 'another spelling of the host');
    assert.match(await send(h.port, `GET http://localhost:${other.port}/ HTTP/1.1\r\n\r\n`), /^HTTP\/1\.1 403/, 'another port');
    assert.match(await send(h.port, `GET http://localhost:${h.port}/ HTTP/1.1\r\n\r\n`), /^HTTP\/1\.1 403/, 'the proxy itself');
    assert.equal(app.hits(), 1);
    assert.equal(other.hits(), 0);

    const own = await proxyWith(t, loop, {}, { allowLoopback: { host: 'localhost', port: other.port }, servicePort: other.port });
    const answer = await send(own.port, `GET http://localhost:${other.port}/health HTTP/1.1\r\n\r\n`);
    assert.match(answer, /^HTTP\/1\.1 403/);
    assert.ok(answer.includes(OWN_ADDRESS_SENTENCE));
    assert.equal(other.hits(), 0);
  });

  test('a name that does not resolve is 502 with the not-found sentence', async (t) => {
    const h = await proxyWith(t, () => [], {});
    const answer = await send(h.port, 'GET http://nowhere.test/ HTTP/1.1\r\n\r\n');
    assert.match(answer, /^HTTP\/1\.1 502/);
    assert.match(answer, /Couldn't find nowhere\.test\./);
  });

  test('a refused upstream is 502 with the refused sentence', async (t) => {
    const closedServer = createServer();
    await new Promise<void>((resolve) => closedServer.listen(0, '127.0.0.1', resolve));
    const deadPort = (closedServer.address() as AddressInfo).port;
    await new Promise<void>((resolve) => closedServer.close(() => resolve()));
    const h = await proxyWith(t, () => ['93.184.216.34'], { '93.184.216.34': deadPort });
    const answer = await send(h.port, 'GET http://down.test/ HTTP/1.1\r\n\r\n');
    assert.match(answer, /^HTTP\/1\.1 502/);
    assert.match(answer, /down\.test refused the connection\./);
  });

  test('the bytes-in cap stops the transfer and reports once', async (t) => {
    const big = Buffer.concat([Buffer.from('HTTP/1.1 200 OK\r\nContent-Length: 4000\r\n\r\n'), Buffer.alloc(4000, 0x61)]);
    const site = await upstream(t, big);
    let limits = 0;
    const h = await proxyWith(t, () => ['93.184.216.34'], { '93.184.216.34': site.port }, { maxBytesIn: 1000, onLimit: () => (limits += 1) });
    const answer = await send(h.port, 'GET http://big.test/ HTTP/1.1\r\n\r\n');
    assert.ok(answer.length < 4000, `got ${answer.length} bytes`);
    assert.equal(h.proxy.overLimit(), true);
    assert.equal(limits, 1);
    assert.match(await send(h.port, 'GET http://big.test/ HTTP/1.1\r\n\r\n'), /^HTTP\/1\.1 503/);
  });

  test('requests that are not proxy requests are 400', async (t) => {
    const h = await proxyWith(t, () => ['93.184.216.34'], {});
    for (const request of ['GET / HTTP/1.1\r\nHost: x\r\n\r\n', 'GET https://public.test/ HTTP/1.1\r\n\r\n', 'GET ftp://public.test/ HTTP/1.1\r\n\r\n', 'GET http://user:pw@public.test/ HTTP/1.1\r\n\r\n', 'CONNECT public.test HTTP/1.1\r\n\r\n', 'CONNECT public.test:99999 HTTP/1.1\r\n\r\n', 'nonsense\r\n\r\n']) {
      assert.match(await send(h.port, request), /^HTTP\/1\.1 400/, JSON.stringify(request));
    }
    assert.equal(h.connects.length, 0);
  });

  test('close ends open tunnels and stops listening', async (t) => {
    const site = await upstream(t, '');
    const h = await proxyWith(t, () => ['93.184.216.34'], { '93.184.216.34': site.port });
    const { socket } = await tunnel(h.port, 'public.test:443');
    const ended = new Promise<void>((resolve) => socket.on('close', () => resolve()));
    await h.proxy.close();
    await ended;
    await assert.rejects(send(h.port, 'GET http://public.test/ HTTP/1.1\r\n\r\n'));
  });

  test('a host the page never asked for is refused before any lookup; asked hosts and certificate files pass (KI-47)', async (t) => {
    const site = await upstream(t);
    const asked = new Set(['shop.test', 'cdn.test']);
    const h = await proxyWith(t, () => ['93.184.216.34'], { '93.184.216.34': site.port }, { allowHost: (host) => asked.has(host) });
    for (const request of ['CONNECT www.google.com:443 HTTP/1.1\r\n\r\n', 'GET http://clients2.google.com/time/1/current HTTP/1.1\r\n\r\n', 'GET http://ca.test/cert.crt HTTP/1.1\r\n\r\n'.replace('GET', 'POST'), 'CONNECT 93.184.216.34:443 HTTP/1.1\r\n\r\n']) {
      const answer = await send(h.port, request);
      assert.match(answer, /^HTTP\/1\.1 403/, request);
      assert.ok(answer.toLowerCase().includes(`${PROXY_MARK_HEADER}: not-asked`), request);
      assert.ok(answer.includes(NOT_ASKED_SENTENCE), request);
    }
    assert.deepEqual(h.lookups, [], 'no name the page never asked for is looked up');
    assert.equal(h.connects.length, 0);
    // The browser's own traffic is not the page's: no event (it never reads as a left-out file).
    assert.deepEqual(h.proxy.events(), []);

    assert.match(await send(h.port, 'GET http://Shop.test./a HTTP/1.1\r\n\r\n'), /^HTTP\/1\.1 200/, 'an asked host, in another spelling');
    const { reply, socket } = await tunnel(h.port, 'cdn.test:443');
    socket.destroy();
    assert.match(reply, /^HTTP\/1\.1 200 Connection Established/);
    // Chrome fetches a missing intermediate certificate itself (AIA): a plain GET for a certificate file passes, still judged.
    for (const file of ['/r3.crt', '/ca.cer?x=1', '/i.der', '/chain.p7c', '/b.P7B']) assert.match(await send(h.port, `GET http://ca.test${file} HTTP/1.1\r\n\r\n`), /^HTTP\/1\.1 200/, file);
    assert.deepEqual([...new Set(h.lookups)].sort(), ['ca.test', 'cdn.test', 'shop.test']);
    const privateCa = await proxyWith(t, () => ['10.0.0.5'], {}, { allowHost: () => false });
    assert.match(await send(privateCa.port, 'GET http://ca.test/r3.crt HTTP/1.1\r\n\r\n'), /^HTTP\/1\.1 403[^]*private network/);
    assert.equal(privateCa.connects.length, 0);
  });

  test('an abort signal closes the proxy', async (t) => {
    const controller = new AbortController();
    const h = await proxyWith(t, () => ['93.184.216.34'], {}, { signal: controller.signal });
    controller.abort();
    await new Promise((resolve) => setTimeout(resolve, 20));
    await assert.rejects(send(h.port, 'GET http://public.test/ HTTP/1.1\r\n\r\n'));
  });
});

describe('proxy request parsing (pure)', () => {
  test('authorities: canonical hosts, IPv6 brackets, ports required', () => {
    assert.deepEqual(parseAuthority('Example.COM:443'), { host: 'example.com', port: 443 });
    assert.deepEqual(parseAuthority('[::1]:8080'), { host: '::1', port: 8080 });
    assert.deepEqual(parseAuthority('2130706433:443'), { host: '127.0.0.1', port: 443 });
    assert.deepEqual(parseAuthority('0x7f.1:80'), { host: '127.0.0.1', port: 80 });
    assert.equal(parseAuthority('example.com'), null);
    assert.equal(parseAuthority('example.com:0'), null);
    assert.equal(parseAuthority('example.com:+1'), null);
    assert.equal(parseAuthority('a b:80'), null);
    assert.equal(parseAuthority('user@example.com:80'), null);
    assert.equal(parseAuthority('[fe80::1%eth0]:80'), null);
  });

  test('absolute-form requests keep method, path and headers', () => {
    const parsed = parseProxyRequest('POST http://Example.com:8080/a?b=1 HTTP/1.1\r\nContent-Length: 3\r\nConnection: keep-alive');
    assert.equal(parsed.kind, 'http');
    if (parsed.kind !== 'http') return;
    assert.equal(parsed.host, 'example.com');
    assert.equal(parsed.port, 8080);
    const head = originRequestHead(parsed);
    assert.match(head, /^POST \/a\?b=1 HTTP\/1\.1\r\nHost: example\.com:8080\r\nContent-Length: 3\r\nConnection: close\r\n\r\n$/);
  });

  test('response heads lose their connection headers and gain Connection: close', () => {
    assert.equal(closingResponseHead('HTTP/1.1 200 OK\r\nConnection: keep-alive\r\nKeep-Alive: timeout=5\r\nContent-Length: 2'), 'HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n');
  });
});
