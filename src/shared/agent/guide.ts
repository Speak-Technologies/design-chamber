// What an agent reads when it has no `/design` or `/page` chip (documentation/specs/
// agent-guidance-and-pages.md §4, §5): the guide the service keeps at `<root>/AGENTS.md` (all an
// agent outside OpenChamber reads), and the AGENTS.md snippet Settings offers to copy. Also the
// SKILL.md older versions installed from Settings (`buildSkillDoc`), kept so the service can
// recognise that copy; the skill that ships now is src/shared/agent/skill-doc.ts. Pure and
// deterministic, no Node imports: the guest bundles import this file for the snippet.
//
// The root path is the only outside input. A root holding a control character (a newline
// would start a new instruction line) is refused here as well as in `PUT /settings`.

import { ARTIFACT_TYPES, type ArtifactTypeId, type ArtifactTypeSpec } from '../artifact-types.ts';
import { AGENTS_SNIPPET_MAX, GUIDE_TEXT_MAX, SKILL_DESCRIPTION_MAX, SKILL_TEXT_MAX } from '../limits.ts';
import { guideMarkerLine, OWNERSHIP_PLACEHOLDER, withOwnershipHash } from './ownership.ts';

/** The skill's folder and `name:`. Never `design` or `page`: the host drops an extension command a skill name already uses. */
export const SKILL_NAME = 'design-chamber';

/** The guide's file name inside the designs root (D5). */
export const GUIDE_FILE = 'AGENTS.md';

/** The OpenCode tool Design Chamber's plugin adds (documentation/specs/phase-1-5-sdk-2-7.md §U3): named first wherever an agent is told to check its work. */
export const CHECK_TOOL_NAME = 'design_check';

/** The plugin's read tools (src/plugin/read-tools.ts names them the same; a test holds the two together). */
export const LIST_TOOL_NAME = 'design_list';
export const READ_TOOL_NAME = 'design_read';
/** The plugin's picture-one-thing tool (playbook C.3); src/plugin/look-tool.ts registers it under this name. */
export const LOOK_TOOL_NAME = 'design_look';

/** The bundled skill's description: the host reads it to decide when to load the skill, so it names the words users say. */
export const SKILL_DESCRIPTION: string =
  'Use when the user asks for a design, mockup, wireframe, UI screen, landing page, website, prototype, design canvas, ' +
  'deck, carousel, social post, ad, poster, email, storyboard, mind map, whiteboard, diagram, roadmap or dashboard, ' +
  'wants something to look like their app, or mentions Design Chamber, the Designs folder, a design system or their pins. ' +
  'Covers which type to make, where it goes, following the project, and design_list, design_read, design_check and design_look.';

/** The description older versions installed from Settings carried: `buildSkillDoc` must rebuild that copy byte for byte. */
const SETTINGS_SKILL_DESCRIPTION =
  'Use when the user asks for a design, mockup, wireframe, UI screen, landing page, prototype, HTML page or design canvas, ' +
  'or mentions the Designs folder, Design Chamber or a design studio. Explains where to save designs so Design Chamber ' +
  'shows them inside OpenChamber, and how to lay out pages and canvases.';

/** Use the project (use-the-project spec §2.5), word for word as the instructions note says it. */
export const PROJECT_LINE =
  'A new design for a project follows the project: its own design system if Design Chamber has one, else its design files, components and screens. Read them before you draw.';

/** The words the instructions note and the chip use for a type, in the order the chooser lists them (playbook B.6). */
const TYPE_PHRASES: ReadonlyArray<readonly [ArtifactTypeId, string]> = [
  ['page', 'a page'],
  ['canvas', 'a canvas'],
  ['system', 'a design system'],
  ['whiteboard', 'a whiteboard'],
  ['data', 'a data page'],
];

/** "a page", "a canvas", ... for each type `types` ships, leaving out `omit`. */
export const shippedTypePhrases = (types: readonly Readonly<ArtifactTypeSpec>[] = ARTIFACT_TYPES, omit: readonly ArtifactTypeId[] = []): string[] =>
  TYPE_PHRASES.filter(([id]) => !omit.includes(id) && types.some((spec) => spec.id === id && spec.shipped)).map(([, phrase]) => phrase);

/**
 * The chooser's type lines (rules/CHOOSER.md) without their "Read reference/<type>.md." tails, for the shipped
 * types only; the last line, the ways out, is always there. test/agent/playbook-docs.test.ts holds this text and
 * the chooser together.
 */
const TYPE_LINES: ReadonlyArray<readonly [ArtifactTypeId | null, string]> = [
  ['page', '- Page: one HTML page shown full screen. A landing page, one email, a poster, a one-page report.'],
  ['canvas', '- Canvas: screens side by side, each at one or more sizes. App flows, a site with several pages, carousels, ad sets, decks, storyboards, options to compare.'],
  ['system', '- Design system: the look a team reuses: tokens, type, components, brand. Use /design-system or the design-system-builder skill.'],
  ['whiteboard', '- Whiteboard: a free board of stickies, shapes, arrows, mind maps, pictures and sections that the user moves by hand. Mind maps, brainstorms, retros, journeys, architecture, roadmaps.'],
  ['data', "- Data page: the user's real numbers from their files, as headline numbers, charts and tables that trace back to their rows."],
  [null, '- PDF, pictures, slides, Present, Hand off and references are ways out of a type, not types.'],
];

/** The guide's Types section: the lines for the shipped types, then where the worked examples are. Ends with a blank line. */
const typesSection = (types: readonly Readonly<ArtifactTypeSpec>[]): string[] => [
  '## Types',
  '',
  'Before you write a file, pick what to make, and say it in one line with the reason:',
  '',
  ...guideTypeLines(types),
  '',
  "The design-chamber skill's reference/choose.md has worked examples.",
  '',
];

export const guideTypeLines = (types: readonly Readonly<ArtifactTypeSpec>[] = ARTIFACT_TYPES): string[] =>
  TYPE_LINES.filter(([id]) => id === null || types.some((spec) => spec.id === id && spec.shipped)).map(([, line]) => line);

const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;

/** Throws on a root no instruction text may carry. */
export const assertRoot = (root: string, label = 'designs folder'): void => {
  if (typeof root !== 'string' || root.trim() === '') throw new Error(`The ${label} path is empty.`);
  if (CONTROL_CHARACTER.test(root)) throw new Error(`The ${label} path contains a control character.`);
};

/** A builder never answers text over its cap: a root that long is refused, loudly. */
export const capped = (text: string, max: number, what: string): string => {
  if (text.length > max) throw new Error(`The ${what} would be ${text.length} characters, over the ${max} limit: the designs folder path is too long.`);
  return text;
};

/** `\` for a Windows-looking path, else `/`. */
const separatorOf = (anyPath: string): string => (/^[A-Za-z]:[\\/]|^\\\\/.test(anyPath) || (anyPath.includes('\\') && !anyPath.includes('/')) ? '\\' : '/');

/** `root` joined with `parts` using `sep`, without doubling a trailing separator. */
export const joinWith = (sep: string, root: string, ...parts: string[]): string => {
  const base = root.endsWith('/') || root.endsWith('\\') ? root.slice(0, -1) : root;
  return [base, ...parts].join(sep);
};

/** An inline code span that survives a backtick inside the value. */
export const code = (value: string): string => (value.includes('`') ? `\`\` ${value} \`\`` : `\`${value}\``);

const PAGE_EXAMPLE = [
  '```json',
  '{',
  '  "version": 1,',
  '  "kind": "page",',
  '  "title": "Pricing",',
  '  "updated": "2026-11-01T10:00:00Z",',
  '  "viewports": [{ "id": "laptop", "label": "Laptop", "width": 1280, "height": 800 }]',
  '}',
  '```',
];

const CANVAS_EXAMPLE = [
  '```json',
  '{',
  '  "version": 1,',
  '  "kind": "canvas",',
  '  "title": "Signup flow",',
  '  "updated": "2026-11-01T10:00:00Z",',
  '  "viewports": [',
  '    { "id": "laptop", "label": "Laptop", "width": 1280, "height": 800 },',
  '    { "id": "phone", "label": "Phone", "width": 390, "height": 844 }',
  '  ],',
  '  "screens": [',
  '    { "id": "welcome", "title": "Welcome", "file": "screens/welcome.html" },',
  '    { "id": "details", "title": "Your details", "file": "screens/details.html" }',
  '  ]',
  '}',
  '```',
];

/** At most 10 lines: the anti-slop and offline rules an agent without RULES.md still follows. */
const rulesDigest = (): string[] => [
  '- The user\'s words come first, then the project\'s own design rules (DESIGN.md, tokens, theme files), then these.',
  '- No default purple-to-blue gradients, no stock centred hero with three equal cards, no box around every section.',
  '- Pick a typeface on purpose, at most two families. Not Inter, Roboto or Arial by default.',
  '- One spacing scale, one radius scale and one type scale, kept in `tokens.css`. No one-off values.',
  '- Real copy from the brief: no lorem ipsum, no made-up stats, logos or testimonials.',
  '- No emoji as icons. Use inline SVG.',
  '- Contrast at least WCAG AA, a visible focus ring, a label on every input.',
  '- One responsive file per screen, never a copy per device.',
  '- Show loading, empty and error states wherever data appears.',
  '- Before you say you are done, run the check below and fix every error.',
];

/** Why the first check matters beyond its findings (issue #69, src/service/chat-claims.ts). */
export const CHECK_LINKS_SENTENCE =
  "Check any type in the turn you make it: the check links it to this chat, so the user's comments come back to you.";

/**
 * The tool first; the launcher for agents without it (any agent outside OpenChamber); a read-through when neither is
 * there. What the check draws and where its PNGs go is in the skill (its "Check your work" and reference/see.md): the
 * playbook (B.6) moves that part out first once the guide passes 7 800 characters, as it does with data pages shipped.
 * The launcher stays: the skill sends an agent without the tool here for it.
 */
const checkSectionLines = (checkCommand: string | null): string[] => [
  '## Check your work',
  '',
  `Before you say a design is done, check it with the ${code(CHECK_TOOL_NAME)} tool and fix every error it lists.`,
  checkCommand === null
    ? "If you don't have that tool, read your HTML once more for overflow, contrast, alt text and labels."
    : `If you don't have that tool, run ${code(checkCommand)} with the design's folder name. Exit code 0 means no errors.`,
  CHECK_LINKS_SENTENCE,
  '',
];

/** The read tools (use-the-project spec §2.5); outside OpenChamber, the same launcher with another verb, or the files themselves. */
const libraryToolLines = (checkCommand: string | null): string[] => [
  `To see the library, the user's pins and what they have open, use the ${code(LIST_TOOL_NAME)} and ${code(READ_TOOL_NAME)} tools. ` +
    `To see one part of a design up close, use ${code(LOOK_TOOL_NAME)}.`,
  checkCommand === null
    ? "If you don't have them, read the comments in a design's design.json and its `.chamber/check.json` yourself; never change either."
    : `If you don't have them, run the check command above with ${code('list')}, ${code('read <slug>')} or ${code('look <slug>')} in place of ${code('check <slug>')}.`,
];

export type AgentGuideInput = {
  root: string;
  platform: NodeJS.Platform;
  /** The check command with the literal `<slug>`, or `null` when the launcher is not in place. */
  checkCommand?: string | null;
  /** This build's registry (the shipped types are listed); a test passes a copy with a type flipped. */
  types?: readonly Readonly<ArtifactTypeSpec>[];
};

/** The guide at `<root>/AGENTS.md` (§4), marker on line 1 with its hash filled in. */
export const buildAgentGuide = ({ root, platform, checkCommand = null, types = ARTIFACT_TYPES }: AgentGuideInput): string => {
  assertRoot(root);
  const sep = platform === 'win32' ? '\\' : '/';
  const designFolder = joinWith(sep, root, '<slug>') + sep;
  const foldersFile = joinWith(sep, root, '.chamber', 'folders.json');
  const boards = types.some((spec) => spec.id === 'whiteboard' && spec.shipped);
  // Where a workshop board goes: a page until whiteboards ship; once they do, the Types list says it, or (when a long
  // root leaves no room for that list) this line.
  const workshopLine = (withTypes: boolean): string[] =>
    !boards
      ? ['- A brainstorm, retro, journey or architecture board is a plan, not screens: put it on a page.']
      : withTypes
        ? []
        : ['- A brainstorm, retro, journey or architecture board is a plan, not screens: make it a whiteboard.'];
  const linesFor = (withTypes: boolean): string[] => [
    guideMarkerLine(OWNERSHIP_PLACEHOLDER),
    '# Designs folder (Design Chamber)',
    '',
    `This folder, ${code(root)}, is the user's designs folder for Design Chamber, the design viewer inside OpenChamber. ` +
      'The user sets it in Design Chamber settings (the default is `~/Documents/Designs`). Designs saved anywhere else do not show up.',
    '',
    '## One folder per design',
    '',
    `- Every design is its own folder: ${code(designFolder)}. Never save a design as a loose file in this folder.`,
    '- The slug uses lower-case letters, digits and hyphens, starts with a letter or digit, and is at most 63 characters (for example `pricing-page`).',
    '- Pick a new slug for a new design. Never reuse or edit another design\'s folder unless the user asks you to.',
    '',
    '## Page or canvas',
    '',
    '- A **page** is one `index.html`, shown full screen like a browser tab.',
    '- A **canvas** is a wall of screens, each one shown at several device sizes side by side, like Claude Design. Each screen is `screens/<id>.html`.',
    '- Make a canvas when the user says canvas, or when the work has several screens or steps.',
    ...workshopLine(withTypes),
    '',
    ...(withTypes ? typesSection(types) : []),
    '## Write order',
    '',
    '1. Create the design folder.',
    '2. Write `design.json` first.',
    '3. Then the HTML: `index.html` for a page, one `screens/<id>.html` per screen for a canvas.',
    '4. Then `tokens.css`, `DESIGN.md` and anything in `assets/`.',
    '',
    'design.json for a page:',
    '',
    ...PAGE_EXAMPLE,
    '',
    'design.json for a canvas:',
    '',
    ...CANVAS_EXAMPLE,
    '',
    'Set `updated` to the current time whenever you change the design. When design.json already exists, change only ' +
      '`title`, `updated`, `viewports`, `screens`, `designSystem`, `tweaks` and `folderRequest`, and keep every other key as it is.',
    '',
    '## Works offline',
    '',
    '- No CDNs, no Google Fonts or other web fonts, no remote images or scripts. The viewer blocks anything from the internet.',
    '- Put fonts in `assets/fonts/` and load them with `@font-face`. End every font stack with a generic family such as `sans-serif`.',
    '',
    '## Relative paths only',
    '',
    '- From `index.html`: `assets/photo.png`, `tokens.css`.',
    '- From `screens/`: `../assets/photo.png`, `../tokens.css`.',
    '- No absolute paths, no `file://`, no drive letters.',
    '',
    ...checkSectionLines(checkCommand),
    '## Leave these alone',
    '',
    'Never touch `.versions/`, `.chamber/`, `.thumb.png` or `.trash/`. Design Chamber keeps versions, comments and thumbnails there.',
    'Leave `_systems/` alone too, unless you were asked to work on a system.',
    '',
    '## Design systems',
    '',
    `- ${PROJECT_LINE}`,
    '- Design systems live in `_systems/<id>/` in the designs folder. Write there only when the user or Design Chamber asks you to make or change a system; never set its status.',
    '- When the user points at a design system a project already has (a page, docs, components), read those first and build from what is there. Design Chamber reads the CSS and token files it can parse; you write the overview, notes and components.',
    "- A design's copy of its system is its `system/` folder: read it, never change it.",
    '- To build a design system with the user, use /design-system or the design-system-builder skill.',
    "- A design task never writes a project's repo; a system's repo changes only from its own chat, after the user approves a diff.",
    '',
    '## Folders',
    '',
    "- The user groups designs into folders in the library. Folders are tags: a design can sit in several, and grouping never moves a design's folder on disk.",
    '- Projects group designs by the project they were made for. Filing a design under another project only groups it; its design rules still come from its own project.',
    '- When the user asks you to put a design in a folder, add it to an existing folder by name: in its design.json set `"folderRequest": { "add": ["Q4 launch"], "at": "<the current time>" }`, or use `"remove"` to take it out.',
    `- The folder names are in ${code(foldersFile)}. Read it, never write it. If the folder doesn't exist, say so and name the closest ones; never invent a folder.`,
    '- Never create, rename or delete folders, and never move files to organise them. The user does that in the library.',
    '',
    '## The library',
    '',
    'The user browses everything here in the library. Point the user there when they ask where a design is.',
    '',
    ...libraryToolLines(checkCommand),
    '',
    '## Design rules',
    '',
    'When the user\'s message starts with `/design` or `/page`, follow the instructions attached to it and the design\'s `.chamber/RULES.md`. ' +
      'Without them, follow this file and these short rules:',
    '',
    ...rulesDigest(),
    '',
    'When the user wants the full rules for a fresh design, suggest starting with `/design <brief>` for a canvas or `/page <brief>` for a page.',
    '',
    '## About this file',
    '',
    'Design Chamber wrote this file and keeps it up to date. If you edit it, Design Chamber stops updating it.',
    '',
  ];
  // A very long root leaves no room for the type list (the skill and the instructions note have it): the guide
  // then reads as it did before, and only a root too long even for that is refused.
  const full = withOwnershipHash(linesFor(true).join('\n'));
  return capped(full.length <= GUIDE_TEXT_MAX ? full : withOwnershipHash(linesFor(false).join('\n')), GUIDE_TEXT_MAX, 'guide');
};

export type RetiredGuideInput = { oldRoot: string; newRoot: string };

/** What our guide in a previous root becomes after a root change: still ours, so switching back restores the full guide. */
export const buildRetiredGuide = ({ oldRoot, newRoot }: RetiredGuideInput): string => {
  assertRoot(oldRoot, 'old designs folder');
  assertRoot(newRoot);
  const lines = [
    guideMarkerLine(OWNERSHIP_PLACEHOLDER),
    `Design Chamber now saves designs in ${code(newRoot)}.`,
    'Save new designs there.',
    `The designs in this folder (${code(oldRoot)}) stay where they are.`,
    '',
  ];
  return capped(withOwnershipHash(lines.join('\n')), GUIDE_TEXT_MAX, 'guide');
};

export type SkillDocInput = { root: string; guidePath: string; checkCommand?: string | null };

/** The `SKILL.md` older versions installed from Settings (§5.1), for the ownership check on that copy. Paths sit in the body, never in the frontmatter. */
export const buildSkillDoc = ({ root, guidePath, checkCommand = null }: SkillDocInput): string => {
  assertRoot(root);
  assertRoot(guidePath, 'guide');
  const sep = separatorOf(root);
  const designFolder = joinWith(sep, root, '<slug>') + sep;
  const lines = [
    '---',
    `name: ${SKILL_NAME}`,
    `description: ${JSON.stringify(capped(SETTINGS_SKILL_DESCRIPTION, SKILL_DESCRIPTION_MAX, 'skill description'))}`,
    'metadata:',
    `  generator: ${SKILL_NAME}`,
    '  version: "1"',
    `  sha256: "${OWNERSHIP_PLACEHOLDER}"`,
    '---',
    '',
    '# Designs for Design Chamber',
    '',
    `The user's designs folder is ${code(root)}. Design Chamber shows what is saved there inside OpenChamber.`,
    '',
    `Read ${code(guidePath)} first and follow it. If it is missing, follow these points:`,
    '',
    `- Every design is its own folder, ${code(designFolder)}, never a loose file. The slug uses lower-case letters, digits and hyphens, ` +
      'starts with a letter or digit and is at most 63 characters. Use a new slug, and never edit another design\'s folder unless the user asks.',
    '- A page is one `index.html` shown full screen. A canvas is a wall of screens (`screens/<id>.html`) shown at several device sizes side by side. ' +
      'Make a canvas when the user says canvas or the work has several screens. A brainstorm, retro or architecture board is a plan, not screens: put it on a page.',
    '- Write `design.json` first, then the HTML, then `tokens.css`, `DESIGN.md` and `assets/`. design.json holds `"version": 1`, `"kind"` ' +
      '(`"page"` or `"canvas"`), `"title"`, `"updated"`, `"viewports"`, and `"screens"` for a canvas. In an existing design.json change only ' +
      '`title`, `updated`, `viewports`, `screens` and `designSystem`.',
    '- Work offline: no CDNs, no Google Fonts or other web fonts, no remote images or scripts. Fonts go in `assets/fonts/` with `@font-face`, ' +
      'and every font stack ends with a generic family.',
    '- Relative paths only: `assets/x.png`, and `../tokens.css` from `screens/`.',
    ...(checkCommand === null ? [] : [`- Before you say you are done, run ${code(checkCommand)} with the design's folder name, fix every error it lists and look at the PNGs it saves.`]),
    '- Never touch `.versions/`, `.chamber/`, `.thumb.png` or `.trash/`.',
    '',
    'If the user wants a fresh design with the full rules, suggest `/design <brief>` for a canvas or `/page <brief>` for a page.',
    '',
  ];
  return capped(withOwnershipHash(lines.join('\n')), SKILL_TEXT_MAX, 'skill');
};

/** The lines Settings offers to paste into a project's or the global `AGENTS.md` (§5.3). */
export const buildAgentsSnippet = (root: string): string => {
  assertRoot(root);
  const guide = joinWith(separatorOf(root), root, GUIDE_FILE);
  const text = [
    '## Designs (Design Chamber)',
    `When I ask for a design, mockup, page or canvas, save it in my designs folder: ${root}`,
    `Read ${guide} first and follow it. Each design is its own folder there, never a loose`,
    '.html file. Write design.json first, then the HTML. Work offline: no CDNs, no Google Fonts.',
    'Designs can be grouped into folders (tags, never disk moves) and use design systems. Read the guide for the rules.',
  ].join('\n');
  return capped(text, AGENTS_SNIPPET_MAX, 'AGENTS.md snippet');
};

