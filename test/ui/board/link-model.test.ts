// What the Link control and the link chips say and do (src/ui/model/board/link-model.ts, WP-W5 item links): when the
// control shows, the targets the editor lists, what a typed web address may be, the chip's words for a page, an item,
// another page, a web address and a target that is gone, the operations a save makes, and which chips are drawn.
// Mutations that must turn it red: javascript: accepted as an address; the locked rule dropped; a broken target
// labelled as an item; the self item offered as a target; the candidate cap raised past 50; a chip kept below the
// zoom floor; the chip cap ignored; Remove link offered on a read only board; ftp: let through.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { ITEM_GONE_SENTENCE, LINK_BAD_SENTENCE, LINK_SELF_SENTENCE, PAGE_GONE_SENTENCE, indexBoard } from '../../../src/shared/board/links.ts';
import { applyOps, invertOps } from '../../../src/shared/board/ops.ts';
import type { BoardFile } from '../../../src/shared/board/schema.ts';
import {
  BROKEN_CHIP,
  CHIP_CAP,
  LOCKED_REASON,
  brokenActions,
  checkAddress,
  chipCompact,
  chipCorner,
  chipPlan,
  chipsInView,
  chipsShown,
  currentRow,
  editorList,
  followOf,
  hostName,
  linkControl,
  linkOps,
  stepRow,
  unlinkOps,
} from '../../../src/ui/model/board/link-model.ts';
import { board, page } from '../../shared/board/helpers.ts';

const doc = (): BoardFile =>
  board([
    page('p1', [
      { id: 'jump', type: 'sticky', x: 0, y: 0, w: 200, h: 200, text: 'Jump to the pricing note', link: '#item:price' },
      { id: 'price', type: 'sticky', x: 300, y: 0, w: 200, h: 200, text: 'Pricing note' },
      { id: 'other', type: 'sticky', x: 0, y: 300, w: 200, h: 200, text: 'Open the roadmap item', link: '#item:r1' },
      { id: 'topage', type: 'shape', x: 300, y: 300, w: 200, h: 100, text: 'See the roadmap page', link: '#page:p2' },
      { id: 'web', type: 'sticky', x: 600, y: 0, w: 200, h: 200, text: 'Docs', link: 'https://www.example.com/docs' },
      { id: 'dead', type: 'sticky', x: 600, y: 300, w: 200, h: 200, text: 'Points nowhere', link: '#item:gone' },
      { id: 'deadpage', type: 'sticky', x: 900, y: 300, w: 200, h: 200, text: 'Page gone', link: '#page:nope' },
      { id: 'plain', type: 'sticky', x: 900, y: 0, w: 200, h: 200, text: 'No link yet' },
      { id: 'locked', type: 'sticky', x: 1200, y: 0, w: 200, h: 200, text: 'Locked', lock: true },
      { id: 'cn', type: 'connector', from: { id: 'jump' }, to: { id: 'price' } },
      { id: 'sec', type: 'section', x: 0, y: 600, w: 500, h: 300, title: 'Ideas' },
      { id: 'long', type: 'sticky', x: 0, y: 1000, w: 100, h: 100, text: 'A very long note about the whole plan for next year and beyond', link: '#page:p2' },
    ]),
    page('p2', [
      { id: 'r1', type: 'sticky', x: 80, y: 80, w: 200, h: 200, text: 'Q1: ship the board' },
      { id: 'r2', type: 'sticky', x: 320, y: 80, w: 200, h: 200, text: 'Q2: share it' },
    ], { title: 'Roadmap' }),
    page('p3', [{ id: 'q1', type: 'sticky', text: 'January' }], { title: 'Q1', parent: 'p2' }),
  ]);

const index = () => indexBoard(doc());

describe('the Link control', () => {
  test('one unlocked item has it, unpressed and named for adding', () => {
    const control = linkControl([{ id: 'plain', type: 'sticky' }], index(), 'p1');
    assert.equal(control?.itemId, 'plain');
    assert.equal(control?.pressed, false);
    assert.equal(control?.aria, 'Add link');
    assert.equal(control?.disabled, null);
  });

  test('a linked item has it pressed, named for where it goes, and the title says Alt+Enter follows it', () => {
    const control = linkControl([{ id: 'jump', type: 'sticky', link: '#item:price' }], index(), 'p1');
    assert.equal(control?.pressed, true);
    assert.equal(control?.aria, 'Link: Pricing note');
    assert.match(control?.title ?? '', /Alt\+Enter/);
    const away = linkControl([{ id: 'other', type: 'sticky', link: '#item:r1' }], index(), 'p1');
    assert.equal(away?.aria, 'Link: Q1: ship the board on Roadmap');
  });

  test('a locked item keeps the button, off, with the reason', () => {
    const control = linkControl([{ id: 'locked', type: 'sticky', lock: true }], index(), 'p1');
    assert.equal(control?.disabled, LOCKED_REASON);
    assert.equal(LOCKED_REASON, 'Unlock it to add a link.');
    assert.equal(linkControl([{ id: 'x', type: 'sticky' }], index(), 'p1')?.disabled, null);
  });

  test('many items and a connector have no Link button', () => {
    assert.equal(linkControl([{ id: 'a', type: 'sticky' }, { id: 'b', type: 'sticky' }], index(), 'p1'), null);
    assert.equal(linkControl([], index(), 'p1'), null);
    assert.equal(linkControl([{ id: 'cn', type: 'connector' }], index(), 'p1'), null);
  });

  test('a link to a target that is gone still shows the button, pressed, and says so', () => {
    const control = linkControl([{ id: 'dead', type: 'sticky', link: '#item:gone' }], index(), 'p1');
    assert.equal(control?.pressed, true);
    assert.equal(control?.aria, `Link: ${BROKEN_CHIP}`);
  });

  test('a stored value that is not a link the board opens counts as no link', () => {
    assert.equal(linkControl([{ id: 'x', type: 'sticky', link: 'javascript:alert(1)' }], index(), 'p1')?.pressed, false);
  });
});

describe('typed web addresses', () => {
  test('http and https are links', () => {
    assert.deepEqual(checkAddress('https://example.com/a?b=1'), { kind: 'ok', url: 'https://example.com/a?b=1' });
    assert.deepEqual(checkAddress('  http://example.com  '), { kind: 'ok', url: 'http://example.com' });
  });

  test('javascript:, data:, file:, ftp: and mailto: are refused with the plain sentence', () => {
    for (const bad of ['javascript:alert(1)', 'JavaScript:alert(1)', 'data:text/html,<b>x</b>', 'file:///etc/passwd', 'ftp:', 'ftp://example.com/x', 'mailto:a@b.com', 'vbscript:x']) {
      assert.deepEqual(checkAddress(bad), { kind: 'bad', sentence: LINK_BAD_SENTENCE }, bad);
    }
  });

  test('words, nothing and spaces are a search, not an address', () => {
    for (const words of ['', '   ', 'pricing', 'Q1: ship the board', 'example.com']) assert.deepEqual(checkAddress(words), { kind: 'none' }, JSON.stringify(words));
  });

  test('an address with a space or a user name is refused; a very long one is refused', () => {
    assert.equal(checkAddress('https://exa mple.com').kind, 'bad');
    assert.equal(checkAddress('https://user:pass@example.com').kind, 'bad');
    assert.equal(checkAddress(`https://example.com/${'a'.repeat(3000)}`).kind, 'bad');
    assert.equal(checkAddress('https://').kind, 'bad');
  });
});

describe('the list of targets', () => {
  test('pages come first, then items, each named with where it is', () => {
    const list = editorList(doc(), 'plain', '');
    assert.equal(list.error, null);
    const names = list.rows.map((row) => row.name);
    assert.ok(names.indexOf('Roadmap page') >= 0 && names.indexOf('Roadmap page') < names.indexOf('Q1: ship the board on Roadmap'), names.join(' | '));
    assert.ok(names.includes('Q1: ship the board on Roadmap'));
    const nested = list.rows.find((row) => row.key === 'page:p3');
    assert.equal(nested?.where, 'Page in Roadmap');
    assert.equal(list.rows.find((row) => row.key === 'page:p2')?.where, 'Page');
  });

  test('the item itself is never offered', () => {
    const rows = editorList(doc(), 'price', '').rows;
    assert.ok(!rows.some((row) => row.href === '#item:price'));
    assert.ok(editorList(doc(), 'plain', '').rows.some((row) => row.href === '#item:price'));
  });

  test('words narrow the list, case and accents ignored', () => {
    const rows = editorList(doc(), 'plain', 'ROADMAP').rows;
    assert.ok(rows.length > 0 && rows.every((row) => /roadmap/i.test(row.label)), rows.map((row) => row.label).join(' | '));
    assert.ok(editorList(doc(), 'plain', 'q1').rows.some((row) => row.href === '#item:r1'));
  });

  test('a typed address that parses is offered first as "Link to this web address"', () => {
    const list = editorList(doc(), 'plain', 'https://example.com/docs');
    assert.equal(list.rows.length, 1);
    assert.equal(list.rows[0]?.label, 'Link to this web address');
    assert.equal(list.rows[0]?.href, 'https://example.com/docs');
    assert.equal(list.rows[0]?.kind, 'url');
  });

  test('a typed address that is refused answers the sentence and no rows', () => {
    const list = editorList(doc(), 'plain', 'javascript:alert(1)');
    assert.equal(list.error, LINK_BAD_SENTENCE);
    assert.deepEqual(list.rows, []);
  });

  test('nothing matching says what to try; no board says there is nothing yet', () => {
    const none = editorList(doc(), 'plain', 'zzzzqqq');
    assert.deepEqual(none.rows, []);
    assert.match(none.hint ?? '', /https:\/\//);
    assert.ok(editorList(null, 'plain', '').hint !== null);
  });

  test('50 rows at most, even on a board with hundreds of items', () => {
    const many = board([page('big', Array.from({ length: 300 }, (_, n) => ({ id: `n${n}`, type: 'sticky', text: `Note ${n}` })))]);
    const rows = editorList(many, 'n0', '').rows.length;
    assert.ok(rows <= 50 && rows >= 49, String(rows));
  });

  test('the editor starts on the row the item links to, and arrows wrap', () => {
    const rows = editorList(doc(), 'plain', '').rows;
    const at = currentRow(rows, '#item:r1');
    assert.equal(rows[at]?.href, '#item:r1');
    assert.equal(currentRow(rows, '#item:gone'), -1);
    assert.equal(currentRow(rows, undefined), -1);
    assert.equal(stepRow(3, 2, 'ArrowDown'), 0);
    assert.equal(stepRow(3, 0, 'ArrowUp'), 2);
    assert.equal(stepRow(3, -1, 'ArrowDown'), 0);
    assert.equal(stepRow(3, 1, 'End'), 2);
    assert.equal(stepRow(0, -1, 'ArrowDown'), -1);
  });
});

describe('the chip', () => {
  test('a link to an item on this page names the item', () => {
    const plan = chipPlan(index(), 'jump', '#item:price', 'p1');
    assert.equal(plan?.state, 'ok');
    assert.equal(plan?.label, 'Pricing note');
    assert.equal(plan?.aria, 'Go to Pricing note');
    assert.deepEqual(plan?.goTo, { page: 'p1', item: 'price', topic: null, reveal: null });
    assert.equal(plan?.copy, '#item:price');
  });

  test('a link to an item on another page names that page', () => {
    const plan = chipPlan(index(), 'other', '#item:r1', 'p1');
    assert.equal(plan?.label, 'Roadmap');
    assert.equal(plan?.aria, 'Go to Q1: ship the board on Roadmap');
    assert.equal(plan?.goTo?.page, 'p2');
  });

  test('a link to a page names the page and goes to its whole view', () => {
    const plan = chipPlan(index(), 'topage', '#page:p2', 'p1');
    assert.equal(plan?.label, 'Roadmap');
    assert.equal(plan?.aria, 'Go to page Roadmap');
    assert.deepEqual(plan?.goTo, { page: 'p2', item: null, topic: null, reveal: null });
    assert.equal(plan?.copy, '#page:p2');
  });

  test('a web link names the host without www, and opens through the confirm path', () => {
    const plan = chipPlan(index(), 'web', 'https://www.example.com/docs', 'p1');
    assert.equal(plan?.state, 'external');
    assert.equal(plan?.label, 'example.com');
    assert.equal(plan?.aria, 'Open web link example.com');
    assert.deepEqual(followOf(plan as NonNullable<typeof plan>), { type: 'open', url: 'https://www.example.com/docs' });
    assert.equal(hostName('https://a.b.example.org:8080/x'), 'a.b.example.org');
  });

  test('a very long label is cut with an ellipsis', () => {
    const plan = chipPlan(index(), 'x', 'https://a-very-long-host-name-that-keeps-going.example.com/', 'p1');
    assert.ok((plan?.label ?? '').endsWith('…') && Array.from(plan?.label ?? '').length <= 24, plan?.label);
    assert.ok(plan?.aria.includes('a-very-long-host-name-that-keeps-going.example.com'));
  });

  test('a target that is gone is broken: the sentence, Remove link and Copy link', () => {
    const plan = chipPlan(index(), 'dead', '#item:gone', 'p1');
    assert.equal(plan?.state, 'broken');
    assert.equal(plan?.aria, 'Link target was removed');
    assert.equal(plan?.sentence, ITEM_GONE_SENTENCE);
    assert.deepEqual(plan?.goTo, null);
    assert.equal(plan?.copy, '#item:gone');
    assert.deepEqual(followOf(plan as NonNullable<typeof plan>), { type: 'broken' });
    const gonePage = chipPlan(index(), 'deadpage', '#page:nope', 'p1');
    assert.equal(gonePage?.sentence, PAGE_GONE_SENTENCE);
    assert.equal(gonePage?.copy, '#page:nope');
  });

  test('Remove link is offered only where the board can change; Copy link always', () => {
    assert.deepEqual(brokenActions(false).map((action) => action.id), ['remove', 'copy']);
    assert.deepEqual(brokenActions(true).map((action) => action.id), ['copy']);
    assert.deepEqual(brokenActions(false).map((action) => action.label), ['Remove link', 'Copy link']);
  });

  test('a stored value the board does not open has no chip', () => {
    assert.equal(chipPlan(index(), 'x', 'javascript:alert(1)', 'p1'), null);
    assert.equal(chipPlan(index(), 'x', undefined, 'p1'), null);
    assert.equal(chipPlan(index(), 'x', '#item:', 'p1'), null);
  });

  test('with no current page an item link names the item', () => {
    assert.equal(chipPlan(index(), 'other', '#item:r1', null)?.label, 'Q1: ship the board');
  });
});

describe('the operations', () => {
  test('a link to a page, an item or a web address is one set op', () => {
    const b = doc();
    for (const href of ['#page:p2', '#item:r1', 'https://example.com/x']) {
      const change = linkOps(b, 'plain', href, false);
      assert.ok(change.ok, href);
      if (change.ok) {
        assert.deepEqual(change.ops, [{ op: 'set', id: 'plain', props: { link: href } }]);
        assert.equal(change.label, 'Add link');
      }
    }
    const again = linkOps(b, 'jump', '#page:p2', true);
    assert.ok(again.ok && again.label === 'Change link');
  });

  test('a link to itself, to a gone target, or to javascript: is refused with the plain sentence', () => {
    const b = doc();
    assert.deepEqual(linkOps(b, 'plain', '#item:plain', false), { ok: false, message: LINK_SELF_SENTENCE });
    assert.deepEqual(linkOps(b, 'plain', '#item:gone', false), { ok: false, message: ITEM_GONE_SENTENCE });
    assert.deepEqual(linkOps(b, 'plain', '#page:nope', false), { ok: false, message: PAGE_GONE_SENTENCE });
    assert.deepEqual(linkOps(b, 'plain', 'javascript:alert(1)', false), { ok: false, message: LINK_BAD_SENTENCE });
    assert.deepEqual(linkOps(b, 'plain', 'ftp://example.com', false), { ok: false, message: LINK_BAD_SENTENCE });
  });

  test('Remove link clears the link in one op and applies and inverts cleanly; no link, no ops', () => {
    const b = doc();
    const change = unlinkOps(b, 'dead');
    assert.ok(change.ok);
    if (!change.ok) return;
    assert.equal(change.label, 'Remove link');
    assert.deepEqual(change.ops, [{ op: 'set', id: 'dead', props: { link: null } }]);
    const after = applyOps(b, change.ops).board;
    assert.equal(indexBoard(after).items.get('dead')?.item.link, undefined);
    assert.equal(indexBoard(applyOps(after, invertOps(b, change.ops)).board).items.get('dead')?.item.link, '#item:gone');
    const none = unlinkOps(b, 'plain');
    assert.ok(none.ok && none.ops.length === 0);
    assert.deepEqual(unlinkOps(b, 'missing'), { ok: false, message: ITEM_GONE_SENTENCE });
  });
});

describe('which chips are drawn', () => {
  test('the top right corner of an item, turned with it', () => {
    assert.deepEqual(chipCorner({ x: 100, y: 50, w: 200, h: 100, rotation: 0 }), { x: 300, y: 50 });
    const turned = chipCorner({ x: 0, y: 0, w: 100, h: 100, rotation: 90 });
    assert.ok(Math.abs(turned.x - 100) < 1e-9 && Math.abs(turned.y - 100) < 1e-9, JSON.stringify(turned));
  });

  test('chips are hidden below 35% zoom and shown from it', () => {
    assert.equal(chipsShown(0.34), false);
    assert.equal(chipsShown(0.35), true);
    assert.equal(chipsShown(1), true);
    assert.equal(chipsShown(Number.NaN), false);
  });

  test('only chips on screen are drawn, with a small margin', () => {
    const spots = [
      { id: 'in', x: 100, y: 100, width: 200 },
      { id: 'edge', x: 810, y: 100, width: 200 },
      { id: 'far', x: 2000, y: 100, width: 200 },
      { id: 'above', x: 100, y: -300, width: 200 },
      { id: 'bad', x: Number.NaN, y: 0, width: 200 },
    ];
    assert.deepEqual(chipsInView(spots, { w: 800, h: 600 }, new Set()).map((spot) => spot.id), ['in', 'edge']);
  });

  test('60 chips at most, the selected item first', () => {
    const spots = Array.from({ length: 200 }, (_, n) => ({ id: `i${n}`, x: 10 + n, y: 10, width: 200 }));
    const some = chipsInView(spots, { w: 1000, h: 600 }, new Set(['i150']));
    assert.equal(some.length, CHIP_CAP);
    assert.equal(CHIP_CAP, 60);
    assert.equal(some[0]?.id, 'i150');
  });

  test('a narrow item gets an icon only chip', () => {
    assert.equal(chipCompact(60), true);
    assert.equal(chipCompact(200), false);
  });
});

describe('direction and other display controls in titles', () => {
  const RLO = '\u202e';
  const hostile = (): BoardFile =>
    board([
      page('p1', [
        { id: 'a', type: 'sticky', text: 'Go', link: '#page:p2' },
        { id: 'b', type: 'sticky', text: 'Go', link: '#item:r1' },
        { id: 'c', type: 'sticky', text: 'Plain' },
      ]),
      page('p2', [{ id: 'r1', type: 'sticky', text: `Q1${RLO}: ship` }], { title: `Road${RLO}map` }),
    ]);

  test('a chip for a page, and for an item on another page, carries none of them', () => {
    const index = indexBoard(hostile());
    for (const [id, href] of [['a', '#page:p2'], ['b', '#item:r1']] as const) {
      const plan = chipPlan(index, id, href, 'p1');
      assert.ok(plan !== null);
      for (const text of [plan.label, plan.aria, plan.where]) assert.equal(text.includes(RLO), false, `${id}: ${text}`);
    }
    assert.equal(chipPlan(index, 'a', '#page:p2', 'p1')?.label, 'Roadmap');
  });

  test('the Link box rows carry none of them', () => {
    const list = editorList(hostile(), 'c', '');
    assert.ok(list.rows.length >= 2);
    for (const row of list.rows) for (const text of [row.label, row.where, row.name]) assert.equal(text.includes(RLO), false, text);
  });
});

