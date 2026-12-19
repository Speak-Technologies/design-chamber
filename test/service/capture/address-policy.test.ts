// URL capture address policy (documentation/specs/phase-3-technical.md AD-17, §17 row
// "address-policy"). Each refused range has its own test, so removing one range turns exactly that
// test red. The typed-address tests go through WHATWG parsing, as the route does.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  blockedSentence,
  checkCaptureUrl,
  classifyIp,
  CREDENTIALS_SENTENCE,
  isBlockedHostname,
  judgeAnswers,
  judgeConnection,
  judgeTarget,
  NOT_WEB_SENTENCE,
  OWN_ADDRESS_SENTENCE,
  parseIpv6,
  PORT_SENTENCE,
  withScheme,
  type CaptureUrl,
} from '../../../src/service/capture/address-policy.ts';

const blocked = (ip: string, rule?: string): void => {
  const verdict = classifyIp(ip);
  assert.equal(verdict.kind, 'blocked', `${ip} should be refused, got ${JSON.stringify(verdict)}`);
  if (rule !== undefined && verdict.kind === 'blocked') assert.equal(verdict.rule, rule, ip);
};
const publicIp = (ip: string): void => assert.deepEqual(classifyIp(ip), { kind: 'public' }, ip);

describe('classifyIp: IPv4 ranges, one test each', () => {
  test('0.0.0.0/8 (this network, 0.0.0.0 included)', () => {
    blocked('0.0.0.0', 'this network');
    blocked('0.255.255.255', 'this network');
    publicIp('1.0.0.1');
  });
  test('10.0.0.0/8', () => {
    blocked('10.0.0.1', 'private network');
    blocked('10.255.255.255');
    publicIp('11.0.0.1');
  });
  test('100.64.0.0/10 carrier-grade NAT', () => {
    blocked('100.64.0.1', 'shared carrier network');
    blocked('100.127.255.255');
    publicIp('100.63.255.255');
    publicIp('100.128.0.0');
  });
  test('127.0.0.0/8 is this computer', () => {
    assert.deepEqual(classifyIp('127.0.0.1'), { kind: 'loopback' });
    assert.deepEqual(classifyIp('127.255.0.9'), { kind: 'loopback' });
  });
  test('169.254.0.0/16 cloud metadata and link-local', () => {
    blocked('169.254.169.254', 'cloud metadata and link-local');
    blocked('169.254.0.1');
    publicIp('169.253.255.255');
    publicIp('169.255.0.1');
  });
  test('172.16.0.0/12', () => {
    blocked('172.16.0.1', 'private network');
    blocked('172.31.255.255');
    publicIp('172.15.255.255');
    publicIp('172.32.0.0');
  });
  test('192.0.0.0/24 protocol assignments', () => {
    blocked('192.0.0.8', 'reserved');
    publicIp('192.0.1.1');
  });
  test('192.0.2.0/24 documentation', () => {
    blocked('192.0.2.1', 'documentation');
  });
  test('192.88.99.0/24 6to4 relay', () => {
    blocked('192.88.99.1', 'reserved');
    publicIp('192.88.98.1');
  });
  test('192.168.0.0/16', () => {
    blocked('192.168.1.1', 'private network');
    publicIp('192.169.0.1');
  });
  test('198.18.0.0/15 benchmarking', () => {
    blocked('198.18.0.1', 'benchmarking');
    blocked('198.19.255.255', 'benchmarking');
    publicIp('198.20.0.1');
  });
  test('198.51.100.0/24 and 203.0.113.0/24 documentation', () => {
    blocked('198.51.100.7', 'documentation');
    blocked('203.0.113.7', 'documentation');
  });
  test('224.0.0.0/4 multicast', () => {
    blocked('224.0.0.1', 'multicast');
    blocked('239.255.255.250', 'multicast');
  });
  test('240.0.0.0/4 reserved', () => {
    blocked('240.0.0.1', 'reserved');
    blocked('254.1.2.3', 'reserved');
  });
  test('255.255.255.255 broadcast', () => {
    blocked('255.255.255.255', 'broadcast');
  });
  test('ordinary public addresses pass', () => {
    publicIp('8.8.8.8');
    publicIp('93.184.216.34');
    publicIp('1.1.1.1');
  });
});

describe('classifyIp: IPv6 ranges, one test each', () => {
  test(':: unspecified', () => blocked('::', 'this network'));
  test('::1 is this computer', () => assert.deepEqual(classifyIp('::1'), { kind: 'loopback' }));
  test('::/96 IPv4-compatible', () => blocked('::a00:1', 'reserved'));
  test('::ffff:0:0/96 judged by the IPv4 inside, both spellings', () => {
    blocked('::ffff:10.0.0.1', 'private network');
    blocked('::ffff:a00:1', 'private network');
    blocked('::ffff:169.254.169.254', 'cloud metadata and link-local');
    blocked('::ffff:a9fe:a9fe', 'cloud metadata and link-local');
    assert.deepEqual(classifyIp('::ffff:127.0.0.1'), { kind: 'loopback' });
    publicIp('::ffff:8.8.8.8');
  });
  test('64:ff9b::/96 NAT64 judged by the IPv4 inside', () => {
    blocked('64:ff9b::a9fe:a9fe', 'cloud metadata and link-local');
    blocked('64:ff9b::10.0.0.1', 'private network');
    blocked('64:ff9b::7f00:1', 'this computer');
    publicIp('64:ff9b::808:808');
  });
  test('64:ff9b:1::/48 local NAT64', () => blocked('64:ff9b:1::808:808', 'private network'));
  test('100::/64 discard', () => blocked('100::1', 'reserved'));
  test('2001::/32 Teredo and the rest of 2001::/23', () => {
    blocked('2001::1', 'reserved');
    blocked('2001:0:4136:e378:8000:63bf:3fff:fdd2', 'reserved');
    blocked('2001:10::1', 'reserved');
  });
  test('2001:db8::/32 documentation', () => blocked('2001:db8::1', 'documentation'));
  test('2002::/16 6to4 judged by the IPv4 inside', () => {
    blocked('2002:a9fe:a9fe::', 'cloud metadata and link-local');
    blocked('2002:c0a8:101::1', 'private network');
    blocked('2002:7f00:1::', 'this computer');
    publicIp('2002:808:808::1');
  });
  test('3fff::/20 documentation', () => blocked('3fff::1', 'documentation'));
  test('fc00::/7 unique local', () => {
    blocked('fc00::1', 'unique local network');
    blocked('fd12:3456::1', 'unique local network');
  });
  test('fe80::/10 link-local', () => {
    blocked('fe80::1', 'cloud metadata and link-local');
    blocked('febf::1', 'cloud metadata and link-local');
  });
  test('fec0::/10 site-local', () => blocked('fec0::1', 'site-local network'));
  test('ff00::/8 multicast', () => blocked('ff02::1', 'multicast'));
  test('zone ids and junk are refused', () => {
    blocked('fe80::1%eth0', 'zone address');
    blocked('not-an-ip', 'not an address');
    blocked('', 'not an address');
  });
  test('ordinary public IPv6 passes', () => {
    publicIp('2606:4700:4700::1111');
    publicIp('[2a00:1450:4009:81f::200e]');
  });
  test('only global unicast 2000::/3 is public: its edges, and everything outside it', () => {
    publicIp('2000::');
    publicIp('2000::1');
    publicIp('3ffe:ffff:ffff:ffff:ffff:ffff:ffff:ffff');
    publicIp('3fff:1000::'); // just past the 3fff::/20 documentation block
    blocked('1fff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', 'reserved');
    blocked('4000::', 'reserved');
    blocked('4000::1', 'reserved');
    blocked('1::1', 'reserved');
    blocked('101::1', 'reserved'); // past 100::/64
    blocked('64:ff9c::808:808', 'reserved'); // next to NAT64, not it
    blocked('8000::1', 'reserved');
    blocked('e000::1', 'reserved');
    blocked('fbff:ffff::1', 'reserved'); // just below fc00::/7
  });
  test('IPv4 carried in IPv6 is judged by the IPv4, on either side of 2000::/3', () => {
    // 6to4 sits inside 2000::/3: a private IPv4 inside is still refused, the range is not a pass.
    blocked('2002:a00:1::', 'private network');
    blocked('2002:6440:1::', 'shared carrier network');
    blocked('2002:ffff:ffff::', 'broadcast');
    publicIp('2002:5db8:d822::1');
    // Mapped and NAT64 sit outside 2000::/3: a public IPv4 inside still passes.
    publicIp('::ffff:93.184.216.34');
    publicIp('64:ff9b::5db8:d822');
    blocked('::ffff:100.64.0.1', 'shared carrier network');
    blocked('64:ff9b::c0a8:101', 'private network');
  });
  test('parseIpv6 handles a trailing dotted quad and rejects malformed text', () => {
    assert.deepEqual(parseIpv6('::ffff:1.2.3.4')?.slice(10), [0xff, 0xff, 1, 2, 3, 4]);
    assert.deepEqual(parseIpv6('1:2:3:4:5:6:7.8.9.10')?.slice(12), [7, 8, 9, 10]);
    assert.equal(parseIpv6('1:2:3:4:5:6:7:8:9'), null);
    assert.equal(parseIpv6('1::2::3'), null);
    assert.equal(parseIpv6('::ffff:1.2.3.256'), null);
  });
});

describe('checkCaptureUrl: the typed address', () => {
  const refusedBy = (text: string, rule: string): void => {
    const check = checkCaptureUrl(text);
    assert.equal(check.ok, false, `${text} should be refused`);
    if (!check.ok) assert.equal(check.rule, rule, text);
  };

  test('numeric IPv4 spellings are canonicalised and judged as the address they mean', () => {
    for (const text of ['http://2130706433/', 'http://0x7f.1/', 'http://017700000001/', 'http://127.1/']) {
      const check = checkCaptureUrl(text);
      assert.ok(check.ok, text);
      if (check.ok) {
        assert.equal(check.target.host, '127.0.0.1', text);
        assert.deepEqual(check.target.literal, { kind: 'loopback' }, text);
      }
    }
    for (const text of ['http://169.254.169.254/', 'http://2852039166/', 'http://0xa9fea9fe/', 'http://0251.0376.0251.0376/', 'http://[::ffff:169.254.169.254]/']) refusedBy(text, 'cloud metadata and link-local');
    refusedBy('http://[::ffff:10.0.0.1]/', 'private network');
    refusedBy('http://[64:ff9b::a9fe:a9fe]/', 'cloud metadata and link-local');
    refusedBy('http://[2002:a9fe:a9fe::]/', 'cloud metadata and link-local');
    refusedBy('http://0.0.0.0/', 'this network');
    refusedBy('http://0/', 'this network');
    refusedBy('http://10.1/', 'private network');
    refusedBy('http://[fe80::1]/', 'cloud metadata and link-local');
  });

  test('a zone id is not a web address', () => {
    refusedBy('http://[fe80::1%25eth0]/', 'not-url');
    refusedBy('http://[fe80::1%eth0]/', 'not-url');
  });

  test('local-only names are refused, localhost is the confirmable one', () => {
    for (const text of ['http://printer.local/', 'https://metadata.google.internal/', 'http://app.localhost/', 'http://nas.home.arpa/', 'http://router.lan/', 'http://printer.local./']) refusedBy(text, 'local network name');
    const local = checkCaptureUrl('http://localhost:3000/app');
    assert.ok(local.ok);
    if (local.ok) {
      assert.equal(local.target.localhost, true);
      assert.equal(local.target.port, 3000);
    }
    assert.equal(isBlockedHostname('LOCALHOST.'), false);
    assert.equal(isBlockedHostname('example.com'), false);
  });

  test('only http and https', () => {
    for (const text of ['file:///etc/passwd', 'data:text/html,hi', 'javascript:alert(1)', 'ftp://example.com/', 'ws://example.com/', 'wss://example.com/', 'chrome://settings', 'about:blank', 'view-source:https://example.com', 'gopher://example.com/']) {
      const check = checkCaptureUrl(text);
      assert.equal(check.ok, false, text);
      if (!check.ok) assert.ok(check.rule === 'scheme' || check.rule === 'not-url', `${text}: ${check.rule}`);
    }
    const ftp = checkCaptureUrl('ftp://example.com/');
    assert.ok(!ftp.ok && ftp.message === NOT_WEB_SENTENCE);
  });

  test('no user name or password', () => {
    const check = checkCaptureUrl('https://user:pass@example.com/');
    assert.ok(!check.ok && check.message === CREDENTIALS_SENTENCE);
    refusedBy('https://user@example.com/', 'credentials');
    refusedBy('http://example.com@10.0.0.1/', 'credentials');
  });

  test('empty, too long, and not an address', () => {
    refusedBy('', 'empty');
    refusedBy('   ', 'empty');
    refusedBy(`https://example.com/${'a'.repeat(2_000)}`, 'too-long');
    refusedBy('http://exa mple.com/', 'not-url');
  });

  test('a typed address without a scheme gets one, and the fragment is dropped', () => {
    assert.equal(withScheme('example.com/page'), 'https://example.com/page');
    assert.equal(withScheme('localhost:3000'), 'http://localhost:3000');
    assert.equal(withScheme('127.0.0.1:8080/x'), 'http://127.0.0.1:8080/x');
    assert.equal(withScheme('javascript:alert(1)'), 'javascript:alert(1)');
    const check = checkCaptureUrl('example.com/a#top');
    assert.ok(check.ok);
    if (check.ok) assert.equal(check.target.href, 'https://example.com/a');
  });
});

const target = (text: string): CaptureUrl => {
  const check = checkCaptureUrl(text);
  if (!check.ok) throw new Error(`fixture ${text} refused: ${check.message}`);
  return check.target;
};

describe('judgeTarget: the typed address with what it resolved to', () => {
  test('public on a usual port is ok; on another port refused', () => {
    assert.deepEqual(judgeTarget(target('https://example.com/'), ['93.184.216.34'], 4000), { verdict: 'ok' });
    assert.deepEqual(judgeTarget(target('http://example.com/'), ['93.184.216.34'], 4000), { verdict: 'ok' });
    const odd = judgeTarget(target('https://example.com:8443/'), ['93.184.216.34'], 4000);
    assert.equal(odd.verdict, 'refused');
    if (odd.verdict === 'refused') assert.equal(odd.message, PORT_SENTENCE);
  });

  test('a name resolving to the metadata address is refused with its rule', () => {
    const verdict = judgeTarget(target('https://metadata.example/'), ['169.254.169.254'], null);
    assert.deepEqual(verdict, { verdict: 'refused', rule: 'cloud metadata and link-local', message: blockedSentence('metadata.example', 'cloud metadata and link-local') });
  });

  test('every answer counts: one private answer among public ones refuses', () => {
    assert.equal(judgeTarget(target('https://example.com/'), ['93.184.216.34', '10.0.0.1'], null).verdict, 'refused');
    assert.equal(judgeTarget(target('https://example.com/'), ['10.0.0.1', '93.184.216.34'], null).verdict, 'refused');
  });

  test('this computer needs the confirm, on any port but the service own', () => {
    assert.deepEqual(judgeTarget(target('http://localhost:3000/'), ['127.0.0.1', '::1'], 4000), { verdict: 'confirm-local' });
    assert.deepEqual(judgeTarget(target('http://127.0.0.1:5173/'), ['127.0.0.1'], 4000), { verdict: 'confirm-local' });
    assert.deepEqual(judgeTarget(target('http://[::1]:8080/'), ['::1'], 4000), { verdict: 'confirm-local' });
    const own = judgeTarget(target('http://localhost:4000/health'), ['127.0.0.1'], 4000);
    assert.equal(own.verdict, 'refused');
    if (own.verdict === 'refused') assert.equal(own.message, OWN_ADDRESS_SENTENCE);
    const ownLiteral = judgeTarget(target('http://127.0.0.1:4000/'), ['127.0.0.1'], 4000);
    assert.equal(ownLiteral.verdict, 'refused');
  });

  test('a name answering both this computer and the internet is refused', () => {
    assert.equal(judgeTarget(target('http://mixed.example/'), ['127.0.0.1', '93.184.216.34'], null).verdict, 'refused');
    assert.equal(judgeAnswers([]).kind, 'blocked');
  });
});

describe('judgeConnection: what the proxy may connect to', () => {
  const base = { allowLoopback: null, servicePort: 4000, proxyPort: 4100 };

  test('public on 80 or 443 only', () => {
    assert.deepEqual(judgeConnection({ ...base, host: 'example.com', port: 443, addresses: ['93.184.216.34'] }), { ok: true, addresses: ['93.184.216.34'] });
    assert.equal(judgeConnection({ ...base, host: 'example.com', port: 80, addresses: ['93.184.216.34'] }).ok, true);
    const odd = judgeConnection({ ...base, host: 'example.com', port: 22, addresses: ['93.184.216.34'] });
    assert.ok(!odd.ok && odd.rule === 'port');
    assert.equal(judgeConnection({ ...base, host: 'example.com', port: 0, addresses: ['93.184.216.34'] }).ok, false);
  });

  test('any private answer refuses, naming the rule', () => {
    const verdict = judgeConnection({ ...base, host: 'rebind.example', port: 443, addresses: ['93.184.216.34', '169.254.169.254'] });
    assert.ok(!verdict.ok);
    if (!verdict.ok) {
      assert.equal(verdict.rule, 'cloud metadata and link-local');
      assert.equal(verdict.message, blockedSentence('rebind.example', 'cloud metadata and link-local'));
    }
    assert.equal(judgeConnection({ ...base, host: '10.0.0.1', port: 80, addresses: ['10.0.0.1'] }).ok, false);
    assert.equal(judgeConnection({ ...base, host: 'printer.local', port: 80, addresses: ['93.184.216.34'] }).ok, false);
  });

  test('loopback only for the confirmed host and port, never the service or the proxy', () => {
    const allow = { host: 'localhost', port: 3000 };
    assert.equal(judgeConnection({ ...base, allowLoopback: allow, host: 'localhost', port: 3000, addresses: ['127.0.0.1'] }).ok, true);
    assert.equal(judgeConnection({ ...base, allowLoopback: allow, host: 'LOCALHOST.', port: 3000, addresses: ['127.0.0.1'] }).ok, true);
    // Another port, another spelling, or no confirm: refused.
    assert.equal(judgeConnection({ ...base, allowLoopback: allow, host: 'localhost', port: 3001, addresses: ['127.0.0.1'] }).ok, false);
    assert.equal(judgeConnection({ ...base, allowLoopback: allow, host: '127.0.0.1', port: 3000, addresses: ['127.0.0.1'] }).ok, false);
    assert.equal(judgeConnection({ ...base, host: 'localhost', port: 3000, addresses: ['127.0.0.1'] }).ok, false);
    // A public name that turns into this computer at connect time is refused even on the confirmed port.
    assert.equal(judgeConnection({ ...base, allowLoopback: allow, host: 'evil.example', port: 3000, addresses: ['127.0.0.1'] }).ok, false);
    // The confirmed host answering a private address: refused.
    assert.equal(judgeConnection({ ...base, allowLoopback: allow, host: 'localhost', port: 3000, addresses: ['127.0.0.1', '10.0.0.1'] }).ok, false);
    const service = judgeConnection({ ...base, allowLoopback: { host: 'localhost', port: 4000 }, host: 'localhost', port: 4000, addresses: ['127.0.0.1'] });
    assert.ok(!service.ok && service.message === OWN_ADDRESS_SENTENCE);
    assert.equal(judgeConnection({ ...base, allowLoopback: { host: 'localhost', port: 4100 }, host: 'localhost', port: 4100, addresses: ['127.0.0.1'] }).ok, false);
  });
});
