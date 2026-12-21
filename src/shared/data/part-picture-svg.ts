// Pure: one worked-out part of a data page as an SVG string (documentation/specs/phase-4-data-technical.md AD-D2,
// AD-D18, §4 route 5). The scene lays the part out at the asked size and the string backend writes it with every text
// escaped and every number finite; a part with nothing to draw is its title and one muted line saying why. The service
// and the guest fake draw the same picture, so this has no `node:` import.

import type { DataPictureResponse, PartResult } from '../api.ts';
import { stripDisplayControls } from '../display-text.ts';
import { DATA_LABEL_MAX } from '../limits.ts';
import { layoutPart } from './scene/layout.ts';
import { chartPalette, type PaletteScheme } from './scene/palette.ts';
import { messageGroup } from './scene/prims.ts';
import { sceneToSvg } from './scene/scene-svg.ts';
import type { Scene, SceneInput } from './scene/types.ts';
import type { Part } from './types.ts';

export type PictureSize = { scheme: PaletteScheme; width: number; height: number };

/**
 * `drawnOnly` (an embed in a design, AD-D18): the picture's accessible name is the drawn title and its description is
 * empty, so a design script reading the picture learns only what the user sees (the part's summary is not drawn).
 */
export type PictureOptions = { drawnOnly?: boolean };

export const TEXT_PART_PICTURE = 'A text part has no picture. Show the page to see it.';

const titleOf = (part: Part): string => {
  const raw = 'title' in part && typeof part.title === 'string' ? part.title : part.id;
  return stripDisplayControls(raw).slice(0, DATA_LABEL_MAX);
};

const messageOf = (result: PartResult | undefined): string => {
  if (result === undefined) return "This part can't be drawn.";
  if (result.message !== null && result.message !== '') return result.message;
  return result.state === 'no-rows' || result.state === 'empty' ? 'No rows to show.' : "This part can't be drawn.";
};

/** The picture of `part` from its result (undefined when it could not be worked out), in the scene's own palette. */
export const drawPartPicture = (part: Part, result: PartResult | undefined, size: PictureSize, options: PictureOptions = {}): DataPictureResponse => {
  const palette = chartPalette({ host: null, scheme: size.scheme });
  const title = titleOf(part);
  const data = result?.state === 'ok' ? result.data : null;
  const named = (scene: Scene): Scene => (options.drawnOnly === true ? { ...scene, a11y: { label: title, description: '' } } : scene);
  let svg: string;
  if (data !== null && data.kind !== 'text') {
    // Safe: a non-text part's data is the scene's input shape (result.ts).
    svg = sceneToSvg(named(layoutPart(data as SceneInput, { width: size.width, height: size.height, withTitle: true })), palette, { background: true });
  } else {
    svg = messagePicture(part.id, title, messageOf(result), size, named);
  }
  return { svg, asOf: result?.asOf ?? null, title, state: result?.state ?? 'error' };
};

/** A title (may be empty) over one muted sentence: a part with nothing to draw, or an embed that can't be shown. */
const messagePicture = (partId: string, title: string, sentence: string, size: PictureSize, named: (scene: Scene) => Scene = (scene) => scene): string => {
  const palette = chartPalette({ host: null, scheme: size.scheme });
  // Safe: `none` is the scene's empty input; only its title group is kept.
  const scene = layoutPart({ kind: 'none', part: partId, title, summary: '' } as unknown as SceneInput, { width: size.width, height: size.height, withTitle: true });
  const kept = scene.items.filter((item) => item.t === 'group' && item.k === 'title');
  return sceneToSvg(named({ ...scene, items: [...kept, messageGroup(sentence, size.width, size.height)] }), palette, { background: true });
};

/**
 * The quiet picture an embed shows instead of a part (AD-D18): a fixed sentence of ours, no title from data, the
 * accessible name the sentence itself.
 */
export const drawPartMessage = (sentence: string, size: PictureSize): string =>
  messagePicture('', '', sentence, size, (scene) => ({ ...scene, a11y: { label: sentence, description: '' } }));
