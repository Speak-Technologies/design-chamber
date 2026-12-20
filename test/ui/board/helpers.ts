// Small builders for the board model tests: view items, a table and its spatial index from a list.

import type { Frame, Point } from '../../../src/ui/model/board/geometry.ts';
import { frameAabb } from '../../../src/ui/model/board/geometry.ts';
import { createGridIndex } from '../../../src/shared/board/spatial.ts';
import type { SpatialIndex } from '../../../src/ui/model/board/grid-index.ts';
import { buildItemTable, type HitShape, type ItemTable, type ViewItem } from '../../../src/ui/model/board/view-items.ts';

type ItemSpec = Partial<Omit<ViewItem, 'frame' | 'id'>> & { id: string; x?: number; y?: number; w?: number; h?: number; rotation?: number };

export const item = (spec: ItemSpec, z = 0): ViewItem => {
  const frame: Frame = { x: spec.x ?? 0, y: spec.y ?? 0, w: spec.w ?? 100, h: spec.h ?? 100, rotation: spec.rotation ?? 0 };
  const hit: HitShape = spec.hit ?? { kind: 'box' };
  return {
    id: spec.id,
    type: spec.type ?? 'sticky',
    frame,
    aabb: spec.aabb ?? frameAabb(frame),
    z: spec.z ?? z,
    locked: spec.locked ?? false,
    parent: spec.parent ?? null,
    hit,
    ...(spec.ends ? { ends: spec.ends } : {}),
  };
};

export const line = (id: string, points: Point[], ends: string[] = [], width = 2): ViewItem => {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  return { id, type: 'connector', frame: { ...box, rotation: 0 }, aabb: box, z: 0, locked: false, parent: null, hit: { kind: 'line', points, width }, ends };
};

export const board = (items: ViewItem[]): { table: ItemTable; index: SpatialIndex } => {
  const withZ = items.map((it, z) => ({ ...it, z }));
  const table = buildItemTable(withZ);
  const index = createGridIndex();
  for (const it of withZ) index.set(it.id, it.aabb);
  return { table, index };
};

export const near = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps;
