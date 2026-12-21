// The donut legend at any card size: no two legend texts overlap, the list is cut to what fits, and "+N more" has its
// own row below the last entry that is drawn (and is counted inside the rows that fit).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { layoutPart } from '../../../../src/shared/data/scene/layout.ts';
import type { Scene, SceneGroup, SceneText } from '../../../../src/shared/data/scene/types.ts';
import { donutInput } from './fixtures.ts';
import { flat, geometryProblems } from './geometry.ts';

const SIX = donutInput({
  slices: [
    { label: 'Desk lamp', value: 40 },
    { label: 'Standing desk', value: 30 },
    { label: 'Monitor arm', value: 20 },
    { label: 'Chair with a long name that will not fit', value: 15 },
    { label: 'Cable tray', value: 10 },
    { label: 'Footrest', value: 5 },
  ],
});
const TWELVE = donutInput({ slices: Array.from({ length: 13 }, (_, i) => ({ label: `Product number ${i + 1}`, value: 100 - i })) });

const legendTexts = (scene: Scene): SceneText[] =>
  scene.items.filter((p): p is SceneGroup => p.t === 'group' && p.k === 'legend').flatMap((g) => flat(g.children).filter((c): c is SceneText => c.t === 'text'));

const box = (t: SceneText) => {
  const left = t.anchor === 'start' ? t.x : t.anchor === 'middle' ? t.x - t.w / 2 : t.x - t.w;
  return { left, right: left + t.w, top: t.y - t.size * 0.78, bottom: t.y + t.size * 0.22 };
};
const overlap = (a: SceneText, b: SceneText): boolean => {
  const p = box(a);
  const q = box(b);
  return p.left < q.right - 0.01 && q.left < p.right - 0.01 && p.top < q.bottom - 0.01 && q.top < p.bottom - 0.01;
};

/** Every rule on one scene, as sentences (empty when sound). */
const problems = (scene: Scene, total: number): string[] => {
  const out: string[] = [];
  const list = legendTexts(scene);
  for (let i = 0; i < list.length; i += 1) for (let j = i + 1; j < list.length; j += 1) if (overlap(list[i] as SceneText, list[j] as SceneText)) out.push(`"${list[i]?.text}" over "${list[j]?.text}"`);
  const more = list.filter((t) => /^\+\d+ more$/.test(t.text));
  const entries = list.filter((t) => !/^\+\d+ more$/.test(t.text));
  if (more.length > 1) out.push('more than one "+N more"');
  const note = more[0];
  if (note !== undefined) {
    const left = total - entries.length;
    if (note.text !== `+${left} more`) out.push(`"${note.text}" but ${left} are not listed`);
    const last = Math.max(...entries.map((t) => box(t).bottom), -Infinity);
    // With room for a single row (a very short card) the note follows the entries along that row instead.
    const oneRow = new Set(entries.map((t) => t.y)).size <= 1 && entries.every((t) => t.y === note.y);
    if (entries.length > 0 && !(box(note).top >= last - 0.01) && !(oneRow && box(note).left >= Math.max(...entries.map((t) => box(t).right)) - 0.01)) out.push(`"${note.text}" is not below the last entry`);
  } else if (entries.length !== total) out.push(`${total - entries.length} entries are missing and nothing says so`);
  out.push(...geometryProblems(scene));
  return out;
};

describe('the donut legend never overlaps', () => {
  test('a sweep of card sizes, side and below, six slices and thirteen (eight drawn: seven and Other)', () => {
    for (const [name, input, total] of [['six', SIX, 6], ['thirteen', TWELVE, 8]] as const) {
      for (let w = 150; w <= 1400; w += w < 500 ? 10 : 100) {
        for (let h = 60; h <= 420; h += 6) {
          const scene = layoutPart(input, { width: w, height: h, locale: 'en-US' });
          if (scene.state === 'empty') continue;
          assert.deepEqual(problems(scene, total), [], `${name} ${w}x${h}`);
        }
      }
    }
  });

  test('the named card sizes: phone, rail and a short wide card', () => {
    for (const [w, h] of [[358, 220], [358, 160], [358, 110], [288, 200], [288, 140], [1400, 120], [1400, 100], [1400, 160], [700, 90]] as const) {
      const scene = layoutPart(SIX, { width: w, height: h, locale: 'en-US' });
      if (scene.state === 'empty') continue;
      assert.deepEqual(problems(scene, 6), [], `${w}x${h}`);
    }
  });

  test('a short wide card lists every entry it has the height for, not three', () => {
    const scene = layoutPart(SIX, { width: 1400, height: 150, locale: 'en-US' });
    const entries = legendTexts(scene).filter((t) => !/^\+\d+ more$/.test(t.text));
    assert.ok(entries.length >= 5, `listed ${entries.length}`);
  });

  test('when entries are left over, "+N more" is the last row and the rest are cut to fit above it', () => {
    // A picture at a fixed size: 1400 by 85 now names all six in one row under the ring, so a narrow one is used.
    const scene = layoutPart(SIX, { width: 300, height: 85, locale: 'en-US' });
    const list = legendTexts(scene);
    const more = list.find((t) => /^\+\d+ more$/.test(t.text));
    assert.ok(more !== undefined, 'something is cut');
    assert.ok(list.filter((t) => t !== more).every((t) => t.y < (more?.y ?? 0)));
    assert.ok(scene.measures.legendLines >= 6, 'the check still counts the rows every entry wanted');
  });
});
