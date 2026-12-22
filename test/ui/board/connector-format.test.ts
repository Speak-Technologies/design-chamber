// The formatting row's connector controls: what they show for a selection, and the heads a choice of ends gives.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { BoardItem } from '../../../src/shared/board/schema.ts';
import { arrowPatch, lineTargets, lineValues } from '../../../src/ui/whiteboard/chrome/format-model.ts';
import { applyStyleOps } from '../../../src/ui/model/board/tools/style.ts';

const line = (id: string, more: Record<string, unknown> = {}): BoardItem => ({ id, type: 'connector', from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, ...more }) as BoardItem;

test('line controls show only when nothing but connectors is selected', () => {
  assert.deepEqual(lineTargets([line('a'), line('b', { lock: true })]).map((i) => i.id), ['a']);
  assert.deepEqual(lineTargets([line('a'), { id: 's', type: 'sticky' } as BoardItem]), []);
});

test('the values are what is drawn: no heads saved means an arrow at the end, a solid medium line', () => {
  assert.deepEqual(lineValues([line('a')]), { arrows: 'end', dashed: false, weight: 2 });
  assert.deepEqual(lineValues([line('a', { heads: { start: 'arrow', end: 'arrow' }, line: { style: 'dashed', weight: 4 } })]), { arrows: 'both', dashed: true, weight: 4 });
  assert.deepEqual(lineValues([line('a'), line('b', { heads: { end: 'none' }, line: { weight: 1 } })]), { arrows: null, dashed: false, weight: null });
});

test('a single connector keeps its kind of head when the ends change', () => {
  assert.deepEqual(arrowPatch('both', [line('a', { heads: { end: 'filled' } })]), { headStart: 'filled', headEnd: 'filled' });
  assert.deepEqual(arrowPatch('start', [line('a', { heads: { end: 'none' } })]), { headStart: 'arrow', headEnd: 'none' });
  assert.deepEqual(arrowPatch('none', [line('a'), line('b')]), { headStart: 'none', headEnd: 'none' });
});

test('the choices save in the fields older builds already read, keeping the others', () => {
  const item = line('a', { line: { color: 'blue', extra: 1 }, heads: { start: 'none', end: 'arrow' } });
  assert.deepEqual(applyStyleOps([item], { lineStyle: 'dashed', weight: 4 }), [{ op: 'set', id: 'a', props: { line: { color: 'blue', extra: 1, weight: 4, style: 'dashed' } } }]);
  assert.deepEqual(applyStyleOps([item], arrowPatch('both', [item])), [{ op: 'set', id: 'a', props: { heads: { start: 'arrow', end: 'arrow' } } }]);
});
