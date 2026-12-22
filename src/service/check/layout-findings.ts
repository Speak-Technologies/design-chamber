// What the check tells the agent about the user's arrangement (documentation/specs/phase-4-library-and-
// canvas-technical.md §K, D.2): the user's layout.json wins over the agent's design.json, and the
// agent should know where it was overruled. Pure, from the files only (the CLI runs it too):
//   - layout-file-edited (warning): layout.json is not exactly what Design Chamber writes (it writes one
//     canonical form, `serializeLayout`), so someone else changed it, or it cannot be read;
//   - wall-overruled (note): the agent put a screen on one wall, the user moved it to another;
//   - note-edited (note): the user edited or deleted one of the agent's notes;
//   - placed-screen-gone (note): a stored position names a screen design.json no longer lists;
//   - wall-full (warning, AD-C4): a wall holds more than SCREENS_PER_WALL_MAX screens, so the rest are
//     on no wall's view. Read with or without layout.json (the agent's own walls can overfill one).
//   - wall-hidden (warning): a grouped row offers only the sizes all its screens have, so a screen's other sizes are
//     off the wall.
// Screen ids are design.json's (SCREEN_ID_PATTERN by construction) or layout keys (checked by the
// tolerant read); names and text are cut here and cleaned again by the report parser.

import { clip, oneLine } from '../../shared/agent/context.ts';
import { LAYOUT_FILE, parseLayoutText, serializeLayout, type LayoutJson } from '../../shared/layout-json.ts';
import { DESIGN_JSON_FILE } from '../../shared/design-json.ts';
import { SCREEN_ID_PATTERN, SCREENS_PER_WALL_MAX, WALL_NAME_MAX } from '../../shared/limits.ts';
import type { CheckFindingData, DesignJson, Screen, Viewport } from '../../shared/types.ts';
import { NO_CHOICES, planWall, wallRowPlans, type WallRowPlan } from '../../shared/wall-rows.ts';
import { resolveWalls, screensOfWall, type WallsResolution } from '../../shared/walls.ts';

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

/** One `wall-full` per overfull wall: the first screen past the cap named, how many are past it. */
const wallFullFindings = (design: DesignJson, walls: WallsResolution): CheckFindingData[] =>
  walls.problems.flatMap((problem): CheckFindingData[] => {
    if (problem.code !== 'wall-full' || problem.hidden[0] === undefined) return [];
    const name = walls.walls.find((wall) => wall.id === problem.wall)?.name ?? problem.wall;
    return [{ code: 'wall-full', file: DESIGN_JSON_FILE, viewport: null, screen: problem.hidden[0], params: { wallTo: clip(oneLine(name), WALL_NAME_MAX), count: problem.hidden.length, max: SCREENS_PER_WALL_MAX } }];
  });

/** Screens a `wall-hidden` sentence names before it counts the rest. */
const HIDDEN_SCREENS_NAMED = 3;

/** One grouped row: its members, the size it is drawn at, and the sizes a member's board can be seen at. */
const groupOf = (row: WallRowPlan): { grouped: 'row' | 'flow' | 'directions'; name: string; members: Screen[]; shown: Viewport; reachable: Viewport[] } | null => {
  if (row.kind === 'screen') return null;
  if (row.kind === 'row') return { grouped: 'row', name: row.row.name, members: row.row.members, shown: row.row.viewport, reachable: row.row.options };
  if (row.kind === 'flow') return { grouped: 'flow', name: row.row.name, members: row.row.steps, shown: row.row.viewport, reachable: row.row.options };
  return { grouped: 'directions', name: row.row.root.id, members: [row.row.root, ...row.row.members], shown: row.row.viewport, reachable: row.row.options };
};

/**
 * One `wall-hidden` per grouped row that leaves boards off its wall. A plain screen row draws every size. A marked row,
 * a flow and directions show one size at a time, picked with "Show at", which offers the sizes every member has: only a
 * size some member lacks is off the wall.
 */
const wallHiddenFindings = (design: DesignJson, walls: WallsResolution): CheckFindingData[] =>
  walls.walls.flatMap((wall) => {
    const screens = screensOfWall(design.screens, walls, wall.id);
    return wallRowPlans(screens, planWall(screens, design.viewports, NO_CHOICES)).flatMap((row): CheckFindingData[] => {
      const group = groupOf(row);
      if (group === null) return [];
      const hidden = group.members.flatMap((screen) => {
        const sizes = design.viewports.filter((viewport) => (screen.viewports?.includes(viewport.id) ?? true) && !group.reachable.some((one) => one.id === viewport.id));
        return sizes.length === 0 ? [] : [{ screen: screen.id, sizes: sizes.map((viewport) => clip(oneLine(viewport.label), WALL_NAME_MAX)).join(' and ') }];
      });
      const first = hidden[0];
      if (first === undefined) return [];
      const named = hidden.slice(0, HIDDEN_SCREENS_NAMED).map((one) => `"${one.screen}" at ${one.sizes}`);
      if (hidden.length > HIDDEN_SCREENS_NAMED) named.push(`and ${hidden.length - HIDDEN_SCREENS_NAMED} more`);
      return [{ code: 'wall-hidden', file: DESIGN_JSON_FILE, viewport: null, screen: first.screen, params: { grouped: group.grouped, rowName: group.name, value: clip(oneLine(group.shown.label), WALL_NAME_MAX), list: named.join('; ') } }];
    });
  });

/** What the walls themselves leave out, whatever layout.json says. */
const wallFindings = (design: DesignJson, walls: WallsResolution): CheckFindingData[] => [...wallFullFindings(design, walls), ...wallHiddenFindings(design, walls)];

export const layoutFindings = (input: { design: DesignJson; file: LayoutFileText }): CheckFindingData[] => {
  const { design, file } = input;
  if (design.kind !== 'canvas') return [];
  // No arrangement, or one that can't be read: the agent's walls alone (what the wall shows then).
  if (file.kind === 'absent') return wallFindings(design, resolveWalls(design, null));
  const where = { file: LAYOUT_FILE, viewport: null } as const;
  if (file.kind === 'too-large') return [{ code: 'layout-file-edited', ...where, screen: null }, ...wallFindings(design, resolveWalls(design, null))];
  const parsed = parseLayoutText(file.text);
  if (parsed.state !== 'ok') return [{ code: 'layout-file-edited', ...where, screen: null }, ...wallFindings(design, resolveWalls(design, null))];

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
  findings.push(...wallFindings(design, walls));
  return findings;
};
