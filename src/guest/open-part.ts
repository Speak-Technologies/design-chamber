// Page side of `open-part` (documentation/specs/phase-4-data-technical.md AD-D18, §9). The frame channel has already
// checked the source window, the shape, the artboard id and the nonce; the message is still advisory (the design runs
// in the bridge's realm and can forge it), so the ref is checked again here and is the only thing read. The page opens
// a data page only when the slug names a data page in the user's folder (`GET /data/:slug` runs the data guard: slug
// pattern, containment, type) and the part is on it. One open at a time, at most one every `PART_OPEN_INTERVAL_MS`.

import { PART_OPEN_INTERVAL_MS } from './bridge/parts.ts';
import type { OpenInRailOutcome } from './flows.ts';
import { isServiceError, type ServiceClient } from './service-client.ts';
import { DATA_ID_PATTERN, DATA_PART_REF_PATTERN, SLUG_PATTERN } from '../shared/limits.ts';

/** `refused`: not a part link · `busy`: one is opening, or one opened a moment ago · `gone`: no such data page or part. */
export type PartOpenOutcome = OpenInRailOutcome | 'refused' | 'busy';

export type PartTarget = { slug: string; part: string };

/** The data page and part a ref names, or null when it is not a part link. Pure. */
export const partTargetOf = (ref: unknown): PartTarget | null => {
  if (typeof ref !== 'string' || !DATA_PART_REF_PATTERN.test(ref)) return null;
  const hash = ref.indexOf('#');
  const slug = ref.slice(0, hash);
  const part = ref.slice(hash + 1);
  return SLUG_PATTERN.test(slug) && DATA_ID_PATTERN.test(part) ? { slug, part } : null;
};

/** What the user is told after a click on a part, or null for nothing (it opened, or a click came too soon). Pure. */
export const partOpenNotice = (outcome: PartOpenOutcome, notHere: string): string | null => {
  switch (outcome) {
    case 'opened':
    case 'busy':
      return null;
    case 'gone':
      return 'That data page or part is no longer in your Designs folder.';
    case 'refused':
      return 'That part link isn’t one Design Chamber reads.';
    case 'not-here':
      return notHere;
  }
};

export type PartOpenerDeps = {
  client: Pick<ServiceClient, 'call'>;
  /** Opens the data page (the rail's open request). */
  open(slug: string): Promise<OpenInRailOutcome>;
  now?: () => number;
};

/** Service answers that mean the page is not a data page in the folder (missing, another type, a newer build's). */
const GONE_CODES: ReadonlySet<string> = new Set(['not-found', 'conflict', 'bad-request', 'bad-path']);

/** The page's handler for `open-part`: pass it the message's `ref` and nothing else. */
export const createPartOpener = (deps: PartOpenerDeps): ((ref: unknown) => Promise<PartOpenOutcome>) => {
  const now = deps.now ?? Date.now;
  let busy = false;
  let last = Number.NEGATIVE_INFINITY;
  return async (ref) => {
    const target = partTargetOf(ref);
    if (target === null) return 'refused';
    if (busy || now() - last < PART_OPEN_INTERVAL_MS) return 'busy';
    busy = true;
    last = now();
    try {
      let page;
      try {
        page = await deps.client.call('GET /data/:slug', { params: { slug: target.slug } });
      } catch (error) {
        if (isServiceError(error) && GONE_CODES.has(error.code)) return 'gone';
        throw error;
      }
      if (page.slug !== target.slug || !page.definition.parts.some((one) => one.id === target.part)) return 'gone';
      return await deps.open(target.slug);
    } finally {
      busy = false;
    }
  };
};
