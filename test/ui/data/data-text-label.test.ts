// A text part's accessible name says its values, not the agent's placeholders (browser pass item 11).

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { TextNode } from '../../../src/shared/data/types.ts';
import { textPartLabel } from '../../../src/ui/model/data-view-model.ts';

const ref = { part: 'intro', slot: 'value', key: { column: 'orders' } } as unknown as Extract<TextNode, { t: 'value' }>['ref'];
const nodes: TextNode[] = [
  { t: 'text', text: 'We took ', bold: false, italic: false },
  { t: 'value', formula: 'orders', value: 1234, reason: null, format: { type: 'number' }, ref, bold: true, italic: false },
  { t: 'text', text: ' orders.', bold: false, italic: false },
];
const fmt = { locale: 'en-GB', timeZone: 'UTC' };

test('the name is the text as shown, with the values worked out', () => {
  const label = textPartLabel({ kind: 'text', label: 'We took {{orders}} orders., text.', text: ['We took {{orders}} orders.'] }, nodes, fmt);
  assert.equal(label, 'We took 1,234 orders., text.');
  assert.doesNotMatch(label, /\{\{/);
});

test('a value that can’t be worked out says so, and the plan’s label stands without nodes or for other kinds', () => {
  const blank: TextNode[] = [{ ...(nodes[1] as Extract<TextNode, { t: 'value' }>), value: null, reason: 'No rows yet.' }];
  const none = textPartLabel({ kind: 'text', label: '{{orders}}, text.', text: ['{{orders}}'] }, blank, fmt);
  assert.doesNotMatch(none, /\{\{/);
  assert.match(none, /, text\.$/);
  assert.equal(textPartLabel({ kind: 'text', label: 'Plain, text.', text: ['Plain'] }, null, fmt), 'Plain, text.');
  assert.equal(textPartLabel({ kind: 'number', label: 'Revenue, number.', text: [] }, nodes, fmt), 'Revenue, number.');
});
