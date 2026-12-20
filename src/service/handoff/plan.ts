// What a handoff holds, worked out from the design folder without a browser (documentation/specs/
// phase-3-technical.md AD-13 step 1, B16-1): the current design only, Current of each direction row,
// written screens only, every size each screen is made at. Each screen is bundled the way an export
// bundles it, so the files it reads (stylesheets, images, fonts) are known and hashed: those hashes are
// what B16-1 compares with the last handoff, and what `.chamber/handoff.json` keeps.
//
// Shared by the Hand off sheet's view (`GET /designs/:slug/handoff`) and the job, so both agree.

import { createHash } from 'node:crypto';

import { ENTRY_FILE, screenFileOf } from '../../shared/design-json.ts';
import { HANDOFF_FILE_HASHES_MAX } from '../../shared/limits.ts';
import type { DesignJson, Screen, Viewport } from '../../shared/types.ts';
import { NO_CHOICES, planWall, wallRowPlans } from '../../shared/wall-rows.ts';
import { BundleMissingEntry, BundleTooLarge, bundleDocument, createLiveFileSource, type FileSource } from '../bundle.ts';
import type { DesignRecord } from '../context.ts';
import { exportIncludes } from '../export.ts';
import type { HandoffRecord } from './record.ts';

export const NOTHING_TO_HAND_OFF = 'Nothing to hand off yet.';

export type PlannedScreen = {
  /** Screen id; null on a page. */
  id: string | null;
  title: string;
  description: string;
  /** Design-relative HTML (`screens/cart.html`, `index.html`). */
  file: string;
  viewports: Viewport[];
  /** Every design file the screen reads when bundled, itself first; only `exportIncludes` files. */
  inputs: string[];
};

export type HandoffPlan = {
  design: DesignJson;
  screens: PlannedScreen[];
  /** Direction rows: their Current title and how many other directions were left out. */
  directions: { screen: string; count: number }[];
  /** Titles of screens not written yet. */
  unwritten: string[];
  /** Every handed-off design file → sha256 (screen HTML and what the screens read), at most `HANDOFF_FILE_HASHES_MAX`. */
  hashes: Map<string, string>;
};

const madeAt = (screen: Screen, viewports: readonly Viewport[]): Viewport[] => (screen.viewports === undefined ? [...viewports] : viewports.filter((viewport) => screen.viewports?.includes(viewport.id)));

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

/** The current screens in wall order, Current for each direction row; directions and their counts on the side. */
const orderedScreens = (design: DesignJson): { screens: Screen[]; directions: { screen: string; count: number }[] } => {
  const screens: Screen[] = [];
  const directions: { screen: string; count: number }[] = [];
  for (const row of wallRowPlans(design.screens, planWall(design.screens, design.viewports, NO_CHOICES))) {
    switch (row.kind) {
      case 'screen':
        screens.push(row.screen);
        break;
      case 'flow':
        screens.push(...row.row.steps);
        break;
      case 'row':
        screens.push(...row.row.members);
        break;
      case 'directions':
        screens.push(row.row.root);
        if (row.row.members.length > 0) directions.push({ screen: row.row.root.title, count: row.row.members.length });
        break;
    }
  }
  return { screens, directions };
};

/** The files one screen reads (itself first), or just itself when it can't be bundled; null when it is not written. */
const inputsOf = async (source: FileSource, file: string, foldsCase: boolean): Promise<string[] | null> => {
  try {
    const bundle = await bundleDocument(source, file, { mode: 'export' });
    const referenced = new Set(bundle.inputs.map((input) => input.rel));
    const rels = [file, ...bundle.inputs.map((input) => input.rel).filter((rel) => rel !== file && exportIncludes(rel, referenced, foldsCase))];
    return [...new Set(rels)];
  } catch (error) {
    if (error instanceof BundleMissingEntry) return null;
    if (error instanceof BundleTooLarge) return [file];
    throw error;
  }
};

export const planHandoff = async (record: DesignRecord, foldsCase: boolean, source: FileSource = createLiveFileSource(record.path)): Promise<HandoffPlan> => {
  const design = record.design;
  const candidates: { screen: Screen | null; title: string; description: string; file: string; viewports: Viewport[] }[] =
    design.kind === 'page'
      ? [{ screen: null, title: design.title, description: design.brief, file: ENTRY_FILE, viewports: [...design.viewports] }]
      : [];
  let directions: { screen: string; count: number }[] = [];
  if (design.kind === 'canvas') {
    const ordered = orderedScreens(design);
    directions = ordered.directions;
    for (const screen of ordered.screens) candidates.push({ screen, title: screen.title, description: screen.description ?? '', file: screenFileOf(screen.id), viewports: madeAt(screen, design.viewports) });
  }
  const screens: PlannedScreen[] = [];
  const unwritten: string[] = [];
  for (const candidate of candidates) {
    const written = candidate.screen === null ? record.files.entry?.exists === true : record.files.screens[candidate.screen.id]?.exists === true;
    const inputs = written ? await inputsOf(source, candidate.file, foldsCase) : null;
    if (inputs === null) {
      unwritten.push(candidate.title);
      continue;
    }
    screens.push({ id: candidate.screen?.id ?? null, title: candidate.title, description: candidate.description, file: candidate.file, viewports: candidate.viewports, inputs });
  }
  const hashes = new Map<string, string>();
  for (const screen of screens) {
    for (const rel of screen.inputs) {
      if (hashes.has(rel) || hashes.size >= HANDOFF_FILE_HASHES_MAX) continue;
      const file = await source.read(rel).catch(() => null);
      if (file !== null) hashes.set(rel, sha256(file.bytes));
    }
  }
  return { design, screens, directions, unwritten, hashes };
};

export type ScreenChange = { state: 'new' | 'changed' | 'unchanged'; shared: boolean };

/**
 * B16-1 per screen against the last handoff: `new` when its HTML was not handed off, `changed` when its
 * HTML's hash differs, or when a file it reads changed, appeared or went (`shared`), else `unchanged`.
 */
export const screenChanges = (plan: Pick<HandoffPlan, 'screens' | 'hashes'>, last: Pick<HandoffRecord, 'files'>): ScreenChange[] =>
  plan.screens.map((screen) => {
    const before = last.files[screen.file];
    if (before === undefined) return { state: 'new', shared: false };
    if (before !== plan.hashes.get(screen.file)) return { state: 'changed', shared: false };
    const shared = screen.inputs.some((rel) => rel !== screen.file && last.files[rel] !== plan.hashes.get(rel));
    return shared ? { state: 'changed', shared: true } : { state: 'unchanged', shared: false };
  });

/** Anything handed off changed since the last handoff (a screen, a shared file, a screen added or gone). */
export const changedSince = (plan: Pick<HandoffPlan, 'hashes'>, last: Pick<HandoffRecord, 'files'>): boolean => {
  const before = Object.entries(last.files);
  if (before.length !== plan.hashes.size) return true;
  return before.some(([rel, hash]) => plan.hashes.get(rel) !== hash);
};
