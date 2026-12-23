// The sentences the whiteboard's media routes answer with (documentation/specs/phase-4-whiteboard-technical.md §5,
// §11), in one place so the service (src/service/whiteboard/media/) and the guest's fake service
// (src/guest/fakes/whiteboard-media.ts) say the same thing. Pure.

import { BOARD_MEDIA_BYTES_MAX, BOARD_MEDIA_FILES_MAX, BOARD_PICTURE_BYTES_MAX, BOARD_SVG_PICTURE_BYTES_MAX, BOARD_VIDEO_BYTES_MAX, MEDIA_UPLOADS_OPEN_MAX } from '../limits.ts';
import { mediaDisplayName, mediaKindByName, mediaSentences } from './media-sniff.ts';

export const MEDIA_GONE_MESSAGE = (rel: string): string => `${mediaDisplayName(rel)} isn't in this board any more.`;
export const MEDIA_FOLDER_MESSAGE = (rel: string): string => `${mediaDisplayName(rel)} is a folder, not a picture or video.`;
export const MEDIA_UNDO_GONE_MESSAGE = "That can't be undone any more.";
export const MEDIA_ASSETS_LINK_MESSAGE = "This board's assets folder is a link, so Design Chamber can't add files to it.";
export const MEDIA_BOARD_UNREADABLE_MESSAGE = "This board can't be read right now, so no files were cleaned up. Try again in a moment.";
export const MEDIA_BUSY_MESSAGE = "Another program is using this board's assets folder. Close it and try again.";
export const MEDIA_KEEPS_APPEARING_MESSAGE = "Files keep appearing in this board's assets folder while Design Chamber adds one. Try again.";
export const mediaTooManyFilesMessage = (): string => `This board already has ${BOARD_MEDIA_FILES_MAX} pictures and videos. Clean up unused files to add more.`;
export const mediaOverBoardCapMessage = (name: string): string =>
  `${mediaDisplayName(name)} would take this board's pictures and videos over ${BOARD_MEDIA_BYTES_MAX / (1024 * 1024)} MB. Clean up unused files first.`;

export const UPLOAD_GONE_MESSAGE = "That upload isn't there any more. Add the file again.";
export const UPLOADS_BUSY_MESSAGE = `${MEDIA_UPLOADS_OPEN_MAX} files are already being added. Wait for one to finish.`;
export const UPLOAD_INCOMPLETE_MESSAGE = "Part of the file didn't arrive. Add it again.";

/** The byte cap the name suggests, for a refusal before any byte (the content decides again at finish). */
export const declaredCapRefusal = (name: string, bytes: number): string | null => {
  const hint = mediaKindByName(name);
  if (hint === 'heic') return mediaSentences.heic(name);
  if (hint === 'svg') return bytes > BOARD_SVG_PICTURE_BYTES_MAX ? mediaSentences.svgBytes(name) : null;
  if (hint === 'picture') return bytes > BOARD_PICTURE_BYTES_MAX ? mediaSentences.pictureBytes(name) : null;
  return bytes > BOARD_VIDEO_BYTES_MAX ? mediaSentences.videoBytes(name) : null;
};

export const POSTER_REFUSED_MESSAGE = "That poster isn't a WebP picture Design Chamber can keep.";
export const POSTER_STALE_MESSAGE = 'The video changed since that poster was made.';
