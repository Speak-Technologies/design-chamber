// One part of a data page as an SVG picture (documentation/specs/phase-4-data-technical.md AD-D2, AD-D18, §4 route 5):
// the engine works the part out, the pure scene lays it out at the asked size, and the string backend writes it with
// every text escaped and every number finite. The palette is the scene's own for the scheme (the host's theme is not
// known to the service); no agent markup and no script ever reach the picture.
//
// Embeds (AD-D18): `createPartPictures` is the bundler's provider for the designs root. A page's revision hashes
// data.json's bytes and every dataset's store key (a file's path, size, times and inode; saved rows' hash), so any
// change that could change a picture changes it. Embed pictures carry only what is drawn (`drawnOnly`). A slug that is
// no data page, an unreadable data.json or a part that isn't there draws the quiet "isn't there any more" picture.

import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import path from 'node:path';

import type { DataPictureResponse } from '../../shared/api.ts';
import { drawPartMessage, drawPartPicture, PART_PICTURE_INSET, TEXT_PART_PICTURE, type PictureSize } from '../../shared/data/part-picture-svg.ts';
import type { DataId } from '../../shared/data/types.ts';
import { DATA_EMBED_SIDE_MAX, DATA_ID_PATTERN, SLUG_PATTERN } from '../../shared/limits.ts';
import { PART_GONE, type EmbeddedPage, type PartPictures, type PartSize, type PartSvgs } from '../bundle.ts';
import { ApiError } from '../http.ts';
import { samePath } from '../paths.ts';
import type { DataEngine, EngineQuery } from './engine.ts';
import type { PageFiles } from './page.ts';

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
  return drawPartPicture(part, answer.results.find((one) => one.part === partId), size, { inset: PART_PICTURE_INSET });
};

// ---- embeds (AD-D18) ----

/**
 * A page's revision: data.json's hash and each dataset's store key or the reason it has none. Every key the store
 * reads a table by is in it, so a picture drawn from other bytes always has another revision.
 */
export const pageRevision = (page: Pick<PageFiles, 'sha'>, query: Omit<EngineQuery, 'body'>): string =>
  createHash('sha256')
    .update(
      JSON.stringify([
        page.sha,
        query.datasets.map((one) => [one.id, one.source?.key ?? null, one.source?.kind === 'file' ? (one.source.localeDateOrder ?? null) : null, one.failed ?? null]),
      ]),
    )
    .digest('hex');

/** A page that is not there: every part draws the quiet sentence. Its revision is fixed, so the render is cached until the page appears. */
const GONE_REV = 'gone';

/** Drawn pictures kept across bundles (a canvas whose screens embed the same part), by page revision, part and size. */
export const EMBED_MEMO_ENTRIES = 64;
export const EMBED_MEMO_BYTES = 16 * 1024 * 1024;

export type PartPicturesDeps = {
  /** The designs root now (the provider serves only design folders directly in it). */
  root(): string;
  /** The data page's folder behind a checked slug, or null when it is no data page (gone, another type, unknown). */
  locate(slug: string): Promise<{ slug: string; dir: string } | null>;
  read(slug: string, dir: string): Promise<PageFiles>;
  /** The page's datasets as the engine reads them. */
  input(page: PageFiles): Promise<Omit<EngineQuery, 'body'>>;
  engine(): DataEngine;
  /** The "As of" line as the window writes it (a whiteboard's data part). */
  asOfLine?(iso: string | null): Promise<string | null>;
};

const bytesOf = (svgs: PartSvgs): number => Buffer.byteLength(svgs.light, 'utf8') + Buffer.byteLength(svgs.dark, 'utf8');

export const createPartPictures = (deps: PartPicturesDeps): PartPictures => {
  /** The root as written and as the disk resolves it: design folders come from `resolveInside`, which answers real paths (a root under a link, macOS /var). */
  let rootSeen: { root: string; real: string } | null = null;
  const rootsNow = (): string[] => {
    const root = path.resolve(deps.root());
    if (rootSeen?.root === root) return [root, rootSeen.real];
    try {
      rootSeen = { root, real: realpathSync.native(root) };
      return [root, rootSeen.real];
    } catch {
      // Not there yet: only the written path can match, and the next bundle asks the disk again.
      return [root];
    }
  };
  const memo = new Map<string, PartSvgs>();
  let memoBytes = 0;
  const remember = (key: string, svgs: PartSvgs): void => {
    const old = memo.get(key);
    if (old !== undefined) {
      memo.delete(key);
      memoBytes -= bytesOf(old);
    }
    memo.set(key, svgs);
    memoBytes += bytesOf(svgs);
    for (const [oldKey, oldValue] of memo) {
      if (memo.size <= EMBED_MEMO_ENTRIES && memoBytes <= EMBED_MEMO_BYTES) break;
      memo.delete(oldKey);
      memoBytes -= bytesOf(oldValue);
    }
  };

  const message = (sentence: string, size: PartSize): PartSvgs => ({
    light: drawPartMessage(sentence, { scheme: 'light', ...size }),
    dark: drawPartMessage(sentence, { scheme: 'dark', ...size }),
  });

  const goneSvgs = (size: PartSize): PartSvgs => ({ ...message(PART_GONE, size), asOf: null, gone: true });
  const gone: EmbeddedPage = { rev: GONE_REV, draw: async (_part, size) => goneSvgs(size) };

  return {
    claims: (designDir) => {
      const parent = path.dirname(path.resolve(designDir));
      return rootsNow().some((root) => samePath(parent, root));
    },
    message,
    ...(deps.asOfLine === undefined ? {} : { asOfLine: deps.asOfLine }),
    async page(slug) {
      if (!SLUG_PATTERN.test(slug)) return gone;
      const item = await deps.locate(slug);
      if (item === null) return gone;
      const files = await deps.read(item.slug, item.dir);
      if (files.parsed.definition === null) return { ...gone, rev: `${GONE_REV}:${files.sha}` };
      const query = await deps.input(files);
      const rev = pageRevision(files, query);
      return {
        rev,
        async draw(partId, size, options = {}) {
          const part = DATA_ID_PATTERN.test(partId) ? query.definition.parts.find((one) => one.id === partId) : undefined;
          if (part === undefined) return goneSvgs(size);
          if (part.kind === 'text' || part.kind === 'filter') return message(TEXT_PART_PICTURE, size);
          const inset = options.inset ?? 0;
          const exact = options.exact === true;
          const key = `${rev}\u0000${partId}\u0000${size.width}x${size.height}+${inset}${exact ? '!' : ''}`;
          const known = memo.get(key);
          if (known !== undefined) return known;
          const answer = await deps.engine().query({ ...query, body: { view: 'dashboard', parts: [partId] } });
          const result = answer.results.find((one) => one.part === partId);
          const light = drawPartPicture(part, result, { scheme: 'light', ...size }, { drawnOnly: true, inset, exact });
          const svgs: PartSvgs = { light: light.svg, dark: drawPartPicture(part, result, { scheme: 'dark', ...size }, { drawnOnly: true, inset, exact }).svg, asOf: light.asOf, ...(light.cut === true ? { cut: true } : {}) };
          // A part that failed (the work budget, a source that couldn't be read) is drawn again next time.
          if (result !== undefined && result.state !== 'error') remember(key, svgs);
          return svgs;
        },
      };
    },
  };
};
