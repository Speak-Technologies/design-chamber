// The fake Replace and Crop (op `media`) for the visual harness and the Layers and drop tests (documentation/specs/
// phase-4-library-and-canvas-technical.md AD-H6; WP-C5b). It runs the service's own pure halves on the fake design's
// text: `locateElement`, `sniffCanvasMedia` (the type by content, the caps, the pixel bound), `mediaFileName` (a name
// never taken), `planMediaTag` (the tag change and its re-scan), with the service's sentences. The new file is kept in
// the fake's files as a `data:` URL text. It does not re-implement links, the design's 200 MB total or the write; its
// Undo puts back the whole snapshot, so unlike the service it also drops the new file.

import { ENTRY_FILE, screenFileOf } from '../../shared/design-json.ts';
import { elementLabelOf, isEditableElement, locateElement, SCRIPT_MADE_MESSAGE } from '../../shared/element-target.ts';
import { HAND_EDIT_QUOTE_MAX } from '../../shared/limits.ts';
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
import { mediaFileName, sniffCanvasMedia, type CanvasMediaType } from '../../shared/media-sniff.ts';
import { scanHtml } from '../../shared/source-edit.ts';
import { STYLE_TOO_LONG_MESSAGE, STYLE_UNSET_WORDS } from '../../shared/style-edit.ts';
import type { HandEdit, HandEditBase } from '../../shared/types.ts';
import type { FakeDesign } from '../fake-services.ts';
import type { FakeLane } from './lane.ts';
import { fakeTargetOf } from './style.ts';

type Body = HandEdit extends infer T ? (T extends { kind: 'media' | 'style' } ? Omit<T, keyof HandEditBase> : never) : never;
export type FakeMediaPlan = { label: string; ledger: Body; files: Record<string, string>; touched: string[]; stamps: { file: string } };

const BAD_EDIT = "Design Chamber couldn't read that edit. Nothing was saved.";
const STALE = 'This file changed while you were editing. Nothing was saved.';
const UPLOAD_GONE = "The file didn't finish uploading. Try again.";
const NAMES_TAKEN = 'Too many files in assets share that name. Rename the file and try again.';

const MIME: Readonly<Record<CanvasMediaType, string>> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', mp4: 'video/mp4', webm: 'video/webm' };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const clip = (text: string): string => (text.length > HAND_EDIT_QUOTE_MAX ? `${text.slice(0, HAND_EDIT_QUOTE_MAX - 1)}…` : text);

/** A base64 text as bytes (browser and Node both have `atob`); null when it isn't base64. */
const decodeBase64 = (text: string): Uint8Array | null => {
  try {
    return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
};

/** Bytes as base64 for the stored `data:` URL. */
const encodeBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
};

/**
 * Op `media` on the fake. `take` hands over a finished upload's base64 text once (null when it is gone); it is
 * called only after the element passed every check, as the service takes it.
 */
export const planFakeMedia = (entry: FakeDesign, body: Record<string, unknown>, take: (uploadId: string) => string | null, hash: (text: string) => string, fail: FakeLane['fail']): FakeMediaPlan => {
  const screen = typeof body.screen === 'string' ? body.screen : null;
  const listed = screen === null ? undefined : entry.design.screens.find((one) => one.id === screen);
  if ((entry.design.kind === 'page') !== (screen === null) || (screen !== null && listed === undefined)) return fail('bad-request', BAD_EDIT);
  const rel = screen === null ? ENTRY_FILE : screenFileOf(screen);
  const where = listed?.title ?? entry.design.title;
  const upload = body.upload === null ? null : isRecord(body.upload) && typeof body.upload.uploadId === 'string' && typeof body.upload.name === 'string' ? { uploadId: body.upload.uploadId, name: body.upload.name } : undefined;
  if (upload === undefined || (body.crop !== undefined && !isCrop(body.crop)) || (upload === null && body.crop === undefined)) return fail('bad-request', BAD_EDIT);
  const crop = isCrop(body.crop) ? body.crop : null;
  const target = fakeTargetOf(body.target);
  if (target === null) return fail('bad-request', BAD_EDIT);
  const text = entry.files[rel];
  if (text === undefined || hash(text) !== body.base) return fail('stale', STALE);
  const tree = scanHtml(text);
  const located = locateElement(tree, target);
  if (located === null) return fail('invalid', SCRIPT_MADE_MESSAGE);
  const element = located.element;
  if (!isEditableElement(tree, located.index) || (element.tag !== 'img' && element.tag !== 'video')) return fail('invalid', REPLACE_ONLY_MEDIA_MESSAGE);
  if (upload !== null && element.tag === 'img' && tree.elements[element.parent]?.tag === 'picture') return fail('invalid', PICTURE_SOURCES_MESSAGE);

  const change: MediaTagChange = { set: [], remove: [], bare: [], style: crop === null ? null : { set: cropDeclarations(crop), remove: [] } };
  const files: Record<string, string> = {};
  let added: { rel: string; kind: 'picture' | 'video' } | null = null;
  if (upload !== null) {
    const base64 = take(upload.uploadId);
    const bytes = base64 === null ? null : decodeBase64(base64);
    if (bytes === null) return fail('not-found', UPLOAD_GONE);
    const sniff = sniffCanvasMedia(bytes, upload.name);
    if (!sniff.ok) return fail('invalid', sniff.reason);
    if (sniff.facts.kind === 'video' && element.tag === 'img') return fail('invalid', VIDEO_INTO_PICTURE_MESSAGE);
    const taken = Object.keys(entry.files).filter((one) => one.startsWith('assets/')).map((one) => one.slice('assets/'.length));
    const name = mediaFileName(upload.name, sniff.facts.type, taken);
    if (name === null) return fail('conflict', NAMES_TAKEN);
    added = { rel: `assets/${name}`, kind: sniff.facts.kind };
    files[added.rel] = `data:${MIME[sniff.facts.type]};base64,${encodeBase64(bytes)}`;
    const src = `${'../'.repeat(rel.split('/').length - 1)}${added.rel}`;
    change.set = [{ name: element.tag === 'video' && sniff.facts.kind === 'picture' ? 'poster' : 'src', value: src }];
    if (element.tag === 'img') change.remove = ['srcset', 'sizes'];
    else change.bare = ['muted', 'playsinline'];
  }
  const plan = planMediaTag(tree, located.index, change, rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
  if (plan === 'unreadable') return fail('invalid', MEDIA_UNREADABLE_MESSAGE);
  if (plan === 'too-long') return fail('too-large', STYLE_TOO_LONG_MESSAGE);
  if (plan === 'no-change') return fail('invalid', CROP_NO_CHANGE_MESSAGE);
  if (plan === 'not-exact') return fail('invalid', MEDIA_NOT_EXACT_MESSAGE);
  files[rel] = plan.text;
  const label = clip(elementLabelOf(target));
  const touched = Object.keys(files);
  if (added !== null) {
    const what = element.tag === 'video' && added.kind === 'picture' ? 'Video cover' : added.kind === 'video' ? 'Video' : 'Picture';
    return { label: `${what} replaced in ${clip(where)}`, ledger: { kind: 'media', screen: screen === null ? null : clip(where), element: label, file: added.rel }, files, touched, stamps: { file: hash(plan.text) } };
  }
  const props = ['object-position', ...(crop?.aspect === null ? [] : ['aspect-ratio'])];
  const words = (list: { prop: string; value: string }[] | null): string => props.map((prop) => list?.find((decl) => decl.prop === prop)?.value || STYLE_UNSET_WORDS).join('; ');
  return {
    label: `${element.tag === 'video' ? 'Video' : 'Picture'} cropped in ${clip(where)}`,
    ledger: { kind: 'style', screen: screen === null ? null : clip(where), element: label, property: props.join(', '), before: clip(words(plan.styleBefore)), after: clip(words(plan.styleAfter)), count: 1 },
    files,
    touched,
    stamps: { file: hash(plan.text) },
  };
};
