// Hostile and ordinary data for the chrome's tests and the visual scenarios (WP-W1-E3). Everything an agent can write
// into a board file and the chrome then shows: page titles, item text, section titles, alt text, clash labels, reasons.
// The chrome must show all of it as text: no element, no handler, no script, no control character, no 100 KB line.

import type { TypedComment } from '../../../src/shared/artifact-types.ts';
import type { BoardItem, BoardPage } from '../../../src/shared/board/schema.ts';

// Built from code points: no invisible character sits in this file.
const RLO = String.fromCodePoint(0x202e);
const PDF = String.fromCodePoint(0x202c);
const LS = String.fromCodePoint(0x2028);
const NUL = String.fromCodePoint(0);

/** Strings that would do harm if any of them were parsed as markup or trusted as a name. */
export const HOSTILE_STRINGS: readonly string[] = Object.freeze([
  '<img src=x onerror="window.__pwned=1">',
  '<script>window.__pwned=1</script>',
  '"><svg onload=window.__pwned=1>',
  'javascript:window.__pwned=1',
  '</div><button id="evil">Pay now</button>',
  `${RLO}evil.png${PDF}`,
  `line one\nline two${LS}line three${NUL} nul`,
  `${'long '.repeat(20_000)}`,
  '&lt;b&gt;entity&lt;/b&gt; ${7*7} {{7*7}} %s %d',
  '',
  '   ',
]);

export const hostileItems = (): BoardItem[] => [
  { id: 'h_sticky', type: 'sticky', color: '<b>yellow</b>', text: HOSTILE_STRINGS[0] ?? '' },
  { id: 'h_text', type: 'text', text: { blocks: [{ type: 'p', runs: [{ t: HOSTILE_STRINGS[1] ?? '' }, { t: HOSTILE_STRINGS[2] ?? '', b: true }] }] } },
  { id: 'h_section', type: 'section', title: HOSTILE_STRINGS[4] ?? '' },
  { id: 'h_member', type: 'sticky', in: 'h_section', text: HOSTILE_STRINGS[5] ?? '' },
  { id: 'h_conn', type: 'connector', from: { item: 'h_sticky' }, to: { item: 'h_gone' }, label: HOSTILE_STRINGS[6] ?? '' },
  { id: 'h_image', type: 'image', src: 'assets/x.png', alt: HOSTILE_STRINGS[7] ?? '' },
  { id: 'h_unknown', type: HOSTILE_STRINGS[2] ?? 'x' },
  { id: 'h_shape', type: 'shape', shape: HOSTILE_STRINGS[3] ?? '', text: HOSTILE_STRINGS[8] ?? '' },
];

export const hostilePageOf = (title: string): BoardPage => ({ id: 'p_hostile', title, items: hostileItems() });

const NOW = '2026-12-20T10:00:00.000Z';

export const comment = (id: string, anchor: Record<string, unknown>, extra: Partial<TypedComment> = {}): TypedComment => ({
  id,
  anchor: anchor as TypedComment['anchor'],
  body: 'Make this shorter',
  status: 'open',
  created: NOW,
  sentAt: null,
  sentVersion: null,
  ...extra,
});

/** Anchors an agent or a broken file could leave behind. */
export const hostileAnchors: Array<Record<string, unknown>> = [
  { kind: 'item', page: 'p1', id: 'a', rect: { x: Number.NaN, y: 0, w: 10, h: 10 }, point: { x: 0.5, y: 0.5 }, text: '' },
  { kind: 'item', page: 'p1', id: 'a', rect: { x: 0, y: 0, w: Infinity, h: 10 }, point: { x: 0.5, y: 0.5 }, text: '' },
  { kind: 'item', page: 'p1', id: 'a', rect: { x: '0', y: 0, w: 10, h: 10 }, point: { x: 0.5, y: 0.5 }, text: '' },
  { kind: 'banana', page: 'p1', rect: { x: 0, y: 0, w: 10, h: 10 } },
  { kind: 'item', page: 7, rect: { x: 0, y: 0, w: 10, h: 10 } },
  { kind: 'item', page: 'p1' },
  {},
];
