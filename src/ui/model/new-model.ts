// View-model of the New dialog: what is required, and the sentence that says what is missing.

import { ARTIFACT_TYPES, type ArtifactTypeId, type ArtifactTypeSpec } from '../../shared/artifact-types.ts';
import type { DesignKind, EffectiveSystemChoice, SystemDefaultSetting, SystemPinSetting, SystemSummary } from '../../shared/types.ts';
import { BRIEF_MAX } from '../../shared/limits.ts';
import { PROJECT_CHOICE, choiceSystemsOf, effectiveSystemChoice } from '../../shared/systems.ts';
import { folderName } from './format.ts';

export type Destination = 'new-chat' | 'current-chat';

/** What the New dialog makes: a design kind, a whiteboard, or `any` (Something else: the agent picks the type). */
export type NewKind = DesignKind | 'whiteboard' | 'any';

export type NewForm = { kind: DesignKind; brief: string; preset: string | null; destination: Destination };

export const DESTINATIONS: ReadonlyArray<{ id: Destination; label: string; hint: string }> = [
  { id: 'new-chat', label: 'New chat', hint: 'Starts a chat in this project.' },
  { id: 'current-chat', label: 'Current chat', hint: 'Attaches the design to the chat you have open.' },
];

/** The New dialog's type choices, in library order (Whiteboard only in a build that ships it: see `newKinds`). */
export const NEW_KINDS: ReadonlyArray<{ id: NewKind; label: string }> = [
  { id: 'canvas', label: 'Canvas' },
  { id: 'page', label: 'Page' },
  { id: 'whiteboard', label: 'Whiteboard' },
  { id: 'any', label: 'Something else' },
];

/** The type choices this build can make: Whiteboard only once whiteboards ship. */
export const newKinds = (types: readonly Readonly<ArtifactTypeSpec>[] = ARTIFACT_TYPES): ReadonlyArray<{ id: NewKind; label: string }> =>
  NEW_KINDS.filter((entry) => entry.id !== 'whiteboard' || types.some((spec) => spec.id === 'whiteboard' && spec.shipped));

/** The dialog's title. */
export const newDialogTitle = (kind: NewKind): string => (kind === 'any' ? 'Something new' : kind === 'whiteboard' ? 'New whiteboard' : 'New design');

/** Whether the style preset, the design system and the folder apply: only a design takes them. */
export const sendsDesignFields = (kind: NewKind): kind is DesignKind => kind === 'canvas' || kind === 'page';

/** The sentence under the type tabs. */
export const kindHint = (kind: NewKind): string => {
  if (kind === 'any') return 'Describe it and your agent picks the type that fits, then tells you which one it chose.';
  if (kind === 'whiteboard') return 'A board for thinking: sticky notes, shapes, mind maps and flows. Your agent fills it in and you can edit it too.';
  return kind === 'canvas' ? 'A wall of screens at several device sizes, with comments and versions.' : 'One HTML page shown full screen, with comments and versions. Export it as a ZIP or a single file.';
};

export const startLabel = (kind: NewKind): string => (kind === 'any' ? 'Ask the agent' : kind === 'whiteboard' ? 'Start whiteboard' : kind === 'canvas' ? 'Start canvas' : 'Start page');

/** Brief is optional (the agent asks when it is empty), so only the length can be wrong. */
export const validateBrief = (brief: string): string | null => (brief.length > BRIEF_MAX ? `Keep the brief under ${BRIEF_MAX} characters.` : null);

/** Something else has nothing to go on without words, so its brief is required (said when Ask the agent is pressed). */
export const validateBriefFor = (kind: NewKind, brief: string): string | null => {
  if (kind === 'any' && brief.trim() === '') return 'Say what you want made, so the agent can pick the type.';
  return validateBrief(brief);
};

export const briefPlaceholder = (kind: NewKind): string => {
  if (kind === 'any') return 'e.g. A settings page for a budgeting app, or a design system for my site';
  if (kind === 'whiteboard') return 'e.g. A retro board for our last sprint, or a mind map of the launch';
  return kind === 'canvas' ? 'e.g. A pricing page for a coffee subscription, laptop and phone' : 'e.g. A single-page invoice template I can print';
};

export const briefLabel = (kind: NewKind): string => (kind === 'any' ? 'What do you want made?' : 'What should it be?');
export const briefHelper = (kind: NewKind): string => (kind === 'any' ? 'Your agent reads this to choose the type.' : 'Optional. Leave it empty and the agent will ask.');

// ---------------------------------------------------------------- the type entries (Phase 4 V1)

/** An empty board opened at once, with no dialog and no chat (the `whiteboard` entry opens the New dialog instead). */
export const BLANK_WHITEBOARD = 'blank-whiteboard';

/** What New ▾, a tile or an empty state can start. */
export type NewId = ArtifactTypeId | typeof BLANK_WHITEBOARD | 'any';

/** A New ▾ entry or a tile: a type from the registry, a blank whiteboard, or Something else. */
export type NewEntry = {
  id: NewId;
  /** "Canvas", "Something else". */
  name: string;
  /** The second line: "several screens". */
  hint: string;
  /** An icon name for the mark. */
  mark: string;
  /** The tile's accessible name: "New canvas, several screens". */
  aria: string;
  /** Listed but off on this device, with the reason as the second line. */
  disabled?: boolean;
  reason?: string;
};

export const SOMETHING_ELSE_HINT = 'describe it, the agent picks the type';
const BLANK_WHITEBOARD_NAME = 'Blank whiteboard';
const BLANK_WHITEBOARD_HINT = 'opens ready to draw, no chat';

const BLANK_BOARD_TITLE = 'New whiteboard';

/** The name a blank board starts with: "New whiteboard", then "New whiteboard 2" and on, the first no item has. */
export const blankBoardTitle = (taken: ReadonlyArray<string | null>): string => {
  const used = new Set(taken.map((title) => title?.trim().toLowerCase()));
  let title = BLANK_BOARD_TITLE;
  for (let n = 2; used.has(title.toLowerCase()); n += 1) title = `${BLANK_BOARD_TITLE} ${n}`;
  return title;
};

/**
 * Every type this build can make, in library order (Blank whiteboard right after Whiteboard), then Something else (AD-L1).
 * `phone` lists a type that can't be made on a phone as off, with its reason (V1 phone).
 */
export const newEntries = (input: { phone: boolean; types?: readonly Readonly<ArtifactTypeSpec>[] }): NewEntry[] => {
  const types = input.types ?? ARTIFACT_TYPES;
  const listed = types
    .filter((spec) => spec.shipped)
    .slice()
    .sort((a, b) => a.order - b.order)
    .flatMap((spec): NewEntry[] => {
      const why = input.phone ? spec.capabilities.create.phone : false;
      const off = why === false ? {} : { disabled: true, reason: why };
      const entry: NewEntry = { id: spec.id, name: spec.name.one, hint: spec.hint, mark: spec.mark, aria: `New ${spec.name.one.toLowerCase()}, ${spec.hint}`, ...off };
      if (spec.id !== 'whiteboard') return [entry];
      return [entry, { id: BLANK_WHITEBOARD, name: BLANK_WHITEBOARD_NAME, hint: BLANK_WHITEBOARD_HINT, mark: spec.mark, aria: `New ${BLANK_WHITEBOARD_NAME.toLowerCase()}, ${BLANK_WHITEBOARD_HINT}`, ...off }];
    });
  return [...listed, { id: 'any', name: 'Something else', hint: SOMETHING_ELSE_HINT, mark: 'something', aria: 'Something else, describe it and the agent picks the type' }];
};

/** The New ▾ menu's rows: "Canvas…" with its hint, an off row with its reason. Blank whiteboard asks nothing, so it has no "…". */
export const newMenuEntries = (entries: readonly NewEntry[]): Array<{ id: string; label: string; hint?: string; disabled?: boolean; reason?: string }> =>
  entries.map((entry) => ({ id: entry.id, label: entry.id === BLANK_WHITEBOARD ? entry.name : `${entry.name}…`, ...(entry.disabled ? { disabled: true, reason: entry.reason ?? '' } : { hint: entry.hint }) }));

/** Presets list with the "no preset" choice first. */
export const presetOptions = (presets: ReadonlyArray<{ id: string; name: string; bestFor: string }>): Array<{ id: string; label: string; hint?: string }> => [
  { id: '', label: 'None, let the agent suggest one' },
  ...presets.map((preset) => ({ id: preset.id, label: preset.name, hint: preset.bestFor })),
];

// ---------------------------------------------------------------- the design system field (Phase 2.5 U4)

export const SYSTEM_ASK = 'ask';
export const SYSTEM_NONE = 'none';

export type SystemFieldInput = {
  /** Every system in the folder (`GET /systems`); only Ready ones are offered. */
  systems: readonly SystemSummary[];
  /** `GET /settings` `systems`, or undefined before it loads (then no default or pin applies). */
  settings: { default: SystemDefaultSetting; pins: SystemPinSetting[] } | undefined;
  designsRoot: string;
  /** The project the new design is for (the chat's folder), or null. */
  projectDirectory: string | null;
};

export type SystemFieldView = {
  /** No Ready system exists: the field is replaced by a line that points to the systems list. */
  empty: boolean;
  options: Array<{ id: string; label: string; hint?: string }>;
  /** The id the select shows: a system id, `none`, `ask` or `PROJECT_CHOICE`. */
  value: string;
  /**
   * Why it is preselected, or what Use the project does: "From shop", "Reads shop’s design files first", "Pinned for
   * shop", "Your default"; null for a plain ask or the person's own pick of a system or none.
   */
  hint: string | null;
  /** The style preset only matters while no system decides the look. */
  showPreset: boolean;
  /** The note under the preset while the design follows the project; null otherwise. */
  presetHint: string | null;
  /** What goes to `POST /chip` as `system`: undefined when the dialog has nothing to say (no Ready system). */
  send: string | undefined;
};

/** Windows and macOS compare folder names ignoring case; a Windows-looking root is enough to tell. */
export const foldsCaseFor = (root: string, platform: string): boolean => /^[A-Za-z]:|^\\\\/.test(root) || /mac|darwin/i.test(platform);

/**
 * The field's state. `chosen` is what the person picked in the select (null until they do); until then the
 * same rules the service uses decide (use-the-project spec §1.3): a pin for the project, then Use the project (its
 * own Ready system, else its files), then the default, else ask.
 */
export const systemFieldOf = (input: SystemFieldInput, chosen: string | null, foldsCase: boolean): SystemFieldView => {
  const ready = input.systems.filter((system) => system.status === 'ready');
  const decide = (explicit: string | null): EffectiveSystemChoice =>
    effectiveSystemChoice({
      explicit,
      projectDirectory: input.projectDirectory,
      // The dialog runs no scan, so Use the project answers "follow the project" whenever no own system exists.
      project: null,
      designsRoot: input.designsRoot,
      settings: { systemDefault: input.settings?.default, systemPins: input.settings?.pins },
      systems: choiceSystemsOf(input.systems),
      foldsCase,
    });
  const effective = decide(chosen);
  if (ready.length === 0 || effective.choice === 'none-silent') return { empty: ready.length === 0, options: [], value: SYSTEM_NONE, hint: null, showPreset: true, presetHint: null, send: undefined };

  // The rules answer from the project only for a real project folder (not the designs root or inside it): asking
  // them about Use the project tells the dialog whether to offer it, with no second copy of that test here.
  const asProject = decide(PROJECT_CHOICE);
  const fromProject = (choice: EffectiveSystemChoice): boolean => choice.choice === 'project' || (choice.choice === 'system' && choice.why === 'project');
  const projectOffered = fromProject(asProject);
  const projectName = input.projectDirectory === null ? 'this project' : folderName(input.projectDirectory);

  const options = [
    ...(projectOffered ? [{ id: PROJECT_CHOICE, label: 'Use the project' }] : []),
    ...ready.map((system) => ({ id: system.id, label: system.name, hint: `Revision ${system.revision}` })),
    { id: SYSTEM_NONE, label: 'No design system' },
    { id: SYSTEM_ASK, label: 'Ask me in chat' },
  ];
  const pickedProject = chosen === PROJECT_CHOICE && projectOffered;
  let value: string;
  if (pickedProject || effective.choice === 'project') value = PROJECT_CHOICE;
  else value = effective.choice === 'system' ? effective.id : effective.choice === 'none' ? SYSTEM_NONE : SYSTEM_ASK;

  let hint: string | null = null;
  if (effective.choice === 'system' && effective.why === 'project') hint = `From ${projectName}`;
  else if (effective.choice === 'project') hint = `Reads ${projectName}’s design files first`;
  else if (chosen === null && (effective.choice === 'system' || effective.choice === 'none')) {
    if (effective.why === 'pinned') hint = `Pinned for ${projectName}`;
    else if (effective.why === 'default') hint = 'Your default';
  }
  const showPreset = effective.choice !== 'system';
  return { empty: false, options, value, hint, showPreset, presetHint: showPreset && value === PROJECT_CHOICE ? 'Used only where the project’s files say nothing.' : null, send: value };
};

export const NO_SYSTEMS_LINE = 'No design systems yet.';

// ---------------------------------------------------------------- the Folder or project field (Phase 2.6 F2)

export const FOLDER_FIELD_LABEL = 'Folder or project';
export const FOLDER_FIELD_HELPER = 'Optional. Pick where this design belongs; you can change it later.';
