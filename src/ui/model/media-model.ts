// Replace and Crop on a picture or video (WP-C5b UI; documentation/specs/phase-4-c5b-ui-contract.md, AD-H6): what a file may be
// before it is sent (UX only, the service sniffs the bytes and decides), the one `media` request, how an upload's progress and
// a refusal read, and the crop's focus point, its shapes and its keys. Pure.

import type { EditRequest } from '../../shared/api.ts';
import { BINARY_UPLOAD_TOTAL_MAX, DESIGN_PICTURE_BYTES_MAX, DESIGN_VIDEO_BYTES_MAX } from '../../shared/limits.ts';
import { cropDeclarations } from '../../shared/media-edit.ts';
import { mediaPictureTooLargeMessage, mediaTypeMessage, mediaVideoTooLargeMessage } from '../../shared/media-sniff.ts';
import type { StyleDecl } from '../../shared/bridge-protocol.ts';
import type { ElementTarget } from '../../shared/types.ts';
import { curlyApostrophes } from './format.ts';
import { STALE_TEXT } from './edit-text-model.ts';

export const MEDIA_COPY = {
  replacePicture: 'Replace picture',
  replaceVideo: 'Replace video',
  fillSlot: (name: string): string => `Fill slot ${name}`,
  crop: 'Crop',
  choose: 'Choose a file',
  dropHere: 'Drop to replace this picture',
  dropHereVideo: 'Drop to replace this video',
  uploading: (name: string): string => `Uploading ${name}`,
  saving: 'Putting it in the design…',
  cancel: 'Cancel',
  cancelled: 'Upload cancelled. Nothing was changed.',
  notMedia: 'Replace works on pictures and video.',
  videoTooBig: 'That video is over 21 MB, which is the most Design Chamber can take for now. Try a smaller one.',
  readFailed: 'Couldn’t read that file. Try again.',
  noAnswer: 'Couldn’t send the file. Check that Design Chamber is running and try again.',
  oneFile: 'Drop one file at a time.',
  altLabel: 'Description (alt text)',
  altHint: 'Read aloud by screen readers. Leave it as it is to keep the words the agent wrote.',
  altNote: 'Alt text is changed by the agent. Ask it to reword this one.',
  cropTitle: 'Crop',
  cropHelp: 'Drag the dot, or use the arrow keys, to choose what stays in view. Enter applies. Esc cancels.',
  cropApply: 'Apply crop',
  cropCancel: 'Cancel',
  cropShape: 'Shape',
  cropKeep: 'Keep the shape',
  tryAgain: 'Try again',
  another: 'Choose another file',
  dismiss: 'Dismiss',
  cropSame: 'The picture is already cropped that way.',
  cropPoint: 'Focus point',
  locked: 'This part is locked. Unlock it to change it.',
  viewing: 'You’re viewing an old version.',
} as const;

/** The file types the picker offers. The service decides by content; this only helps the picker. */
export const MEDIA_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml,video/mp4,video/webm,.png,.jpg,.jpeg,.webp,.gif,.svg,.mp4,.webm';

const VIDEO_NAME = /\.(mp4|webm)$/i;
const PICTURE_NAME = /\.(png|jpe?g|webp|gif|svg)$/i;

export type FileFacts = { name: string; size: number; type: string };

/** What a file looks like from its name and type: a picture, a video, or neither (the service still sniffs the bytes). */
export const kindOfFile = (file: FileFacts): 'picture' | 'video' | null => {
  if (file.type.startsWith('video/') || VIDEO_NAME.test(file.name)) return 'video';
  if (file.type.startsWith('image/') || PICTURE_NAME.test(file.name)) return 'picture';
  return null;
};

/** A sentence when the file can't work (so nothing is uploaded for nothing), or null. A video into a picture is the service's to refuse after the element checks. */
export const preCheckFile = (file: FileFacts): string | null => {
  const kind = kindOfFile(file);
  if (kind === null) return curlyApostrophes(mediaTypeMessage(file.name));
  if (kind === 'picture' && file.size > DESIGN_PICTURE_BYTES_MAX) return curlyApostrophes(mediaPictureTooLargeMessage(file.name));
  if (kind === 'video' && file.size > DESIGN_VIDEO_BYTES_MAX) return curlyApostrophes(mediaVideoTooLargeMessage(file.name));
  // The in-memory upload holds 28,000,000 base64 characters; three bytes make four.
  if (Math.ceil(file.size / 3) * 4 > BINARY_UPLOAD_TOTAL_MAX) return MEDIA_COPY.videoTooBig;
  return null;
};

/** What the element is, for the toolbar and the panel: `img`, `video`, or something Replace can't take. */
export type MediaTarget = { tag: 'img' | 'video'; slot: string | null };

export const mediaTargetOf = (tag: string, slot: string | null): MediaTarget | null => (tag === 'img' || tag === 'video' ? { tag, slot } : null);

/** The toolbar's Replace label for a part. */
export const replaceLabelOf = (target: MediaTarget): string => (target.slot !== null ? MEDIA_COPY.fillSlot(target.slot) : target.tag === 'video' ? MEDIA_COPY.replaceVideo : MEDIA_COPY.replacePicture);

/** The one `media` op: an upload, a crop, or both. */
export const mediaRequestOf = (input: { screen: string | null; base: string; target: ElementTarget; upload: { uploadId: string; name: string } | null; crop?: Crop }): Extract<EditRequest, { op: 'media' }> => ({
  op: 'media',
  screen: input.screen,
  base: input.base,
  target: input.target,
  upload: input.upload,
  ...(input.crop === undefined ? {} : { crop: input.crop }),
});

export type Crop = { x: number; y: number; aspect: number | null };

/** A refused or failed Replace or Crop: the service's own sentence, or a plain one when nothing answered. */
/** A Replace that would take the design past what it can keep versions of (413, the service's sentence): the user's file is kept on the tile for another try. */
export const PAST_CAP = /keep versions of/;

export const mediaRefusalOf = (error: { code: string; message: string }): { text: string; stale: boolean; resend: boolean; keepFile: boolean } => {
  if (error.code === 'stale') return { text: curlyApostrophes(/style rule/.test(error.message) ? error.message : STALE_TEXT), stale: true, resend: false, keepFile: false };
  const known = new Set(['bad-request', 'not-found', 'conflict', 'too-large', 'invalid', 'internal']);
  if (known.has(error.code) && error.message.trim() !== '') {
    // The element checks run before the upload is taken: after these the same upload can be sent again.
    const resend = error.code === 'invalid' && (error.message === MEDIA_COPY.notMedia || /other versions|can't take a picture|made or moved by a script|can't be edited/.test(error.message));
    return { text: curlyApostrophes(error.message), stale: false, resend, keepFile: error.code === 'too-large' && PAST_CAP.test(error.message) };
  }
  return { text: MEDIA_COPY.noAnswer, stale: false, resend: false, keepFile: false };
};

// ---------------------------------------------------------------- crop

export const clampPercent = (value: number): number => Math.min(100, Math.max(0, Math.round(value * 10) / 10));

/** The shapes Crop offers: `null` keeps the frame as it is. */
export const CROP_SHAPES: readonly { id: string; label: string; aspect: number | null }[] = [
  { id: 'keep', label: MEDIA_COPY.cropKeep, aspect: null },
  { id: 'square', label: 'Square 1:1', aspect: 1 },
  { id: 'wide', label: 'Wide 16:9', aspect: 16 / 9 },
  { id: 'photo', label: 'Photo 4:3', aspect: 4 / 3 },
  { id: 'tall', label: 'Tall 3:4', aspect: 3 / 4 },
];

/** The focus point a pointer at `point` (px inside the box) means, in percent, held inside 0 to 100. */
export const focusFromPoint = (point: { x: number; y: number }, box: { w: number; h: number }): { x: number; y: number } => ({
  x: box.w <= 0 ? 50 : clampPercent((point.x / box.w) * 100),
  y: box.h <= 0 ? 50 : clampPercent((point.y / box.h) * 100),
});

/** One arrow key's step on the focus point: 1% (Shift 10%, Alt 0.1%). Null for a key that isn't one. */
export const focusKeyStep = (key: string, shift: boolean, alt: boolean): { dx: number; dy: number } | null => {
  const size = shift ? 10 : alt ? 0.1 : 1;
  if (key === 'ArrowLeft') return { dx: -size, dy: 0 };
  if (key === 'ArrowRight') return { dx: size, dy: 0 };
  if (key === 'ArrowUp') return { dx: 0, dy: -size };
  if (key === 'ArrowDown') return { dx: 0, dy: size };
  return null;
};

/** The numbers a preview puts on the part while the crop is open (the same declarations the write makes). */
export const cropPreview = (crop: Crop): StyleDecl[] => cropDeclarations(crop).map((decl) => ({ prop: decl.prop, value: decl.value }));

/** Where the crop handle starts: the middle, or where the part already looks (`object-position: x% y%`). */
export const startFocus = (objectPosition: string | null): { x: number; y: number } => {
  const match = /^\s*(-?\d+(?:\.\d+)?)%\s+(-?\d+(?:\.\d+)?)%\s*$/.exec(objectPosition ?? '');
  if (match === null) return { x: 50, y: 50 };
  return { x: clampPercent(Number(match[1])), y: clampPercent(Number(match[2])) };
};

/** The words for a progress bar: "Uploading hero.png, 40%". */
export const progressWords = (name: string, fraction: number): string => `${MEDIA_COPY.uploading(name)}, ${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`;

/**
 * One Replace at a time. Cancel frees the gate at once and marks the run it stopped as stale, so a new Replace can start while
 * the old one is still winding down, and the old one ending late can neither free the new one nor act on its result.
 */
export type RunGate = { begin: () => number | null; cancel: () => void; stale: (token: number) => boolean; busy: () => boolean; end: (token: number) => void };
export const createRunGate = (): RunGate => {
  let current = 0;
  let running = false;
  return {
    begin: () => {
      if (running) return null;
      running = true;
      current += 1;
      return current;
    },
    cancel: () => {
      current += 1;
      running = false;
    },
    stale: (token) => token !== current,
    busy: () => running,
    end: (token) => {
      if (token === current) running = false;
    },
  };
};
