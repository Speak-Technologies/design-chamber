// One part of a data page as an SVG picture (documentation/specs/phase-4-data-technical.md AD-D2, AD-D18, §4 route 5):
// the engine works the part out, the pure scene lays it out at the asked size, and the string backend writes it with
// every text escaped and every number finite. The palette is the scene's own for the scheme (the host's theme is not
// known to the service); no agent markup and no script ever reach the picture.

import type { DataPictureResponse } from '../../shared/api.ts';
import { drawPartPicture, TEXT_PART_PICTURE, type PictureSize } from '../../shared/data/part-picture-svg.ts';
import type { DataId } from '../../shared/data/types.ts';
import { DATA_EMBED_SIDE_MAX } from '../../shared/limits.ts';
import { ApiError } from '../http.ts';
import type { DataEngine, EngineQuery } from './engine.ts';

export { TEXT_PART_PICTURE, type PictureSize };

export const PICTURE_SIDE_MIN = 40;

const SIDE = /^[1-9][0-9]{0,4}$/;

/** Route 5's query, checked: `scheme` light or dark, whole sides from `PICTURE_SIDE_MIN` to `DATA_EMBED_SIDE_MAX`. */
export const pictureSizeOf = (query: Record<string, string | undefined>): PictureSize => {
  for (const key of Object.keys(query)) {
    if (key !== 'scheme' && key !== 'width' && key !== 'height') throw new ApiError('bad-request', `A part picture has no "${key.slice(0, 40)}".`);
  }
  const { scheme, width, height } = query;
  if (scheme !== 'light' && scheme !== 'dark') throw new ApiError('bad-request', 'Ask for a "light" or "dark" picture.');
  const side = (value: string | undefined, name: string): number => {
    const n = typeof value === 'string' && SIDE.test(value) ? Number(value) : Number.NaN;
    if (!Number.isInteger(n) || n < PICTURE_SIDE_MIN || n > DATA_EMBED_SIDE_MAX) throw new ApiError('bad-request', `The ${name} is a whole number from ${PICTURE_SIDE_MIN} to ${DATA_EMBED_SIDE_MAX}.`);
    return n;
  };
  return { scheme, width: side(width, 'width'), height: side(height, 'height') };
};

/** The picture of one part, worked out with `query`'s datasets and no filters. */
export const partPicture = async (engine: DataEngine, query: Omit<EngineQuery, 'body'>, partId: DataId, size: PictureSize): Promise<DataPictureResponse> => {
  const part = query.definition.parts.find((one) => one.id === partId);
  if (part === undefined) throw new ApiError('not-found', "That part isn't on this page.");
  if (part.kind === 'text' || part.kind === 'filter') throw new ApiError('invalid', TEXT_PART_PICTURE);
  const answer = await engine.query({ ...query, body: { view: 'dashboard', parts: [partId] } });
  return drawPartPicture(part, answer.results.find((one) => one.part === partId), size);
};
