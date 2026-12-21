// The `design_look` OpenCode tool (documentation/specs/phase-4-agent-playbook.md C.3, C.4): the design_check
// pattern. It runs inside OpenCode with the user's full access, so it decides very little and checks it all
// before anything runs: a bare design folder name or system id, each target against the look's grammar
// (look/targets.ts, the same the CLI uses), numbers in range, the selector one line of at most 300
// characters. The `dc look` child does the drawing under the designs root it resolves itself; the program,
// the environment, the caps and the timeout are run-cli.ts's. Every option reaches the child as one
// `--name=value` word, so no value can be read as another option.
//
// No Node import here, static or dynamic: built-ins arrive through `ToolDeps` (index.ts).

import { CHECK_TOOL_ERROR_TEXT_MAX, CHECK_TOOL_STDOUT_MAX_BYTES, LOOK_TARGETS_MAX, SLUG_PATTERN, SYSTEM_ID_PATTERN } from '../shared/limits.ts';
import {
  LOOK_ELEMENT_SENTENCE,
  LOOK_FRAMES_SENTENCE,
  LOOK_FROM_SENTENCE,
  LOOK_SCHEME_SENTENCE,
  LOOK_SIZE_SENTENCE,
  LOOK_SYSTEM_NEEDS_TARGET,
  LOOK_SYSTEM_WIDTH_SENTENCE,
  LOOK_TOO_MANY_TARGETS,
  LOOK_WIDTH_SENTENCE,
  parseBoardWidthValue,
  parseDesignWhat,
  parseFramesValue,
  parseFromValue,
  parseSchemeValue,
  parseSelectorValue,
  parseSizeValue,
  parseSystemWhat,
  parseWidthValue,
} from '../service/look/targets.ts';
import { childEnv, errorCode, resolveRuntime, runChild, type ChildOutcome, type ToolDeps } from './run-cli.ts';
import type { ToolAnswer, ToolContext } from './check-tool.ts';

export const LOOK_TOOL_NAME = 'design_look';

export const LOOK_TOOL_DESCRIPTION =
  'Picture one screen, row, wall, section, part or element of a design at a size you can read, and save the PNGs to look at. Use it after design_check when a picture is too small to read.';

/** Plain JSON Schema (OpenCode takes no zod here). Extra keys are let through and ignored. */
export const LOOK_TOOL_INPUT = {
  type: 'object',
  additionalProperties: true,
  properties: {
    design: { type: 'string', description: 'The design folder name, such as pricing-page' },
    system: { type: 'string', description: 'Instead of design: a design system id, such as acme' },
    what: {
      type: 'array',
      items: { type: 'string' },
      description:
        'Up to 4 targets. A page: page or open. A canvas: a screen id, row:<name>, flow:<name>, wall (the first wall, the default), wall:<id> (one wall) or open. A design system: foundations, components, patterns, brand, <area>/<entry id> or screen:<id>. A whiteboard: page:<id>, section:<id>, item:<id>, items:<id>,<id>, region:<page id>:<x>,<y>,<w>,<h> (the first board page by default). A data page: dashboard (the default), story, step:<n> or part:<id>',
    },
    size: { type: 'string', description: 'One viewport id from design.json, such as phone' },
    width: { type: ['number', 'string'], description: 'A page or screen: a width from 320 to 1920 that replaces the viewport width. A design system: wide or narrow. A data page: 1400, 400 or 390' },
    from: { type: 'number', description: 'Start the pictures this far down the page, in px, to see further down' },
    element: { type: 'string', description: 'A CSS selector: picture the first element it matches, close up' },
    frames: { type: 'array', items: { type: 'number' }, description: 'Up to 6 times in ms (0 to 10000): pause every CSS and Web Animation at each and picture it' },
    scheme: { type: 'string', enum: ['light', 'dark'], description: 'Draw in light or dark colours' },
  },
} as const;

const NOT_A_DESIGN_SENTENCE = 'That is not a design folder name. Use the name of a folder in the Designs folder, such as pricing-page.';
const NOT_A_SYSTEM_SENTENCE = "That is not a design system id. Use the name of a folder in the Designs folder's _systems folder, such as acme.";
const BOTH_SENTENCE = 'Look at a design or a design system, not both: give design or system.';
const NOT_AN_OBJECT_SENTENCE = 'Give the tool its input as an object, such as { "design": "shop", "what": ["home"] }.';
const NOT_A_LIST_SENTENCE = 'what takes a list of targets, such as ["home", "row:Plans"].';
const SYSTEM_OPTIONS_SENTENCE = 'A design system takes only what, width (wide or narrow) and scheme (light or dark).';
const SETUP_SENTENCE = "Design Chamber hasn't set up its tools yet. Open the Design Chamber panel once, then try again.";
const LAUNCHER_SENTENCE = "The design_look tool can't run in this setup. Run dc look with the launcher named in the AGENTS.md file in the Designs folder instead.";
const CLI_MISSING_SENTENCE = "Design Chamber's program is missing from its extension folder. Reinstall Design Chamber, then try again.";
const STOPPED_SENTENCE = 'The look was stopped before it finished, so no pictures were kept.';
const TIMEOUT_SENTENCE = 'The look took longer than 3 minutes and was stopped. Look at fewer targets at a time.';
const COULD_NOT_RUN = 'The look could not run: ';

const answer = (content: string, exit: 0 | 2): ToolAnswer => ({ content, metadata: { designChamber: { exit } } });

/** Absent, null and '' all mean "not given" (models send all three for an optional field). */
const given = (value: unknown): boolean => value !== undefined && value !== null && value !== '';

/** Targets as an array or a stringified array; one plain string is one target (a row name may hold a comma). */
const targetList = (value: unknown): unknown[] | null => {
  if (!given(value)) return [];
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(text);
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  return [text];
};

/** Frames as numbers, numeric strings, a stringified array or "0,300,600". */
const framesText = (value: unknown): unknown => {
  if (typeof value === 'string' && value.trim().startsWith('[')) {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return null;
    }
  }
  return value;
};

export type LookToolInput =
  | { design: string; what: string[]; size: string | null; width: number | null; from: number | null; element: string | null; frames: number[] | null; scheme: 'light' | 'dark' | null }
  | { system: string; what: string[]; width: 'wide' | 'narrow' | null; scheme: 'light' | 'dark' | null };

export type ParsedLook = ({ ok: true } & LookToolInput) | { ok: false; message: string };

/** The tool input, validated at the boundary with the CLI's own grammar; nothing the grammar refuses reaches the child. */
export const parseLookInput = (input: unknown): ParsedLook => {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return { ok: false, message: NOT_AN_OBJECT_SENTENCE };
  const value = input as Record<string, unknown>;
  const list = targetList(value.what);
  if (list === null || !list.every((one): one is string => typeof one === 'string')) return { ok: false, message: NOT_A_LIST_SENTENCE };
  const what = [...new Set(list)];
  if (what.length > LOOK_TARGETS_MAX) return { ok: false, message: LOOK_TOO_MANY_TARGETS };
  const scheme = given(value.scheme) ? parseSchemeValue(value.scheme) : null;
  if (given(value.scheme) && scheme === null) return { ok: false, message: LOOK_SCHEME_SENTENCE.replace('--scheme', 'scheme') };

  if (given(value.system)) {
    if (given(value.design)) return { ok: false, message: BOTH_SENTENCE };
    if (typeof value.system !== 'string' || !SYSTEM_ID_PATTERN.test(value.system) || value.system === 'none' || value.system === 'ask') return { ok: false, message: NOT_A_SYSTEM_SENTENCE };
    if (given(value.size) || given(value.from) || given(value.element) || given(value.frames)) return { ok: false, message: SYSTEM_OPTIONS_SENTENCE };
    const width = given(value.width) ? parseBoardWidthValue(value.width) : null;
    if (given(value.width) && width === null) return { ok: false, message: LOOK_SYSTEM_WIDTH_SENTENCE.replace('--width', 'width').replace('--system', 'system') };
    if (what.length === 0) return { ok: false, message: LOOK_SYSTEM_NEEDS_TARGET };
    for (const one of what) {
      const parsed = parseSystemWhat(one);
      if ('error' in parsed) return { ok: false, message: parsed.error };
    }
    return { ok: true, system: value.system, what, width, scheme };
  }

  if (typeof value.design !== 'string' || !SLUG_PATTERN.test(value.design)) return { ok: false, message: NOT_A_DESIGN_SENTENCE };
  for (const one of what) {
    const parsed = parseDesignWhat(one);
    if ('error' in parsed) return { ok: false, message: parsed.error };
  }
  const size = given(value.size) ? parseSizeValue(value.size) : null;
  if (given(value.size) && size === null) return { ok: false, message: LOOK_SIZE_SENTENCE.replace('--size', 'size') };
  const width = given(value.width) ? parseWidthValue(value.width) : null;
  if (given(value.width) && width === null) return { ok: false, message: LOOK_WIDTH_SENTENCE.replace('--width', 'width') };
  const from = given(value.from) ? parseFromValue(value.from) : null;
  if (given(value.from) && from === null) return { ok: false, message: LOOK_FROM_SENTENCE.replace('--from', 'from') };
  const element = given(value.element) ? parseSelectorValue(value.element) : null;
  if (given(value.element) && element === null) return { ok: false, message: LOOK_ELEMENT_SENTENCE.replace('--element', 'element') };
  const frames = given(value.frames) ? parseFramesValue(framesText(value.frames)) : null;
  if (given(value.frames) && frames === null) return { ok: false, message: LOOK_FRAMES_SENTENCE.replace('--frames', 'frames') };
  return { ok: true, design: value.design, what, size, width, from, element, frames, scheme };
};

/** The child's arguments: every value in its own `--name=value` word, targets as validated text. */
export const buildLookArgs = (cliPath: string, input: LookToolInput): string[] => {
  const scheme = input.scheme !== null ? [`--scheme=${input.scheme}`] : [];
  if ('system' in input) return [cliPath, 'look', `--system=${input.system}`, ...input.what, ...(input.width !== null ? [`--width=${input.width}`] : []), ...scheme];
  return [
    cliPath,
    'look',
    input.design,
    ...input.what,
    ...(input.size !== null ? [`--size=${input.size}`] : []),
    ...(input.width !== null ? [`--width=${input.width}`] : []),
    ...(input.from !== null ? [`--from=${input.from}`] : []),
    ...(input.element !== null ? [`--element=${input.element}`] : []),
    ...(input.frames !== null ? [`--frames=${input.frames.join(',')}`] : []),
    ...scheme,
  ];
};

/** The child's answer: its text on exit 0; on exit 2 its text (no pictures, with the reason) or its one-line refusal. */
export const lookToolResult = (outcome: ChildOutcome): ToolAnswer => {
  if (outcome.kind === 'timeout') return answer(TIMEOUT_SENTENCE, 2);
  if (outcome.kind === 'spawn-error') return answer(`Design Chamber could not start its look (${outcome.code}).`, 2);
  if (outcome.code === null) return answer(STOPPED_SENTENCE, 2);
  const note = outcome.stdoutCut ? `\n(The rest of the output was cut at ${Math.round(CHECK_TOOL_STDOUT_MAX_BYTES / 1_048_576)} MB.)\n` : '';
  if (outcome.code === 0) return answer(`${outcome.stdout}${note}`, 0);
  if (outcome.stdout.trim() !== '') return answer(`${outcome.stdout}${note}`, 2);
  const raw = outcome.stderr.trim().slice(0, CHECK_TOOL_ERROR_TEXT_MAX);
  return answer(raw === '' ? `${COULD_NOT_RUN}it stopped with exit code ${outcome.code}.` : raw, 2);
};

/** The whole `execute`. Never rejects. */
export const runDesignLook = async (input: unknown, signal: AbortSignal | undefined, deps: ToolDeps): Promise<ToolAnswer> => {
  try {
    const parsed = parseLookInput(input);
    if (!parsed.ok) return answer(parsed.message, 2);
    const runtime = await resolveRuntime(deps);
    if (!runtime.ok) return answer(runtime.reason === 'setup' ? SETUP_SENTENCE : runtime.reason === 'cli-missing' ? CLI_MISSING_SENTENCE : LAUNCHER_SENTENCE, 2);
    if (signal?.aborted) return answer(STOPPED_SENTENCE, 2);
    const outcome = await runChild(deps, runtime.execPath, buildLookArgs(deps.cliPath, parsed), childEnv(deps.env, deps.platform), signal);
    return lookToolResult(outcome);
  } catch (error) {
    return answer(`Design Chamber could not start its look (${errorCode(error)}).`, 2);
  }
};

export type DesignLookTool = {
  name: string;
  description: string;
  options: { codemode: false };
  input: typeof LOOK_TOOL_INPUT;
  execute(input: unknown, context: ToolContext | undefined): Promise<ToolAnswer>;
};

/** The tool OpenCode registers. `deps` is built per call, so a missing built-in only fails that call. */
export const createDesignLookTool = (deps: () => ToolDeps): DesignLookTool => ({
  name: LOOK_TOOL_NAME,
  description: LOOK_TOOL_DESCRIPTION,
  // Seen directly in the tool list, next to design_check.
  options: { codemode: false },
  input: LOOK_TOOL_INPUT,
  async execute(input, context) {
    let built: ToolDeps;
    try {
      built = deps();
    } catch (error) {
      return answer(`Design Chamber could not start its look (${errorCode(error)}).`, 2);
    }
    return runDesignLook(input, context?.signal, built);
  },
});
