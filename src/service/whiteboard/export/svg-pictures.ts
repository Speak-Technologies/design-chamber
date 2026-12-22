// An SVG picture of the agent's, for an exported SVG file (AD-22; owner, 2026-12-22): never put in as SVG, whatever is
// in it, because the file is passed on to programs that would run its script or load its links. The offline export browser
// draws it from an `<img>`, where an SVG runs no script and loads nothing, and the file gets that PNG. Nothing here
// reads or judges the SVG's text.

import { readFile } from 'node:fs/promises';

import type { BoardExportOptions } from '../../../shared/api.ts';
import { BOARD_MEDIA_MIME } from '../../../shared/board/media-sniff.ts';
import { EXPORT_FILE_BYTES_MAX } from '../../../shared/limits.ts';
import { createLiveFileSource } from '../../bundle.ts';
import { DOCUMENT_ORIGIN } from '../../check/render.ts';
import type { Delivery } from '../../export/deliver.ts';
import { JobFailed, type JobRun } from '../../export/jobs.ts';
import { renderItems, type PictureKindsDeps, type RenderItem, type RenderRun } from '../../export/runners.ts';
import type { DrawSvgPictures } from './pictures.ts';
import { fitScale } from './sheets.ts';

/** Drawn at twice the size it has in the file, so it stays sharp on a dense screen. */
export const SVG_PICTURE_SCALE = 2;
/** The most one drawn picture is, whatever size the board gives it. */
export const SVG_PICTURE_CAPS = { side: 4_096, pixels: 8_000_000 } as const;
export const SVG_NEEDS_BROWSER = 'Drawing an SVG picture needs Chrome, Edge or Chromium. Choose one in Settings, Browser for thumbnails.';

/**
 * Run in the page's isolated world before the capture: whether the picture loaded, and if so its own size stretched to
 * the page, as the board stretches it to its box (an `<img>` with a size of its own would add empty bands instead).
 */
const FIT_SOURCE = `var __dcExportProbe = { collect: () => {
  const img = document.querySelector('img');
  if (img === null || !img.complete || !(img.naturalWidth > 0) || !(img.naturalHeight > 0)) return false;
  img.style.width = img.naturalWidth + 'px';
  img.style.height = img.naturalHeight + 'px';
  img.style.transform = 'scale(' + innerWidth / img.naturalWidth + ',' + innerHeight / img.naturalHeight + ')';
  return true;
} }`;

const pictureDocument = (address: string): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Picture</title><link rel="icon" href="data:,"><style>html{overflow:hidden}body{margin:0}img{display:block;transform-origin:0 0}</style></head><body><img src="${address}" alt=""></body></html>`;

/** Draws each SVG picture to a PNG in the staging folder; one that can't be drawn is not in the answer. `notes` says when there is no browser for it. */
export const svgPictureDrawer =
  (input: { deps: PictureKindsDeps; job: JobRun; delivery: Delivery; dir: string; options: BoardExportOptions; notes: string[] }): DrawSvgPictures =>
  async (vectors) => {
    const { deps, job, delivery, dir, options, notes } = input;
    const browserPath = deps.browserPath();
    if (browserPath === null) {
      notes.push(SVG_NEEDS_BROWSER);
      return new Map();
    }
    const resources = new Map<string, { mime: string; body: Buffer }>();
    const items = vectors.map((vector, index): RenderItem => {
      const address = `${DOCUMENT_ORIGIN}/picture/${index + 1}`;
      resources.set(address, { mime: BOARD_MEDIA_MIME.svg, body: vector.body });
      const { width, height } = fitScale(vector.size, (options.scale ?? 1) * SVG_PICTURE_SCALE, SVG_PICTURE_CAPS);
      const viewport = { id: `v${index}`, label: 'Picture', width, height };
      return {
        art: { file: `.dc/picture-${index}.html`, screen: null, viewport, scale: 1, scheme: options.theme, transparent: true },
        html: () => pictureDocument(address),
        trusted: true,
        output: { kind: 'file', stagedName: `v${index}.png`, spec: { viewport, length: 'visible', deviceScale: 1, mode: 'picture', alpha: true, probe: { source: FIT_SOURCE, options: { file: '', links: false, copy: false, anchors: [] } } } },
      };
    });
    let run: RenderRun;
    try {
      run = await renderItems(deps, {
        src: { record: { path: dir }, design: { kind: 'page' }, source: createLiveFileSource(dir), live: false },
        items,
        job,
        delivery,
        browserPath,
        resources,
        counted: items.length,
        bytesMax: EXPORT_FILE_BYTES_MAX,
        progressLabel: (done, total) => `Drawing ${Math.min(done + 1, total)} of ${total} ${total === 1 ? 'picture' : 'pictures'}`,
      });
    } catch (error) {
      // A browser that can't be driven costs the SVG pictures, not the file.
      if (!(error instanceof JobFailed) || error.code !== 'no-browser') throw error;
      notes.push(error.message);
      return new Map();
    }
    const drawn = new Map<string, () => Promise<Buffer>>();
    vectors.forEach((vector, index) => {
      const done = run.done.get(index);
      const staged = done?.staged;
      if (done?.probe === true && typeof staged === 'string') drawn.set(vector.rel, () => readFile(staged));
    });
    return drawn;
  };
