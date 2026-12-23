// Videos whose length can't be read (owner decision, documentation/specs/phase-4-whiteboard.md "Limits"): a WebM or
// MP4 Chrome's MediaRecorder made (no Duration, a Segment and Clusters of unknown size; an MP4 whose `mvhd` says 0 or
// "not known", fragmented without `mehd`) is accepted up to the 100 MB cap, with its length unknown (`seconds: null`,
// never NaN, Infinity or a made-up number). A length that IS known, from a header or from a cluster or the samples
// already past it, still obeys the 10 minute cap. The bytes decide, never the name; damaged files, audio only and
// other codecs stay refused.
// Mutations that must turn it red: the byte cap off by one (`>=`); the unknown branch removed (a null length refused);
// the 10 minute cap applied to an unknown length; NaN for an unknown length; the name trusted for a .webm.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { BOARD_VIDEO_BYTES_MAX } from '../../../src/shared/limits.ts';
import { bytesSource, mediaSentences, sniffMedia, type MediaByteSource, type MediaFacts } from '../../../src/shared/board/media-sniff.ts';
import { mp4, paddedMp4, recordedWebm, sizedSource, webm } from './media-fixtures.ts';

const sniff = (source: Uint8Array | MediaByteSource, name: string) => sniffMedia(source instanceof Uint8Array ? bytesSource(source) : source, name);
const accepted = async (source: Uint8Array | MediaByteSource, name: string): Promise<MediaFacts> => {
  const answer = await sniff(source, name);
  assert.ok(answer.ok, answer.ok ? '' : `${name}: ${answer.reason}`);
  return answer.facts;
};
const refused = async (source: Uint8Array | MediaByteSource, name: string): Promise<string> => {
  const answer = await sniff(source, name);
  assert.equal(answer.ok, false, `${name} should be refused`);
  return answer.ok ? '' : answer.reason;
};

test('a MediaRecorder WebM (no Duration, unknown sizes) is accepted with its length unknown', async () => {
  const clip = await accepted(recordedWebm(), 'Recording.webm');
  assert.deepEqual(clip, { kind: 'video', type: 'webm', width: 640, height: 360, seconds: null, codec: 'V_VP8', animated: false });
  // With sound: the audio track is skipped, the video track read.
  assert.equal((await accepted(recordedWebm({ tracks: 'both', codec: 'V_VP9' }), 'r.webm')).codec, 'V_VP9');
  // A Duration of 0, Infinity or NaN says nothing about the length either.
  for (const duration of [0, Number.POSITIVE_INFINITY, Number.NaN, -5]) assert.equal((await accepted(recordedWebm({ duration }), 'r.webm')).seconds, null, `Duration ${duration}`);
});

// Two real recordings (Chrome 159's MediaRecorder, a 32 × 24 canvas for 0.7 s): the WebM with no Duration and a
// Segment and Clusters of unknown size, the MP4 fragmented (mvex without mehd, then moof). Chrome shows the WebM's
// length as Infinity until it has played it through.
const FIXTURES = path.resolve(import.meta.dirname, '../../fixtures/media');
const real = (name: string): Uint8Array => new Uint8Array(readFileSync(path.join(FIXTURES, name)));

test('real Chrome recordings are accepted with their length unknown, whatever they are called', async () => {
  for (const [file, type, codec] of [['chrome-recording-vp8.webm', 'webm', 'V_VP8'], ['chrome-recording-avc1.mp4', 'mp4', 'avc1']] as const) {
    for (const name of [file, 'Screen Recording.mov', 'clip.png']) {
      const clip = await accepted(real(file), name);
      assert.deepEqual(clip, { kind: 'video', type, width: 32, height: 24, seconds: null, codec, animated: false }, `${file} as ${name}`);
    }
  }
  // Cut inside its header, the recording is damaged.
  assert.equal(await refused(real('chrome-recording-vp8.webm').subarray(0, 120), 'cut.webm'), mediaSentences.damaged('cut.webm'));
});

test('a WebM whose length is known still obeys the 10 minute cap, from Info or from a cluster', async () => {
  assert.equal((await accepted(webm({ seconds: 5 }), 'five.webm')).seconds, 5);
  assert.equal(await refused(webm({ seconds: 660 }), 'long.webm'), mediaSentences.tooLong('long.webm', 660));
  assert.equal((await accepted(recordedWebm({ duration: 5000 }), 'known.webm')).seconds, 5, 'a recording that says its Duration (ms) is measured by it');
  assert.equal(await refused(recordedWebm({ duration: 660_000 }), 'long.webm'), mediaSentences.tooLong('long.webm', 660));
  // No Duration, but a cluster the walk reads already starts past 10 minutes: known to be over.
  assert.equal(await refused(recordedWebm({ clusterSeconds: [660] }), 'late.webm'), mediaSentences.tooLong('late.webm', 660));
  assert.equal((await accepted(recordedWebm({ clusterSeconds: [599] }), 'early.webm')).seconds, null);
});

test('an MP4 whose header says 0 or "not known", or a fragmented one without mehd, is accepted with its length unknown', async () => {
  for (const headerLength of ['zero', 'ones32', 'ones64'] as const) {
    const clip = await accepted(mp4({ headerLength }), `${headerLength}.mp4`);
    assert.deepEqual([clip.type, clip.codec, clip.seconds, clip.width, clip.height], ['mp4', 'avc1', null, 640, 360], headerLength);
    assert.equal((await accepted(mp4({ headerLength, fragmented: { mehdSeconds: null } }), 'frag.mp4')).seconds, null, `${headerLength}, fragmented`);
  }
  // Chrome's own MP4: mvhd 0, mvex without mehd, no samples in moov.
  assert.equal((await accepted(mp4({ headerLength: 'zero', fragmented: { mehdSeconds: null } }), 'Recording.mov')).seconds, null);
  // A fragmented file whose mvhd covers its first part only: the rest is in fragments, so the length is unknown.
  assert.equal((await accepted(mp4({ seconds: 4, fragmented: { mehdSeconds: null } }), 'frag.mp4')).seconds, null);
});

test('an MP4 whose length is known still obeys the 10 minute cap, from any header or the samples', async () => {
  const five = await accepted(mp4({ seconds: 5 }), 'five.mp4');
  assert.equal(five.seconds, 5);
  assert.equal(await refused(mp4({ seconds: 660 }), 'long.mp4'), mediaSentences.tooLong('long.mp4', 660));
  assert.equal(await refused(mp4({ seconds: 660, fragmented: { mehdSeconds: null } }), 'frag.mp4'), mediaSentences.tooLong('frag.mp4', 660), 'mvhd alone is already over');
  assert.equal(await refused(mp4({ headerLength: 'zero', sampleSeconds: 660 }), 's.mp4'), mediaSentences.tooLong('s.mp4', 660), 'the samples are over');
  assert.equal(await refused(mp4({ seconds: 10, fragmented: { mehdSeconds: 900 } }), 'm.mp4'), mediaSentences.tooLong('m.mp4', 900));
});

test('the 100 MB cap holds for a video of unknown length: the cap is fine, one byte more is refused before the walk', async () => {
  // The literal pin: the owner's cap is 100 MB (104,857,600 bytes), so a change to the constant is seen here.
  assert.equal(BOARD_VIDEO_BYTES_MAX, 104_857_600);
  const cap = BOARD_VIDEO_BYTES_MAX;
  assert.equal((await accepted(sizedSource(cap, recordedWebm()), 'big.webm')).seconds, null);
  assert.equal(await refused(sizedSource(cap + 1, recordedWebm()), 'big.webm'), mediaSentences.videoBytes('big.webm'));
  const atCap = paddedMp4(mp4({ headerLength: 'zero', fragmented: { mehdSeconds: null } }), cap);
  assert.equal((await accepted(sizedSource(atCap.size, atCap.head), 'big.mp4')).seconds, null);
  const over = paddedMp4(mp4({ headerLength: 'zero', fragmented: { mehdSeconds: null } }), cap + 1);
  assert.equal(await refused(sizedSource(over.size, over.head), 'big.mp4'), mediaSentences.videoBytes('big.mp4'));
});

test('the bytes decide: garbage called .webm, a cut recording, audio only and other codecs stay refused', async () => {
  const garbage = new Uint8Array(4096).map((_, i) => (i * 7919) % 251);
  assert.equal(await refused(garbage, 'Recording.webm'), mediaSentences.notMedia('Recording.webm'));
  assert.equal(await refused(new TextEncoder().encode('<html><script>alert(1)</script></html>'), 'clip.webm'), mediaSentences.notMedia('clip.webm'));
  const whole = recordedWebm();
  assert.equal(await refused(whole.subarray(0, 60), 'cut.webm'), mediaSentences.damaged('cut.webm'));
  assert.equal(await refused(recordedWebm({ tracks: 'audio' }), 'voice.webm'), mediaSentences.notMedia('voice.webm'));
  assert.equal(await refused(recordedWebm({ codec: 'V_MPEG4/ISO/AVC' }), 'r.webm'), mediaSentences.codec('r.webm', 'V_MPEG4/ISO/AVC'));
  assert.equal(await refused(mp4({ headerLength: 'zero', codec: 'hvc1' }), 'r.mov'), mediaSentences.codec('r.mov', 'HEVC'));
  // A MP4 that names no moov is damaged however long it says it is.
  assert.equal(await refused(mp4().subarray(0, 40), 'cut.mp4'), mediaSentences.damaged('cut.mp4'));
});

test('no NaN or Infinity in what an accepted video says, and JSON keeps the unknown length as null', async () => {
  for (const [bytes, name] of [[recordedWebm({ duration: Number.NaN }), 'a.webm'], [mp4({ headerLength: 'ones64' }), 'b.mp4'], [recordedWebm(), 'c.webm']] as const) {
    const clip = await accepted(bytes, name);
    for (const value of Object.values(clip)) if (typeof value === 'number') assert.ok(Number.isFinite(value), `${name}: ${String(value)}`);
    assert.equal(clip.seconds, null);
    assert.match(JSON.stringify(clip), /"seconds":null/);
  }
});
