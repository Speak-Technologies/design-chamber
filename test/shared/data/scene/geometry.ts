// Helpers for the data scene tests: walk a scene and check that every number is finite and every primitive, text
// box and mark sits inside the scene.

import { SCENE_TEXT_MAX } from '../../../../src/shared/data/scene/text-width.ts';
import type { PathCommand, Scene, ScenePrim, SceneText } from '../../../../src/shared/data/scene/types.ts';

export const flat = (items: readonly ScenePrim[]): ScenePrim[] => items.flatMap((p) => (p.t === 'group' ? [p, ...flat(p.children)] : [p]));
export const texts = (scene: Scene): SceneText[] => flat(scene.items).filter((p): p is SceneText => p.t === 'text');

const EPS = 0.51;

/** Every problem with the scene's geometry, as sentences (empty when it is sound). */
export const geometryProblems = (scene: Scene): string[] => {
  const out: string[] = [];
  const W = scene.width;
  const H = scene.height;
  if (!Number.isFinite(W) || !Number.isFinite(H) || W < 0 || H < 0) return [`bad scene size ${W}x${H}`];
  const inX = (x: number): boolean => Number.isFinite(x) && x >= -EPS && x <= W + EPS;
  const inY = (y: number): boolean => Number.isFinite(y) && y >= -EPS && y <= H + EPS;
  const pt = (what: string, x: number, y: number): void => {
    if (!inX(x) || !inY(y)) out.push(`${what} point ${x},${y} outside ${W}x${H}`);
  };
  for (const p of flat(scene.items)) {
    switch (p.t) {
      case 'rect':
        if (!(p.w >= 0) || !(p.h >= 0)) out.push(`rect size ${p.w}x${p.h}`);
        pt('rect', p.x, p.y);
        pt('rect end', p.x + p.w, p.y + p.h);
        break;
      case 'line':
        pt('line', p.x1, p.y1);
        pt('line', p.x2, p.y2);
        if (!Number.isFinite(p.width)) out.push('line width');
        break;
      case 'circle':
        pt('circle', p.cx - p.r, p.cy - p.r);
        pt('circle', p.cx + p.r, p.cy + p.r);
        break;
      case 'path':
        for (const c of p.d as PathCommand[]) {
          if (c[0] === 'M' || c[0] === 'L') pt('path', c[1], c[2]);
          if (c[0] === 'A') {
            pt('arc', c[6], c[7]);
            if (!Number.isFinite(c[1]) || !Number.isFinite(c[2])) out.push('arc radius');
          }
        }
        break;
      case 'text': {
        if (!Number.isFinite(p.w) || !Number.isFinite(p.size)) out.push(`text numbers ${p.w} ${p.size}`);
        const left = p.anchor === 'start' ? p.x : p.anchor === 'middle' ? p.x - p.w / 2 : p.x - p.w;
        if (!inX(left) || !inX(left + p.w)) out.push(`text "${p.text.slice(0, 20)}" spans ${left}..${left + p.w} outside width ${W}`);
        if (!inY(p.y) || !inY(p.y - p.size * 0.78)) out.push(`text "${p.text.slice(0, 20)}" baseline ${p.y} outside height ${H}`);
        if (Array.from(p.text).length > SCENE_TEXT_MAX + 1) out.push(`text over the cap: ${p.text.length}`);
        if (Array.from(p.full).length > SCENE_TEXT_MAX * 2) out.push(`full text over the cap: ${p.full.length}`);
        break;
      }
      case 'group':
        break;
    }
  }
  for (const m of scene.marks) {
    pt('mark', m.x, m.y);
    pt('mark end', m.x + m.w, m.y + m.h);
    if (m.label.length > 600 || m.value.length > 600) out.push('mark text over the cap');
  }
  return out;
};
