import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { BOARD_TEXT_MAX, BOARD_TITLE_MAX } from '../../../../src/shared/limits.ts';
import { runsToPlain, toBlocks } from '../../../../src/shared/board/rich-text.ts';
import type { BoardItem, RichText } from '../../../../src/shared/board/schema.ts';
import { lightLook, darkLook } from '../../../../src/shared/board/scene/look.ts';
import { barPlace, editBoxFor, editorTransform, EDIT_LAYOUT_CACHE_MAX, type LayoutCache, keyboardHeight, keyboardLift, labelBox, newTextBox, readableScale, revealCamera, revealTarget } from '../../../../src/ui/model/board/text/edit-box.ts';
import { applyChange, blockAt, capLine, capText, diffText, endListAt, isBlank, linkAt, marksAt, marksOver, replaceRange, safeAt } from '../../../../src/ui/model/board/text/edit-text.ts';
import { hasMarkers, mirrorBlocks } from '../../../../src/ui/model/board/text/mirror.ts';

/** Type `after` over `before` the way the editor reads a change: one diff, applied to the runs. */
const type = (value: RichText, after: string, caret: number = after.length): RichText => {
  const change = diffText(runsToPlain(value), after, caret);
  return change === null ? value : applyChange(value, change, null);
};

describe('reading a change from the field (diffText)', () => {
  test('typing, deleting and replacing are one range each', () => {
    assert.deepEqual(diffText('hello', 'hello!', 6), { start: 5, removed: 0, inserted: '!' });
    assert.deepEqual(diffText('hello', 'hllo', 1), { start: 1, removed: 1, inserted: '' });
    assert.deepEqual(diffText('hello world', 'hello there', 11), { start: 6, removed: 5, inserted: 'there' });
    assert.equal(diffText('same', 'same', 2), null);
  });

  test('an "a" typed before another "a" is read at the caret', () => {
    assert.deepEqual(diffText('aa', 'aaa', 1), { start: 0, removed: 0, inserted: 'a' });
    assert.deepEqual(diffText('aa', 'aaa', 2), { start: 1, removed: 0, inserted: 'a' });
  });

  test('a surrogate pair is never split', () => {
    const change = diffText('x😀', 'x😁', 3);
    assert.ok(change);
    assert.equal(change.start, 1);
    assert.equal(change.inserted, '😁');
    assert.equal(safeAt('😀', 1), 0);
  });
});

describe('typing into runs', () => {
  const rich: RichText = { blocks: [{ type: 'p', runs: [{ t: 'bold', b: true }, { t: ' plain' }] }] };

  test('typed text takes the marks of the character before it', () => {
    const after = type(rich, 'bold! plain', 5);
    assert.deepEqual(toBlocks(after)[0]?.runs, [{ t: 'bold!', b: true }, { t: ' plain' }]);
    assert.deepEqual(marksAt(rich, 0), { b: true }, 'at the start of a block: the first character’s');
  });

  test('pending marks win at the caret', () => {
    const change = diffText('ab', 'aXb', 2);
    assert.ok(change);
    const after = applyChange('ab', change, { i: true });
    assert.deepEqual(toBlocks(after)[0]?.runs, [{ t: 'a' }, { t: 'X', i: true }, { t: 'b' }]);
  });

  test('a link never spreads to what is typed after it', () => {
    const linked: RichText = { blocks: [{ type: 'p', runs: [{ t: 'site', link: 'https://example.com' }] }] };
    const after = type(linked, 'site!', 5);
    assert.deepEqual(toBlocks(after)[0]?.runs, [{ t: 'site', link: 'https://example.com' }, { t: '!' }]);
    assert.equal(linkAt(linked, 2), 'https://example.com');
  });

  test('Enter in a list item makes another of the same kind; a checklist item starts unchecked', () => {
    const list: RichText = { blocks: [{ type: 'check', checked: true, runs: [{ t: 'one' }] }] };
    const after = type(list, 'one\n', 4);
    const blocks = toBlocks(after);
    assert.equal(blocks.length, 2);
    assert.deepEqual(blocks[1], { type: 'check', checked: false, runs: [] });
    assert.equal(blockAt(after, 4).empty, true);
    assert.equal(toBlocks(endListAt(after, 1))[1]?.type, 'p');
  });

  test('deleting across a line break joins the blocks', () => {
    const two: RichText = { blocks: [{ type: 'p', runs: [{ t: 'one' }] }, { type: 'p', runs: [{ t: 'two' }] }] };
    assert.equal(runsToPlain(replaceRange(two, { start: 2, end: 5 }, '', {})), 'onwo');
  });

  test('hostile text is stored as plain runs: tags stay words, bidi and controls go', () => {
    const hostile = '<img src=x onerror=alert(1)>‮evil\u0007';
    const after = type('', hostile, hostile.length);
    assert.equal(runsToPlain(after), '<img src=x onerror=alert(1)>evil');
    const words = typeof after === 'string' ? after : JSON.stringify(after);
    assert.ok(!words.includes('‮'));
  });

  test('marks over a selection are the ones every character has', () => {
    assert.deepEqual(marksOver(rich, { start: 0, end: 4 }), { b: true });
    assert.deepEqual(marksOver(rich, { start: 2, end: 7 }), {});
  });
});

describe('the caps (BOARD_TEXT_MAX, titles)', () => {
  test('a 20 KB paste stays within the limit and says so', () => {
    const big = 'x'.repeat(20_000);
    const capped = capText(type('', big));
    assert.equal(capped.clipped, true);
    assert.equal(runsToPlain(capped.text).length, BOARD_TEXT_MAX);
    assert.equal(capText('short').clipped, false);
    assert.equal(capText({ blocks: [{ type: 'p', runs: [{ t: 'ok', b: true }] }] }).clipped, false, 'a rich value under the cap is not clipped');
  });

  test('100 KB of hostile text is clipped and cleaned in one go', () => {
    const big = '‮<b>'.repeat(25_000);
    const capped = capText(type('', big));
    assert.ok(runsToPlain(capped.text).length <= BOARD_TEXT_MAX);
    assert.ok(!runsToPlain(capped.text).includes('‮'));
  });

  test('a title or label is one line, cleaned, at most 200 characters', () => {
    assert.deepEqual(capLine('one\ntwo‮', BOARD_TITLE_MAX), { text: 'one two', clipped: false });
    const long = capLine('y'.repeat(500), BOARD_TITLE_MAX);
    assert.equal(long.text.length, BOARD_TITLE_MAX);
    assert.equal(long.clipped, true);
    assert.equal(isBlank('  \n '), true);
  });
});

describe('where the editor sits (edit-box, from the scene)', () => {
  const frame = { x: 100, y: 200, w: 200, h: 200, rotation: 0 };
  const look = lightLook;

  test('a sticky edits inside its padding, centred, multi-line, in the ink the scene draws it with', () => {
    const box = editBoxFor({ id: 's', type: 'sticky', color: 'yellow' } as BoardItem, frame, look);
    assert.ok(box);
    assert.equal(box.kind, 'sticky');
    assert.equal(box.box.x, 100 + look.padding.sticky);
    assert.equal(box.box.w, 200 - look.padding.sticky * 2);
    assert.equal(box.align, 'center');
    assert.equal(box.multiline, true);
    assert.equal(box.max, BOARD_TEXT_MAX);
    assert.equal(box.ink, look.inkOn(look.paint('yellow', 'sticky')));
    assert.deepEqual(box.backing, { fill: look.paint('yellow', 'sticky'), pad: look.padding.sticky }, 'a grown sticky is backed by its own fill');
    assert.equal(editBoxFor({ id: 't', type: 'text' } as BoardItem, frame, look)?.backing, null);
    // The dark board draws the same sticky with its own ink.
    assert.equal(editBoxFor({ id: 's', type: 'sticky', color: 'yellow' } as BoardItem, frame, darkLook)?.ink, darkLook.inkOn(darkLook.paint('yellow', 'sticky')));
  });

  test('a long sitting in one field keeps a bounded layout cache, and the text being typed stays in it', () => {
    const cache: LayoutCache = new Map();
    let most = 0;
    let typed = '';
    // 500 keystrokes, each one a new, longer text, through one field's cache (a sticky, the hardest fit).
    for (let i = 0; i < 500; i += 1) {
      typed += i % 6 === 5 ? ' ' : 'abcdefghij'[i % 10];
      const first = editBoxFor({ id: 's', type: 'sticky', color: 'yellow' } as BoardItem, frame, look, typed, cache);
      most = Math.max(most, cache.size);
      // Mutation: remove the eviction in editBoxFor: the cache holds every text typed (over 500 entries).
      assert.ok(cache.size <= EDIT_LAYOUT_CACHE_MAX, `after keystroke ${i + 1} the cache holds ${cache.size}`);
      // The same text asked for again (the camera moved) is the same answer, from what the cache kept.
      assert.deepEqual(editBoxFor({ id: 's', type: 'sticky', color: 'yellow' } as BoardItem, frame, look, typed, cache), first);
    }
    assert.ok(most > EDIT_LAYOUT_CACHE_MAX / 2, `the cache is used (${most} entries at most)`);
  });

  test('a sticky shrinks to fit while typing, the same way each time, and grows taller past the smallest size', () => {
    const item = { id: 's', type: 'sticky' } as BoardItem;
    const short = editBoxFor(item, frame, look, 'Hi');
    const long = editBoxFor(item, frame, look, 'word '.repeat(60));
    const longer = editBoxFor(item, frame, look, 'word '.repeat(120));
    const huge = editBoxFor(item, frame, look, 'word '.repeat(600));
    assert.ok(short && long && longer && huge);
    assert.equal(short.size, look.textSize(undefined, 'sticky'));
    assert.ok(long.size < short.size);
    assert.ok(longer.size <= long.size, 'more text, never a larger size');
    assert.deepEqual(editBoxFor(item, frame, look, 'word '.repeat(60)), long, 'stable while typing');
    assert.equal(huge.size, look.stickyMinSize);
    assert.ok(huge.box.h > frame.h - look.padding.sticky * 2, 'the sticky grows when even the smallest size does not fit');
  });

  test('a section edits its title strip, one line, title cap; a connector has its label instead', () => {
    const box = editBoxFor({ id: 'sec', type: 'section', title: 'Ideas' } as BoardItem, frame, look);
    assert.ok(box);
    assert.equal(box.multiline, false);
    assert.equal(box.rich, false);
    assert.equal(box.bold, true);
    assert.equal(box.max, BOARD_TITLE_MAX);
    assert.equal(box.box.y, frame.y + look.padding.section, 'the title sits in the strip at the top');
    assert.equal(editBoxFor({ id: 'c', type: 'connector' } as BoardItem, frame, look), null);
    const label = labelBox({ id: 'c', type: 'connector' } as BoardItem, { x: 0, y: 0 }, look);
    assert.equal(label.multiline, false);
    assert.equal(label.size, look.textSize(undefined, 'connector'));
  });

  test('a new text grows to the right until it was dragged to a width', () => {
    const style = { size: null, font: null, color: null };
    assert.equal(newTextBox({ x: 0, y: 0 }, look, style).grow, 'right');
    assert.equal(newTextBox({ x: 0, y: 0 }, look, style, 300).grow, 'down');
    assert.equal(newTextBox({ x: 0, y: 0 }, look, { ...style, size: 'xl' }).size, look.textSize('xl', 'text'));
  });

  test('the transform follows the camera (pan, zoom and turn)', () => {
    const box = editBoxFor({ id: 's', type: 'shape' } as BoardItem, { ...frame, rotation: 30 }, look);
    assert.ok(box);
    const toScreen = (p: { x: number; y: number }) => ({ x: p.x * 2 + 10, y: p.y * 2 - 5 });
    const t = editorTransform(box, toScreen, 2);
    const dx = box.box.x - 200;
    const dy = box.box.y - 300;
    assert.equal(t, `translate(410px, 595px) rotate(30deg) scale(2) translate(${dx}px, ${dy}px)`);
  });

  test('the formatting bar sits above the item clear of the rotate handle, else below it, inside the layer', () => {
    assert.deepEqual(barPlace({ top: 200, bottom: 400, left: 100 }, { w: 300, h: 40 }, { w: 1000, h: 800 }, 36), { x: 100, y: 124 });
    assert.deepEqual(barPlace({ top: 20, bottom: 300, left: 900 }, { w: 300, h: 40 }, { w: 1000, h: 800 }, 36), { x: 696, y: 308 });
    // A low wall, a tablet's keyboard up: no room below or clear of the handle, so close above, never on the words.
    assert.deepEqual(barPlace({ top: 105, bottom: 136, left: 10 }, { w: 270, h: 46 }, { w: 320, h: 144 }, 66), { x: 10, y: 51 });
  });

  test('a field that starts typing is shown whole, clear of the bars over the board, zoomed in enough to read', () => {
    const area = { w: 320, h: 600, top: 60, right: 0, bottom: 140, left: 0 };
    // Already in the clear at a readable zoom: nothing moves.
    assert.equal(revealCamera({ x: 0, y: 0, scale: 1 }, { x: 40, y: 200, w: 200, h: 80 }, area, 0.5, 0), null);
    // Off the right edge (a new topic to the right of its parent): moved left just enough, plus the margin.
    assert.deepEqual(revealCamera({ x: 0, y: 0, scale: 1 }, { x: 250, y: 200, w: 160, h: 40 }, area, 0.5, 0), { x: -98, y: 0, scale: 1 });
    // Under the tool bar: moved up. Behind the page strip, with room for the formatting bar: moved down.
    assert.deepEqual(revealCamera({ x: 0, y: 0, scale: 1 }, { x: 40, y: 440, w: 100, h: 60 }, area, 0.5, 0), { x: 0, y: -48, scale: 1 });
    assert.deepEqual(revealCamera({ x: 0, y: 0, scale: 1 }, { x: 40, y: 70, w: 100, h: 60 }, area, 0.5, 50), { x: 0, y: 48, scale: 1 });
    // At 20%: zoomed to 50% about the field, which then has to fit too.
    const zoomed = revealCamera({ x: 0, y: 0, scale: 0.2 }, { x: 200, y: 1000, w: 200, h: 200 }, area, 0.5, 0);
    assert.equal(zoomed?.scale, 0.5);
    const shown = { x: 200 * 0.5 + (zoomed?.x ?? 0), y: 1000 * 0.5 + (zoomed?.y ?? 0) };
    assert.ok(shown.x >= 8 && shown.x + 100 <= 312 && shown.y >= 68 && shown.y + 100 <= 452, JSON.stringify(shown));
    // Wider than the room: centred. Taller: its top shows (where typing starts).
    const wide = revealCamera({ x: 0, y: 0, scale: 1 }, { x: 0, y: 200, w: 400, h: 40 }, area, 0.5, 0);
    assert.equal((wide?.x ?? 0) + 200, 160);
    const tall = revealCamera({ x: 0, y: 0, scale: 1 }, { x: 40, y: 0, w: 100, h: 900 }, area, 0.5, 0);
    assert.equal(tall?.y, 68);
    // Never zoomed out, and a page without a least zoom keeps its zoom.
    assert.equal(revealCamera({ x: 0, y: 0, scale: 2 }, { x: 40, y: 200, w: 50, h: 20 }, area, 0.5, 0), null);
    assert.equal(revealCamera({ x: 0, y: 0, scale: 0.2 }, { x: 40, y: 1000, w: 50, h: 20 }, area, 0, 0), null);
  });

  test('on a phone the board moves up just enough to clear the keyboard', () => {
    assert.equal(keyboardLift(300, 800, 0), 0);
    assert.equal(keyboardLift(300, 800, 300), 0);
    assert.equal(keyboardLift(600, 800, 300), 116);
    assert.equal(keyboardHeight(0, 800, { height: 500, offsetTop: 0 }), 300);
    assert.equal(keyboardHeight(320, 800, null), 320);
    assert.equal(keyboardHeight(Number.NaN, 800, { height: 900, offsetTop: 0 }), 0);
  });
});

describe('the mirror', () => {
  test('marks, list markers and the composing stretch', () => {
    const value: RichText = {
      blocks: [
        { type: 'oli', runs: [{ t: 'one', b: true }] },
        { type: 'oli', runs: [{ t: 'two' }] },
        { type: 'check', checked: true, runs: [{ t: 'done' }] },
      ],
    };
    const blocks = mirrorBlocks(value, { start: 4, end: 6 });
    assert.equal(blocks[0]?.marker, '1.');
    assert.equal(blocks[1]?.marker, '2.');
    assert.equal(blocks[2]?.marker, '☑');
    assert.deepEqual(blocks[0]?.pieces, [{ t: 'one', marks: { b: true }, link: false, composing: false }]);
    assert.deepEqual(
      blocks[1]?.pieces.map((p) => [p.t, p.composing]),
      [
        ['tw', true],
        ['o', false],
      ],
    );
    assert.equal(hasMarkers(blocks), true);
    assert.equal(hasMarkers(mirrorBlocks('plain', null)), false);
  });
});

test('typing comes closer only when the words are too small to read, and never past 100%', () => {
  assert.equal(readableScale({ minScale: 0 }, 16), 0, 'no least size: the zoom stays');
  assert.equal(readableScale({ minScale: 0, minTextPx: 12 }, 16), 0.75);
  assert.equal(readableScale({ minScale: 0, minTextPx: 12 }, 8), 1, 'small text is not blown up');
  assert.equal(readableScale({ minScale: 0.5, minTextPx: 12 }, 64), 0.5);
});

test('typing in a drawing brings the whole of it into the clear with its handles, or only its words when it is too big', () => {
  const area = { w: 1000, h: 600, top: 0, right: 0, bottom: 60, left: 0 };
  const words = { x: 40, y: 40, w: 20, h: 20 };
  assert.deepEqual(revealTarget(words, { x: 0, y: 0, w: 100, h: 100 }, area, 0.5, 60, 24), { x: -48, y: 0, w: 196, h: 148 });
  assert.equal(revealTarget(words, { x: 0, y: 0, w: 4000, h: 100 }, area, 0.5, 60, 24), words, 'too wide');
  assert.equal(revealTarget(words, { x: 0, y: 0, w: 100, h: 1000 }, area, 0.5, 60, 24), words, 'too tall');
  assert.equal(revealTarget(words, null, area, 0.5, 60, 24), words, 'new words have no item yet');
  assert.equal(revealTarget(words, { x: 0, y: 0, w: 100, h: 100 }, area, 0.5, 60, 0), words, 'the whiteboard asks for no edge');
});
