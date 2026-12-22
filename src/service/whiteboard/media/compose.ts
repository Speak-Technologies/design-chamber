// One media store, upload set and preview queue per composed service (the routes in
// src/service/routes/whiteboard-media.ts reach them through `ensureBoardMedia`).

import type { ServiceContext } from '../../context.ts';
import { createMediaPreviews, type MediaPreviews, type PreviewMaker } from './previews.ts';
import { createMediaStore, type MediaStore } from './store.ts';
import { createMediaUploads, type MediaUploads } from './uploads.ts';

export type BoardMedia = { store: MediaStore; uploads: MediaUploads; previews: MediaPreviews };

const instances = new WeakMap<ServiceContext, BoardMedia>();

/**
 * The service's board media. `make` is the preview maker (the offline browser); none is configured yet, so previews
 * answer `unavailable` and the guest makes them in memory (WB §11 "Preview | no browser").
 */
export const ensureBoardMedia = (ctx: ServiceContext, options: { make?: PreviewMaker | null } = {}): BoardMedia => {
  const existing = instances.get(ctx);
  if (existing !== undefined) return existing;
  const store = createMediaStore({ hub: ctx.hub, selfWrites: ctx.selfWrites, log: ctx.log, root: () => ctx.settings.root() });
  const uploads = createMediaUploads({ store, log: ctx.log });
  const previews = createMediaPreviews({ store, log: ctx.log, uploads: ctx.uploads, make: options.make ?? null });
  const created: BoardMedia = { store, uploads, previews };
  instances.set(ctx, created);
  return created;
};
