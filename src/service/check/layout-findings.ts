// What the check tells the agent about the user's arrangement (documentation/specs/phase-4-library-and-
// canvas-technical.md §K, D.2): the user's layout.json wins over the agent's design.json, and the
// agent should know where it was overruled. Pure, from the files only (the CLI runs it too):
//   - layout-file-edited (warning): layout.json is not exactly what Design Chamber writes (it writes one
//     canonical form, `serializeLayout`), so someone else changed it, or it cannot be read;
//   - wall-overruled (note): the agent put a screen on one wall, the user moved it to another;
//   - note-edited (note): the user edited or deleted one of the agent's notes;
//   - placed-screen-gone (note): a stored position names a screen design.json no longer lists.
// Screen ids are design.json's (SCREEN_ID_PATTERN by construction) or layout keys (checked by the
// tolerant read); names and text are cut here and cleaned again by the report parser.

import { clip, oneLine } from '../../shared/agent/context.ts';
import { LAYOUT_FILE, parseLayoutText, serializeLayout, type LayoutJson } from '../../shared/layout-json.ts';
import { SCREEN_ID_PATTERN, WALL_NAME_MAX } from '../../shared/limits.ts';
import type { CheckFindingData, DesignJson } from '../../shared/types.ts';
import { resolveWalls } from '../../shared/walls.ts';

/** `note-edited` carries the note's text cut to this many characters (types.ts `CheckFindingParams.text`). */
const NOTE_FINDING_TEXT_MAX = 80;

/** layout.json as the static check read it: absent, too large to read, or its text. */
export type LayoutFileText = { kind: 'absent' } | { kind: 'too-large' } | { kind: 'text'; text: string };

/** The parsed layout for the rest of the check (null when absent or unreadable). */
export const layoutOfFile = (file: LayoutFileText): LayoutJson | null => {
  if (file.kind !== 'text') return null;
  const parsed = parseLayoutText(file.text);
  return parsed.state === 'ok' ? parsed.layout : null;
};

/** The screen a stored position names (`a:<screen>@<viewport>` or `r:<screen>`). */
const screenOfKey = (key: string): string | null => {
  const screen = /^[ar]:([^@]+)/.exec(key)?.[1];
  return screen !== undefined && SCREEN_ID_PATTERN.test(screen) ? screen : null;
};

export const layoutFindings = (input: { design: DesignJson; file: LayoutFileText }): CheckFindingData[] => {
  const { design, file } = input;
  if (design.kind !== 'canvas' || file.kind === 'absent') return [];
  const where = { file: LAYOUT_FILE, viewport: null } as const;
  if (file.kind === 'too-large') return [{ code: 'layout-file-edited', ...where, screen: null }];
  const parsed = parseLayoutText(file.text);
  if (parsed.state !== 'ok') return [{ code: 'layout-file-edited', ...where, screen: null }];

  const findings: CheckFindingData[] = [];
  if (serializeLayout(parsed.raw) !== file.text) findings.push({ code: 'layout-file-edited', ...where, screen: null });

  const layout = parsed.layout;
  const walls = resolveWalls(design, layout);
  const nameOf = (id: string): string => clip(oneLine(walls.walls.find((wall) => wall.id === id)?.name ?? design.walls?.find((wall) => wall.id === id)?.name ?? id), WALL_NAME_MAX);
  for (const problem of walls.problems) {
    if (problem.code !== 'moved-screen') continue;
    findings.push({ code: 'wall-overruled', ...where, screen: problem.screen, params: { wallFrom: nameOf(problem.agentWall), wallTo: nameOf(problem.userWall) } });
  }

  for (const note of design.notes ?? []) {
    // Own keys only: `constructor` is a valid note id, and a plain object answers it from its prototype.
    if (layout.noteEdits === undefined || !Object.hasOwn(layout.noteEdits, note.id)) continue;
    findings.push({ code: 'note-edited', ...where, screen: null, params: { text: clip(oneLine(note.text), NOTE_FINDING_TEXT_MAX) } });
  }

  const listed = new Set(design.screens.map((screen) => screen.id));
  const gone = new Set<string>();
  for (const key of Object.keys(layout.boards ?? {})) {
    const screen = screenOfKey(key);
    if (screen === null || listed.has(screen) || gone.has(screen)) continue;
    gone.add(screen);
    findings.push({ code: 'placed-screen-gone', ...where, screen });
  }
  return findings;
};
