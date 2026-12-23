// `open-part` both ways (documentation/specs/phase-4-data-technical.md AD-D18, §9): the frame sends it only for a
// click on `[data-dc-part]` in Play and Present, with a ref that matches, at most one a second; the page accepts it only
// from its own frame with the document's id and nonce, reads only `ref`, checks it again, and opens only a data page
// that exists with that part on it, one at a time.
//
// Mutations that must turn these red (each run for WP-D7): send in Edit mode; drop `partRefOf`'s pattern; drop the
// source check in `acceptFrameMessage`; drop `partTargetOf` in the opener; drop the part check; drop the `busy` guard.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { LINK_SELECTOR, partClick, partRefOf, PART_OPEN_INTERVAL_MS, PART_SELECTOR, routeClick } from '../../src/guest/bridge/parts.ts';
import { createThrottle } from '../../src/guest/bridge/present.ts';
import { acceptFrameMessage } from '../../src/guest/frame-channel.ts';
import { createPartOpener, partOpenNotice, partTargetOf } from '../../src/guest/open-part.ts';
import { ServiceError } from '../../src/guest/service-client.ts';
import { BRIDGE_PROTOCOL_VERSION, parseFrameMessage } from '../../src/shared/bridge-protocol.ts';

const HOSTILE_REFS: unknown[] = [
  '../sales#revenue',
  'sales#../x',
  'C:\\Designs\\sales#revenue',
  'sales\\..\\x#a',
  '\\\\server\\share#a',
  'Sales#revenue',
  'sales#Revenue',
  'sales',
  'sales#',
  '#a',
  `sales#${'a'.repeat(100_000)}`,
  'sales#a\u0000',
  'sales#a\u202e',
  'dc-part:sales#a',
  'https://evil.example/#a',
  7,
  null,
  undefined,
  {},
  ['sales#a'],
  { toString: () => 'sales#a' },
];

test('frame: a click on an embed sends its ref in Play and Present only, nothing in Edit, and drops a bad ref', () => {
  const always = (): boolean => true;
  assert.deepEqual(partClick({ mode: 'play', value: 'sales#revenue', onEmbed: true, allowed: always }), { action: 'send', ref: 'sales#revenue' });
  assert.deepEqual(partClick({ mode: 'present', value: 'sales#revenue', onEmbed: true, allowed: always }), { action: 'send', ref: 'sales#revenue' });
  assert.deepEqual(partClick({ mode: 'edit', value: 'sales#revenue', onEmbed: true, allowed: always }), { action: 'none' });
  assert.deepEqual(partClick({ mode: 'play', value: null, onEmbed: false, allowed: always }), { action: 'none' });
  for (const ref of HOSTILE_REFS) {
    const value = typeof ref === 'string' ? ref : null;
    assert.deepEqual(partClick({ mode: 'play', value, onEmbed: true, allowed: always }), { action: 'drop' }, String(value));
    assert.equal(partRefOf(value), null);
  }
});

test('frame: a fast stream of clicks sends one a second', () => {
  let now = 0;
  const allowed = createThrottle(PART_OPEN_INTERVAL_MS, () => now);
  const sent: string[] = [];
  for (let i = 0; i < 1_000; i += 1) {
    now += 1;
    const click = partClick({ mode: 'play', value: 'sales#revenue', onEmbed: true, allowed });
    if (click.action === 'send') sent.push(click.ref);
  }
  assert.equal(sent.length, 1);
  now += PART_OPEN_INTERVAL_MS;
  assert.equal(partClick({ mode: 'play', value: 'sales#revenue', onEmbed: true, allowed }).action, 'send');
});

const identity = { artboardId: 'home@laptop', nonce: 'n0nce-1234567890' };
const envelope = (body: Record<string, unknown>): Record<string, unknown> => ({ dc: BRIDGE_PROTOCOL_VERSION, ...identity, ...body });

test('page: open-part is accepted only from its own frame with its id and nonce, and only with a string ref of the pattern', () => {
  const frame = {};
  const good = envelope({ type: 'open-part', ref: 'sales#revenue' });
  assert.equal(acceptFrameMessage({ source: frame, data: good }, frame, identity)?.type, 'open-part');
  assert.equal(acceptFrameMessage({ source: {}, data: good }, frame, identity), null, 'another frame');
  assert.equal(acceptFrameMessage({ source: null, data: good }, frame, identity), null, 'no source');
  assert.equal(acceptFrameMessage({ source: frame, data: good }, null, identity), null, 'no frame yet');
  assert.equal(acceptFrameMessage({ source: frame, data: { ...good, nonce: 'other-nonce-123456' } }, frame, identity), null, 'another document');
  assert.equal(acceptFrameMessage({ source: frame, data: { ...good, dc: 2 } }, frame, identity), null, 'another protocol');
  for (const ref of HOSTILE_REFS) assert.equal(parseFrameMessage(envelope({ type: 'open-part', ref })), null, String(ref));
  assert.equal(parseFrameMessage(envelope({ type: 'open-part' })), null);
});

type Call = { key: string; slug: string };

const opener = (answer: (slug: string) => unknown, now: () => number = () => 0) => {
  const calls: Call[] = [];
  const opened: string[] = [];
  const client = {
    call: async (key: string, args: { params: { slug: string } }) => {
      calls.push({ key, slug: args.params.slug });
      const value = answer(args.params.slug);
      if (value instanceof Error) throw value;
      return value;
    },
  };
  const open = createPartOpener({
    // Safe: the test client answers only the one route the opener calls.
    client: client as unknown as Parameters<typeof createPartOpener>[0]['client'],
    open: async (slug) => {
      opened.push(slug);
      return 'opened';
    },
    now,
  });
  return { open, calls, opened };
};

const pageWith = (slug: string, parts: string[]) => ({ slug, definition: { parts: parts.map((id) => ({ id })) } });

test('page: the opener reads only the ref, re-checks it, and opens only a data page that has the part', async () => {
  let clock = 0;
  const rig = opener((slug) => (slug === 'sales' ? pageWith('sales', ['revenue']) : new ServiceError('not-found', 'gone', 404)), () => clock);
  for (const ref of HOSTILE_REFS) assert.equal(await rig.open(ref), 'refused', String(ref));
  assert.equal(rig.calls.length, 0, 'nothing is asked for a ref that is not one');

  // Extra fields on the message never reach the opener: the page passes `message.ref` only.
  const message = { ...envelope({ type: 'open-part', ref: 'sales#revenue' }), slug: '../../etc', url: 'https://evil.example', part: 'x' };
  const parsed = parseFrameMessage(message);
  assert.ok(parsed !== null && parsed.type === 'open-part');
  assert.equal(await rig.open(parsed.ref), 'opened');
  assert.deepEqual(rig.calls, [{ key: 'GET /data/:slug', slug: 'sales' }]);
  assert.deepEqual(rig.opened, ['sales']);

  clock += PART_OPEN_INTERVAL_MS;
  assert.equal(await rig.open('sales#nope'), 'gone', 'a part that is not on the page');
  clock += PART_OPEN_INTERVAL_MS;
  assert.equal(await rig.open('missing#revenue'), 'gone', 'a page that is not there');
  assert.deepEqual(rig.opened, ['sales']);
});

test('page: another type, a newer build or a design answer gone; a slug the service answers for another page is refused', async () => {
  let clock = 0;
  const rig = opener((slug) => {
    if (slug === 'design') return new ServiceError('conflict', "That item isn't a data page.", 409);
    if (slug === 'liar') return pageWith('sales', ['a']);
    return new ServiceError('bad-response', 'down', null);
  }, () => clock);
  assert.equal(await rig.open('design#a'), 'gone');
  clock += PART_OPEN_INTERVAL_MS;
  assert.equal(await rig.open('liar#a'), 'gone');
  clock += PART_OPEN_INTERVAL_MS;
  await assert.rejects(rig.open('down#a'), /down/, 'a failure that is not about the page reaches the caller');
  assert.deepEqual(rig.opened, []);
});

test('page: a very fast stream of open-part opens once', async () => {
  let clock = 0;
  const rig = opener(() => pageWith('sales', ['revenue']), () => clock);
  const answers = await Promise.all(Array.from({ length: 500 }, () => rig.open('sales#revenue')));
  assert.equal(answers.filter((one) => one === 'opened').length, 1);
  assert.equal(answers.filter((one) => one === 'busy').length, 499);
  assert.equal(rig.calls.length, 1);
  clock += PART_OPEN_INTERVAL_MS - 1;
  assert.equal(await rig.open('sales#revenue'), 'busy');
  clock += 1;
  assert.equal(await rig.open('sales#revenue'), 'opened');
});

test('pure: partTargetOf splits a ref into its slug and part', () => {
  assert.deepEqual(partTargetOf('sales-2026#by-region'), { slug: 'sales-2026', part: 'by-region' });
  assert.equal(partTargetOf('sales#by-region#x'), null);
});

/** A tiny element: `closest` walks up and matches the two selectors the bridge asks. */
class El {
  readonly tag: string;
  readonly attrs: Record<string, string>;
  readonly parent: El | null;
  constructor(tag: string, attrs: Record<string, string>, parent: El | null = null) {
    this.tag = tag;
    this.attrs = attrs;
    this.parent = parent;
  }
  getAttribute(name: string): string | null {
    return Object.hasOwn(this.attrs, name) ? (this.attrs[name] ?? null) : null;
  }
  private matches(selector: string): boolean {
    if (selector === PART_SELECTOR) return Object.hasOwn(this.attrs, 'data-dc-part');
    if (selector === LINK_SELECTOR) return ((this.tag === 'a' || this.tag === 'area') && Object.hasOwn(this.attrs, 'href')) || Object.hasOwn(this.attrs, 'data-dc-goto');
    throw new Error(`unknown selector ${selector}`);
  }
  closest(selector: string): El | null {
    for (let at: El | null = this; at !== null; at = at.parent) if (at.matches(selector)) return at;
    return null;
  }
}

test('frame: a part inside a link keeps the link (href or data-dc-goto); only an unlinked part sends open-part', () => {
  const always = (): boolean => true;
  const link = new El('a', { href: 'screens/checkout.html' });
  const linkedPicture = new El('img', {}, new El('picture', { 'data-dc-part': 'sales#revenue' }, link));
  const goto = new El('div', { 'data-dc-goto': 'checkout' });
  const gotoPicture = new El('img', {}, new El('picture', { 'data-dc-part': 'sales#revenue' }, goto));
  const loose = new El('img', {}, new El('picture', { 'data-dc-part': 'sales#revenue' }, new El('main', {})));
  for (const mode of ['play', 'present', 'edit'] as const) {
    const viaHref = routeClick(linkedPicture, mode, always);
    assert.equal(viaHref.kind, 'link', `${mode}: a part in <a href> navigates`);
    assert.equal(viaHref.kind === 'link' ? viaHref.target : null, link);
    const viaGoto = routeClick(gotoPicture, mode, always);
    assert.equal(viaGoto.kind === 'link' ? viaGoto.target : null, goto, `${mode}: a part in data-dc-goto navigates`);
  }
  assert.deepEqual(routeClick(loose, 'play', always), { kind: 'part', action: 'send', ref: 'sales#revenue' });
  assert.deepEqual(routeClick(loose, 'edit', always), { kind: 'none' });
  assert.deepEqual(routeClick(new El('p', {}), 'play', always), { kind: 'none' });
  assert.deepEqual(routeClick(null, 'play', always), { kind: 'none' });
});

test('page: what the user is told after a click on a part', () => {
  assert.equal(partOpenNotice('opened', 'rail'), null);
  assert.equal(partOpenNotice('busy', 'rail'), null, 'a click too soon says nothing');
  assert.equal(partOpenNotice('not-here', 'Open it from the rail.'), 'Open it from the rail.');
  assert.match(partOpenNotice('gone', 'rail') ?? '', /no longer in your Designs folder/);
  assert.match(partOpenNotice('refused', 'rail') ?? '', /part link/);
});
