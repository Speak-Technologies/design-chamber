// The capture browser's flags (documentation/specs/phase-3-technical.md AD-17 point 5): the egress
// proxy as the only route, loopback through it too, no name resolution of its own, no QUIC or
// WebRTC UDP around it, a throwaway profile, and never the offline flags the check browser uses.

import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';

import { captureBrowserArgs, checkBrowserArgs, OFFLINE_NETWORK_ARGS } from '../../../src/service/check/cdp.ts';

const input = { workDir: '/tmp/dc-capture-x', platform: 'linux' as const, isRoot: false, join: path.posix.join, proxyPort: 41_234 };

test('the proxy is the only way out, loopback included, and the browser resolves nothing itself', () => {
  const args = captureBrowserArgs(input);
  for (const flag of [
    '--proxy-server=http://127.0.0.1:41234',
    '--proxy-bypass-list=<-loopback>',
    '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
    '--disable-quic',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--block-new-web-contents',
    '--deny-permission-prompts',
    '--disable-extensions',
    '--disable-background-networking',
    '--remote-debugging-pipe',
    '--user-data-dir=/tmp/dc-capture-x/profile',
  ]) {
    assert.ok(args.includes(flag), flag);
  }
  assert.equal(args.filter((flag) => flag.startsWith('--proxy-server=')).length, 1);
  assert.equal(args.at(-1), 'about:blank');
});

test('never the offline network flags, never a debugging port, the sandbox off only as root on Linux', () => {
  const args = captureBrowserArgs(input);
  // The offline set's dead proxy and its resolver rule (which would not spare the proxy's own address) are not here.
  for (const flag of OFFLINE_NETWORK_ARGS.filter((one) => one.startsWith('--proxy-server=') || one.startsWith('--host-resolver-rules='))) assert.ok(!args.includes(flag), flag);
  assert.ok(!args.some((flag) => flag.startsWith('--remote-debugging-port')));
  assert.ok(!args.includes('--no-sandbox'));
  assert.ok(captureBrowserArgs({ ...input, isRoot: true }).includes('--no-sandbox'));
  assert.ok(!captureBrowserArgs({ ...input, platform: 'win32', isRoot: true, join: path.win32.join }).includes('--no-sandbox'));
  // The check browser keeps its offline flags (unchanged by capture).
  assert.ok(checkBrowserArgs(input).includes(OFFLINE_NETWORK_ARGS[0] ?? ''));
});

test('a proxy port that is not a port is refused', () => {
  for (const proxyPort of [0, -1, 65_536, 1.5, Number.NaN]) assert.throws(() => captureBrowserArgs({ ...input, proxyPort }), /not a port/);
});
