// The export probe's answer, checked (documentation/specs/phase-3-technical.md AD-7). The probe runs
// in the rendered design's own document, so the design can forge any of it: only its own export
// changes, and only within these bounds. Pure.

import {
  EXPORT_PROBE_ANCHORS_MAX,
  EXPORT_PROBE_COPY_CHARS_MAX,
  EXPORT_PROBE_COPY_ENTRIES_MAX,
  EXPORT_PROBE_LINKS_MAX,
} from '../../shared/limits.ts';
import type { CssRect } from './contracts.ts';

/** A web link's address, at most this long (the PDF and PPTX links carry it). */
export const EXPORT_LINK_URL_MAX = 2000;

export type ExportProbeLink = { rect: CssRect; kind: 'screen'; target: string } | { rect: CssRect; kind: 'web'; target: string };
export type ExportProbe = {
  /** The document's height in CSS px, or null when it was not a finite positive number. */
  docHeight: number | null;
  links: ExportProbeLink[];
  copy: string[];
  anchors: { id: string; rect: CssRect }[];
};

/**
 * What the answer is checked against: the design-relative files of the screens in this export (a
 * `screen` link to anything else is dropped), the picture's CSS size (rects are clamped to it, and a
 * rect with nothing left is dropped), and the anchor ids that were asked for.
 */
export type ExportProbeKnown = {
  files: ReadonlySet<string>;
  width: number;
  height: number;
  anchorIds: ReadonlySet<string>;
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** A rect clamped to `[0, width] × [0, height]`; null when not four finite numbers or nothing is left. */
export const clampRect = (value: unknown, width: number, height: number): CssRect | null => {
  if (!isRecord(value)) return null;
  const { x, y, width: w, height: h } = value;
  if (!finite(x) || !finite(y) || !finite(w) || !finite(h) || w <= 0 || h <= 0) return null;
  const left = Math.max(0, Math.min(width, x));
  const top = Math.max(0, Math.min(height, y));
  const right = Math.max(0, Math.min(width, x + w));
  const bottom = Math.max(0, Math.min(height, y + h));
  if (right - left <= 0 || bottom - top <= 0) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
};

/** An http or https address as the URL parser writes it, or null. No user name or password, at most `EXPORT_LINK_URL_MAX`. */
export const webTarget = (value: unknown): string | null => {
  if (typeof value !== 'string' || value.length > EXPORT_LINK_URL_MAX) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  return url.href.length <= EXPORT_LINK_URL_MAX ? url.href : null;
};

const collapse = (text: string): string =>
  text
    // Control and bidi characters never reach a file the user shares.
    .replace(/[\u0000-\u001f\u007f-\u009f؜‎‏‪-‮⁦-⁩]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** The probe's answer, validated and capped. Anything that is not the probe's shape reads as empty. */
export const sanitizeExportProbe = (raw: unknown, known: ExportProbeKnown): ExportProbe => {
  if (!isRecord(raw)) return { docHeight: null, links: [], copy: [], anchors: [] };
  const docHeight = finite(raw.docHeight) && raw.docHeight > 0 ? raw.docHeight : null;

  const links: ExportProbeLink[] = [];
  for (const entry of Array.isArray(raw.links) ? raw.links : []) {
    if (links.length >= EXPORT_PROBE_LINKS_MAX) break;
    if (!isRecord(entry)) continue;
    const rect = clampRect(entry.rect, known.width, known.height);
    if (rect === null) continue;
    if (entry.kind === 'screen' && typeof entry.target === 'string' && known.files.has(entry.target)) {
      links.push({ rect, kind: 'screen', target: entry.target });
    } else if (entry.kind === 'web') {
      const target = webTarget(entry.target);
      if (target !== null) links.push({ rect, kind: 'web', target });
    }
  }

  const copy: string[] = [];
  let chars = 0;
  for (const entry of Array.isArray(raw.copy) ? raw.copy : []) {
    if (copy.length >= EXPORT_PROBE_COPY_ENTRIES_MAX || chars >= EXPORT_PROBE_COPY_CHARS_MAX) break;
    if (typeof entry !== 'string') continue;
    const text = collapse(entry.slice(0, EXPORT_PROBE_COPY_CHARS_MAX)).slice(0, EXPORT_PROBE_COPY_CHARS_MAX - chars);
    if (text === '') continue;
    copy.push(text);
    chars += text.length;
  }

  const anchors: ExportProbe['anchors'] = [];
  const seen = new Set<string>();
  for (const entry of Array.isArray(raw.anchors) ? raw.anchors : []) {
    if (anchors.length >= EXPORT_PROBE_ANCHORS_MAX) break;
    if (!isRecord(entry) || typeof entry.id !== 'string' || !known.anchorIds.has(entry.id) || seen.has(entry.id)) continue;
    const rect = clampRect(entry.rect, known.width, known.height);
    if (rect === null) continue;
    seen.add(entry.id);
    anchors.push({ id: entry.id, rect });
  }

  return { docHeight, links, copy, anchors };
};
