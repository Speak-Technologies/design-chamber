// What a hand edit needs about the selected part: the frame's own report of it (which names the target every edit sends) and the
// file as it is now (the hash is the edit's `base`, and the source decides whether the part can be edited: AD-H1). The Code panel,
// Replace, Crop and the Layers actions all start here, so each reads the part the same way the Properties panel does. Read only.

import type { SourceResponse } from '../../shared/api.ts';
import type { InspectReport } from '../../shared/bridge-protocol.ts';
import { cleanInspectReport } from '../../shared/style-edit.ts';
import { store } from '../guest.ts';
import { checkSource, PROPERTIES_COPY, type SourceCheck } from '../model/properties-model.ts';
import { describeError } from '../model/layers-model.ts';
import type { WallHandle, WallPick } from './wall.ts';

export type Part = {
  report: InspectReport;
  source: SourceResponse;
  check: Extract<SourceCheck, { ok: true }>;
};

export type PartAnswer = { ok: true; part: Part } | { ok: false; sentence: string; ask: boolean };

/** Ask the frame about the pick, read its file, and check the part is one the file holds. Never throws: every failure is a sentence. */
export const readPart = async (wall: WallHandle, slug: string, pick: WallPick): Promise<PartAnswer> => {
  const answer = await wall.inspectPick(pick);
  if (answer.kind !== 'report') return { ok: false, sentence: PROPERTIES_COPY.noAnswer, ask: false };
  const report = cleanInspectReport(answer.report);
  let source: SourceResponse;
  try {
    source = await store.loadSource(slug, pick.screen);
  } catch (error) {
    return { ok: false, sentence: describeError(error).message, ask: false };
  }
  const check = checkSource(source, report.target);
  if (!check.ok) return { ok: false, sentence: check.sentence, ask: check.ask };
  return { ok: true, part: { report, source, check } };
};
