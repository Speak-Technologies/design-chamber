// The embed map and its change relay (documentation/specs/phase-4-data-technical.md AD-D18): data slug → the designs
// and files that embed it; a data page's change becomes a `files` change (the user's, not the agent's) for exactly
// those files; one level only, so designs naming each other never loop; the map is bounded.
//
// Mutations that must turn these red (each run for WP-D7): drop the `isDesign` check; drop the `relaying` guard and
// the `isDesign` check together; drop the cap loop in `note`.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createChangeHub } from '../../../src/service/changes.ts';
import { createEmbedMap, relayEmbedChanges } from '../../../src/service/design-index.ts';
import type { ChangeEvent } from '../../../src/shared/types.ts';

test('embed map: notes per document, replaces on a new note, forgets a design, and is bounded', () => {
  const map = createEmbedMap(3);
  map.note('shop', 'screens/a.html', ['sales', 'costs']);
  map.note('shop', 'screens/b.html', ['sales']);
  map.note('blog', 'index.html', ['sales']);
  assert.deepEqual(map.embedders('sales'), [
    { slug: 'shop', files: ['screens/a.html', 'screens/b.html'] },
    { slug: 'blog', files: ['index.html'] },
  ]);
  map.note('shop', 'screens/a.html', []);
  assert.deepEqual(map.embedders('costs'), []);
  map.note('x', '1.html', ['sales']);
  map.note('y', '1.html', ['sales']);
  map.note('z', '1.html', ['sales']);
  assert.deepEqual(map.embedders('sales').map((one) => one.slug), ['x', 'y', 'z'], 'past the cap the oldest notes go');
  map.forget('y');
  assert.deepEqual(map.embedders('sales').map((one) => one.slug), ['x', 'z']);
  map.clear();
  assert.deepEqual(map.embedders('sales'), []);
});

test('embed relay: a data page change reaches its embedders as the user\'s files change; a design change is never relayed', () => {
  const hub = createChangeHub('embed-epoch');
  const events: ChangeEvent[] = [];
  hub.subscribe((event) => events.push(event));
  const map = createEmbedMap();
  const designs = new Set(['shop', 'blog']);
  const off = relayEmbedChanges({ hub, map, isDesign: (slug) => designs.has(slug) });
  map.note('shop', 'screens/home.html', ['sales']);
  map.note('blog', 'index.html', ['sales', 'shop']);

  hub.emit({ slug: 'sales', kind: 'data', dataChange: 'settings' });
  assert.deepEqual(
    events.slice(1).map((one) => [one.slug, one.kind, one.files, one.origin]),
    [
      ['shop', 'files', ['screens/home.html'], 'user'],
      ['blog', 'files', ['index.html'], 'user'],
    ],
  );

  // `blog` notes `shop` as a data slug (an embed naming a design): a change to the design `shop` is not relayed.
  events.length = 0;
  hub.emit({ slug: 'shop', kind: 'files', files: ['screens/home.html'] });
  assert.deepEqual(events.map((one) => one.slug), ['shop']);

  // Kinds that can't change a picture are not relayed.
  events.length = 0;
  hub.emit({ slug: 'sales', kind: 'thumb' });
  hub.emit({ slug: 'sales', kind: 'comments' });
  assert.equal(events.length, 2);

  // A removed design embeds nothing any more; a root change forgets everything.
  hub.emit({ slug: 'blog', kind: 'removed' });
  assert.deepEqual(map.embedders('sales').map((one) => one.slug), ['shop']);
  hub.emit({ slug: null, kind: 'root' });
  assert.deepEqual(map.embedders('sales'), []);
  off();
});

test('embed relay: two items naming each other never loop, even when neither is known as a design yet', () => {
  const hub = createChangeHub('embed-loop');
  let count = 0;
  hub.subscribe(() => {
    count += 1;
    if (count > 50) throw new Error('loop');
  });
  const map = createEmbedMap();
  const off = relayEmbedChanges({ hub, map, isDesign: () => false });
  map.note('a', 'index.html', ['b']);
  map.note('b', 'index.html', ['a']);
  hub.emit({ slug: 'a', kind: 'files', files: ['index.html'] });
  // The event, and one relay to `b`; the relay's own event is not relayed back.
  assert.equal(count, 2);
  // A design that embeds itself is not told about itself.
  map.note('c', 'index.html', ['c']);
  count = 0;
  hub.emit({ slug: 'c', kind: 'files', files: ['index.html'] });
  assert.equal(count, 1);
  off();
});

test('embed relay: never throws into the hub; with no embedders the design index is not even asked', () => {
  const hub = createChangeHub('embed-throw');
  const map = createEmbedMap();
  let asked = 0;
  const off = relayEmbedChanges({
    hub,
    map,
    isDesign: () => {
      asked += 1;
      throw new Error('index not ready');
    },
  });
  assert.doesNotThrow(() => hub.emit({ slug: 'sales', kind: 'files', files: ['data.json'] }));
  assert.equal(asked, 0);
  map.note('shop', 'index.html', ['sales']);
  const seen: string[] = [];
  hub.subscribe((event) => seen.push(String(event.slug)));
  assert.doesNotThrow(() => hub.emit({ slug: 'sales', kind: 'files', files: ['data.json'] }));
  assert.deepEqual(seen, ['sales'], 'an index that cannot answer relays nothing');
  off();
});
