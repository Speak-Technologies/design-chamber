// Op `media` (documentation/specs/phase-4-library-and-canvas-technical.md AD-H6, §J.2 T2, T7, T8; WP-C5b): Replace a
// picture or a video the agent wrote (a picture slot, `data-dc-slot`, is one) with a file the person chose, and Crop.
//
// The element is found again in the artboard's own file (AD-H1) and must be an `<img>` or a `<video>`: an inline
// `<svg>` or anything else is refused ("Replace works on pictures and video."), and so is an `<img>` inside a
// `<picture>` (its `<source>`s would still win). All of that is checked before the upload is taken. Then the bytes
// (taken once from the upload store) are sniffed by content, never by name: the type, the byte cap of its kind, a
// picture's pixel bound from its header (`sniffCanvasMedia`). A video only goes into a `<video>` (`src`); a picture
// goes into an `<img>` (`src`) or onto a `<video>` as its `poster`. The design's `assets/` folder is listed (no link
// followed) for the total cap (`DESIGN_MEDIA_BYTES_MAX`) and for a free name (`mediaFileName`: the stem cleaned, the
// type's extension, `-2`, `-3` for a name taken ignoring case).
//
// The plan is two steps: the start-tag splice of the artboard (compare-and-swap on `base`; `planMediaTag` keeps every
// other attribute byte for byte, so `alt`, `width` and `height` stay), then `create` of `assets/<name>` (temp file then
// a no-replace rename: a file there is never replaced; a name taken meanwhile is stale and the splice is rolled back).
// Undo puts the tag back; the new file stays in `assets/` (it is the person's, and the tag no longer names it).

import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';

import { clip, oneLine } from '../../shared/agent/context.ts';
import { elementLabelOf, isEditableElement, locateElement, SCRIPT_MADE_MESSAGE } from '../../shared/element-target.ts';
import { DESIGN_MEDIA_BYTES_MAX, HAND_EDIT_QUOTE_MAX, SCREEN_ID_PATTERN, SHA256_PATTERN } from '../../shared/limits.ts';
import {
  cropDeclarations,
  CROP_NO_CHANGE_MESSAGE,
  isCrop,
  MEDIA_NOT_EXACT_MESSAGE,
  MEDIA_UNREADABLE_MESSAGE,
  PICTURE_SOURCES_MESSAGE,
  planMediaTag,
  REPLACE_ONLY_MEDIA_MESSAGE,
  VIDEO_INTO_PICTURE_MESSAGE,
  type MediaTagChange,
} from '../../shared/media-edit.ts';
import { isMediaAssetRel, mediaFileName, sniffCanvasMedia } from '../../shared/media-sniff.ts';
import { STYLE_TOO_LONG_MESSAGE, STYLE_UNSET_WORDS } from '../../shared/style-edit.ts';
import type { ScanTree } from '../../shared/source-edit.ts';
import { ApiError } from '../http.ts';
import { resolveInside, resolvePlainTarget } from '../paths.ts';
import { VERSION_BYTES_WORDS, VERSION_FILES_WORDS } from '../versions.ts';
import { UNDO_REMOVED_MAX } from './file.ts';
import type { OpInput, OpModule, OpPlan, PlannedStep, RequestOf } from './op-module.ts';
import { folderOf, parseElementTarget, readArtboardSource } from './ops-style.ts';
import { artboardFileOf, TEXT_BAD_EDIT_MESSAGE } from './ops-text.ts';

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const quoted = (text: string): string => clip(oneLine(text), HAND_EDIT_QUOTE_MAX);

export const MEDIA_FULL_MESSAGE = 'This design already holds 200 MB of pictures and video. Remove some before adding more.';
export const MEDIA_NAMES_TAKEN_MESSAGE = 'Too many files in assets share that name. Rename the file and try again.';
export const ASSETS_NOT_FOLDER_MESSAGE = "This design's assets folder isn't a plain folder, so nothing can be added to it. Ask the agent.";
export const UPLOAD_GONE_MESSAGE = "The file didn't finish uploading. Try again.";
export const MEDIA_NAME_MESSAGE = "That file's name can't be used in this design. Rename the file and try again.";
/**
 * A Replace refused because the design would then be too large to keep a version (`fitsInVersion`, versions.ts):
 * past it every later hand edit and Undo would be refused too. PR 6b's linked media (`mediaRule: 'link'`) lifts the
 * byte cap back to `DESIGN_MEDIA_BYTES_MAX` (documentation/known-issues.md KI-205).
 */
export const mediaPastVersionsMessage = (over: 'bytes' | 'files'): string =>
  over === 'bytes'
    ? `This design would pass ${VERSION_BYTES_WORDS}, which is the most it can keep versions of. Remove a picture you no longer use, or pick a smaller one.`
    : `This design would pass ${VERSION_FILES_WORDS}, which is the most it can keep versions of. Remove a picture you no longer use, then try again.`;
/** At most this many entries of `assets/` are looked at for the total and the free name. */
const ASSETS_LISTED_MAX = 5_000;

// ---- request shape ----

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
const bad = (): never => {
  throw new ApiError('bad-request', TEXT_BAD_EDIT_MESSAGE);
};

/** Op `media`'s request as a fresh, typed object, or 400: an upload, a crop, or both. */
export const parseMediaRequest = (body: Obj): RequestOf<'media'> => {
  for (const key of Object.keys(body)) if (!['op', 'screen', 'base', 'target', 'upload', 'crop'].includes(key)) return bad();
  const screen = body.screen === null ? null : typeof body.screen === 'string' && SCREEN_ID_PATTERN.test(body.screen) ? body.screen : bad();
  if (typeof body.base !== 'string' || !SHA256_PATTERN.test(body.base)) return bad();
  let upload: RequestOf<'media'>['upload'] = null;
  if (body.upload !== null) {
    const raw = body.upload;
    if (!isObj(raw) || Object.keys(raw).some((key) => key !== 'uploadId' && key !== 'name')) return bad();
    if (typeof raw.uploadId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(raw.uploadId)) return bad();
    if (typeof raw.name !== 'string' || raw.name.length < 1 || raw.name.length > 255) return bad();
    upload = { uploadId: raw.uploadId, name: raw.name };
  }
  if (body.crop !== undefined && !isCrop(body.crop)) return bad();
  if (upload === null && body.crop === undefined) return bad();
  const request: RequestOf<'media'> = { op: 'media', screen, base: body.base, target: parseElementTarget(body.target), upload };
  if (isCrop(body.crop)) request.crop = { x: body.crop.x, y: body.crop.y, aspect: body.crop.aspect };
  return request;
};

// ---- the design's assets/ ----

/** The names in `assets/` and their total size; a missing folder is empty, a link is refused. */
const assetsOf = async (dir: string): Promise<{ names: string[]; bytes: number }> => {
  const folder = await resolveInside(dir, ['assets']);
  const info = await lstat(folder).catch(() => null);
  if (info === null) return { names: [], bytes: 0 };
  if (!info.isDirectory()) throw new ApiError('invalid', ASSETS_NOT_FOLDER_MESSAGE);
  const entries = await readdir(folder, { withFileTypes: true });
  if (entries.length > ASSETS_LISTED_MAX) throw new ApiError('too-large', MEDIA_FULL_MESSAGE);
  let bytes = 0;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const size = (await lstat(path.join(folder, entry.name)).catch(() => null))?.size ?? 0;
    bytes += size;
  }
  return { names: entries.map((entry) => entry.name), bytes };
};

/**
 * Make `assets/` when it is not there (the pipeline, before a media create). Contained by `resolveInside`; a link
 * named `assets` that stays inside is followed here but the create itself is refused by `resolvePlainTarget`.
 */
export const ensureAssetsFolder = async (dir: string): Promise<void> => {
  const folder = await resolveInside(dir, ['assets']);
  await mkdir(folder).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  });
  const info = await lstat(folder);
  if (!info.isDirectory()) throw new ApiError('invalid', ASSETS_NOT_FOLDER_MESSAGE);
};

/** The `src` the artboard writes for `assets/<name>`: relative to its own folder (`../assets/x.png` from `screens/`). */
export const assetSrcFrom = (artboardRel: string, assetRel: string): string => `${'../'.repeat(artboardRel.split('/').length - 1)}${assetRel}`;

// ---- the element ----

type Slot = { tag: 'img' | 'video' };

/** The element a Replace or Crop may change, checked before any upload is taken. */
const mediaSlotOf = (tree: ScanTree, index: number, replacing: boolean): Slot => {
  const element = tree.elements[index];
  if (element === undefined || !isEditableElement(tree, index)) throw new ApiError('invalid', REPLACE_ONLY_MEDIA_MESSAGE);
  if (element.tag !== 'img' && element.tag !== 'video') throw new ApiError('invalid', REPLACE_ONLY_MEDIA_MESSAGE);
  const parent = element.parent === -1 ? undefined : tree.elements[element.parent];
  if (replacing && element.tag === 'img' && parent?.tag === 'picture') throw new ApiError('invalid', PICTURE_SOURCES_MESSAGE);
  return { tag: element.tag };
};

export const mediaOp: OpModule<RequestOf<'media'>> = {
  async plan(input: OpInput<RequestOf<'media'>>): Promise<OpPlan> {
    const { request } = input;
    const artboard = artboardFileOf(input.record, request.screen);
    const tree = await readArtboardSource(input.dir, artboard.rel, request.base);
    const located = locateElement(tree, request.target);
    if (located === null) throw new ApiError('invalid', SCRIPT_MADE_MESSAGE);
    const slot = mediaSlotOf(tree, located.index, request.upload !== null);

    const change: MediaTagChange = { set: [], remove: [], bare: [], style: request.crop === undefined ? null : { set: cropDeclarations(request.crop), remove: [] } };
    let created: { rel: string; bytes: Buffer; kind: 'picture' | 'video' } | null = null;
    const upload = request.upload;
    if (upload !== null) {
      const { assets, bytes, facts } = await (async () => {
        // The listing first: a refusal here leaves the upload in place for another try.
        const listed = await assetsOf(input.dir);
        if (input.takeUpload === undefined) throw new ApiError('internal', UPLOAD_GONE_MESSAGE);
        let taken: Buffer;
        try {
          taken = input.takeUpload(upload.uploadId);
        } catch (error) {
          if (error instanceof ApiError && (error.code === 'not-found' || error.code === 'conflict')) throw new ApiError('not-found', UPLOAD_GONE_MESSAGE);
          throw error;
        }
        const sniff = sniffCanvasMedia(taken, upload.name);
        if (!sniff.ok) throw new ApiError('invalid', sniff.reason);
        return { assets: listed, bytes: taken, facts: sniff.facts };
      })();
      if (facts.kind === 'video' && slot.tag === 'img') throw new ApiError('invalid', VIDEO_INTO_PICTURE_MESSAGE);
      if (assets.bytes + bytes.length > DESIGN_MEDIA_BYTES_MAX) throw new ApiError('too-large', MEDIA_FULL_MESSAGE);
      const name = mediaFileName(upload.name, facts.type, assets.names);
      if (name === null) throw new ApiError('conflict', MEDIA_NAMES_TAKEN_MESSAGE);
      const rel = `assets/${name}`;
      // The cleaned name is checked again as the one shape a media create may take (T7, T8): a name it still refuses
      // is the person's to change, so a plain 400, never a 500.
      if (!isMediaAssetRel(rel)) throw new ApiError('bad-request', MEDIA_NAME_MESSAGE);
      // Contained and not a link on the way (an `assets` junction to elsewhere is refused here). Defence in depth:
      // `assetsOf` already refused an `assets` that is not a plain folder and the pipeline's `create` resolves the
      // place again, but this is the check that holds if either of those changes.
      await resolvePlainTarget(input.dir, ['assets', name], { allowAbsent: true });
      const src = assetSrcFrom(artboard.rel, rel);
      if (slot.tag === 'video' && facts.kind === 'picture') change.set = [{ name: 'poster', value: src }];
      else change.set = [{ name: 'src', value: src }];
      if (slot.tag === 'img') change.remove = ['srcset', 'sizes'];
      if (slot.tag === 'video') change.bare = ['muted', 'playsinline'];
      created = { rel, bytes, kind: facts.kind };
    }

    const plan = planMediaTag(tree, located.index, change, folderOf(artboard.rel));
    switch (plan) {
      case 'unreadable':
        throw new ApiError('invalid', MEDIA_UNREADABLE_MESSAGE);
      case 'too-long':
        throw new ApiError('too-large', STYLE_TOO_LONG_MESSAGE);
      case 'no-change':
        throw new ApiError('invalid', CROP_NO_CHANGE_MESSAGE);
      case 'not-exact':
        throw new ApiError('invalid', MEDIA_NOT_EXACT_MESSAGE);
    }
    const { from, to, replacement } = plan.splice;
    const removed = tree.text.slice(from, to);
    if (removed.length > UNDO_REMOVED_MAX) throw new ApiError('too-large', STYLE_TOO_LONG_MESSAGE);
    const next = Buffer.from(plan.text, 'utf8');
    const steps: PlannedStep[] = [
      {
        kind: 'write',
        rel: artboard.rel,
        expectSha: request.base,
        bytes: next,
        undo: { kind: 'splice', file: artboard.rel, start: from, inserted: replacement.length, removed, afterSha: sha256(next), beforeSha: request.base },
      },
    ];
    const element = quoted(elementLabelOf(request.target));
    if (created !== null) {
      steps.push({ kind: 'create', rel: created.rel, bytes: created.bytes, undo: { kind: 'asset', file: created.rel, sha: sha256(created.bytes) } });
      const what = slot.tag === 'video' && created.kind === 'picture' ? 'Video cover' : created.kind === 'video' ? 'Video' : 'Picture';
      return { label: `${what} replaced in ${quoted(artboard.where)}`, steps, ledger: { kind: 'media', screen: artboard.screenTitle, element, file: created.rel } };
    }
    // Crop only: a style line naming the focus point (and the shape when it changed).
    const shown = (prop: string, list: { prop: string; value: string }[] | null): string => list?.find((decl) => decl.prop === prop)?.value ?? '';
    const props = ['object-position', ...(request.crop?.aspect === null || request.crop === undefined ? [] : ['aspect-ratio'])];
    const words = (list: { prop: string; value: string }[] | null): string => props.map((prop) => shown(prop, list) || STYLE_UNSET_WORDS).join('; ');
    return {
      label: `${slot.tag === 'video' ? 'Video' : 'Picture'} cropped in ${quoted(artboard.where)}`,
      steps,
      ledger: { kind: 'style', screen: artboard.screenTitle, element, property: quoted(props.join(', ')), before: quoted(words(plan.styleBefore)), after: quoted(words(plan.styleAfter)), count: 1 },
    };
  },
};
