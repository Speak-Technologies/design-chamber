// Board pages for the render and input tests and the E1 dev scenario: a small demo of every W1 item, the seeded
// 3,000-item reference board of WB AD-13 (W1 items drawn, later types as placeholders), and a hostile page whose
// text is markup and 100 KB strings (it must draw as text and nothing else).

import type { BoardItem, BoardPage } from '../../../src/shared/board/schema.ts';

/** Mulberry32: a small seeded generator, so the reference board is the same on every run. */
export const seeded = (seed: number): (() => number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const COLORS = ['yellow', 'orange', 'pink', 'green', 'blue', 'purple', 'gray', 'white'];
const WORDS = 'pricing plans onboarding churn retention survey ideas risks roadmap launch beta feedback metrics growth pilot design research users sketch flow'.split(' ');

export const demoPage = (): BoardPage => ({
  id: 'p_demo',
  title: 'Demo',
  items: [
    { id: 'sec_ideas', type: 'section', x: 40, y: 80, w: 760, h: 520, title: 'Ideas', color: 'gray' },
    { id: 'st_1', type: 'sticky', x: 80, y: 120, w: 200, h: 200, text: 'Pricing tiers: free, team, business', color: 'yellow', in: 'sec_ideas' },
    { id: 'st_2', type: 'sticky', x: 320, y: 120, w: 200, h: 200, text: 'Onboarding checklist', color: 'pink', in: 'sec_ideas' },
    { id: 'st_3', type: 'sticky', x: 560, y: 120, w: 200, h: 200, text: 'Ask five customers about churn', color: 'green', in: 'sec_ideas' },
    { id: 'st_4', type: 'sticky', x: 80, y: 360, w: 200, h: 200, text: 'Locked note', color: 'blue', in: 'sec_ideas', lock: true },
    { id: 'st_5', type: 'sticky', x: 330, y: 360, w: 200, h: 200, text: 'Turned sticky', color: 'orange', rotation: -8, in: 'sec_ideas' },
    { id: 'sh_rect', type: 'shape', shape: 'rect', x: 900, y: 120, w: 180, h: 110, text: 'Rectangle', color: 'blue' },
    { id: 'sh_round', type: 'shape', shape: 'rounded', x: 1140, y: 120, w: 180, h: 110, text: 'Rounded', color: 'purple' },
    { id: 'sh_ell', type: 'shape', shape: 'ellipse', x: 900, y: 300, w: 180, h: 120, text: 'Ellipse', fill: 'outline', color: 'green' },
    { id: 'sh_dia', type: 'shape', shape: 'diamond', x: 1140, y: 290, w: 180, h: 140, text: 'Diamond', color: 'yellow' },
    { id: 'cn_1', type: 'connector', from: { item: 'sh_rect' }, to: { item: 'sh_round' }, heads: { end: 'arrow' } },
    { id: 'cn_2', type: 'connector', from: { item: 'sh_rect' }, to: { item: 'sh_ell' }, route: 'elbow', label: 'next', line: { style: 'dashed' } },
    { id: 'cn_3', type: 'connector', from: { item: 'st_3' }, to: { x: 1000, y: 560 }, heads: { end: 'arrow' } },
    { id: 'tx_title', type: 'text', x: 40, y: -40, w: 600, h: 48, text: 'Board render check', size: 'xl' },
    { id: 'tx_body', type: 'text', x: 900, y: 480, w: 420, h: 90, text: 'Plain text wraps inside its width and never becomes markup.', size: 'm' },
    { id: 'im_1', type: 'image', x: 900, y: 600, w: 240, h: 160, src: 'assets/photo.png' },
    { id: 'zz_future', type: 'hologram', x: 1180, y: 600, w: 160, h: 160 },
  ] as BoardItem[],
});

/** The reference board (AD-13): 3,000 items, the W1 types drawn, the rest placeholders. */
export const referencePage = (count = 3000, seed = 7): BoardPage => {
  const rand = seeded(seed);
  const items: BoardItem[] = [];
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)] as T;
  const sentence = (n: number): string => Array.from({ length: n }, () => pick(WORDS)).join(' ');
  // A 60-column grid of 240-unit cells, so a zoomed-out view holds about a thousand items.
  const cols = 60;
  let cell = 0;
  const place = (): { x: number; y: number } => {
    const at = { x: (cell % cols) * 240 + Math.floor(rand() * 20), y: Math.floor(cell / cols) * 240 + Math.floor(rand() * 20) };
    cell += 1;
    return at;
  };
  const plan: Array<[string, number]> = [
    ['sticky', Math.round(count * 0.5)],
    ['shape', Math.round(count * 0.1667)],
    ['text', Math.round(count * 0.1167)],
    ['stroke', Math.round(count * 0.0667)],
    ['image', Math.round(count * 0.0167)],
  ];
  const connectors = count - plan.reduce((n, [, c]) => n + c, 0);
  let n = 0;
  for (const [type, c] of plan) {
    for (let i = 0; i < c; i += 1) {
      const id = `${type.slice(0, 2)}_${n++}`;
      const at = place();
      if (type === 'sticky') items.push({ id, type, ...at, w: 200, h: 200, color: pick(COLORS), text: sentence(3 + Math.floor(rand() * 8)) } as BoardItem);
      else if (type === 'shape') items.push({ id, type, ...at, w: 200, h: 120, shape: pick(['rect', 'rounded', 'ellipse', 'diamond']), color: pick(COLORS), text: sentence(2) } as BoardItem);
      else if (type === 'text') items.push({ id, type, ...at, w: 220, h: 80, text: sentence(6), size: 'm' } as BoardItem);
      else if (type === 'stroke') items.push({ id, type, ...at, w: 200, h: 200, points: [0, 0, 0.5, 100, 100, 0.5] } as BoardItem);
      else items.push({ id, type, ...at, w: 200, h: 150, src: 'assets/p.png' } as BoardItem);
    }
  }
  const targets = items.filter((i) => i.type === 'sticky' || i.type === 'shape');
  for (let i = 0; i < connectors; i += 1) {
    const a = targets[Math.floor(rand() * targets.length)];
    // Link to a near neighbour so connectors are short, as on a real board.
    const b = targets[Math.min(targets.length - 1, Math.max(0, targets.indexOf(a as BoardItem) + 1 + Math.floor(rand() * 3)))];
    if (!a || !b) continue;
    items.push({ id: `cn_${n++}`, type: 'connector', from: { item: a.id }, to: { item: b.id }, heads: { end: 'arrow' }, route: rand() < 0.3 ? 'elbow' : 'straight' } as BoardItem);
  }
  return { id: 'p_reference', title: 'Reference', items };
};

/** Markup, script and very long strings as board text: all of it must draw as text and create no element. */
export const HOSTILE_TEXT = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script>';
export const hostilePage = (): BoardPage => {
  const long = `${'A very long sticky text that keeps going '.repeat(2600)}END`;
  return {
    id: 'p_hostile',
    title: '<b onmouseover=alert(1)>Hostile</b>',
    items: [
      { id: '__proto__', type: 'sticky', x: 0, y: 0, w: 240, h: 240, text: HOSTILE_TEXT, color: 'pink' },
      { id: 'constructor', type: 'text', x: 280, y: 0, w: 420, h: 200, text: `${HOSTILE_TEXT}\n<iframe src="javascript:alert(1)"></iframe>`, size: 'm' },
      { id: 'st_long', type: 'sticky', x: 0, y: 280, w: 240, h: 240, text: long, color: 'yellow' },
      { id: 'tx_long', type: 'text', x: 280, y: 280, w: 420, h: 400, text: long.replace(/ /g, ''), size: 's' },
      { id: 'sec_x', type: 'section', x: 760, y: 40, w: 400, h: 300, title: '<svg onload=alert(1)>' },
      { id: 'sh_x', type: 'shape', x: 800, y: 100, w: 200, h: 120, shape: 'rect', text: { blocks: [{ type: 'p', runs: [{ t: '<a href="javascript:alert(1)">click</a>', link: 'javascript:alert(1)' }] }] } },
      { id: 'cn_x', type: 'connector', from: { item: 'sh_x' }, to: { x: 1100, y: 400 }, label: '<img src=x onerror=alert(1)>' },
      { id: 'xx', type: '<script>', x: 760, y: 400, w: 200, h: 120 },
      { id: 'bidi', type: 'text', x: 0, y: 720, w: 600, h: 60, text: 'Safe\u202etxt.exe\u200b and \u0007 bell', size: 'm' },
    ] as BoardItem[],
  };
};
