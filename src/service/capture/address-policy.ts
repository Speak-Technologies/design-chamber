// The URL capture address policy (documentation/specs/phase-3-technical.md AD-17, §11 vector 1,
// phase-3-ways-out.md "URL capture", owner decision D15). Pure: no lookup and no connection happen
// here. Two callers:
// - `POST /capture-check` and the capture job's `prepare` judge the address the user typed
//   (`checkCaptureUrl`), then the addresses its name resolves to (`judgeTarget`);
// - the egress proxy judges every connection the capture browser asks for (`judgeConnection`), on
//   the addresses it resolved itself, and connects only to an address that passed.
//
// Only public addresses on the usual web ports pass, plus one confirmed loopback host and port.
// Every address class below is refused by range, for IPv4 and IPv6 (where only global unicast
// 2000::/3 can pass), including IPv4 carried inside IPv6 (mapped, NAT64, 6to4). Numeric IPv4
// spellings (`2130706433`, `0x7f.1`, `017700000001`) are canonicalised by WHATWG URL parsing before
// they get here, and the proxy only ever classifies the addresses a lookup answered, so a spelling
// never reaches a connection unjudged.

import { isIP } from 'node:net';

import { CAPTURE_URL_MAX } from '../../shared/limits.ts';

/** How one address is judged. `rule` is the plain name shown in the refusal sentence. */
export type IpVerdict = { kind: 'public' } | { kind: 'loopback' } | { kind: 'blocked'; rule: string };

export const RULE_PRIVATE = 'private network';
export const RULE_LINK_LOCAL = 'cloud metadata and link-local';
export const RULE_LOOPBACK = 'this computer';

// ---- parsing (pure) ----

/** Four bytes of a dotted-quad IPv4 address, or null. Only the canonical form: four decimal parts. */
export const parseIpv4 = (text: string): number[] | null => {
  const parts = text.split('.');
  if (parts.length !== 4) return null;
  const bytes: number[] = [];
  for (const part of parts) {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(part)) return null;
    const value = Number(part);
    if (value > 255) return null;
    bytes.push(value);
  }
  return bytes;
};

/** Sixteen bytes of an IPv6 address (with `::` and a trailing dotted quad), or null. A zone id (`%eth0`) is not an address here. */
export const parseIpv6 = (text: string): number[] | null => {
  if (text.includes('%') || text.length === 0 || text.length > 45) return null;
  let head = text;
  // A trailing dotted quad is the last two groups: written as hex, the rest parses as usual.
  const lastColon = text.lastIndexOf(':');
  if (lastColon >= 0 && text.slice(lastColon + 1).includes('.')) {
    const quad = parseIpv4(text.slice(lastColon + 1));
    if (quad === null) return null;
    const [a = 0, b = 0, c = 0, d = 0] = quad;
    head = `${text.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = head.split('::');
  if (halves.length > 2) return null;
  const groupsOf = (part: string): number[] | null => {
    if (part === '') return [];
    const out: number[] = [];
    for (const group of part.split(':')) {
      if (!/^[0-9a-f]{1,4}$/i.test(group)) return null;
      out.push(parseInt(group, 16));
    }
    return out;
  };
  const left = groupsOf(halves[0] ?? '');
  const right = halves.length === 2 ? groupsOf(halves[1] ?? '') : [];
  if (left === null || right === null) return null;
  const known = left.length + right.length;
  if (halves.length === 2 ? known > 7 : known !== 8) return null;
  const zeros = halves.length === 2 ? 8 - known : 0;
  const groups = [...left, ...new Array<number>(zeros).fill(0), ...right];
  const bytes: number[] = [];
  for (const group of groups) bytes.push(group >> 8, group & 0xff);
  return bytes.length === 16 ? bytes : null;
};

type Range = { bytes: readonly number[]; bits: number };

const inRange = (address: readonly number[], range: Range): boolean => {
  let bits = range.bits;
  for (let index = 0; bits > 0; index += 1) {
    const mask = bits >= 8 ? 0xff : (0xff << (8 - bits)) & 0xff;
    if (((address[index] ?? 0) & mask) !== ((range.bytes[index] ?? 0) & mask)) return false;
    bits -= 8;
  }
  return true;
};

const v4 = (text: string, bits: number): Range => ({ bytes: parseIpv4(text) ?? [], bits });
const v6 = (text: string, bits: number): Range => ({ bytes: parseIpv6(text) ?? [], bits });

/**
 * IPv4 ranges that are never captured, most specific first (RFC 6890 special-purpose registry,
 * plus 100.64/10 carrier-grade NAT). 127/8 is loopback, judged apart.
 */
const IPV4_BLOCKED: readonly { range: Range; rule: string }[] = [
  { range: v4('255.255.255.255', 32), rule: 'broadcast' },
  { range: v4('0.0.0.0', 8), rule: 'this network' },
  { range: v4('10.0.0.0', 8), rule: RULE_PRIVATE },
  { range: v4('100.64.0.0', 10), rule: 'shared carrier network' },
  { range: v4('169.254.0.0', 16), rule: RULE_LINK_LOCAL },
  { range: v4('172.16.0.0', 12), rule: RULE_PRIVATE },
  { range: v4('192.0.0.0', 24), rule: 'reserved' },
  { range: v4('192.0.2.0', 24), rule: 'documentation' },
  { range: v4('192.88.99.0', 24), rule: 'reserved' },
  { range: v4('192.168.0.0', 16), rule: RULE_PRIVATE },
  { range: v4('198.18.0.0', 15), rule: 'benchmarking' },
  { range: v4('198.51.100.0', 24), rule: 'documentation' },
  { range: v4('203.0.113.0', 24), rule: 'documentation' },
  { range: v4('224.0.0.0', 4), rule: 'multicast' },
  { range: v4('240.0.0.0', 4), rule: 'reserved' },
];
const IPV4_LOOPBACK = v4('127.0.0.0', 8);

export const classifyIpv4 = (bytes: readonly number[]): IpVerdict => {
  if (inRange(bytes, IPV4_LOOPBACK)) return { kind: 'loopback' };
  for (const { range, rule } of IPV4_BLOCKED) if (inRange(bytes, range)) return { kind: 'blocked', rule };
  return { kind: 'public' };
};

/**
 * IPv6: only global unicast (2000::/3, RFC 4291) is ever public; everything outside it is refused
 * (`IPV6_GLOBAL_UNICAST`). The ranges below name the refusal (RFC 6890, RFC 4291, RFC 9637), the
 * ones inside 2000::/3 among them. The three that carry an IPv4 address are judged by that address
 * first (below), whichever side of 2000::/3 they sit on.
 */
const IPV6_BLOCKED: readonly { range: Range; rule: string }[] = [
  { range: v6('::', 128), rule: 'this network' },
  { range: v6('::', 96), rule: 'reserved' }, // IPv4-compatible (deprecated)
  { range: v6('64:ff9b:1::', 48), rule: RULE_PRIVATE }, // local-use NAT64
  { range: v6('100::', 64), rule: 'reserved' },
  { range: v6('2001:db8::', 32), rule: 'documentation' },
  { range: v6('2001::', 23), rule: 'reserved' }, // IETF protocol assignments, Teredo, ORCHID
  { range: v6('3fff::', 20), rule: 'documentation' },
  { range: v6('fc00::', 7), rule: 'unique local network' },
  { range: v6('fe80::', 10), rule: RULE_LINK_LOCAL },
  { range: v6('fec0::', 10), rule: 'site-local network' },
  { range: v6('ff00::', 8), rule: 'multicast' },
];
const IPV6_LOOPBACK = v6('::1', 128);
const IPV6_MAPPED = v6('::ffff:0:0', 96);
const IPV6_NAT64 = v6('64:ff9b::', 96);
const IPV6_6TO4 = v6('2002::', 16);
/** Every other IPv6 address is IANA-reserved or special: refused as `reserved`. */
const IPV6_GLOBAL_UNICAST = v6('2000::', 3);

export const classifyIpv6 = (bytes: readonly number[]): IpVerdict => {
  if (inRange(bytes, IPV6_LOOPBACK)) return { kind: 'loopback' };
  // IPv4-mapped: the same host as the IPv4 address, loopback included.
  if (inRange(bytes, IPV6_MAPPED)) return classifyIpv4(bytes.slice(12, 16));
  // NAT64 and 6to4 reach the IPv4 address through a gateway: judged by it, and never this computer.
  const carried = inRange(bytes, IPV6_NAT64) ? bytes.slice(12, 16) : inRange(bytes, IPV6_6TO4) ? bytes.slice(2, 6) : null;
  if (carried !== null) {
    const inner = classifyIpv4(carried);
    return inner.kind === 'loopback' ? { kind: 'blocked', rule: RULE_LOOPBACK } : inner;
  }
  for (const { range, rule } of IPV6_BLOCKED) if (inRange(bytes, range)) return { kind: 'blocked', rule };
  if (!inRange(bytes, IPV6_GLOBAL_UNICAST)) return { kind: 'blocked', rule: 'reserved' };
  return { kind: 'public' };
};

/** One address as a lookup answers it, or an IP literal. Anything that isn't a plain address is refused. */
export const classifyIp = (ip: string): IpVerdict => {
  const text = ip.startsWith('[') && ip.endsWith(']') ? ip.slice(1, -1) : ip;
  if (text.includes('%')) return { kind: 'blocked', rule: 'zone address' };
  const family = isIP(text);
  if (family === 4) {
    const bytes = parseIpv4(text);
    return bytes === null ? { kind: 'blocked', rule: 'not an address' } : classifyIpv4(bytes);
  }
  if (family === 6) {
    const bytes = parseIpv6(text);
    return bytes === null ? { kind: 'blocked', rule: 'not an address' } : classifyIpv6(bytes);
  }
  return { kind: 'blocked', rule: 'not an address' };
};

// ---- host names (pure) ----

/** A host as compared everywhere here: lower case, no brackets, no trailing dot. */
export const normalizeHost = (host: string): string => {
  let text = host.trim().toLowerCase();
  if (text.startsWith('[') && text.endsWith(']')) text = text.slice(1, -1);
  while (text.endsWith('.')) text = text.slice(0, -1);
  return text;
};

const LOCAL_SUFFIXES = ['.local', '.internal', '.localhost', '.home.arpa', '.lan', '.intranet', '.corp'];

/** A name that only means something on a local network. `localhost` itself is the confirmable one. */
export const isBlockedHostname = (host: string): boolean => {
  const name = normalizeHost(host);
  if (name === 'localhost') return false;
  if (name === 'local' || name === 'internal' || name === 'home.arpa' || name === 'lan') return true;
  return LOCAL_SUFFIXES.some((suffix) => name.endsWith(suffix));
};

/** The usual web ports: the only ones a public address is reached on. */
export const PUBLIC_PORTS: ReadonlySet<number> = new Set([80, 443]);

// ---- sentences ----

export const NOT_WEB_SENTENCE = 'Only web addresses (http or https) can be captured.';
export const NOT_ADDRESS_SENTENCE = "That isn't a web address.";
export const EMPTY_SENTENCE = 'Type the address of the page to capture.';
export const TOO_LONG_SENTENCE = 'That address is too long to capture.';
export const CREDENTIALS_SENTENCE = "Addresses with a user name or password can't be captured.";
export const PORT_SENTENCE = "Only the usual web ports can be captured, unless the page is on this computer.";
export const OWN_ADDRESS_SENTENCE = "That's Design Chamber's own address, so it can't be captured.";
export const blockedSentence = (host: string, rule: string): string => `${host} is a private network address (${rule}), so it can't be captured.`;
export const notFoundSentence = (host: string): string => `Couldn't find ${host}.`;

// ---- the typed address (pure) ----

export type CaptureUrl = {
  /** The canonical address (WHATWG), what is loaded and recorded. */
  href: string;
  /** `normalizeHost` of the URL's host. */
  host: string;
  /** The host as shown in sentences (brackets kept for IPv6). */
  display: string;
  port: number;
  /** Set when the host is an IP literal: its verdict. */
  literal: IpVerdict | null;
  /** `localhost`, which never needs a lookup to mean this computer. */
  localhost: boolean;
};

export type UrlCheck = { ok: true; target: CaptureUrl } | { ok: false; message: string; rule: string };

/**
 * Add a scheme to an address typed without one: `localhost:3000` and `127.0.0.1` take http (a dev
 * server), anything else https. Text that already names a scheme (`javascript:`, `file:`) is left
 * alone, so it is judged and refused as written.
 */
export const withScheme = (text: string): string => {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return text;
  if (/^[a-z][a-z0-9+.-]*:(?![0-9])/i.test(text) && !/^localhost:/i.test(text)) return text;
  const local = /^(localhost|127\.[0-9.]+|\[::1\])(:[0-9]+)?(\/|$)/i.test(text);
  return `${local ? 'http' : 'https'}://${text}`;
};

/**
 * The typed address before anything resolves: length, WHATWG parse, http(s) only, no credentials,
 * no local-only names, and (for an IP literal) the address class. Ports and names are judged with
 * the lookup's answers in `judgeTarget`.
 */
export const checkCaptureUrl = (input: unknown): UrlCheck => {
  if (typeof input !== 'string' || input.trim() === '') return { ok: false, message: EMPTY_SENTENCE, rule: 'empty' };
  const text = input.trim();
  if (text.length > CAPTURE_URL_MAX) return { ok: false, message: TOO_LONG_SENTENCE, rule: 'too-long' };
  let url: URL;
  try {
    url = new URL(withScheme(text));
  } catch {
    return { ok: false, message: NOT_ADDRESS_SENTENCE, rule: 'not-url' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, message: NOT_WEB_SENTENCE, rule: 'scheme' };
  if (url.username !== '' || url.password !== '') return { ok: false, message: CREDENTIALS_SENTENCE, rule: 'credentials' };
  const host = normalizeHost(url.hostname);
  if (host === '') return { ok: false, message: NOT_ADDRESS_SENTENCE, rule: 'not-url' };
  if (url.href.length > CAPTURE_URL_MAX) return { ok: false, message: TOO_LONG_SENTENCE, rule: 'too-long' };
  const display = url.hostname.endsWith('.') ? url.hostname.slice(0, -1) : url.hostname;
  const port = url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port);
  const literal = isIP(host) === 0 ? null : classifyIp(host);
  if (literal?.kind === 'blocked') return { ok: false, message: blockedSentence(display, literal.rule), rule: literal.rule };
  if (literal === null && isBlockedHostname(host)) return { ok: false, message: blockedSentence(display, 'local network name'), rule: 'local network name' };
  // Hash fragments never reach the network; drop them so the recorded address is the loaded one.
  url.hash = '';
  return { ok: true, target: { href: url.href, host, display, port, literal, localhost: host === 'localhost' } };
};

/** The address classes of a lookup's answers together: all public, all this computer, or the first refused one. */
export const judgeAnswers = (addresses: readonly string[]): IpVerdict & { address?: string } => {
  if (addresses.length === 0) return { kind: 'blocked', rule: 'not an address' };
  let loopback = 0;
  for (const address of addresses) {
    const verdict = classifyIp(address);
    if (verdict.kind === 'blocked') return { ...verdict, address };
    if (verdict.kind === 'loopback') loopback += 1;
  }
  if (loopback === addresses.length) return { kind: 'loopback' };
  // A name that answers both this computer and the internet: never followed either way.
  if (loopback > 0) return { kind: 'blocked', rule: RULE_LOOPBACK };
  return { kind: 'public' };
};

export type TargetVerdict =
  | { verdict: 'ok' }
  | { verdict: 'confirm-local' }
  | { verdict: 'refused'; message: string; rule: string };

/**
 * The typed address with what its host resolved to (`addresses`; the literal itself for an IP):
 * public on a usual port is `ok`; this computer (only) is `confirm-local`, on any port but
 * Design Chamber's own; everything else is refused with its rule.
 */
export const judgeTarget = (target: CaptureUrl, addresses: readonly string[], servicePort: number | null): TargetVerdict => {
  const answers = judgeAnswers(addresses);
  if (answers.kind === 'blocked') return { verdict: 'refused', message: blockedSentence(target.display, answers.rule), rule: answers.rule };
  if (answers.kind === 'loopback') {
    if (servicePort !== null && target.port === servicePort) return { verdict: 'refused', message: OWN_ADDRESS_SENTENCE, rule: 'own-address' };
    return { verdict: 'confirm-local' };
  }
  if (!PUBLIC_PORTS.has(target.port)) return { verdict: 'refused', message: PORT_SENTENCE, rule: 'port' };
  return { verdict: 'ok' };
};

// ---- one connection the capture browser asks for (pure) ----

/** The loopback target the user confirmed: only this exact host and port. */
export type AllowedLoopback = { host: string; port: number };

export type ConnectionInput = {
  host: string;
  port: number;
  /** What the proxy's own lookup answered (the literal itself for an IP), in its order. */
  addresses: readonly string[];
  allowLoopback: AllowedLoopback | null;
  servicePort: number | null;
  proxyPort: number | null;
};

export type ConnectionVerdict = { ok: true; addresses: string[] } | { ok: false; rule: string; message: string };

/**
 * May the proxy connect for this request, and to which addresses. The confirmed loopback host and
 * port: every answer must be this computer, and the port is never Design Chamber's own or the
 * proxy's. Anything else: every answer must be public and the port a usual web port. The answer is
 * the addresses to try, in order, every one of them judged here.
 */
export const judgeConnection = (input: ConnectionInput): ConnectionVerdict => {
  const host = normalizeHost(input.host);
  const display = isIP(host) === 6 ? `[${host}]` : host;
  if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65_535) return { ok: false, rule: 'port', message: PORT_SENTENCE };
  if (isIP(host) === 0 && isBlockedHostname(host)) return { ok: false, rule: 'local network name', message: blockedSentence(display, 'local network name') };
  const answers = judgeAnswers(input.addresses);
  if (answers.kind === 'blocked') return { ok: false, rule: answers.rule, message: blockedSentence(display, answers.rule) };
  const allow = input.allowLoopback;
  const confirmed = allow !== null && normalizeHost(allow.host) === host && allow.port === input.port;
  if (answers.kind === 'loopback') {
    if (!confirmed) return { ok: false, rule: RULE_LOOPBACK, message: blockedSentence(display, RULE_LOOPBACK) };
    if (input.port === input.servicePort || input.port === input.proxyPort) return { ok: false, rule: 'own-address', message: OWN_ADDRESS_SENTENCE };
    return { ok: true, addresses: [...input.addresses] };
  }
  if (!PUBLIC_PORTS.has(input.port)) return { ok: false, rule: 'port', message: PORT_SENTENCE };
  return { ok: true, addresses: [...input.addresses] };
};
