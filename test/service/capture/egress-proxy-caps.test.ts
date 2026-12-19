// QA regression (WP-H): the proxy's connection cap (AD-17 point 6, `CAPTURE_CONNECTIONS_MAX`).
// Past the cap a new socket is dropped unanswered; when one closes, the next is served again.
// Nothing leaves the machine: the only request made is to a loopback literal, which is refused.

import assert from 'node:assert/strict';
import { connect as netConnect, type Socket } from 'node:net';
import { test } from 'node:test';

import { startEgressProxy } from '../../../src/service/capture/egress-proxy.ts';

/** Everything the proxy answers to `request` until it closes the socket ('' when dropped unanswered). */
const ask = (port: number, request: string): Promise<string> =>
  new Promise((resolve) => {
    const socket = netConnect({ host: '127.0.0.1', port });
    let text = '';
    socket.on('data', (chunk: Buffer) => {
      text += chunk.toString('latin1');
    });
    socket.on('close', () => resolve(text));
    socket.on('error', () => resolve(text));
    socket.setTimeout(3000, () => socket.destroy());
    socket.write(request);
  });

const idle = (port: number): Promise<Socket> =>
  new Promise((resolve, reject) => {
    const socket = netConnect({ host: '127.0.0.1', port });
    socket.on('error', reject);
    socket.once('connect', () => resolve(socket));
  });

test('the connection cap: a socket past it is dropped unanswered, and a freed slot is served again', async (t) => {
  const proxy = await startEgressProxy({ allowLoopback: null, servicePort: null, maxConnections: 2, lookup: async () => [] });
  t.after(() => proxy.close());
  const request = 'CONNECT 127.0.0.1:443 HTTP/1.1\r\nHost: 127.0.0.1:443\r\n\r\n';
  const first = await idle(proxy.port);
  const second = await idle(proxy.port);
  t.after(() => {
    first.destroy();
    second.destroy();
  });
  // Let the proxy count both before the third arrives.
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(await ask(proxy.port, request), '', 'the third socket gets no answer');
  first.destroy();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.match(await ask(proxy.port, request), /^HTTP\/1\.1 403 /, 'with a slot free the request is judged (and refused: loopback)');
});
