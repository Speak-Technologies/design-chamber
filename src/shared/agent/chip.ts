// The chip core text (docs/SPEC.md §11.3): the compact message that rides on `/design`,
// `/page` and "Continue in chat". The host caps chip text at 16 000 chars (F15) and the full
// rules are far longer, so the core makes `<design>/.chamber/RULES.md` mandatory reading and
// carries only what the agent needs before it opens that file.

import { BRIEF_MAX, CHIP_PROJECT_PATHS_MAX, HOST_ATTACH_TITLE_MAX, TITLE_MAX } from '../limits.ts';
import { ARTIFACT_TYPES, type ArtifactTypeSpec } from '../artifact-types.ts';
import { VIEWPORT_LAPTOP, VIEWPORT_PHONE } from '../design-json.ts';
import { CHIP_PROVIDER_ID, type DesignChip, type DesignKind } from '../types.ts';
import { GUIDE_FILE, guideTypeLines, shippedTypePhrases } from './guide.ts';
import { clip, designFilePath, formatViewport, joinFolder, oneLine, rulesPathOf, systemOf, type AgentContext, type ProjectRules } from './context.ts';
import { referenceListLines } from './references-block.ts';

/** `new`: the design was just created. `continue`: it exists; the chat is (re)starting work on it. */
export type ChipMode = 'new' | 'continue';

const PATH_SHOWN_MAX = 100;
const DIRECTORY_SHOWN_MAX = 260;

const kindWord = (kind: DesignKind): string => (kind === 'canvas' ? 'canvas' : 'page');

/** A short design title from the user's brief: its first sentence, ≤ 60 chars on a word boundary. */
export const titleFromBrief = (brief: string, kind: DesignKind): string => {
  const firstLine = brief.split(/\r?\n/).map(oneLine).find((line) => line !== '') ?? '';
  const sentence = /^(.{8,}?)(?:[.!?:;](?:\s|$)|$)/.exec(firstLine)?.[1] ?? firstLine;
  let title = sentence.replace(/[.!?:;\s]+$/, '');
  if (title.length > 60) {
    const cut = title.slice(0, 60);
    const lastSpace = cut.lastIndexOf(' ');
    title = (lastSpace >= 30 ? cut.slice(0, lastSpace) : cut).trimEnd();
  }
  return title === '' ? `New ${kindWord(kind)}` : `${title.charAt(0).toUpperCase()}${title.slice(1)}`;
};

const breakpointList = (project: ProjectRules): string => [...new Set(project.breakpoints.map((breakpoint) => breakpoint.px))].slice(0, 8).join(', ');

/** Use the project (spec §1.6): at most two component and two screen folders, and the one line about the look. */
const PATTERNS_SHOWN_MAX = 2;
const patternsLine = (project: ProjectRules): string => {
  const shown = (paths: readonly string[]): string => paths.slice(0, PATTERNS_SHOWN_MAX).map((one) => clip(oneLine(one), PATH_SHOWN_MAX)).join(', ');
  const { components, screens } = project.patterns;
  const where =
    components.length > 0 && screens.length > 0 ? `Its components live in ${shown(components)}; its screens in ${shown(screens)}. `
      : components.length > 0 ? `Its components live in ${shown(components)}. `
        : screens.length > 0 ? `Its screens live in ${shown(screens)}. ` : '';
  return `${where}Build it the way the project already looks.`;
};

const projectSources = (project: ProjectRules): string => {
  const directory = project.directory === null ? '' : clip(project.directory, DIRECTORY_SHOWN_MAX);
  switch (project.state) {
    case 'no-project':
      return `No project folder is open in this chat (${project.note ?? 'none given'}). Ask the user whether an existing codebase or brand should be followed before you invent a look.`;
    case 'unreadable':
      return `The project folder ${directory} could not be read (${project.note ?? 'unknown reason'}). Look at the project yourself; if you cannot find its design rules, ask the user.`;
    case 'scanned': {
      const shown = project.sources.slice(0, CHIP_PROJECT_PATHS_MAX);
      const more = project.sources.length + project.sourcesOmitted - shown.length;
      if (shown.length === 0) {
        return `Design Chamber found no design docs, token/theme files or design sections in ${directory}. Check the project yourself (RULES.md, "Discover the project's design rules first"); if you still find none, say "no project context" and ask your questions.`;
      }
      const paths = shown.map((source) => clip(source.path, PATH_SHOWN_MAX)).join(', ');
      return `Design Chamber found these in ${directory}: ${paths}${more > 0 ? ` (+${more} more, listed in RULES.md)` : ''}. Read them yourself and follow them; also search for anything it missed (RULES.md, "Discover the project's design rules first").`;
    }
  }
};

const projectStep = (project: ProjectRules, followsProject: boolean): string => {
  const step = projectSources(project);
  return followsProject ? `${step} ${patternsLine(project)}` : step;
};

const DEFAULT_VIEWPORTS = `${formatViewport(VIEWPORT_LAPTOP)} + ${formatViewport(VIEWPORT_PHONE)}`;

/** A piece with a fixed place takes that place's size, not a browser's. */
const PLACED_SIZE = 'A post, story, ad, deck or print piece takes its size from where it will be used, so ask that and leave these screen sizes out.';

const viewportStep = (context: AgentContext, mode: ChipMode): string => {
  if (mode === 'continue') {
    return `Viewports: this design shows ${context.viewports.map(formatViewport).join(', ')}. Change them only if the user asks, and keep design.json "viewports" in step with what you build.`;
  }
  const suggested = context.project.viewports;
  if (suggested.length > 0) {
    return `Viewports: settle them before designing. The project's breakpoints (${breakpointList(context.project)}) suggest ${suggested.map(formatViewport).join(', ')}; use them unless the brief says otherwise, and ask if unsure. With no clear answer, use ${DEFAULT_VIEWPORTS}. ${PLACED_SIZE}`;
  }
  return `Viewports: settle them before designing. The project gave no breakpoints, so ask which to show unless the brief makes it obvious, and recommend ${DEFAULT_VIEWPORTS}. ${PLACED_SIZE}`;
};

/** Where designs live: the agent that made one long file in the wrong place never saw this. */
const rootLine = (context: AgentContext): string =>
  `This is inside your designs folder (${clip(context.designsRoot, DIRECTORY_SHOWN_MAX)}, set in Design Chamber settings; the default is ~/Documents/Designs). Never save designs anywhere else, and never as a loose file.`;

/** What the kind means on screen, and the page → canvas hint while the kind can still change. */
const kindLine = (context: AgentContext): string => {
  if (context.kind === 'canvas') {
    return 'A canvas is an infinite wall of screens, each shown at every viewport side by side, like Claude Design. Write one file per screen; never put several screens in one long page.';
  }
  const meaning = 'A page is one index.html shown full screen, like a browser tab.';
  if (!context.pending) return `${meaning} If the user now wants several screens, suggest a new canvas with /design; this design stays a page.`;
  const workshop = ARTIFACT_TYPES.some((spec) => spec.id === 'whiteboard' && spec.shipped) ? 'it is a whiteboard, so offer one' : 'keep it on a page';
  return `${meaning} If the user wants several screens, a canvas fits better: ask, and if they agree set "kind": "canvas" in design.json before you write any screen. A brainstorm, retro, journey or architecture board is a plan, not screens: ${workshop}.`;
};

/** Playbook B.7: a brief that fits another type is offered that type in one line, before any file is written. */
const typeOfferLine = (context: AgentContext): string =>
  `If this brief fits another type better (${shippedTypePhrases(ARTIFACT_TYPES, [context.kind, 'system']).join(', ')}), say so in one line and offer it before you start.`;

const stateLine = (context: AgentContext): string => {
  if (context.pending) return 'State: nothing written yet.';
  if (context.kind === 'page') return 'State: index.html is written.';
  const ids = clip(context.screenIds.join(', '), 400);
  return `State: ${context.screenIds.length} screen${context.screenIds.length === 1 ? '' : 's'}${ids === '' ? '' : ` (${ids})`}.`;
};

const filesStep = (kind: DesignKind): string =>
  kind === 'canvas'
    ? 'Write design.json first, then the HTML. Files you write: design.json · screens/<id>.html (one self-contained, responsive file per screen) · tokens.css · DESIGN.md · assets/** (relative paths; no CDNs, Google Fonts or other web fonts). Never touch .versions/, .chamber/ or .thumb.png.'
    : 'Write design.json first, then the HTML. Files you write: design.json · index.html (one self-contained page) · tokens.css · DESIGN.md · assets/** (relative paths; no CDNs, Google Fonts or other web fonts). Never touch .versions/, .chamber/ or .thumb.png.';

/**
 * Step 8: run the check before saying done. A Windows command starts with a quote (`"<root>\\.chamber\\bin\\dc.cmd" check x`), which PowerShell
 * only runs behind `&`, so that case says so.
 */
const checkStep = (command: string): string =>
  `8. Before you say you are done, run ${command} . Fix every error it lists and open the PNGs it names to look at your work.${command.startsWith('"') ? ' (In PowerShell, put & in front.)' : ''}`;

const PHASE_ZERO_ORDER = (context: AgentContext): string =>
  `the user's words in this chat · ${systemOf(context).state === 'project' ? "this project's design system and patterns" : "the project's design rules"} (step 2) · style preset (${context.preset ? context.preset.name : 'none chosen'}) · this design's DESIGN.md + tokens.css once confirmed · the built-in rules in RULES.md.`;

/** Step 3 (Phase 2.5 §8.2): the three variants in one line; no system or an old design reads exactly as before. */
const precedenceStep = (context: AgentContext): string => {
  const system = systemOf(context);
  if (system.state === 'linked') {
    const name = oneLine(system.name);
    const overview = joinFolder(system.folder, 'OVERVIEW.md');
    const extras = [
      ...(system.repo === null ? [] : [`It lives in ${clip(system.repo, DIRECTORY_SHOWN_MAX)}; never write there from a design task.`]),
      ...(system.complete ? [] : [`Its copy is missing ${system.missing.length === 0 ? 'some files' : system.missing.join(', ')}: tell the user; don't recreate it.`]),
      ...(system.overviewEmpty ? ['The system has no overview yet.'] : []),
    ];
    return (
      `3. Precedence, highest first. Never silently override a higher layer: the user's words in this chat · this design's design system "${name}" (read ${overview} first, every time; use only its tokens; never change ${system.folder}; link system.css before tokens.css) · the project's design rules (step 2), for anything the system doesn't cover · the built-in rules in RULES.md. No style preset applies.` +
      (extras.length === 0 ? '' : ` ${extras.join(' ')}`)
    );
  }
  const order = `3. Precedence, highest first. Never silently override a higher layer: ${PHASE_ZERO_ORDER(context)}`;
  if (system.state !== 'ask') return order;
  const choices = system.choices.map((choice) => `${oneLine(choice.name)} (${choice.id})`);
  const recommended = system.choices.find((choice) => choice.id === system.recommended);
  return (
    `${order} Before the first screen, ask the user which design system to use: ${[...choices, 'or none'].join(', ')}.` +
    `${recommended === undefined ? '' : ` I'd recommend ${oneLine(recommended.name)}.`} If the user already said in this chat, don't ask. ` +
    `Record it in design.json as "systemChoice": "<id>" or "none", then wait until ${designFilePath(context.folder, 'system/COPY.json')} exists before you use the system.`
  );
};

const ownedKeys = (context: AgentContext): string => {
  const base = context.kind === 'canvas' ? 'title, updated, viewports, screens, designSystem' : 'title, updated, viewports, designSystem';
  const state = systemOf(context).state;
  return state === 'ask' || state === 'linked' ? `${base}, tweaks, systemChoice and folderRequest` : `${base}, tweaks and folderRequest`;
};

/** The chip core text. Always ≤ `CHIP_TEXT_HARD_MAX` (the brief is clipped to `BRIEF_MAX`, every path is clipped). */
export const buildChipText = (context: AgentContext, mode: ChipMode): string => {
  const title = clip(oneLine(context.title), TITLE_MAX);
  const brief = clip(context.brief.trim(), BRIEF_MAX);
  const lines = [
    `[Design Chamber] ${mode === 'new' ? 'New' : 'Continue'} ${kindWord(context.kind)}: "${title}"`,
    brief === '' ? 'Brief: none. Ask the user what to design.' : `Brief (the user's words${mode === 'new' ? '' : ', original'}):\n${brief}`,
    ...(mode === 'continue' ? [stateLine(context)] : []),
    // Phase 3 B17-3: an existing design's references, so they reach any chat that continues it.
    ...(mode === 'continue' ? referenceListLines(context.references?.files ?? [], context.references?.count ?? 0) : []),
    `Write ONLY inside this folder: ${context.folder}`,
    rootLine(context),
    kindLine(context),
    ...(mode === 'new' ? [typeOfferLine(context)] : []),
    '',
    `1. FIRST read, in full: ${rulesPathOf(context.folder)}`,
    '   It is part of this message: the complete design rules, the ask-when-unsure protocol and the design.json contract. Design nothing before you have read it.',
    `2. THEN look for the active project's own design rules before designing: ${projectStep(context.project, systemOf(context).state === 'project')}`,
    precedenceStep(context),
    `4. ${viewportStep(context, mode)}`,
    '5. Unsure about anything material? Ask first: ONE message with 3–6 short numbered questions, each with a bold recommended default, then wait for the answer. Do not ask what the project files already answer; skip the questions if the user said "go" or this is a small edit.',
    `6. ${filesStep(context.kind)}`,
    `7. design.json: you own ${ownedKeys(context)}. Keep every other key exactly as it is, and set "updated" (ISO time) whenever you change the design. Full contract in RULES.md.`,
    ...(context.checkCommand === null ? [] : [checkStep(context.checkCommand)]),
    'Your file tools may ask permission to write in your designs folder because it is outside the project; that is expected.',
  ];
  return lines.join('\n');
};

/** The contract file a shipped type is written with, or null for a type made another way (a design system). */
const CONTRACT_FILE: Readonly<Record<ArtifactTypeSpec['contract'], string | null>> = {
  'design-json': 'design.json',
  'artifact-json': 'artifact.json',
  'system-json': null,
};

/** The chip title for Something else: the brief's first sentence, or a plain fallback. */
export const anyTypeChipTitle = (brief: string): string => {
  const title = titleFromBrief(brief, 'canvas');
  return title === 'New canvas' ? 'Something new' : title;
};

/**
 * Something else (documentation/specs/phase-4-library-and-canvas-technical.md AD-L4): no folder exists yet, so the
 * text lists the shipped types one line each, names the designs folder and the contract file of each shipped type,
 * and asks the agent to pick one, say which in one line, and write that contract with the chat's id. The service
 * adopts the folder when it appears, as it does any design an agent made. Always under `CHIP_TEXT_HARD_MAX`.
 */
export const buildAnyTypeChipText = (input: {
  brief: string;
  designsRoot: string;
  sessionId: string | null;
  checkCommand: string | null;
  types?: readonly Readonly<ArtifactTypeSpec>[];
}): string => {
  const types = input.types ?? ARTIFACT_TYPES;
  const brief = clip(input.brief.trim(), BRIEF_MAX);
  const root = clip(input.designsRoot, DIRECTORY_SHOWN_MAX);
  const contracts = [...new Set(types.filter((spec) => spec.shipped).map((spec) => CONTRACT_FILE[spec.contract]).filter((file): file is string => file !== null))];
  const contractWords = contracts.length === 0 ? 'the contract file' : contracts.join(' or ');
  const sessionLine =
    input.sessionId === null
      ? `Leave "sessionId" out of ${contractWords}. Design Chamber can't link this chat to what you make, so tell the user the folder's name when you finish.`
      : `Put this chat's id in ${contractWords}: "sessionId": ${JSON.stringify(clip(input.sessionId, 200))}, so Design Chamber links what you make to this chat.`;
  const lines = [
    `[Design Chamber] Something new: "${clip(oneLine(anyTypeChipTitle(brief)), TITLE_MAX)}"`,
    `Brief (the user's words):\n${brief}`,
    "No folder is made yet: you pick what to make. Before you write a file, pick one of these, and say which in one line with the reason:",
    ...guideTypeLines(types),
    `Your designs folder is ${root} (set in Design Chamber settings; the default is ~/Documents/Designs). Make one new folder there, named with a short slug (lowercase letters, digits and hyphens). Never save anywhere else, and never as a loose file.`,
    `FIRST read, in full: ${joinFolder(root, GUIDE_FILE)}. It has the rules and the contract for each type.`,
    `For a page or a canvas, write design.json first, then the HTML.${contracts.includes('artifact.json') ? ' For any other type, write artifact.json first.' : ''} ${sessionLine}`,
    ...(input.checkCommand === null ? [] : [`Before you say you are done, run ${input.checkCommand} (your folder's name in place of <slug>). Fix every error it lists.${input.checkCommand.startsWith('"') ? ' (In PowerShell, put & in front.)' : ''}`]),
    'Your file tools may ask permission to write in your designs folder because it is outside the project; that is expected.',
  ];
  return lines.join('\n');
};

// The chip marker: which design a chip was made for, not just which slug. A slug is free again once
// its design is deleted, while a chip stays on its chat for good, so the service links a design only
// to a chat whose chip carries that design's own created time (src/service/session-links.ts). It
// rides in the URL fragment because the URL is the only field of ours OpenChamber passes to the
// service with a chat's linked items.
const CHIP_MARKER_KEY = 'dc-created';

/**
 * The host of every link a chip or an `@` mention carries. OpenChamber 2.10 and newer take only an http(s) address or an
 * app link on a chip (issue #54: a `file:` URL is refused, "URL must be http, https or an app link"), and the chip opens
 * Design Chamber, not its link, so the link only has to name the item. `.invalid` is reserved (RFC 2606): it never
 * resolves, so the link reaches no server if anyone opens it. The folder the agent works in is in the chip's text.
 */
export const CHIP_LINK_HOST = 'design-chamber.invalid';

/** What a chip names: a design, a design system, a build ticket, or a Something else chip (no item yet). */
export type ChipLinkKind = 'design' | 'system' | 'system-build' | 'any';
const CHIP_MARKER_PATTERN = /#dc-created=([0-9a-z]{1,12})$/;

/** A design's marker: its created time in milliseconds, base 36. `null` for a time that does not parse. */
export const chipMarkerOf = (created: string): string | null => {
  const at = Date.parse(created);
  return Number.isFinite(at) && at >= 0 ? at.toString(36) : null;
};

/** The link with the item's marker; unmarked when `created` does not parse. */
export const markChipUrl = (url: string, created: string): string => {
  const marker = chipMarkerOf(created);
  return marker === null ? url : `${url}#${CHIP_MARKER_KEY}=${marker}`;
};

/** The marker in a chip URL, or `null` (a chip from a build before markers, or no URL). Reads old `file:` chips too. */
export const chipMarkerInUrl = (url: string): string | null => CHIP_MARKER_PATTERN.exec(url)?.[1] ?? null;

/**
 * A chip's link: `https://design-chamber.invalid/<kind>/<id>` with the item's marker (unmarked when `created` does not
 * parse). Every id is a checked slug, system id, ticket or nonce, so the link is far under the host's 2 000-character
 * cap, and it is never empty or `file:` (the host refuses both). The one helper every chip's link comes from.
 */
export const chipUrlOf = (kind: ChipLinkKind, id: string, created: string): string =>
  markChipUrl(`https://${CHIP_LINK_HOST}/${kind}/${encodeURIComponent(id)}`, created);

/** The attach chip for a design: `id = design:<slug>`; `url` = its link with the design's marker (`chipUrlOf`). */
export const buildChip = (context: AgentContext, input: { slug: string; mode: ChipMode; created: string }): DesignChip => ({
  providerId: CHIP_PROVIDER_ID,
  id: `design:${input.slug}`,
  title: clip(oneLine(context.title), HOST_ATTACH_TITLE_MAX),
  url: chipUrlOf('design', input.slug, input.created),
  text: buildChipText(context, input.mode),
  data: { slug: input.slug, kind: context.kind },
});

/**
 * The Something else chip (AD-L4). Its id is `any:<nonce>`, never `design:<slug>`, so neither session events nor
 * the guest reconciliation can link it to a design; its slug is empty, so a click on it opens the add flow. Its link
 * names the nonce and carries no marker (no item exists yet), so it links nothing.
 */
export const buildAnyTypeChip = (input: Parameters<typeof buildAnyTypeChipText>[0] & { nonce: string }): DesignChip => ({
  providerId: CHIP_PROVIDER_ID,
  id: `any:${input.nonce}`,
  title: clip(oneLine(anyTypeChipTitle(input.brief)), HOST_ATTACH_TITLE_MAX),
  url: chipUrlOf('any', input.nonce, ''),
  text: buildAnyTypeChipText(input),
  data: { slug: '', kind: 'canvas' },
});
