// A data page's web address, fetched safely (documentation/specs/phase-5-data-plan.md §5.1, T4). Nothing here reaches
// the internet: names are answered by a fake lookup, and a "public" address is a server on 127.0.0.1 behind the
// `connect` seam, which also reports the address it stands for as the socket's far end. A connection the test did not
// map is recorded and refused, so `net.dialled` is every address the code tried to reach.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer as createHttpServer, type IncomingHttpHeaders, type RequestListener } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { connect as netConnect, createServer as createNetServer, Socket, type AddressInfo, type Server } from 'node:net';
import { describe, test, type TestContext } from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { brotliCompressSync, deflateRawSync, deflateSync, gzipSync } from 'node:zlib';

import type { Connect, Lookup } from '../../../src/service/capture/egress-proxy.ts';
import { fetchSource, ownPortsFromEnv, type FetchSourceCode, type FetchSourceDeps, type FetchSourceInput, type FetchSourceResult } from '../../../src/service/data/fetch-source.ts';
import { DATA_REFRESH_BYTES_MAX } from '../../../src/shared/limits.ts';

const CSV = 'day,total\n2026-01-01,5\n';
const PUBLIC = '93.184.216.34';
const PUBLIC_2 = '93.184.216.35';

/** Made for this file, good for data.example only, and trusted by nothing. */
const TEST_KEY = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgy6Flj8Z6wCJmg8Jt
JLLEwGRWKrJHeokDn8+TmEBNdHmhRANCAAQ2JXkrOvJ4Md/XxtuH4oJeff7mTd21
rNQA52iy3+ghzTKfz6Dlvkn3EsovptM0fSkFWUVBEEfnAXYUXS6Fl17+
-----END PRIVATE KEY-----`;
const TEST_CERT = `-----BEGIN CERTIFICATE-----
MIIBfTCCASOgAwIBAgIUN5rcj2e4pHhU5RyFb5Vo+6oexGcwCgYIKoZIzj0EAwIw
FzEVMBMGA1UEAwwMZGF0YS5leGFtcGxlMCAXDTI2MTIyMjIxMzIwNFoYDzIxMjYx
MTI4MjEzMjA0WjAXMRUwEwYDVQQDDAxkYXRhLmV4YW1wbGUwWTATBgcqhkjOPQIB
BggqhkjOPQMBBwNCAAQ2JXkrOvJ4Md/XxtuH4oJeff7mTd21rNQA52iy3+ghzTKf
z6Dlvkn3EsovptM0fSkFWUVBEEfnAXYUXS6Fl17+o0swSTAdBgNVHQ4EFgQUBYED
9+X32qUAcPZsHa/U9vfnvbswDwYDVR0TAQH/BAUwAwEB/zAXBgNVHREEEDAOggxk
YXRhLmV4YW1wbGUwCgYIKoZIzj0EAwIDSAAwRQIgNf1crgHfAneGNXTNHjogmCW2
jLmtKh9D+wiIviGKHtUCIQCcOUAuQcRklApxPZTrqQf36KqP2Msq/8X2LHjfuyrF
og==
-----END CERTIFICATE-----`;

const listen = async (t: TestContext, server: Server, host = '127.0.0.1'): Promise<number> => {
  const open = new Set<Socket>();
  const keep = (socket: Socket): void => {
    open.add(socket);
    socket.on('error', () => undefined);
    socket.on('close', () => open.delete(socket));
  };
  server.on('connection', keep);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, resolve);
  });
  t.after(() => new Promise<void>((resolve) => {
    server.close(() => resolve());
    for (const socket of open) socket.destroy();
  }));
  return (server.address() as AddressInfo).port;
};

type Seen = { url: string; headers: IncomingHttpHeaders };
type Site = { port: number; seen: Seen[] };

const site = async (t: TestContext, answer: RequestListener = (_, response) => response.setHeader('Content-Type', 'text/csv').end(CSV)): Promise<Site> => {
  const seen: Seen[] = [];
  const port = await listen(t, createHttpServer((request, response) => {
    seen.push({ url: request.url ?? '', headers: request.headers });
    answer(request, response);
  }));
  return { port, seen };
};

/** A server that answers raw bytes to the first thing it hears. */
const rawSite = (t: TestContext, answer: (socket: Socket) => void): Promise<number> => listen(t, createNetServer((socket) => socket.once('data', () => answer(socket))));

const redirectTo = (location: string, status = 302): RequestListener => (_, response) => response.writeHead(status, { Location: location }).end();

type Net = { deps: FetchSourceDeps; dialled: string[]; lookups: string[] };

/** `names`: what each lookup of a name answers, in turn (the last one repeats). `routes`: `address:port` to a local port. */
const fakeNet = (names: Record<string, string[] | string[][]>, routes: Record<string, number>, extra: Partial<FetchSourceDeps> = {}): Net => {
  const dialled: string[] = [];
  const lookups: string[] = [];
  const lookup: Lookup = async (host) => {
    const turn = lookups.filter((name) => name === host).length;
    lookups.push(host);
    const known = names[host];
    if (known === undefined) throw Object.assign(new Error('no such name'), { code: 'ENOTFOUND' });
    const turns = known.every((item) => Array.isArray(item)) ? (known as string[][]) : [known as string[]];
    return (turns[Math.min(turn, turns.length - 1)] ?? []).map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  };
  const connect: Connect = (address, port) => {
    const key = `${address}:${port}`;
    dialled.push(key);
    const local = routes[key];
    // Port 1 on this computer: nothing listens, so an address the test did not map refuses the connection.
    const socket = netConnect({ host: '127.0.0.1', port: local ?? 1 });
    Object.defineProperty(socket, 'remoteAddress', { get: () => address });
    return socket;
  };
  return { deps: { lookup, connect, ownPorts: [], ...extra }, dialled, lookups };
};

const get = (url: string, deps: FetchSourceDeps, input: Partial<FetchSourceInput> = {}): Promise<FetchSourceResult> => fetchSource({ url, format: 'csv', loopback: null, ...input }, deps);

const refused = (result: FetchSourceResult, code: FetchSourceCode, message?: string | RegExp): string => {
  assert.equal(result.ok, false, 'the fetch should have been refused');
  if (result.ok) return '';
  assert.equal(result.code, code, result.message);
  if (typeof message === 'string') assert.equal(result.message, message);
  else if (message !== undefined) assert.match(result.message, message);
  assert.doesNotMatch(result.message, /captur/i);
  return result.message;
};
const text = (result: FetchSourceResult): string => {
  assert.ok(result.ok, result.ok ? '' : `${result.code}: ${result.message}`);
  return Buffer.from(result.bytes).toString('utf8');
};

describe('the address itself', () => {
  for (const url of [
    'http://169.254.169.254/latest/meta-data/',
    'http://2852039166/',
    'http://0xa9fea9fe/',
    'http://0251.0376.0251.0376/',
    'http://169.254.43518/',
    'http://10.0.0.1/',
    'http://0xa.1/',
    'http://172.16.0.1/',
    'http://192.168.1.1/',
    'http://100.64.0.1/',
    'http://0.0.0.0/',
    'http://0/',
    'http://255.255.255.255/',
    'http://224.0.0.1/',
    'http://[::]/',
    'http://[::ffff:10.0.0.1]/',
    'http://[::ffff:a9fe:a9fe]/',
    'http://[0:0:0:0:0:ffff:c0a8:0101]/',
    'http://[::a00:1]/',
    'http://[64:ff9b::a9fe:a9fe]/',
    'http://[64:ff9b::7f00:1]/',
    'http://[2002:7f00:1::]/',
    'http://[2002:a00:1::1]/',
    'http://[fe80::1]/',
    'http://[fc00::1]/',
    'http://[fd00:ec2::254]/',
    'http://[ff02::1]/',
    'http://169.254.169.254./',
    'http://１６９.254.169.254/',
    'http:\\\\10.0.0.1\\',
    'http://printer.local/',
    'http://metadata.google.internal/',
    'http://db.corp/',
  ]) {
    test(`${url} is refused with no lookup and no connection`, async () => {
      const net = fakeNet({}, {});
      refused(await get(url, net.deps), 'blocked', /private network address/);
      assert.deepEqual(net.dialled, []);
      assert.deepEqual(net.lookups, []);
    });
  }

  for (const url of ['http://127.0.0.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://017700000001/', 'http://127.1/', 'http://127.8.9.10/', 'http://[::1]/', 'http://[0:0:0:0:0:0:0:1]/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:7f00:1]/']) {
    test(`${url} is this computer: not reached until confirmed`, async () => {
      const net = fakeNet({}, {});
      refused(await get(url, net.deps), 'confirm-local', /on this computer/);
      assert.deepEqual(net.dialled, []);
    });
  }

  test('a public IP address is fetched without a lookup, and never on an odd port', async (t) => {
    const { port } = await site(t);
    const net = fakeNet({}, { [`${PUBLIC}:80`]: port, [`${PUBLIC}:8080`]: port });
    assert.equal(text(await get(`http://${PUBLIC}/a.csv`, net.deps)), CSV);
    assert.deepEqual(net.lookups, []);
    refused(await get(`http://${PUBLIC}:8080/a.csv`, net.deps), 'blocked', /usual web ports/);
    assert.deepEqual(net.dialled, [`${PUBLIC}:80`]);
  });

  for (const url of ['http://data.example:22/', 'http://data.example:6379/', 'https://data.example:8443/', 'http://data.example:0/']) {
    test(`${url} is an odd port`, async () => {
      const net = fakeNet({ 'data.example': [PUBLIC] }, {});
      refused(await get(url, net.deps), 'blocked', /usual web ports/);
      assert.deepEqual(net.dialled, []);
    });
  }

  for (const [url, sentence] of [
    ['ftp://data.example/a.csv', /http or https/],
    ['file:///etc/passwd', /http or https/],
    ['javascript:alert(1)', /http or https/],
    ['data:text/csv,a', /http or https/],
    ['gopher://data.example/', /http or https/],
    ['http://ann:secret@data.example/', /user name or password/],
    ['http://ann@data.example/', /user name or password/],
    ['http://:secret@data.example/', /user name or password/],
    ['http://data.example:99999/', /isn't a web address/],
    ['http://', /isn't a web address/],
    ['', /Type the web address/],
    [`http://data.example/${'a'.repeat(2_000)}`, /too long/],
  ] as const) {
    test(`${url.slice(0, 40) || 'an empty address'} is refused as written`, async () => {
      const net = fakeNet({ 'data.example': [PUBLIC] }, {});
      const message = refused(await get(url, net.deps), 'bad-address', sentence);
      assert.doesNotMatch(message, /secret|ann/);
      assert.deepEqual(net.lookups, []);
      assert.deepEqual(net.dialled, []);
    });
  }
});

describe('what a name resolves to', () => {
  for (const address of ['10.0.0.1', '169.254.169.254', '::ffff:10.0.0.1', '::ffff:a9fe:a9fe', 'fd00:ec2::254', 'fe80::1%eth0', '64:ff9b::a00:1', '0.0.0.0', 'nonsense']) {
    test(`a name answering ${address} is refused`, async () => {
      const net = fakeNet({ 'data.example': [address] }, {});
      refused(await get('http://data.example/', net.deps), 'blocked');
      assert.deepEqual(net.dialled, []);
    });
  }

  test('one private answer among public ones refuses the lot, wherever it is', async () => {
    for (const answers of [[PUBLIC, '10.0.0.1'], ['10.0.0.1', PUBLIC], [PUBLIC, PUBLIC_2, '127.0.0.1']]) {
      const net = fakeNet({ 'data.example': answers }, {});
      refused(await get('http://data.example/', net.deps), 'blocked');
      assert.deepEqual(net.dialled, []);
    }
  });

  test('a private answer past the addresses that would be tried still refuses the lot', async () => {
    const many = Array.from({ length: 40 }, (_, n) => `93.184.216.${n + 1}`);
    const net = fakeNet({ 'data.example': [...many, '10.0.0.1'] }, {});
    refused(await get('http://data.example/', net.deps), 'blocked');
    assert.deepEqual(net.dialled, []);
  });

  test('DNS rebinding: one lookup, and the connection goes to the address it judged', async (t) => {
    const { port } = await site(t);
    const net = fakeNet({ 'data.example': [[PUBLIC], ['127.0.0.1']] }, { [`${PUBLIC}:80`]: port });
    assert.equal(text(await get('http://data.example/a.csv', net.deps)), CSV);
    assert.deepEqual(net.lookups, ['data.example']);
    assert.deepEqual(net.dialled, [`${PUBLIC}:80`]);
  });

  test('DNS rebinding between two hops: the second answer is judged again', async (t) => {
    const { port, seen } = await site(t, redirectTo('http://data.example/again'));
    const net = fakeNet({ 'data.example': [[PUBLIC], ['169.254.169.254']] }, { [`${PUBLIC}:80`]: port });
    refused(await get('http://data.example/a.csv', net.deps), 'blocked');
    assert.deepEqual(net.dialled, [`${PUBLIC}:80`]);
    assert.equal(seen.length, 1);
  });

  test('a socket whose far end is not the judged address is closed before anything is sent', async (t) => {
    const heard: Buffer[] = [];
    const port = await listen(t, createNetServer((socket) => socket.on('data', (chunk) => heard.push(chunk))));
    const net = fakeNet({ 'data.example': [PUBLIC] }, {});
    refused(await get('http://data.example/', { ...net.deps, connect: () => netConnect({ host: '127.0.0.1', port }) }), 'blocked', /went somewhere else/);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(heard, []);
  });

  test('two spellings of the judged address are the same far end', async (t) => {
    const { port } = await site(t);
    const connect: Connect = () => Object.defineProperty(netConnect({ host: '127.0.0.1', port }), 'remoteAddress', { get: () => `::ffff:${PUBLIC}` });
    assert.equal(text(await get('http://data.example/', { ...fakeNet({ 'data.example': [PUBLIC] }, {}).deps, connect })), CSV);
  });

  test('the next judged address is tried when the first refuses', async (t) => {
    const { port } = await site(t);
    const net = fakeNet({ 'data.example': ['2606:2800:220:1::1', PUBLIC, PUBLIC_2] }, { [`${PUBLIC}:80`]: port });
    assert.equal(text(await get('http://data.example/', net.deps)), CSV);
    assert.deepEqual(net.dialled, ['2606:2800:220:1::1:80', `${PUBLIC}:80`]);
  });

  test("the next judged address is tried when the first never answers", async (t) => {
    const { port } = await site(t);
    const net = fakeNet({ 'data.example': [PUBLIC_2, PUBLIC] }, { [`${PUBLIC}:80`]: port }, { connectMs: 400 });
    const { connect } = net.deps;
    assert.ok(connect);
    // A socket that was never told to connect stays silent, like an address that drops everything.
    const silent: Connect = (address, at) => {
      const socket = connect(address, at);
      if (address === PUBLIC_2) socket.removeAllListeners('connect').emit = () => true;
      return socket;
    };
    assert.equal(text(await get('http://data.example/', { ...net.deps, connect: silent })), CSV);
  });

  test('a name nobody knows, a lookup that fails, a name with no address, and a closed port', async () => {
    const net = fakeNet({ 'none.example': [], 'closed.example': [PUBLIC] }, {});
    refused(await get('http://gone.example/?q=private', net.deps), 'not-found', "Couldn't find gone.example.");
    refused(await get('http://none.example/', net.deps), 'not-found', "Couldn't find none.example.");
    refused(await get('http://closed.example/', net.deps), 'unreachable', 'closed.example refused the connection.');
    const lookup: Lookup = async () => {
      throw Object.assign(new Error('getaddrinfo EAI_FAIL'), { code: 'EAI_FAIL' });
    };
    refused(await get('http://data.example/', { ...net.deps, lookup }), 'unreachable', "Couldn't reach data.example.");
  });

  test('no network has its own code, from the lookup or from every connection', async () => {
    const failing = (codes: Record<string, string>): Connect => (address) => {
      const socket = new Socket();
      setImmediate(() => socket.destroy(Object.assign(new Error('failed'), { code: codes[address] })));
      return socket;
    };
    for (const code of ['EAI_AGAIN', 'ENETUNREACH', 'ENETDOWN']) {
      const lookup: Lookup = async () => {
        throw Object.assign(new Error(code), { code });
      };
      refused(await get('http://data.example/', { ownPorts: [], lookup }), 'offline', "Couldn't reach data.example.");
    }
    const { deps } = fakeNet({ 'data.example': [PUBLIC, PUBLIC_2] }, {});
    const ask = async (first: string, second: string): Promise<FetchSourceResult> => get('http://data.example/', { ...deps, connect: failing({ [PUBLIC]: first, [PUBLIC_2]: second }) });
    refused(await ask('ENETUNREACH', 'ENETDOWN'), 'offline', "Couldn't reach data.example.");
    // One address without a route (no IPv6 here, say) is not being offline when another one answered something.
    refused(await ask('ECONNREFUSED', 'ENETUNREACH'), 'unreachable', 'data.example refused the connection.');
    refused(await ask('ENETUNREACH', 'ECONNREFUSED'), 'unreachable', 'data.example refused the connection.');
    refused(await ask('ETIMEDOUT', 'ENETUNREACH'), 'timeout');
    refused(await ask('', 'ENETUNREACH'), 'unreachable', "Couldn't reach data.example.");
  });
});

describe('redirects', () => {
  for (const [location, code] of [
    ['http://169.254.169.254/latest/', 'blocked'],
    ['http://2852039166/', 'blocked'],
    ['http://[::ffff:10.0.0.1]/', 'blocked'],
    ['http://127.0.0.1:3000/', 'blocked'],
    ['http://localhost/', 'blocked'],
    ['http://inside.example/', 'blocked'],
    ['http://data.example:8080/', 'blocked'],
    ['//10.0.0.1/', 'blocked'],
    ['file:///etc/passwd', 'redirect'],
    ['ftp://data.example/', 'redirect'],
    ['http://ann:secret@data.example/', 'redirect'],
    ['http://data.example:99999/', 'redirect'],
  ] as const) {
    test(`a redirect to ${location} is not followed`, async (t) => {
      const { port, seen } = await site(t, redirectTo(location));
      const net = fakeNet({ 'data.example': [PUBLIC], 'inside.example': ['192.168.0.9'], localhost: ['127.0.0.1'] }, { [`${PUBLIC}:80`]: port });
      const message = refused(await get('http://data.example/a.csv', net.deps), code, /data\.example sent Design Chamber on to|which it won't fetch/);
      assert.doesNotMatch(message, /secret|passwd|latest/);
      assert.deepEqual(net.dialled, [`${PUBLIC}:80`]);
      assert.equal(seen.length, 1);
    });
  }

  test('a public address never leads to this computer, also when that address is confirmed', async (t) => {
    const inside = await site(t);
    const outside = await site(t, redirectTo(`http://localhost:${inside.port}/a.csv`));
    const net = fakeNet({ 'data.example': [PUBLIC], localhost: ['127.0.0.1'] }, { [`${PUBLIC}:80`]: outside.port, [`127.0.0.1:${inside.port}`]: inside.port });
    refused(await get('http://data.example/', net.deps, { loopback: { host: 'localhost', port: inside.port } }), 'blocked');
    assert.equal(inside.seen.length, 0);
  });

  test('a relative redirect is followed, and the values in it are sent as they are', async (t) => {
    const { port, seen } = await site(t, (request, response) => {
      if (request.url === '/a?x=1') redirectTo(Buffer.from('b/café.csv?sig=a%2Bb').toString('latin1'), 307)(request, response);
      else response.end(CSV);
    });
    const net = fakeNet({ 'data.example': [PUBLIC] }, { [`${PUBLIC}:80`]: port });
    assert.equal(text(await get('http://data.example/a?x=1', net.deps)), CSV);
    assert.deepEqual(seen.map(({ url }) => url), ['/a?x=1', '/b/caf%C3%A9.csv?sig=a%2Bb']);
    assert.deepEqual(net.lookups, ['data.example', 'data.example']);
  });

  test('five redirects are followed and the answering host is named; a sixth is not', async (t) => {
    const hops = (last: number): Promise<Site> => site(t, (request, response) => {
      const at = Number((request.url ?? '').slice(1));
      if (at < last) redirectTo(`http://cdn.example/${at + 1}`)(request, response);
      else response.end(CSV);
    });
    const names = { 'data.example': [PUBLIC], 'cdn.example': [PUBLIC] };
    const five = await hops(5);
    const result = await get('http://data.example/0', fakeNet(names, { [`${PUBLIC}:80`]: five.port }).deps);
    assert.equal(text(result), CSV);
    assert.equal(result.ok && result.finalHost, 'cdn.example');
    const six = await hops(6);
    refused(await get('http://data.example/0', fakeNet(names, { [`${PUBLIC}:80`]: six.port }).deps), 'redirect', /kept sending/);
    assert.equal(six.seen.length, 6);
  });

  test('https never leads to http', async (t) => {
    const plain = await site(t);
    const port = await listen(t, createHttpsServer({ key: TEST_KEY, cert: TEST_CERT }, redirectTo('http://data.example/a.csv')));
    const net = fakeNet({ 'data.example': [PUBLIC] }, { [`${PUBLIC}:443`]: port, [`${PUBLIC}:80`]: plain.port }, { ca: TEST_CERT });
    refused(await get('https://data.example/', net.deps), 'redirect', /isn't secure/);
    assert.equal(plain.seen.length, 0);
  });
});

describe('this computer', () => {
  test('the confirmed host and port is fetched, by the real connect, on any port', async (t) => {
    const { port } = await site(t);
    const lookup: Lookup = async () => [{ address: '127.0.0.1', family: 4 }];
    assert.equal(text(await get(`http://127.0.0.1:${port}/`, { ownPorts: [] }, { loopback: { host: '127.0.0.1', port } })), CSV);
    assert.equal(text(await get(`http://localhost:${port}/`, { ownPorts: [], lookup }, { loopback: { host: 'localhost', port } })), CSV);
  });

  test('the real lookup answers every address of a name, and one that listens is found', async (t) => {
    const { port } = await site(t);
    assert.equal(text(await get(`http://localhost:${port}/`, { ownPorts: [] }, { loopback: { host: 'localhost', port } })), CSV);
  });

  test('another port or another name for it is not the one confirmed', async (t) => {
    const { port, seen } = await site(t);
    const lookup: Lookup = async () => [{ address: '127.0.0.1', family: 4 }];
    const deps = { ownPorts: [], lookup };
    refused(await get(`http://127.0.0.1:${port}/`, deps, { loopback: { host: '127.0.0.1', port: port - 1 } }), 'confirm-local');
    refused(await get(`http://127.0.0.1:${port}/`, deps, { loopback: { host: 'localhost', port } }), 'confirm-local');
    refused(await get(`http://dev.example:${port}/`, deps, { loopback: { host: 'localhost', port } }), 'confirm-local');
    assert.equal(seen.length, 0);
  });

  test("OpenChamber's own ports are refused, confirmed or not, in any spelling", async (t) => {
    const { port, seen } = await site(t);
    for (const host of ['127.0.0.1', '2130706433', '127.9.9.9', '[::1]', '[::ffff:127.0.0.1]']) {
      for (const loopback of [null, { host: new URL(`http://${host}/`).hostname, port }]) {
        refused(await get(`http://${host}:${port}/`, { ownPorts: [1234, port] }, { loopback }), 'own-address');
      }
    }
    assert.equal(seen.length, 0);
  });

  test('a confirmed address only leads back to itself on this computer', async (t) => {
    const other = await site(t);
    const first = await site(t, redirectTo(`http://127.0.0.1:${other.port}/`));
    refused(await get(`http://127.0.0.1:${first.port}/`, { ownPorts: [] }, { loopback: { host: '127.0.0.1', port: first.port } }), 'blocked');
    assert.equal(other.seen.length, 0);
    const own: Site = await site(t, (request, response) => (request.url === '/' ? redirectTo('/a.csv')(request, response) : void response.end(CSV)));
    assert.equal(text(await get(`http://127.0.0.1:${own.port}/`, { ownPorts: [] }, { loopback: { host: '127.0.0.1', port: own.port } })), CSV);
  });

  test('a confirm does not open any other private address', async () => {
    const net = fakeNet({ 'data.example': ['10.0.0.1'] }, {});
    refused(await get('http://10.0.0.1:3000/', net.deps, { loopback: { host: '10.0.0.1', port: 3000 } }), 'blocked');
    refused(await get('http://data.example/', net.deps, { loopback: { host: 'data.example', port: 80 } }), 'blocked');
    assert.deepEqual(net.dialled, []);
  });

  test('ownPortsFromEnv: the service port and the callback port', () => {
    assert.deepEqual(ownPortsFromEnv({ OPENCHAMBER_SERVICE_PORT: '4100', OPENCHAMBER_HOST_CALLBACK_URL: 'http://127.0.0.1:4200/x' }), [4100, 4200]);
    assert.deepEqual(ownPortsFromEnv({ OPENCHAMBER_HOST_CALLBACK_URL: 'http://127.0.0.1/' }), [80]);
    assert.deepEqual(ownPortsFromEnv({ OPENCHAMBER_SERVICE_PORT: 'x', OPENCHAMBER_HOST_CALLBACK_URL: 'nope' }), []);
  });
});

describe('what is sent', () => {
  test('five plain headers and nothing about the user', async (t) => {
    const { port, seen } = await site(t);
    const net = fakeNet({ 'data.example': [PUBLIC] }, { [`${PUBLIC}:80`]: port });
    await get('http://data.example/a.csv?team=a%20b#part', net.deps);
    assert.equal(seen[0]?.url, '/a.csv?team=a%20b');
    assert.deepEqual(seen[0]?.headers, {
      host: 'data.example',
      'user-agent': 'DesignChamber',
      accept: 'text/csv, text/tab-separated-values;q=0.9, text/plain;q=0.8, */*;q=0.1',
      'accept-encoding': 'gzip, deflate, br',
      connection: 'close',
    });
  });

  test('a cookie and an address from one hop are not sent to the next', async (t) => {
    const { port, seen } = await site(t, (request, response) => {
      if (request.url === '/') response.writeHead(302, { Location: '/b', 'Set-Cookie': 'id=1' }).end();
      else response.end(CSV);
    });
    await get('http://data.example/', fakeNet({ 'data.example': [PUBLIC] }, { [`${PUBLIC}:80`]: port }).deps);
    assert.deepEqual(Object.keys(seen[1]?.headers ?? {}).sort(), ['accept', 'accept-encoding', 'connection', 'host', 'user-agent']);
  });

  test('a JSON source asks for JSON first', async (t) => {
    const { port, seen } = await site(t, (_, response) => response.end('[]'));
    await get('http://data.example/', fakeNet({ 'data.example': [PUBLIC] }, { [`${PUBLIC}:80`]: port }).deps, { format: 'json' });
    assert.match(seen[0]?.headers.accept ?? '', /^application\/json,/);
  });

  test('a proxy named in the environment is not used', async (t) => {
    const target = await site(t);
    const proxy = await site(t, (_, response) => response.end('from the proxy'));
    const script = `
      import { connect } from 'node:net';
      import { fetchSource } from ${JSON.stringify(new URL('../../../src/service/data/fetch-source.ts', import.meta.url).href)};
      const result = await fetchSource({ url: 'http://data.example/', format: 'csv', loopback: null }, {
        ownPorts: [],
        lookup: async () => [{ address: '${PUBLIC}', family: 4 }],
        connect: () => Object.defineProperty(connect(${target.port}, '127.0.0.1'), 'remoteAddress', { get: () => '${PUBLIC}' }),
      });
      process.stdout.write(result.ok ? Buffer.from(result.bytes).toString() : result.code);`;
    const address = `http://127.0.0.1:${proxy.port}`;
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...process.env, NODE_USE_ENV_PROXY: '1', HTTP_PROXY: address, http_proxy: address, HTTPS_PROXY: address, NO_PROXY: '', no_proxy: '' },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
    await new Promise((resolve) => child.on('close', resolve));
    assert.equal(out, CSV);
    assert.equal(proxy.seen.length, 0);
  });
});

describe('https', () => {
  const secureSite = (t: TestContext): Promise<number> => listen(t, createHttpsServer({ key: TEST_KEY, cert: TEST_CERT }, (_, response) => response.end(CSV)));

  test('the certificate is checked against the name, not the address', async (t) => {
    const port = await secureSite(t);
    const names = { 'data.example': [PUBLIC], 'other.example': [PUBLIC] };
    const net = fakeNet(names, { [`${PUBLIC}:443`]: port }, { ca: TEST_CERT });
    assert.equal(text(await get('https://data.example/', net.deps)), CSV);
    refused(await get('https://other.example/', net.deps), 'insecure', "Couldn't make a secure connection to other.example.");
    refused(await get(`https://${PUBLIC}/`, net.deps), 'insecure');
  });

  test('a certificate nobody vouches for is refused, also when the environment says not to check', async (t) => {
    const port = await secureSite(t);
    const before = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
    t.after(() => {
      if (before === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
      else process.env.NODE_TLS_REJECT_UNAUTHORIZED = before;
    });
    refused(await get('https://data.example/', fakeNet({ 'data.example': [PUBLIC] }, { [`${PUBLIC}:443`]: port }).deps), 'insecure');
  });

  test('a server that does not speak TLS', async (t) => {
    const { port } = await site(t);
    refused(await get('https://data.example/', fakeNet({ 'data.example': [PUBLIC] }, { [`${PUBLIC}:443`]: port }).deps), 'insecure');
  });
});

describe('size and time', () => {
  const from = (port: number, extra: Partial<FetchSourceDeps> = {}): FetchSourceDeps => fakeNet({ 'data.example': [PUBLIC] }, { [`${PUBLIC}:80`]: port }, extra).deps;

  test('an endless answer stops at the cap', async (t) => {
    let sent = 0;
    const port = await rawSite(t, (socket) => {
      socket.write('HTTP/1.1 200 OK\r\nContent-Type: text/csv\r\n\r\n');
      const block = Buffer.alloc(64 * 1024, 'a');
      const more = (): void => {
        while (!socket.destroyed) {
          sent += block.length;
          if (!socket.write(block)) return void socket.once('drain', more);
        }
      };
      more();
    });
    refused(await get('http://data.example/', from(port)), 'too-large');
    assert.ok(sent < DATA_REFRESH_BYTES_MAX + 16 * 1024 * 1024, `${sent} bytes were taken`);
  });

  test('an answer in one-byte pieces costs memory for its bytes, not for its pieces', async (t) => {
    const pieces = 2_000_000;
    const block = Buffer.from('1\r\na\r\n'.repeat(10_000));
    const port = await rawSite(t, (socket) => {
      socket.write('HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n');
      let left = pieces / 10_000;
      const more = (): void => {
        while (left > 0 && !socket.destroyed) {
          left -= 1;
          if (!socket.write(block)) return void socket.once('drain', more);
        }
        socket.end('0\r\n\r\n');
      };
      more();
    });
    // What is still held, not what V8 hasn't collected yet.
    setFlagsFromString('--expose-gc');
    const collect = runInNewContext('gc') as () => void;
    const held = (): number => {
      collect();
      return process.memoryUsage().heapUsed;
    };
    const before = held();
    let peak = 0;
    let samples = 0;
    const timer = setInterval(() => {
      samples += 1;
      peak = Math.max(peak, held() - before);
    }, 50);
    t.after(() => clearInterval(timer));
    const result = await get('http://data.example/', from(port));
    assert.equal(result.ok && result.bytes.length, pieces);
    assert.ok(samples > 3, `${samples} samples`);
    assert.ok(peak < 30 * 1024 * 1024, `${Math.round(peak / 1024 / 1024)} MB of heap for a 2 MB answer`);
  });

  test('an answer that says it is over the cap is not read', async (t) => {
    const port = await rawSite(t, (socket) => socket.write(`HTTP/1.1 200 OK\r\nContent-Length: ${DATA_REFRESH_BYTES_MAX + 1}\r\n\r\na`));
    refused(await get('http://data.example/', from(port)), 'too-large');
  });

  test('exactly the cap is fine, packed or not', async (t) => {
    const full = Buffer.alloc(DATA_REFRESH_BYTES_MAX, 'a');
    for (const encoding of ['identity', 'gzip']) {
      const { port } = await site(t, (_, response) => response.setHeader('Content-Encoding', encoding).end(encoding === 'gzip' ? gzipSync(full) : full));
      const result = await get('http://data.example/', from(port));
      assert.equal(result.ok && result.bytes.length, DATA_REFRESH_BYTES_MAX);
    }
  });

  for (const [encoding, pack, note] of [['gzip', gzipSync, ''], ['br', brotliCompressSync, ''], ['deflate', deflateSync, ''], ['deflate', deflateRawSync, ', no zlib header']] as const) {
    test(`${encoding}${note} is unpacked, and a bomb in it stops at the cap`, async (t) => {
      const small = await site(t, (_, response) => response.setHeader('Content-Encoding', encoding).end(pack(Buffer.from(CSV))));
      assert.equal(text(await get('http://data.example/', from(small.port))), CSV);
      const bomb = pack(Buffer.alloc(100 * 1024 * 1024, 'a'));
      assert.ok(bomb.length < 1024 * 1024);
      const big = await site(t, (_, response) => response.setHeader('Content-Encoding', encoding).end(bomb));
      const before = process.memoryUsage().arrayBuffers;
      refused(await get('http://data.example/', from(big.port)), 'too-large');
      assert.ok(process.memoryUsage().arrayBuffers - before < 60 * 1024 * 1024);
    });
  }

  test('an unknown, doubled or broken encoding is unreadable', async (t) => {
    for (const [encoding, body] of [['zstd', CSV], ['gzip, gzip', gzipSync(gzipSync(CSV))], ['gzip', CSV], ['gzip', gzipSync(CSV).subarray(0, 20)]] as const) {
      const { port } = await site(t, (_, response) => response.setHeader('Content-Encoding', encoding).end(body));
      refused(await get('http://data.example/', from(port)), 'unreadable');
    }
  });

  test('a connection that never opens ends at the connect limit', async () => {
    const lookup: Lookup = () => new Promise(() => undefined);
    const started = Date.now();
    refused(await get('http://data.example/', { ownPorts: [], lookup, connectMs: 80, totalMs: 5_000 }), 'timeout', 'data.example took too long to answer.');
    assert.ok(Date.now() - started < 2_000);
  });

  test('a TLS handshake that never finishes ends at the connect limit', async (t) => {
    const port = await rawSite(t, () => undefined);
    const net = fakeNet({ 'data.example': [PUBLIC] }, { [`${PUBLIC}:443`]: port }, { connectMs: 80, totalMs: 5_000 });
    refused(await get('https://data.example/', net.deps), 'timeout');
  });

  test('no answer, a drip of headers, a drip of body, and slow redirects all end at the total limit', async (t) => {
    const drip = (first: string, piece: string) => (socket: Socket): void => {
      socket.write(first);
      const timer = setInterval(() => socket.write(piece), 20);
      socket.on('close', () => clearInterval(timer));
    };
    const silent = await rawSite(t, () => undefined);
    const headers = await rawSite(t, drip('HTTP/1.1 200 OK\r\n', 'X-A: a\r\n'));
    const hints = await rawSite(t, drip('', 'HTTP/1.1 103 Early Hints\r\n\r\n'));
    const body = await rawSite(t, drip('HTTP/1.1 200 OK\r\n\r\n', 'a,b\n'));
    const loop = (await site(t, (_, response) => void setTimeout(() => response.writeHead(302, { Location: '/' }).end(), 120))).port;
    for (const port of [silent, headers, hints, body, loop]) {
      const started = Date.now();
      refused(await get('http://data.example/', from(port, { totalMs: 300 })), 'timeout', 'data.example took too long to answer.');
      assert.ok(Date.now() - started < 2_000);
    }
  });

  test('Stop drops the connection, and a fetch stopped before it starts looks nothing up', async (t) => {
    let closed: () => void = () => undefined;
    const dropped = new Promise<void>((resolve) => (closed = resolve));
    const stop = new AbortController();
    const port = await rawSite(t, (socket) => {
      socket.on('close', closed);
      socket.write('HTTP/1.1 200 OK\r\n\r\na,b\n');
      stop.abort();
    });
    refused(await get('http://data.example/', from(port), { signal: stop.signal }), 'cancelled', 'Stopped.');
    await dropped;
    const net = fakeNet({ 'data.example': [PUBLIC] }, {});
    refused(await get('http://data.example/', net.deps, { signal: stop.signal }), 'cancelled');
    assert.deepEqual(net.lookups, []);
  });
});

describe('what comes back', () => {
  const ask = async (t: TestContext, answer: RequestListener, url = 'http://data.example/a.csv?key=private'): Promise<FetchSourceResult> => {
    const { port } = await site(t, answer);
    const result = await get(url, fakeNet({ 'data.example': [PUBLIC] }, { [`${PUBLIC}:80`]: port }).deps);
    if (!result.ok) assert.doesNotMatch(result.message, /private|a\.csv/);
    return result;
  };
  const page = (body: string, type = 'text/html; charset=utf-8'): RequestListener => (_, response) => response.setHeader('Content-Type', type).end(body);

  test('the bytes come back as they were sent', async (t) => {
    const bytes = Buffer.from([0xff, 0xfe, 0x61, 0x00, 0x2c, 0x00]);
    const result = await ask(t, (_, response) => response.end(bytes));
    assert.deepEqual(result.ok && Buffer.from(result.bytes), bytes);
  });

  test('a web page, by its type or by its first words', async (t) => {
    const sentence = 'That address answered a web page, not CSV or JSON.';
    refused(await ask(t, page('<p>Hello</p>')), 'web-page', sentence);
    refused(await ask(t, page('\ufeff\n <!DOCTYPE html><p>Hello</p>', 'text/csv')), 'web-page', sentence);
    refused(await ask(t, page('<HTML lang="en">', 'application/json')), 'web-page', sentence);
    refused(await ask(t, (_, response) => response.end(Buffer.from('\ufeff<!doctype html>', 'utf16le'))), 'web-page', sentence);
  });

  test('a sign-in page, by its form, by where the redirect went, or by the status', async (t) => {
    const sentence = 'data.example asked for a sign-in. Design Chamber can only use addresses that open without one.';
    refused(await ask(t, page('<form><input name="p" type="password"></form>')), 'sign-in', sentence);
    refused(await ask(t, (request, response) => (request.url === '/login?next=a' ? page('<div id="app"></div>') : redirectTo('/login?next=a'))(request, response)), 'sign-in', sentence);
    refused(await ask(t, (_, response) => response.writeHead(401).end()), 'sign-in', sentence);
  });

  test('data that mentions a password field is still data', async (t) => {
    assert.match(text(await ask(t, (_, response) => response.end('html\n"<input type=password>"\n'))), /password/);
  });

  for (const status of [206, 300, 304, 400, 403, 404, 429, 500, 503]) {
    test(`status ${status}`, async (t) => {
      refused(await ask(t, (_, response) => response.writeHead(status).end(status === 304 ? undefined : CSV)), 'status', `data.example answered ${status}.`);
    });
  }

  test('a redirect status with nowhere to go is only a status', async (t) => {
    refused(await ask(t, (_, response) => response.writeHead(302).end()), 'status', 'data.example answered 302.');
  });

  test('nothing, only spaces, and 204', async (t) => {
    const sentence = 'data.example answered with no data.';
    refused(await ask(t, (_, response) => response.end()), 'empty', sentence);
    refused(await ask(t, (_, response) => response.end('\ufeff \n')), 'empty', sentence);
    refused(await ask(t, (_, response) => response.writeHead(204).end()), 'empty', sentence);
    refused(await ask(t, (_, response) => response.setHeader('Content-Encoding', 'gzip').end()), 'empty', sentence);
  });

  test('an answer cut short is never half a table', async (t) => {
    for (const head of ['Content-Length: 500\r\n\r\n', 'Transfer-Encoding: chunked\r\n\r\n4\r\na,b\n\r\n']) {
      const port = await rawSite(t, (socket) => socket.end(`HTTP/1.1 200 OK\r\n${head}a,b\n`));
      const result = await get('http://data.example/', fakeNet({ 'data.example': [PUBLIC] }, { [`${PUBLIC}:80`]: port }).deps);
      refused(result, 'unreachable', 'data.example stopped before the whole answer arrived.');
    }
  });

  test('something that is not HTTP, a hang-up, and a protocol switch', async (t) => {
    for (const [bytes, code] of [['220 mail ready\r\n', 'unreadable'], [`HTTP/1.1 200 OK\r\nX: ${'a'.repeat(100_000)}\r\n\r\n`, 'unreadable'], ['', 'unreachable'], ['HTTP/1.1 101 Switching Protocols\r\nConnection: upgrade\r\nUpgrade: x\r\n\r\n', 'unreachable']] as const) {
      const port = await rawSite(t, (socket) => socket.end(bytes));
      refused(await get('http://data.example/', fakeNet({ 'data.example': [PUBLIC] }, { [`${PUBLIC}:80`]: port }, { totalMs: 5_000 }).deps), code);
    }
  });
});
