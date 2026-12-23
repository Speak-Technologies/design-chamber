// The bundled `design-chamber` skill (documentation/specs/phase-1-5-sdk-2-7.md §U2.4): the
// SKILL.md that scripts/build.mjs writes to dist/skills/design-chamber/, which reaches every
// agent while the extension is on. Pure and deterministic, no Node imports; the build runs it
// under Node's type stripping.
//
// It is static and shipped to everyone, so it holds no absolute path: the designs folder and the
// absolute reference folder are in the instructions note (src/shared/agent/instructions.ts). The
// rule text stays in `rules/**`; the verbatim wrapper, the offline rules and the check section are
// the same pieces RULES.md uses (src/shared/agent/rules-doc.ts), so the two never drift apart.
//
// SKILL.md keeps the core (the workflow, DESIGN-RULES.md, the offline rules, the check) within
// BUNDLED_SKILL_TEXT_MAX; longer detail ships beside it in reference/ (`SKILL_REFERENCE_DOCS`,
// copied and capped by scripts/build-skill.mjs), and SKILL.md says in a few lines what each holds.

import { CHECK_TOOL_NAME, LIST_TOOL_NAME, LOOK_TOOL_NAME, PROJECT_LINE, READ_TOOL_NAME, SKILL_DESCRIPTION, SKILL_NAME } from './guide.ts';
import { checkSection, renderingSection, verbatim } from './rules-doc.ts';
import { filterTypeLines, shippedTypesOf, type ShippedTypes } from './type-filter.ts';

/** The built SKILL.md's cap; the build refuses a longer one. */
export const BUNDLED_SKILL_TEXT_MAX = 20_000;

/** The folder beside SKILL.md that holds the reference docs. */
export const SKILL_REFERENCE_FOLDER = 'reference';

/** One reference doc's cap, and all of them together. Raised because canvas.md was full once drawings were added. */
export const SKILL_REFERENCE_DOC_MAX = 13_000;
/** Raised for the per-type docs (Phase 4 playbook B.5), then for the social, flow and motion guides, then for the motion code and video docs, then when the data pages and the canvas tools met, again when Watch joined them, and again for the design judgement rules (question the direction, labels and numbers, look again). An agent opens a few docs, never all, so the cap that protects it is the one per doc. */
export const SKILL_REFERENCE_TOTAL_MAX = 147_500;

/** Phase 4 playbook B.5: the type chooser in SKILL.md, and SKILL.md's own budget with every type shipped or none. */
export const SKILL_CHOOSER_MAX = 1_750;
export const SKILL_SELF_BUDGET = 19_000;

/** The type chooser's heading: SKILL.md carries rules/CHOOSER.md under it, after "What you can do". */
export const CHOOSER_HEADING = '## Pick the type first';

/** The reference docs every build ships, in the order SKILL.md lists them. The first three come from the older rules files; the rest from rules/reference/. */
const FIXED_REFERENCE_DOCS = ['design-practice.md', 'questions.md', 'ways-out.md', 'choose.md', 'recipes-make.md', 'recipes-app.md', 'recipes-social.md', 'recipes-plan.md', 'motion.md', 'motion-surfaces.md', 'motion-states.md', 'video.md', 'page.md', 'canvas.md', 'system.md', 'see.md'] as const;
const FROM_RULES_FILES: readonly string[] = ['design-practice.md', 'questions.md', 'ways-out.md'];

/** The docs of the two types that ship behind a flag (playbook B.4): copied, and named anywhere, only when the type ships. */
const TYPE_REFERENCE_DOCS = { whiteboard: ['whiteboard.md', 'recipes-flows.md'], data: ['data.md', 'data-show.md'] } as const;

/** The reference docs this build ships, by file name: the fixed ones, then each shipped type's own. */
export const skillReferenceDocs = (shipped: ShippedTypes = shippedTypesOf()): string[] => [
  ...FIXED_REFERENCE_DOCS,
  ...(shipped.whiteboard ? TYPE_REFERENCE_DOCS.whiteboard : []),
  ...(shipped.data ? TYPE_REFERENCE_DOCS.data : []),
];

/** The headings every type doc holds, in this order (playbook B.2). The first is any "# " title. */
export const TYPE_DOC_HEADINGS = [
  '# <Type name>',
  '## When to use it',
  '## Files',
  '## Write order',
  '## Layout',
  '## What the user owns',
  '## Worked example',
  '## Common mistakes',
  '## See it',
  '## Before you say done',
] as const;

/** The docs that follow that outline: one per type. */
export const TYPE_DOC_NAMES: readonly string[] = ['page.md', 'canvas.md', 'system.md', 'whiteboard.md', 'data.md'];

/** The heading lines of `text`, outside fenced code blocks. */
const headingLines = (text: string): string[] => {
  const found: string[] = [];
  let fenced = false;
  for (const line of text.split('\n')) {
    if (/^ {0,3}(`{3,}|~{3,})/.test(line)) fenced = !fenced;
    else if (!fenced && /^#{1,6} /.test(line)) found.push(line.trimEnd());
  }
  return found;
};

/** One sentence when a type doc lacks one of its outline headings, or has it before the one it follows; `null` when it holds all ten in order. */
export const typeDocOutlineProblem = (name: string, text: string): string | null => {
  const headings = headingLines(text);
  let from = 0;
  let previous = null as string | null;
  for (const expected of TYPE_DOC_HEADINGS) {
    const at = headings.findIndex((heading, index) => index >= from && (expected === TYPE_DOC_HEADINGS[0] ? /^# \S/.test(heading) : heading === expected));
    if (at === -1) {
      return `${SKILL_REFERENCE_FOLDER}/${name} needs the heading "${expected}"${previous === null ? '' : ` after "${previous}"`}.`;
    }
    from = at + 1;
    previous = expected;
  }
  return null;
};

/** The `reference/<name>.md` files `text` points at, in order of first mention, without repeats. */
export const namedReferenceDocs = (text: string): string[] => [...new Set([...text.matchAll(/\breference\/([a-z0-9-]+\.md)/g)].map((match) => match[1] ?? ''))];

/** The sections of rules/DESIGN-RULES.md that ship as a reference doc instead of inline, each with the pointer left in its place. */
const MOVED_SECTIONS = [
  {
    heading: '## 4. Design best practices',
    doc: 'design-practice.md',
    pointer: `In ${SKILL_REFERENCE_FOLDER}/design-practice.md next to this file: hierarchy, type, spacing, colour and contrast, layout, responsive, states, accessibility, motion, real content and character. Read it before your first screen.`,
  },
  {
    heading: '## 7. Canvas layout',
    doc: 'canvas.md',
    pointer: `In ${SKILL_REFERENCE_FOLDER}/canvas.md next to this file, under "7. Canvas layout": rows, flows and directions, walls and notes, tweaks, decks, sizes and what the user arranges by hand. Read it before you write a canvas's design.json.`,
  },
] as const;

/**
 * rules/DESIGN-RULES.md without its §4 and §7, and each of them on its own (`practice` and `canvas`), all verbatim.
 * Throws when a heading is gone (the rules author renamed it), so the build fails with a plain sentence rather
 * than ship a skill that points at an empty doc.
 */
export const splitDesignRules = (designRules: string): { core: string; practice: string; canvas: string } => {
  let core = designRules.replace(/\r\n?/g, '\n');
  const moved: string[] = [];
  for (const { heading, doc, pointer } of MOVED_SECTIONS) {
    // Where the heading line starts in `core` (the leading newline lets it match on the first line too).
    const start = `\n${core}`.indexOf(`\n${heading}\n`);
    if (start === -1) throw new Error(`rules/DESIGN-RULES.md has no "${heading}" heading; the skill ships that section as ${SKILL_REFERENCE_FOLDER}/${doc}.`);
    const next = core.indexOf('\n## ', start + heading.length);
    const end = next === -1 ? core.length : next + 1;
    moved.push(core.slice(start, end).replace(/\n+$/, '\n'));
    core = `${core.slice(0, start)}${heading}\n\n${pointer}\n\n${core.slice(end)}`;
  }
  return { core, practice: moved[0] ?? '', canvas: moved[1] ?? '' };
};

export type SkillReferenceInput = {
  /** `rules/DESIGN-RULES.md`, verbatim. */
  designRules: string;
  /** `rules/QUESTIONS.md`. */
  questions: string;
  /** `rules/WAYS-OUT.md`. */
  waysOut: string;
  /** `rules/reference/*.md`, by file name. */
  reference: Readonly<Record<string, string>>;
  /** What the build ships; the registry's flags by default. */
  shipped?: ShippedTypes;
};

/**
 * The reference docs as they ship, in `skillReferenceDocs` order: the build checks each and writes them beside SKILL.md.
 * `waysOut` is rules/WAYS-OUT.md; the one pointer to it (and to the examples) is a paragraph of DESIGN-RULES.md §5,
 * which SKILL.md carries verbatim, so nothing here repeats it. Lines about a type the build does not ship are dropped
 * (type-filter.ts); `canvas.md` is rules/reference/canvas.md with DESIGN-RULES.md §7 between its title and intro and the rest. Throws one sentence for a
 * missing source or a marker outside the closed list.
 */
export const buildSkillReferenceDocs = ({ designRules, questions, waysOut, reference, shipped = shippedTypesOf() }: SkillReferenceInput): Array<{ name: string; text: string }> => {
  const { practice, canvas } = splitDesignRules(designRules);
  return skillReferenceDocs(shipped).map((name) => {
    const source = FROM_RULES_FILES.includes(name) ? null : reference[name];
    if (source === undefined) throw new Error(`rules/reference/${name} is missing; the skill points at it.`);
    switch (name) {
      case 'design-practice.md':
        return { name, text: `# Design best practices\n\nPart of Design Chamber's design rules (rules/DESIGN-RULES.md §4).\n\n${practice}` };
      case 'questions.md':
        return { name, text: filterTypeLines(questions, shipped, 'rules/QUESTIONS.md') };
      case 'ways-out.md':
        return { name, text: filterTypeLines(waysOut, shipped, 'rules/WAYS-OUT.md') };
      case 'canvas.md': {
        // The guide's own title and intro come first, then the layout section, then the rest of the guide.
        const guide = filterTypeLines(source ?? '', shipped, 'rules/reference/canvas.md');
        const firstSection = guide.indexOf('\n## ');
        const intro = firstSection === -1 ? guide : guide.slice(0, firstSection + 1);
        const rest = firstSection === -1 ? '' : guide.slice(firstSection + 1);
        return { name, text: `${intro.replace(/\n*$/, '\n')}\n${filterTypeLines(canvas, shipped, 'rules/DESIGN-RULES.md section 7')}${rest === '' ? '' : `\n${rest}`}` };
      }
      default:
        return { name, text: filterTypeLines(source ?? '', shipped, `rules/reference/${name}`) };
    }
  });
};

export type BundledSkillInput = {
  /** `rules/DESIGN-RULES.md`, verbatim. */
  designRules: string;
  /** `rules/CHOOSER.md`: the type chooser, with its type markers (type-filter.ts). */
  chooser: string;
  /** What the build ships; the registry's flags by default. */
  shipped?: ShippedTypes;
  /** One entry per `presets/<id>.md` that ships beside the skill. */
  presets: ReadonlyArray<{ id: string; title: string }>;
};

/** A preset title on one line, so a stray newline in a rules file cannot start a new instruction line. */
const oneLineTitle = (title: string): string => title.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();

const presetsLine = (presets: BundledSkillInput['presets']): string =>
  presets.length === 0
    ? '- No style presets ship with this skill.'
    : `- Style presets are in presets/<id>.md next to this file. Use one when the user picks it, or offer two or three when nothing settles the look: ${presets.map((preset) => `${preset.id} (${oneLineTitle(preset.title)})`).join(', ')}.`;

/** The tools, blocks and commands an agent in OpenChamber has (use-the-project spec §2.5), and what to do without them. */
const toolLines = (shipped: ShippedTypes): string[] => [
  `- ${LIST_TOOL_NAME}: the designs and design systems, newest first, and which design the user has open. Filter by project, kind or text.`,
  `- ${READ_TOOL_NAME}: one design's open pins (with the element each points at), what the user has open in it, hand edits waiting, its system and the last check.`,
  `- ${CHECK_TOOL_NAME}: render a design, save PNGs and list what to fix.`,
  `- ${LOOK_TOOL_NAME}: picture one screen, row, wall, section or part of a design up close, at a size you can read. Use it after ${CHECK_TOOL_NAME}.`,
  `- /design and /page start a design with the rules attached.${shipped.whiteboard ? ' /board starts a whiteboard.' : ''}${shipped.data ? ' /data starts a data page.' : ''} To build a design system with the user, use /design-system or the design-system-builder skill.`,
  `- When the user says "this", "the selected one" or "my comments", call ${READ_TOOL_NAME} first. No match? Ask which design; never guess. Without these tools, read the comments in design.json and .chamber/check.json yourself; never change either.`,
];

const workflow = (presets: BundledSkillInput['presets']): string[] => [
  '- The Design Chamber note in your instructions names the designs folder. Without it, ask the user (the default is ~/Documents/Designs).',
  "- Every design is its own folder, <slug>/ (lower-case letters, digits and hyphens, starting with a letter or digit, at most 63 characters), never a loose file. Use a new slug for a new design; never edit another design's folder unless the user asks.",
  '- Pick the type with the chooser above.',
  '- Write design.json first, then the HTML, then tokens.css, DESIGN.md and assets/. design.json holds "version": 1, "kind" ("page" or "canvas"), "title", "updated", "viewports", and "screens" for a canvas. In an existing design.json change only title, updated, viewports, screens, designSystem, tweaks and folderRequest, and keep every other key as it is.',
  '- Set "updated" (and "created" for a new design.json) to the real current time. Write the title in plain words, with no em dashes.',
  `- ${PROJECT_LINE}`,
  '- When the user points at a design system a project already has (a page, docs, components), read those first and build from what is there.',
  '- When a design is ready, show it with a DesignCard block. Options go on one canvas (reference/canvas.md has the wall layout), so the user compares them on the wall. DirectionPick only chooses between separate design folders: use it when the user asked for separate designs. Write each in a fenced openui-lang code block whose first line is root = Stack([...]): root = Stack([DesignCard("<slug>")]) or root = Stack([DirectionPick("Which direction?", "Bold|Calm", "pricing-a|pricing-b")]). To show one number or chart from a data page, use root = Stack([DataCard("<data page slug>", "<part id>")]): it stays live and has an Open button.',
  '- Never touch .versions/, .chamber/, .thumb.png or .trash/ in a design folder.',
  "- Design systems live in _systems/<id>/. Write there only when the user or Design Chamber asks you to make or change a system; never set its status. A design's copy of its system is its system/ folder: read it, never change it.",
  "- A design task never writes a project's repo; a system's repo changes only from its own chat, after the user approves a diff.",
  '- Folders are the user\'s tags in the library; nothing moves on disk. Only when the user asks, add a design to an existing folder with design.json "folderRequest": { "add": ["<name>"], "at": "<now>" } (or "remove"). The names are in .chamber/folders.json in the designs folder: read it, never write it. Never create, rename or delete folders.',
  presetsLine(presets),
];

/** rules/QUESTIONS.md in short; the whole protocol is reference/questions.md. */
const questionsSection = (): string[] => [
  '## Questions to ask',
  '',
  `Before a new design, read ${SKILL_REFERENCE_FOLDER}/questions.md next to this file: when to ask, how, and a first-reply template. In short:`,
  '',
  "- Read the brief, the project and the design folder first. Never ask what the files already answer.",
  '- When a missing answer would change the design, ask once: 3 to 6 numbered questions in one message, each with a bold recommended default, then wait. Go ahead with an "Assumptions" list when the user said go, for a small edit, or when the project already settles it.',
  '- Always settle the size and record it in design.json "viewports". A website or app: from the project, else Laptop 1280×800 and Phone 390×844. A post, story, ad, deck or print piece: from where it will be used, so ask that.',
  '- When the look is open, offer two or three named directions in the same message and recommend one.',
];

/**
 * The chooser, filtered for what ships. Throws one sentence when it does not start with its heading or is over
 * `SKILL_CHOOSER_MAX` (with the types shipped, the largest case; the budget test also checks it with none).
 */
const chooserSection = (chooser: string, shipped: ShippedTypes): string[] => {
  const text = filterTypeLines(chooser, shipped, 'rules/CHOOSER.md').trim();
  if (!text.startsWith(`${CHOOSER_HEADING}\n`)) throw new Error(`rules/CHOOSER.md must start with the heading "${CHOOSER_HEADING}".`);
  if (text.length > SKILL_CHOOSER_MAX) throw new Error(`rules/CHOOSER.md is ${text.length} characters once filtered; the cap is ${SKILL_CHOOSER_MAX}.`);
  return text.split('\n');
};

/** Playbook B.4: the one sentence added to the check section that says how to look closer than the check does. */
const lookSentence = `To see one screen, wall, section or part up close, use ${LOOK_TOOL_NAME} or dc look; ${SKILL_REFERENCE_FOLDER}/see.md has the targets.`;

export const buildBundledSkill = ({ designRules, chooser, presets, shipped = shippedTypesOf() }: BundledSkillInput): string =>
  [
    '---',
    `name: ${SKILL_NAME}`,
    `description: ${JSON.stringify(SKILL_DESCRIPTION)}`,
    '---',
    '# Designs for Design Chamber',
    '',
    "Design Chamber shows the user's designs inside OpenChamber. Follow this skill whenever you make or change one.",
    '',
    '## What you can do',
    '',
    ...toolLines(shipped),
    '',
    ...chooserSection(chooser, shipped),
    '',
    '## How to work',
    '',
    ...workflow(presets),
    '',
    '## Design rules',
    '',
    ...verbatim(`rules/DESIGN-RULES.md, §4 and §7 in ${SKILL_REFERENCE_FOLDER}/`, splitDesignRules(designRules).core),
    '',
    ...questionsSection(),
    '',
    ...renderingSection(),
    '',
    ...checkSection({ tool: CHECK_TOOL_NAME, command: null }),
    '',
    lookSentence,
    '',
  ].join('\n');
