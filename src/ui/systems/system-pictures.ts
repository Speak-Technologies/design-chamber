// The pictures of the asset groups' files, for the tiles and the cover: read out of the specimen board once the Assets
// section (or the cover) first asks, and again after the system's files change (`asset-pictures-model.ts`). Like the icon
// store: the answer is `loading` until the board has been read, `error` when it couldn't be, and the old pictures stay
// on show while a newer read runs.

import { client, host } from '../guest.ts';
import { assetPictures, type PictureMap } from '../model/asset-pictures-model.ts';
import { boardScheme } from '../model/system-page-model.ts';

export type PictureView = { state: 'idle' | 'loading' | 'ready' | 'error'; pictures: PictureMap };

export type PictureStore = {
  /** The current answer; starts a read when there is none or the files changed. */
  view: () => PictureView;
  /** The system's files changed: the next `view` reads again. */
  invalidate: () => void;
  retry: () => void;
  dispose: () => void;
};

export const createPictureStore = (id: string, onChange: () => void): PictureStore => {
  let state: PictureView['state'] = 'idle';
  let pictures: PictureMap = new Map();
  let stale = true;
  let running = false;
  let disposed = false;

  const read = (): void => {
    stale = false;
    running = true;
    state = pictures.size === 0 ? 'loading' : state;
    client.loadBoard(id, null, boardScheme(host.snapshot()?.theme.mode)).then(
      (doc) => {
        pictures = assetPictures(doc.html);
        state = 'ready';
        running = false;
        // A change that came in while this read ran asks again on the next `view`.
        if (!disposed) onChange();
      },
      (error: unknown) => {
        console.warn('Design Chamber: asset pictures failed', error);
        state = 'error';
        running = false;
        if (!disposed) onChange();
      },
    );
  };

  return {
    view: () => {
      if (stale && !running && !disposed) read();
      return { state, pictures };
    },
    invalidate: () => {
      stale = true;
    },
    retry: () => {
      stale = true;
      state = 'loading';
      onChange();
    },
    dispose: () => {
      disposed = true;
    },
  };
};
