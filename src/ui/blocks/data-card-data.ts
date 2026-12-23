// The DataCard's reads (documentation/specs/phase-4-data-technical.md AD-D18): one part's picture and, beside it, the
// part's own result (is it stale, what went wrong). Reads only; nothing here has a side effect. A name that is not a
// data page folder or a part id never reaches the service, whoever called (the block's arguments are checked in
// `parseBlockArgs`; this is the second check at the one door to the service).

import type { ServiceClient } from '../../guest/service-client.ts';
import { isServiceError } from '../../guest/service-client.ts';
import { DATA_ID_PATTERN, SLUG_PATTERN } from '../../shared/limits.ts';
import { pictureFailure, type PartRead, type PictureSize } from '../model/block-data-card-model.ts';

export type PartClient = Pick<ServiceClient, 'call'>;

export type PartAsk = { slug: string; part: string; size: PictureSize; scheme: 'light' | 'dark' };

/** The picture, and the part's result (null when the page has no result for it, `undefined` when that read failed). */
export const readPart = async (client: PartClient, ask: PartAsk): Promise<PartRead> => {
  const { slug, part, size, scheme } = ask;
  if (!SLUG_PATTERN.test(slug) || !DATA_ID_PATTERN.test(part)) return { state: 'part-gone' };

  const result = client
    .call('POST /data/:slug/query', { params: { slug }, body: { filters: {}, view: 'dashboard', parts: [part] } })
    .then((answer) => answer.results.find((one) => one.part === part) ?? null, () => undefined);
  try {
    const picture = await client.call('GET /data/:slug/parts/:part/picture', {
      params: { slug, part },
      query: { scheme, width: String(size.width), height: String(size.height) },
    });
    const own = await result;
    if (own?.state === 'gone') return { state: 'part-gone' };
    return { state: 'ready', picture, stale: own ? own.stale : null, message: own ? own.message : null };
  } catch (error) {
    const failure = pictureFailure(error);
    if (failure !== 'missing') return failure;
    return whichIsGone(client, slug);
  }
};

/** A 404 on the picture is the page or the part; the page itself says which. */
const whichIsGone = async (client: PartClient, slug: string): Promise<PartRead> => {
  try {
    await client.call('GET /data/:slug', { params: { slug } });
    return { state: 'part-gone' };
  } catch (error) {
    if (isServiceError(error, 'not-found')) return { state: 'page-gone' };
    const failure = pictureFailure(error);
    return failure === 'missing' ? { state: 'page-gone' } : failure;
  }
};
