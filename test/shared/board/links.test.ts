// Links inside a board (src/shared/board/links.ts): parsing, resolving against the board by id (renamed, moved and deleted
// targets), the camera target, every link on a board, set-link ops, the `@` picker, and cycles.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { applyOps, invertOps } from '../../../src/shared/board/ops.ts';
import {
  brokenLinks,
  collectLinks,
  copyLinkHref,
  indexBoard,
  ITEM_GONE_SENTENCE,
  itemLabel,
  LINK_BAD_SENTENCE,
  LINK_SELF_SENTENCE,
  linkCandidates,
  linkHref,
  linksIntoPage,
  linksTo,
  PAGE_GONE_SENTENCE,
  parseLinkTarget,
  resolveLink,
  setItemLinkOps,
} from '../../../src/shared/board/links.ts';
import type { BoardFile } from '../../../src/shared/board/schema.ts';
import { board, int, page, pick, rng } from './helpers.ts';

const doc = (): BoardFile =>
  board([
    page('p1', [
      { id: 'sec', type: 'section', title: 'Pricing ideas', x: 0, y: 0, w: 500, h: 500 },
      { id: 'st', type: 'sticky', in: 'sec', text: 'Check the numbers with finance', link: '#page:p2' },
      { id: 'tx', type: 'text', text: { blocks: [{ type: 'p', runs: [{ t: 'see ' }, { t: 'the plan', link: '#item:sec' }, { t: ' and ' }, { t: 'Page two', mention: { page: 'p2' } }, { t: ' and ' }, { t: 'a sticky', mention: { item: 'st', page: 'p1' } }, { t: ' or ' }, { t: 'web', link: 'https://example.com/a' }, { t: ' bad', link: 'javascript:alert(1)' }] }] } },
      { id: 'tb', type: 'table', rows: [['x', { text: { blocks: [{ type: 'p', runs: [{ t: 'to p3', link: '#page:p3' }] }] } }]] },
      { id: 'mm', type: 'mindmap', root: { id: 't1', text: 'root', children: [{ id: 't2', text: { blocks: [{ type: 'p', runs: [{ t: 'gone', link: '#item:ghost' }] }] } }] } },
    ]),
    page('p2', [{ id: 'hid', type: 'section', title: 'Hidden', hidden: true }, { id: 'deep', type: 'sticky', in: 'hid', text: 'deep one' }, { id: 'back', type: 'sticky', text: 'back', link: '#item:st' }]),
    page('p3', [], { parent: 'p2' }),
  ]);

describe('parse and write', () => {
  test('keeps page, item and web links; everything else is text', () => {
    assert.deepEqual(parseLinkTarget('#page:p1'), { kind: 'page', id: 'p1' });
    assert.deepEqual(parseLinkTarget('#item:a_b-1'), { kind: 'item', id: 'a_b-1' });
    assert.deepEqual(parseLinkTarget('https://example.com/x?y=1'), { kind: 'url', url: 'https://example.com/x?y=1' });
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', '#page:', '#item:a b', '#other:x', '', 5, null, undefined, 'https://u:p@h.com', '//host/x']) assert.equal(parseLinkTarget(bad), null, String(bad));
  });

  test('linkHref and copyLinkHref write what parse reads', () => {
    assert.equal(copyLinkHref('item', 'st'), '#item:st');
    assert.equal(linkHref({ kind: 'page', id: 'p2' }), '#page:p2');
    assert.deepEqual(parseLinkTarget(copyLinkHref('page', 'p2')), { kind: 'page', id: 'p2' });
  });
});

describe('resolve', () => {
  test('a page link answers the page with the camera target', () => {
    assert.deepEqual(resolveLink(doc(), '#page:p2'), { state: 'page', page: 'p2', title: 'Page p2', goTo: { page: 'p2', item: null, topic: null, reveal: null } });
  });

  test('an item link names the page it is on now and a label', () => {
    assert.deepEqual(resolveLink(doc(), '#item:st'), { state: 'item', page: 'p1', item: 'st', label: 'Check the numbers with finance', goTo: { page: 'p1', item: 'st', topic: null, reveal: null } });
    const section = resolveLink(doc(), '#item:sec');
    assert.equal(section.state === 'item' ? section.label : '', 'Pricing ideas');
  });

  test('an item inside a hidden section says which section to open first', () => {
    const r = resolveLink(doc(), '#item:deep');
    assert.equal(r.state === 'item' ? r.goTo.reveal : 'x', 'hid');
  });

  test('a topic link goes to its mind map and names the topic', () => {
    const r = resolveLink(doc(), '#item:t2');
    assert.deepEqual(r.state === 'item' ? r.goTo : null, { page: 'p1', item: 'mm', topic: 't2', reveal: null });
  });

  test('web addresses are external, odd values are text, and nothing is fetched or followed', () => {
    assert.deepEqual(resolveLink(doc(), 'https://example.com/a'), { state: 'external', url: 'https://example.com/a' });
    assert.deepEqual(resolveLink(doc(), 'javascript:1'), { state: 'text' });
    assert.deepEqual(resolveLink(doc(), 42), { state: 'text' });
  });

  test('a deleted page or item is a broken state with its sentence, and Undo brings it back', () => {
    const b = doc();
    assert.deepEqual(resolveLink(b, '#page:nope'), { state: 'broken', kind: 'page', id: 'nope', sentence: PAGE_GONE_SENTENCE });
    assert.deepEqual(resolveLink(b, '#item:nope'), { state: 'broken', kind: 'item', id: 'nope', sentence: ITEM_GONE_SENTENCE });
    const ops = [{ op: 'page-remove' as const, id: 'p2' }];
    const after = applyOps(b, ops).board;
    assert.equal(resolveLink(after, '#page:p2').state, 'broken');
    assert.equal(resolveLink(applyOps(after, invertOps(b, ops)).board, '#page:p2').state, 'page');
  });

  test('a renamed page and a retitled section keep working and show the new name', () => {
    const renamed = applyOps(doc(), [{ op: 'page-set', id: 'p2', props: { title: 'Roadmap' } }, { op: 'set', id: 'sec', props: { title: 'Costs' } }]).board;
    const page2 = resolveLink(renamed, '#page:p2');
    assert.equal(page2.state === 'page' ? page2.title : '', 'Roadmap');
    const sec = resolveLink(renamed, '#item:sec');
    assert.equal(sec.state === 'item' ? sec.label : '', 'Costs');
  });

  test('an item moved to another page is found there', () => {
    const moved = applyOps(doc(), [{ op: 'move-to-page', id: 'st', page: 'p3' }]).board;
    const r = resolveLink(moved, '#item:st');
    assert.equal(r.state === 'item' ? r.page : '', 'p3');
  });

  test('links that point at each other, at themselves or round a loop resolve in one hop', () => {
    const loop = board([page('p1', [{ id: 'a', type: 'sticky', link: '#item:b' }, { id: 'b', type: 'sticky', link: '#item:a' }, { id: 'c', type: 'sticky', link: '#item:c' }, { id: 'h1', type: 'section', in: 'h2', hidden: true }, { id: 'h2', type: 'section', in: 'h1', hidden: true }, { id: 'x', type: 'sticky', in: 'h1' }])]);
    for (const id of ['a', 'b', 'c', 'x']) assert.equal(resolveLink(loop, `#item:${id}`).state, 'item');
    assert.equal(collectLinks(loop).length, 3);
    assert.deepEqual(brokenLinks(loop), []);
  });
});

describe('every link on a board', () => {
  test('collects item links, text links, chips, table cells and topics, in reading structure order', () => {
    const refs = collectLinks(doc()).map((r) => `${r.page}/${r.item}${r.topic === null ? '' : `/${r.topic}`}:${r.source}:${r.href}`);
    assert.deepEqual(refs, [
      'p1/st:item:#page:p2',
      'p1/tx:text:#item:sec',
      'p1/tx:mention:#page:p2',
      'p1/tx:mention:#item:st',
      'p1/tx:text:https://example.com/a',
      'p1/tb:text:#page:p3',
      'p1/mm/t2:text:#item:ghost',
      'p2/back:item:#item:st',
    ]);
  });

  test('broken links name their sentence', () => {
    assert.deepEqual(brokenLinks(doc()).map((r) => [r.item, r.topic, r.sentence]), [['mm', 't2', ITEM_GONE_SENTENCE]]);
    const gone = applyOps(doc(), [{ op: 'page-remove', id: 'p3' }]).board;
    assert.deepEqual(brokenLinks(gone).map((r) => r.sentence).sort(), [ITEM_GONE_SENTENCE, PAGE_GONE_SENTENCE].sort());
  });

  test('linksTo counts what names an id; linksIntoPage counts what a delete would break from other pages', () => {
    assert.deepEqual(linksTo(doc(), 'p2').map((r) => r.item), ['st', 'tx']);
    assert.deepEqual(linksTo(doc(), 'st').map((r) => r.item), ['tx', 'back']);
    assert.deepEqual(linksIntoPage(doc(), 'p1').map((r) => r.item), ['back']);
    assert.deepEqual(linksIntoPage(doc(), 'p2').map((r) => r.item), ['st', 'tx']);
    assert.deepEqual(linksIntoPage(doc(), 'nope'), []);
  });

  test('junk shapes never throw', () => {
    const junk = { pages: [{ id: 'p', items: [{ id: 'a', text: { blocks: [null, { runs: [null, { t: 1, link: '#page:p' }, { mention: 5 }, { mention: { item: 7 } }] }] }, link: 7 }, null, { id: 'm', type: 'mindmap', root: { id: 'r', children: 'x', text: { blocks: 3 } } }, { id: 't', type: 'table', rows: [5, [null, 5, { text: 4 }]] }] }, 4] };
    assert.doesNotThrow(() => collectLinks(junk));
    assert.doesNotThrow(() => brokenLinks(null));
    assert.doesNotThrow(() => resolveLink(junk, '#item:a'));
    assert.deepEqual(collectLinks({ pages: 'x' }), []);
  });
});

describe('set an item link', () => {
  test('sets a page, an item or a web link, and clears one', () => {
    const b = doc();
    for (const href of ['#page:p3', '#item:sec', 'https://example.org/']) {
      const edit = setItemLinkOps(b, 'tx', href);
      assert.ok(edit.ok);
      if (edit.ok) assert.equal((applyOps(b, edit.ops).board.pages[0]?.items.find((i) => i.id === 'tx') as { link: string }).link, href);
    }
    const clear = setItemLinkOps(b, 'st', null);
    assert.ok(clear.ok);
    if (clear.ok) assert.equal('link' in (applyOps(b, clear.ops).board.pages[0]?.items.find((i) => i.id === 'st') ?? {}), false);
    assert.deepEqual(setItemLinkOps(b, 'tx', null), { ok: true, ops: [] });
  });

  test('refuses a bad link, a missing target, a missing item and a link to itself', () => {
    const b = doc();
    assert.deepEqual(setItemLinkOps(b, 'tx', 'javascript:alert(1)'), { ok: false, message: LINK_BAD_SENTENCE });
    assert.deepEqual(setItemLinkOps(b, 'tx', '#page:nope'), { ok: false, message: PAGE_GONE_SENTENCE });
    assert.deepEqual(setItemLinkOps(b, 'tx', '#item:nope'), { ok: false, message: ITEM_GONE_SENTENCE });
    assert.deepEqual(setItemLinkOps(b, 'nope', '#page:p1'), { ok: false, message: ITEM_GONE_SENTENCE });
    assert.deepEqual(setItemLinkOps(b, 'tx', '#item:tx'), { ok: false, message: LINK_SELF_SENTENCE });
  });
});

describe('the picker', () => {
  test('pages first in menu order with where they sit, then titled items', () => {
    const list = linkCandidates(doc());
    assert.deepEqual(list.slice(0, 3).map((c) => [c.kind, c.id]), [['page', 'p1'], ['page', 'p2'], ['page', 'p3']]);
    const p3 = list.find((c) => c.id === 'p3');
    assert.deepEqual(p3?.kind === 'page' ? p3.crumbs : null, ['Page p2', 'Page p3']);
    const ids = list.filter((c) => c.kind === 'item').map((c) => c.id);
    assert.ok(ids.includes('sec') && ids.includes('st') && ids.includes('mm') && ids.includes('hid'));
  });

  test('narrows by what was typed, ignoring case and accents, and honours pagesOnly and the limit', () => {
    const b = board([page('p1', [{ id: 'a', type: 'section', title: 'Café menu' }, { id: 'b', type: 'sticky', text: 'cafeteria' }]), page('p2', [], { parent: 'p1' })]);
    assert.deepEqual(linkCandidates(b, 'CAFE').map((c) => c.id), ['a', 'b']);
    assert.deepEqual(linkCandidates(b, 'page', { pagesOnly: true }).map((c) => c.id), ['p1', 'p2']);
    assert.equal(linkCandidates(b, '', { limit: 2 }).length, 2);
    assert.deepEqual(linkCandidates(b, 'zzz'), []);
  });

  test('labels: a section title, the first words, a type, long text clipped', () => {
    assert.equal(itemLabel({ type: 'section', title: 'T' }), 'T');
    assert.equal(itemLabel({ type: 'sticky', text: 'a\n  b   c' }), 'a b c');
    assert.equal(itemLabel({ type: 'dot' }), 'dot');
    assert.equal(itemLabel({ type: 'sticky', text: 'x'.repeat(200) }).length, 60);
    assert.equal(itemLabel(null), '');
  });
});

describe('properties (1,000 seeds)', () => {
  test('random links over random boards: resolving never throws, is one hop, and collect agrees with the index', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'p1', 'p2', 'ghost'];
    for (let seed = 1; seed <= 1000; seed += 1) {
      const random = rng(seed);
      const items = Array.from({ length: int(random, 0, 8) }, (_, n) => ({
        id: ids[n] as string,
        type: pick(random, ['sticky', 'section', 'group', 'text']),
        in: pick(random, [undefined, ...ids]),
        hidden: random() < 0.3,
        link: pick(random, [undefined, ...ids.map((id) => `#item:${id}`), ...ids.map((id) => `#page:${id}`), 'https://x.y/', 'bad']),
        text: { blocks: [{ type: 'p', runs: [{ t: 'r', mention: pick(random, [{ item: pick(random, ids) }, { page: pick(random, ids) }, 7]) }] }] },
      }));
      const b = { schema: 'design-chamber/board@1', pages: [{ id: 'p1', title: 'One', items }, { id: 'p2', title: 'Two', parent: pick(random, ['p1', 'p2', 'p9']), items: [] }] } as unknown as BoardFile;
      const index = indexBoard(b);
      const refs = collectLinks(b, index);
      for (const ref of refs) {
        const r = resolveLink(b, ref.href, index);
        assert.notEqual(r.state, 'text', `seed ${seed}`);
        if (ref.target.kind === 'item') assert.equal(r.state === 'broken', !index.items.has(ref.target.id) && !index.topics.has(ref.target.id), `seed ${seed}`);
        if (ref.target.kind === 'page') assert.equal(r.state === 'broken', !index.pages.has(ref.target.id), `seed ${seed}`);
      }
      assert.doesNotThrow(() => {
        brokenLinks(b);
        linkCandidates(b, 'o');
        linksIntoPage(b, 'p1');
        setItemLinkOps(b, pick(random, ids), pick(random, [null, '#item:a', '#page:p2']));
      }, `seed ${seed}`);
    }
  });
});

describe('links to hidden items', () => {
  test('a hidden item, or one in a hidden group, asks to be shown first', () => {
    const made = board([page('p1', [{ id: 'a', type: 'sticky', hidden: true }, { id: 'g', type: 'group', hidden: true }, { id: 'b', type: 'sticky', in: 'g' }, { id: 's', type: 'section', hidden: true }, { id: 'l', type: 'connector', from: { item: 'a' }, to: { x: 0, y: 0 } }])]);
    const revealOf = (id: string) => {
      const found = resolveLink(made, `#item:${id}`);
      return found.state === 'item' ? found.goTo.reveal : 'not an item';
    };
    assert.equal(revealOf('a'), 'a');
    assert.equal(revealOf('b'), 'g');
    assert.equal(revealOf('l'), 'a');
    // A hidden section shows its title: only what it holds is hidden.
    assert.equal(revealOf('s'), null);
  });
});
