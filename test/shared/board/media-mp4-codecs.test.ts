// The MP4 and MOV codec list matches the WebM one and what Chrome plays (lead decision): H.264, AV1 and VP9 in MP4
// (what Chrome 159's MediaRecorder writes for plain `video/mp4`). HEVC, MPEG-4 Part 2, ProRes, Motion JPEG and any
// other codec stay refused with the plain sentence; the container is still told by its bytes, and the length and byte
// caps still hold.
// Mutations that must turn it red: vp09 off the list; av01 off the list; an unknown codec accepted.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { BOARD_VIDEO_BYTES_MAX } from '../../../src/shared/limits.ts';
import { bytesSource, mediaSentences, sniffMedia, type MediaFacts } from '../../../src/shared/board/media-sniff.ts';
import { mp4, paddedMp4, sizedSource } from './media-fixtures.ts';

const FIXTURES = path.resolve(import.meta.dirname, '../../fixtures/media');
const accepted = async (bytes: Uint8Array, name: string): Promise<MediaFacts> => {
  const answer = await sniffMedia(bytesSource(bytes), name);
  assert.ok(answer.ok, answer.ok ? '' : `${name}: ${answer.reason}`);
  return answer.facts;
};
const refused = async (bytes: Uint8Array, name: string): Promise<string> => {
  const answer = await sniffMedia(bytesSource(bytes), name);
  assert.equal(answer.ok, false, `${name} should be refused`);
  return answer.ok ? '' : answer.reason;
};

test('a real Chrome 159 recording made with video/mp4 (VP9 in MP4, 0.7 s, 32 × 24) is accepted, its length unknown', async () => {
  const bytes = new Uint8Array(readFileSync(path.join(FIXTURES, 'chrome-recording-vp09.mp4')));
  for (const name of ['chrome-recording-vp09.mp4', 'Screen Recording.mov', 'clip.webm']) {
    assert.deepEqual(await accepted(bytes, name), { kind: 'video', type: 'mp4', width: 32, height: 24, seconds: null, codec: 'vp09', animated: false }, name);
  }
});

test('MP4 takes the codecs the WebM path takes: H.264, AV1, VP9', async () => {
  assert.equal((await accepted(mp4({ codec: 'avc1' }), 'a.mp4')).codec, 'avc1');
  assert.equal((await accepted(mp4({ codec: 'avc3' }), 'a.mp4')).codec, 'avc1');
  assert.equal((await accepted(mp4({ codec: 'av01' }), 'a.mp4')).codec, 'av01');
  const vp9 = await accepted(mp4({ codec: 'vp09', seconds: 5, width: 1280, height: 720 }), 'a.mov');
  assert.deepEqual([vp9.codec, vp9.seconds, vp9.width, vp9.height], ['vp09', 5, 1280, 720]);
});

test('other codecs stay refused with the plain sentence', async () => {
  for (const [fourcc, shown] of [['hvc1', 'HEVC'], ['hev1', 'HEVC'], ['mp4v', 'MPEG-4 Part 2'], ['apcn', 'ProRes'], ['apch', 'ProRes'], ['jpeg', 'jpeg'], ['mjpa', 'mjpa'], ['vp08', 'vp08']] as const) {
    assert.equal(await refused(mp4({ codec: fourcc }), 'x.mov'), mediaSentences.codec('x.mov', shown), fourcc);
  }
});

test('VP9 in MP4 keeps every other rule: length over 10 minutes, 100 MB, a damaged file', async () => {
  assert.equal(await refused(mp4({ codec: 'vp09', seconds: 660 }), 'long.mp4'), mediaSentences.tooLong('long.mp4', 660));
  const over = paddedMp4(mp4({ codec: 'vp09', headerLength: 'zero', fragmented: { mehdSeconds: null } }), BOARD_VIDEO_BYTES_MAX + 1);
  const big = await sniffMedia(sizedSource(over.size, over.head), 'big.mp4');
  assert.deepEqual(big, { ok: false, reason: mediaSentences.videoBytes('big.mp4') });
  assert.equal(await refused(mp4({ codec: 'vp09' }).subarray(0, 60), 'cut.mp4'), mediaSentences.damaged('cut.mp4'));
});
