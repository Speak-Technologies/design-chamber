// Replace and Crop view-model (Phase 4 WP-C5b UI): what a file may be before upload, the `media` request, refusals, the focus point.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { ElementTarget } from '../../src/shared/types.ts';
import {
  clampPercent,
  CROP_SHAPES,
  cropPreview,
  createRunGate,
  focusFromPoint,
  focusKeyStep,
  kindOfFile,
  mediaRefusalOf,
  mediaRequestOf,
  MEDIA_COPY,
  mediaTargetOf,
  preCheckFile,
  progressWords,
  replaceLabelOf,
  startFocus,
} from '../../src/ui/model/media-model.ts';

const target: ElementTarget = { steps: [{ tag: 'img', nth: 1, of: 1, children: 0 }], id: null, className: '', textHead: '' };

describe('the file', () => {
  test('pictures and videos are told apart by type or name', () => {
    assert.equal(kindOfFile({ name: 'a.PNG', size: 1, type: '' }), 'picture');
    assert.equal(kindOfFile({ name: 'a.mp4', size: 1, type: '' }), 'video');
    assert.equal(kindOfFile({ name: 'a', size: 1, type: 'video/webm' }), 'video');
    assert.equal(kindOfFile({ name: 'a.pdf', size: 1, type: 'application/pdf' }), null);
  });
  test('a wrong type, an over big picture and a video over the upload cap are refused up front', () => {
    assert.ok(preCheckFile({ name: 'a.pdf', size: 10, type: 'application/pdf' }) !== null);
    assert.ok(preCheckFile({ name: 'a.png', size: 500 * 1024 * 1024, type: 'image/png' }) !== null);
    assert.equal(preCheckFile({ name: 'a.mp4', size: 25_000_000, type: 'video/mp4' }), MEDIA_COPY.videoTooBig);
    assert.equal(preCheckFile({ name: 'a.png', size: 5000, type: 'image/png' }), null);
    assert.equal(preCheckFile({ name: 'a.mp4', size: 5_000_000, type: 'video/mp4' }), null);
  });
});

describe('the part and the request', () => {
  test('only img and video take Replace; a slot says Fill slot', () => {
    assert.equal(mediaTargetOf('p', null), null);
    assert.equal(replaceLabelOf(mediaTargetOf('img', null)!), 'Replace picture');
    assert.equal(replaceLabelOf(mediaTargetOf('video', null)!), 'Replace video');
    assert.equal(replaceLabelOf(mediaTargetOf('img', 'hero')!), 'Fill slot hero');
  });
  test('the media op carries the upload or the crop, never a path', () => {
    const replace = mediaRequestOf({ screen: 'home', base: 'b', target, upload: { uploadId: 'u1', name: 'a.png' } });
    assert.equal(replace.op, 'media');
    assert.equal('crop' in replace, false);
    const crop = mediaRequestOf({ screen: null, base: 'b', target, upload: null, crop: { x: 20, y: 30, aspect: 1 } });
    assert.deepEqual(crop.crop, { x: 20, y: 30, aspect: 1 });
    assert.equal(crop.upload, null);
  });
  test('refusals: stale reloads; an element refusal lets the same upload go again; later refusals do not', () => {
    assert.equal(mediaRefusalOf({ code: 'stale', message: 'x' }).stale, true);
    assert.equal(mediaRefusalOf({ code: 'invalid', message: MEDIA_COPY.notMedia }).resend, true);
    assert.equal(mediaRefusalOf({ code: 'invalid', message: 'That file is not a picture.' }).resend, false);
    assert.equal(mediaRefusalOf({ code: 'REQUEST_FAILED', message: 'x' }).text, MEDIA_COPY.noAnswer);
  });
  test('past the version cap: the service sentence is shown plain and the file is kept for another try', () => {
    const sentence = 'This design would pass 100 MB, which is the most it can keep versions of. Remove a picture you no longer use, or pick a smaller one.';
    const refusal = mediaRefusalOf({ code: 'too-large', message: sentence });
    assert.equal(refusal.text, sentence);
    assert.equal(refusal.keepFile, true);
    assert.equal(refusal.stale, false);
    assert.equal(refusal.resend, false);
    // A design an agent already made too big refuses every edit: the sentence shows, and there is nothing to try again.
    const over = mediaRefusalOf({ code: 'invalid', message: 'Design Chamber could not save a version first. This design is too large to keep a version (100 MB).' });
    assert.equal(over.keepFile, false);
    assert.match(over.text, /too large to keep a version/);
    // A bad file refused for its own size is not a reason to keep it.
    assert.equal(mediaRefusalOf({ code: 'too-large', message: 'That picture is over 20 MB.' }).keepFile, false);
  });
  test('progress reads in words', () => {
    assert.equal(progressWords('hero.png', 0.4), 'Uploading hero.png, 40%');
    assert.equal(progressWords('hero.png', 4), 'Uploading hero.png, 100%');
  });
});

describe('crop', () => {
  test('the focus point is held inside the box', () => {
    assert.deepEqual(focusFromPoint({ x: 50, y: 25 }, { w: 100, h: 100 }), { x: 50, y: 25 });
    assert.deepEqual(focusFromPoint({ x: -20, y: 400 }, { w: 100, h: 100 }), { x: 0, y: 100 });
    assert.deepEqual(focusFromPoint({ x: 5, y: 5 }, { w: 0, h: 0 }), { x: 50, y: 50 });
    assert.equal(clampPercent(100.04), 100);
  });
  test('arrow keys step 1, Shift 10, Alt 0.1; other keys nothing', () => {
    assert.deepEqual(focusKeyStep('ArrowLeft', false, false), { dx: -1, dy: 0 });
    assert.deepEqual(focusKeyStep('ArrowDown', true, false), { dx: 0, dy: 10 });
    assert.deepEqual(focusKeyStep('ArrowRight', false, true), { dx: 0.1, dy: 0 });
    assert.equal(focusKeyStep('a', false, false), null);
  });
  test('the start comes from object-position or the middle', () => {
    assert.deepEqual(startFocus('30% 70%'), { x: 30, y: 70 });
    assert.deepEqual(startFocus('center'), { x: 50, y: 50 });
    assert.deepEqual(startFocus(null), { x: 50, y: 50 });
  });
  test('the shapes keep the frame or set a ratio, and the preview is object-fit plus position', () => {
    assert.equal(CROP_SHAPES[0]?.aspect, null);
    assert.equal(CROP_SHAPES.find((shape) => shape.id === 'square')?.aspect, 1);
    const props = cropPreview({ x: 25, y: 75, aspect: null }).map((decl) => decl.prop);
    assert.ok(props.includes('object-position'));
  });
  test('copy has no em dash', () => {
    for (const value of Object.values(MEDIA_COPY)) if (typeof value === 'string') assert.ok(!value.includes('—'));
  });
});

describe('one Replace at a time (QA round 1, finding 9)', () => {
  test('a Replace right after Cancel starts; the stopped one stays stopped and cannot free the new one', () => {
    const gate = createRunGate();
    const first = gate.begin() ?? -1;
    assert.equal(gate.busy(), true);
    assert.equal(gate.begin(), null, 'a second Replace while one runs is refused');
    gate.cancel();
    assert.equal(gate.busy(), false, 'Cancel frees the gate at once');
    assert.equal(gate.stale(first), true);
    const second = gate.begin();
    assert.notEqual(second, null);
    assert.equal(gate.stale(second ?? -1), false);
    gate.end(first);
    assert.equal(gate.busy(), true, 'the stopped run ending late does not free the new one');
    gate.end(second ?? -1);
    assert.equal(gate.busy(), false);
  });
});
