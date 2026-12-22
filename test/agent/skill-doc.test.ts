// The bundled `design-chamber` skill (documentation/specs/phase-1-5-sdk-2-7.md §U2.4): the
// SKILL.md the build ships in dist/skills/design-chamber/. It reaches every agent while the
// extension is on, so it must carry the whole rules text and no path from this machine. Phase 4
// (phase-4-agent-playbook.md B.3 to B.5): the type chooser, the reference docs per type, the
// moved sections and the 19 000 self budget with every type shipped and with none.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { CHECK_TOOL_NAME, LIST_TOOL_NAME, LOOK_TOOL_NAME, PROJECT_LINE, READ_TOOL_NAME, SKILL_DESCRIPTION, SKILL_NAME } from '../../src/shared/agent/guide.ts';
import { buildInstructions } from '../../src/shared/agent/instructions.ts';
import { findOwnershipMarker } from '../../src/shared/agent/ownership.ts';
import { checkSection, renderingSection, verbatim } from '../../src/shared/agent/rules-doc.ts';
import {
  BUNDLED_SKILL_TEXT_MAX,
  buildBundledSkill,
  buildSkillReferenceDocs,
  CHOOSER_HEADING,
  SKILL_CHOOSER_MAX,
  SKILL_REFERENCE_DOC_MAX,
  SKILL_REFERENCE_TOTAL_MAX,
  SKILL_SELF_BUDGET,
  skillReferenceDocs,
  splitDesignRules,
} from '../../src/shared/agent/skill-doc.ts';
import { filterTypeLines, shippedTypesOf } from '../../src/shared/agent/type-filter.ts';
import { SKILL_TEXT_MAX_MERGED } from '../../src/shared/limits.ts';
import { REPO_RULES } from './helpers.ts';
import { EVERYTHING, existingShipped, NOTHING, realSkillInput } from './playbook-input.ts';
import { assertSnapshot } from './snapshot.ts';

const realInput = realSkillInput;

const lines = (parts: string[]): string => parts.join('\n');

/** An `assert.throws` / `assert.rejects` check on the error's own message (a RegExp alone would see "Error: " first). */
const sentence = (expected: RegExp) => (error: unknown): boolean => {
  assert.ok(error instanceof Error);
  assert.match(error.message, expected);
  return true;
};

/** The whole skill folder's text an agent can reach about a canvas: SKILL.md and reference/canvas.md. */
const canvasDoc = async (): Promise<string> => {
  const input = await realInput();
  const docs = buildSkillReferenceDocs({ ...input, shipped: NOTHING });
  return docs.find((doc) => doc.name === 'canvas.md')?.text ?? '';
};

describe('buildBundledSkill (§U2.4)', () => {
  test('frontmatter: name design-chamber and SKILL_DESCRIPTION, nothing else; no ownership marker', async () => {
    const skill = buildBundledSkill(await realInput());
    const match = /^---\n([\s\S]*?)\n---\n/.exec(skill);
    assert.ok(match?.[1] !== undefined, 'frontmatter present');
    const fields = (match?.[1] ?? '').split('\n');
    assert.deepEqual(fields.map((line) => line.split(':')[0]), ['name', 'description']);
    assert.equal(fields[0], `name: ${SKILL_NAME}`);
    assert.equal(JSON.parse(fields[1]?.slice('description: '.length) ?? '""'), SKILL_DESCRIPTION);
    assert.equal(findOwnershipMarker(skill).kind, 'none', 'the shipped skill is never mistaken for an installed copy of ours');
  });

  test('carries DESIGN-RULES.md verbatim but its §4 and §7, which ship in reference/ (playbook B.4)', async () => {
    const input = await realInput();
    const skill = buildBundledSkill(input);
    const { core, practice, canvas } = splitDesignRules(input.designRules);
    assert.ok(skill.includes(lines(verbatim('rules/DESIGN-RULES.md, §4 and §7 in reference/', core))));
    assert.ok(practice.startsWith('## 4. Design best practices\n') && practice.length > 1000);
    assert.ok(canvas.startsWith('## 7. Canvas layout\n') && canvas.length > 500);
    assert.ok(!skill.includes(practice.trim()), 'the §4 section itself is not inline');
    assert.ok(!skill.includes(canvas.trim()), 'the §7 section itself is not inline');
    assert.ok(core.includes('## 4. Design best practices\n\nIn reference/design-practice.md next to this file:'), 'a pointer stands in §4 place');
    assert.ok(
      core.includes("## 7. Canvas layout\n\nIn reference/canvas.md next to this file, under \"7. Canvas layout\": rows, flows and directions, walls and notes, tweaks, decks, sizes and what the user arranges by hand. Read it before you write a canvas's design.json."),
      'the exact §7 pointer stands in its place',
    );
    for (const heading of ['## 1. Precedence', '## 2. Discover', '## 3. Anti-slop', '## 5. File & technical rules', '## 6. Self-check']) assert.ok(skill.includes(heading), heading);
    const docs = buildSkillReferenceDocs({ ...input, shipped: NOTHING });
    assert.deepEqual(docs.map((doc) => doc.name), skillReferenceDocs(NOTHING));
    const named = (name: string): string => docs.find((doc) => doc.name === name)?.text ?? '';
    assert.ok(named('design-practice.md').endsWith(practice), 'design-practice.md is §4 word for word');
    assert.equal(named('questions.md'), filterTypeLines(input.questions, NOTHING, 'q'), 'questions.md is QUESTIONS.md, less the lines of unshipped types');
    assert.equal(named('ways-out.md'), filterTypeLines(input.waysOut, NOTHING, 'w'), 'ways-out.md is WAYS-OUT.md, less the lines of unshipped types');
    assert.ok(!skill.includes(input.questions.split('\n').slice(2, 6).join('\n')), 'QUESTIONS.md is not inline');
    assert.ok(skill.includes('read reference/questions.md next to this file'));
    assert.ok(skill.indexOf('## Design rules') < skill.indexOf('## Questions to ask'));
    for (const doc of docs) {
      assert.ok(doc.text.length <= SKILL_REFERENCE_DOC_MAX, `${doc.name} ${doc.text.length}`);
      assert.ok(!doc.text.includes('—'), doc.name);
    }
  });

  test('splitDesignRules: each heading on the first line or later; a missing heading throws a sentence', () => {
    const later = splitDesignRules('# R\n\n## 3. A\n\nx\n\n## 4. Design best practices\n\nbody\n\n## 5. B\n\ny\n\n## 7. Canvas layout\n\ncanvas body\n\n## 8. C\n\nz\n');
    assert.equal(later.practice, '## 4. Design best practices\n\nbody\n');
    assert.equal(later.canvas, '## 7. Canvas layout\n\ncanvas body\n');
    assert.ok(later.core.startsWith('# R\n\n## 3. A\n\nx\n\n## 4. Design best practices\n\nIn reference/design-practice.md'));
    assert.ok(later.core.includes('## 5. B\n\ny\n\n## 7. Canvas layout\n\nIn reference/canvas.md next to this file, under'));
    assert.ok(later.core.endsWith('## 8. C\n\nz\n'));
    const first = splitDesignRules('## 4. Design best practices\n\nfirst\n\n## 7. Canvas layout\n\nlast\n');
    assert.equal(first.practice, '## 4. Design best practices\n\nfirst\n');
    assert.equal(first.canvas, '## 7. Canvas layout\n\nlast\n');
    assert.throws(() => splitDesignRules('# R\n\n## 4. Best practices\n\n## 7. Canvas layout\n\nx\n'), sentence(/has no "## 4\. Design best practices" heading/));
    assert.throws(() => splitDesignRules('# R\n\n## 4. Design best practices\n\nx\n\n## 7. Canvas\n'), sentence(/^rules\/DESIGN-RULES\.md has no "## 7\. Canvas layout" heading; the skill ships that section as reference\/canvas\.md\.$/));
  });

  test('reuses the RULES.md offline rules and check section word for word; the check names design_check and has no command', async () => {
    const skill = buildBundledSkill(await realInput());
    assert.ok(skill.includes(lines(renderingSection())));
    assert.ok(skill.includes(lines(checkSection({ tool: CHECK_TOOL_NAME, command: null }))));
    assert.ok(skill.includes('Check the design with the design_check tool after each change'));
    assert.ok(!skill.includes('.chamber/bin/dc'));
  });

  test('the check section ends with the one sentence about looking closer (playbook B.4)', async () => {
    const skill = buildBundledSkill(await realInput());
    const sentence = 'To see one screen, wall, section or part up close, use design_look or dc look; reference/see.md has the targets.';
    assert.equal(skill.split(sentence).length - 1, 1);
    assert.ok(skill.indexOf(sentence) > skill.indexOf(lines(checkSection({ tool: CHECK_TOOL_NAME, command: null }))));
    assert.ok(skill.trimEnd().endsWith(sentence));
  });

  test('the workflow names tweaks among the owned keys and the two kinds of directions (Phase 2)', async () => {
    const skill = buildBundledSkill(await realInput());
    assert.ok(skill.includes('In an existing design.json change only title, updated, viewports, screens, designSystem, tweaks and folderRequest, and keep every other key as it is.'));
    assert.ok(skill.includes('Options go on one canvas (reference/canvas.md has the wall layout), so the user compares them on the wall. DirectionPick only chooses between separate design folders: use it when the user asked for separate designs.'));
    assert.ok(!skill.includes('To let the user pick between directions you made as separate design folders'), 'the old steer to separate folders is gone');
  });

  test('the design-system lines and the 30 000-character ceiling (Phase 2.5 §8.11)', async () => {
    const skill = buildBundledSkill(await realInput());
    assert.ok(skill.includes('To build a design system with the user, use /design-system or the design-system-builder skill.'));
    assert.ok(skill.includes("- A design task never writes a project's repo; a system's repo changes only from its own chat, after the user approves a diff."));
    assert.ok(skill.length <= 30_000, `${skill.length} characters`);
  });

  test('Phase 2.6 §7.3: the folders line after the repo line, then the presets line; the built skill stays under the merged cap', async () => {
    const skill = buildBundledSkill(await realInput());
    const lines = skill.split('\n');
    const repo = lines.indexOf("- A design task never writes a project's repo; a system's repo changes only from its own chat, after the user approves a diff.");
    assert.ok(repo > 0);
    assert.equal(lines[repo + 1], '- Folders are the user\'s tags in the library; nothing moves on disk. Only when the user asks, add a design to an existing folder with design.json "folderRequest": { "add": ["<name>"], "at": "<now>" } (or "remove"). The names are in .chamber/folders.json in the designs folder: read it, never write it. Never create, rename or delete folders.');
    assert.ok((lines[repo + 2] ?? '').startsWith('- Style presets are in presets/'));
    assert.ok(skill.length <= SKILL_TEXT_MAX_MERGED, `${skill.length} characters`);
  });

  test('use-the-project §2.5: "What you can do" names the tools, the commands and what to do without the tools, before the chooser and the workflow', async () => {
    const skill = buildBundledSkill(await realInput());
    const block = skill.slice(skill.indexOf('## What you can do'), skill.indexOf(CHOOSER_HEADING));
    assert.ok(skill.indexOf('## What you can do') > 0 && block.length > 0);
    for (const tool of [LIST_TOOL_NAME, READ_TOOL_NAME, CHECK_TOOL_NAME, LOOK_TOOL_NAME]) assert.ok(block.includes(`- ${tool}: `), tool);
    assert.ok(block.includes('- /design and /page start a design with the rules attached. /board starts a whiteboard. /data starts a data page. To build a design system with the user, use /design-system or the design-system-builder skill.'));
    assert.ok(block.includes('Without these tools, read the comments in design.json and .chamber/check.json yourself; never change either.'));
    assert.ok(skill.indexOf(CHOOSER_HEADING) < skill.indexOf('## How to work'));
  });

  test('use-the-project §2.5: the follow-the-project line is the note\'s, word for word', async () => {
    const skill = buildBundledSkill(await realInput());
    assert.ok(skill.includes(`\n- ${PROJECT_LINE}\n`));
    assert.ok(buildInstructions({ root: '/home/you/Documents/Designs', platform: 'linux', checkCommand: null }).includes(`- ${PROJECT_LINE}`));
  });

  test('the built skill, with the real rules and presets, stays within BUNDLED_SKILL_TEXT_MAX (20 000)', async () => {
    assert.equal(BUNDLED_SKILL_TEXT_MAX, 20_000);
    const skill = buildBundledSkill(await realInput());
    assert.ok(skill.length <= BUNDLED_SKILL_TEXT_MAX, `${skill.length} characters`);
  });

  test('phase 3 §18: ways-out.md is a reference doc, and the pointer to it and to the examples is DESIGN-RULES.md §5, carried once', async () => {
    const input = await realInput();
    assert.ok(skillReferenceDocs(NOTHING).includes('ways-out.md'));
    const skill = buildBundledSkill(input);
    const paragraph = input.designRules.split('\n').find((line) => line.startsWith('- **References and examples.**'));
    assert.ok(paragraph !== undefined && paragraph.includes('reference/ways-out.md') && paragraph.includes('`examples/`'), 'the rules author wrote the pointer paragraph');
    const count = (text: string): number => skill.split(text).length - 1;
    assert.equal(count(paragraph ?? ''), 1, 'the paragraph is in the skill exactly once');
    assert.equal(count('**References and examples.**'), 1);
    // The chooser's own ways-out line is the only other mention; skill-doc.ts adds none.
    const outsideChooser = skill.replace(filterTypeLines(input.chooser, shippedTypesOf(), 'c').trim(), '');
    assert.equal(outsideChooser.split('reference/ways-out.md').length - 1, 1, 'skill-doc.ts adds no second pointer');
    assert.equal(outsideChooser.split('examples/').length - 1, 1, 'nor a second mention of the examples folder');
    assert.ok(skill.length <= BUNDLED_SKILL_TEXT_MAX, `${skill.length} characters`);
    const docs = buildSkillReferenceDocs({ ...input, shipped: existingShipped(input.reference) });
    assert.ok(docs.reduce((sum, doc) => sum + doc.text.length, 0) <= SKILL_REFERENCE_TOTAL_MAX, 'the reference docs together fit their cap');
    for (const doc of docs) assert.ok(doc.text.length <= SKILL_REFERENCE_DOC_MAX, `${doc.name} ${doc.text.length}`);
  });

  test('flow rows §7 and row marks §10: the wall layout rules and the flow and row marks are in the skill or in reference/canvas.md; the check section stays in SKILL.md', async () => {
    const skill = buildBundledSkill(await realInput());
    const reachable = `${skill}\n${await canvasDoc()}`;
    assert.ok(reachable.includes('"flow": "Checkout"'), 'the wall layout rule shows the flow mark');
    assert.ok(reachable.includes('"row": "Home"'), 'the wall layout rule shows the row mark');
    assert.ok(reachable.includes('"rowColumns"'), 'the wall layout rule names rowColumns');
    assert.ok(skill.includes('Options go on one canvas'), 'the workflow says options go on one canvas');
    assert.ok(skill.includes('On a canvas it also saves wall.png'), 'the check section names the wall picture');
    assert.ok(skill.includes('Say in your reply, in one line, how the wall is laid out.'), 'the check section asks for a layout line');
  });

  test('no absolute path, no path from this machine', async () => {
    const skill = buildBundledSkill(await realInput());
    assert.doesNotMatch(skill, /\/home\/|\/Users\/|[A-Za-z]:\\|\\\\[A-Za-z]/);
    assert.ok(!skill.includes(REPO_RULES));
  });

  test('lists every preset that ships beside it, and says so when none do', async () => {
    const input = await realInput();
    assert.ok(input.presets.length > 0, 'the repo ships presets');
    const skill = buildBundledSkill(input);
    for (const preset of input.presets) assert.ok(skill.includes(`${preset.id} (${preset.title})`), preset.id);
    assert.ok(skill.includes('presets/<id>.md next to this file'));
    assert.ok(buildBundledSkill({ ...input, presets: [] }).includes('- No style presets ship with this skill.'));
    const odd = buildBundledSkill({ ...input, presets: [{ id: 'x', title: 'Line one\nLine two' }] });
    assert.ok(odd.includes('x (Line one Line two)'), 'a title stays on one line');
  });

  test('our own wording has no em dash; deterministic', () => {
    const stub = { ...STUB_RULES, presets: [{ id: 'minimal-saas', title: 'Minimal SaaS' }] };
    assert.ok(!buildBundledSkill(stub).includes('—'));
    assert.equal(buildBundledSkill(stub), buildBundledSkill(stub));
  });

  test('golden sample (rules bodies stubbed so it only tracks our wording)', async () => {
    await assertSnapshot('skill.bundled.md', buildBundledSkill({ ...STUB_RULES, presets: [{ id: 'minimal-saas', title: 'Minimal SaaS' }, { id: 'editorial', title: 'Editorial' }] }));
  });
});

const STUB_RULES = {
  designRules:
    '(rules/DESIGN-RULES.md text appears here)\n\n## 4. Design best practices\n\n(this section ships in reference/design-practice.md)\n\n## 5. File & technical rules\n\n(the rest appears here)\n\n## 7. Canvas layout\n\n(this section ships in reference/canvas.md)\n',
  chooser: `${CHOOSER_HEADING}\n\nPick the type, then say it in one line.\n\n- Page: one HTML page.\n[whiteboard] - Whiteboard: a free board. Read reference/whiteboard.md.\n[data] - Data page: real numbers. Read reference/data.md.\n- Read reference/choose.md first.\n`,
};

describe('Phase 4 playbook B.3 to B.5: the chooser and the skill budget', () => {
  test('SKILL.md stays at or under SKILL_SELF_BUDGET with every type shipped and with none, and the build cap is still 20 000', async () => {
    const input = await realInput();
    assert.equal(SKILL_SELF_BUDGET, 19_000);
    for (const [label, shipped] of [['everything shipped', EVERYTHING], ['nothing shipped', NOTHING]] as const) {
      const skill = buildBundledSkill({ ...input, shipped });
      assert.ok(skill.length <= SKILL_SELF_BUDGET, `${label}: ${skill.length} characters, budget ${SKILL_SELF_BUDGET}`);
      assert.ok(Buffer.byteLength(skill) <= SKILL_SELF_BUDGET, `${label}: ${Buffer.byteLength(skill)} bytes`);
      assert.ok(skill.length < BUNDLED_SKILL_TEXT_MAX);
    }
  });

  test('the chooser is within SKILL_CHOOSER_MAX with every type shipped and with none, and it is where the spec puts it', async () => {
    const input = await realInput();
    assert.equal(SKILL_CHOOSER_MAX, 1_750);
    for (const shipped of [EVERYTHING, NOTHING]) {
      const chooser = filterTypeLines(input.chooser, shipped, 'rules/CHOOSER.md').trim();
      assert.ok(chooser.startsWith(`${CHOOSER_HEADING}\n`));
      assert.ok(chooser.length <= SKILL_CHOOSER_MAX, `${chooser.length} characters`);
      const skill = buildBundledSkill({ ...input, shipped });
      assert.ok(skill.includes(`\n${chooser}\n`), 'the filtered chooser is in SKILL.md word for word');
      assert.ok(skill.indexOf('## What you can do') < skill.indexOf(CHOOSER_HEADING) && skill.indexOf(CHOOSER_HEADING) < skill.indexOf('## How to work'));
    }
    assert.ok(!buildBundledSkill({ ...input, shipped: NOTHING }).includes('[whiteboard]'), 'no marker reaches the skill');
  });

  test('a chooser over its cap, or without its heading, is refused with one sentence', async () => {
    const input = await realInput();
    assert.throws(() => buildBundledSkill({ ...input, chooser: `${CHOOSER_HEADING}\n\n${'x'.repeat(SKILL_CHOOSER_MAX)}\n` }), sentence(/^rules\/CHOOSER\.md is \d+ characters once filtered; the cap is 1750\.$/));
    assert.throws(() => buildBundledSkill({ ...input, chooser: '## Choose\n\nx\n' }), sentence(/^rules\/CHOOSER\.md must start with the heading "## Pick the type first"\.$/));
    // The cap is on what ships: lines of an unshipped type do not count.
    const padded = `${CHOOSER_HEADING}\n\nshort\n[whiteboard] ${'x'.repeat(SKILL_CHOOSER_MAX)}\n`;
    assert.ok(buildBundledSkill({ ...input, chooser: padded, shipped: NOTHING }).includes('\nshort\n'));
    assert.throws(() => buildBundledSkill({ ...input, chooser: padded, shipped: EVERYTHING }), sentence(/once filtered/));
  });

  test('an unknown marker in the chooser fails with the filter\'s sentence', async () => {
    const input = await realInput();
    assert.throws(() => buildBundledSkill({ ...input, chooser: `${CHOOSER_HEADING}\n\n[motion] x\n` }), sentence(/^rules\/CHOOSER\.md line 3: "\[motion\]" is not a marker/));
  });

  test('the tool lines name /board and /data only for a type that ships, and design_look always', async () => {
    const input = await realInput();
    const none = buildBundledSkill({ ...input, shipped: NOTHING });
    const all = buildBundledSkill({ ...input, shipped: EVERYTHING });
    assert.ok(!none.includes('/board') && !none.includes('/data'));
    assert.ok(all.includes('/board starts a whiteboard.') && all.includes('/data starts a data page.'));
    assert.ok(all.includes('- /design and /page start a design with the rules attached. /board starts a whiteboard. /data starts a data page. To build a design system'));
    for (const skill of [none, all]) assert.ok(skill.includes(`- ${LOOK_TOOL_NAME}: picture one screen, row, wall, section or part of a design up close`));
  });

  test('with nothing shipped SKILL.md names no reference doc the build does not copy; with everything shipped it names both', async () => {
    const input = await realInput();
    const none = buildBundledSkill({ ...input, shipped: NOTHING });
    assert.ok(!none.includes('reference/whiteboard.md') && !none.includes('reference/data.md'));
    const all = buildBundledSkill({ ...input, shipped: EVERYTHING });
    assert.ok(all.includes('reference/whiteboard.md') && all.includes('reference/data.md'));
  });

  test('the reference docs follow the shipped types: sixteen fixed, whiteboard.md with recipes-flows.md and the two data docs only when they ship, in order', () => {
    assert.deepEqual(skillReferenceDocs(NOTHING), ['design-practice.md', 'questions.md', 'ways-out.md', 'choose.md', 'recipes-make.md', 'recipes-app.md', 'recipes-social.md', 'recipes-plan.md', 'motion.md', 'motion-surfaces.md', 'motion-states.md', 'video.md', 'page.md', 'canvas.md', 'system.md', 'see.md']);
    assert.deepEqual(skillReferenceDocs(EVERYTHING).slice(16), ['whiteboard.md', 'recipes-flows.md', 'data.md', 'data-show.md']);
    assert.deepEqual(skillReferenceDocs({ ...NOTHING, whiteboard: true }).slice(16), ['whiteboard.md', 'recipes-flows.md']);
    assert.deepEqual(skillReferenceDocs({ ...NOTHING, data: true }).slice(16), ['data.md', 'data-show.md']);
  });

  test('buildSkillReferenceDocs: an unshipped type\'s doc is not copied; a missing source is one sentence; canvas.md is its title and intro, then §7, then the rest', () => {
    const reference: Record<string, string> = {};
    for (const name of skillReferenceDocs(EVERYTHING)) if (!['design-practice.md', 'questions.md', 'ways-out.md'].includes(name)) reference[name] = `# ${name}\n\nbody of ${name}\n[whiteboard] board line\n[!whiteboard] no board line\n`;
    reference['canvas.md'] = '# canvas.md\n\nIntro of canvas.md.\n\n## When\n\nbody of canvas.md\n[!whiteboard] no board line\n';
    const base = { designRules: STUB_RULES.designRules, questions: 'Q\n', waysOut: 'W\n', reference };
    const docs = buildSkillReferenceDocs({ ...base, shipped: NOTHING });
    assert.deepEqual(docs.map((doc) => doc.name), skillReferenceDocs(NOTHING));
    assert.ok(!docs.some((doc) => doc.name === 'whiteboard.md' || doc.name === 'data.md'));
    const canvas = docs.find((doc) => doc.name === 'canvas.md')?.text ?? '';
    const layout = splitDesignRules(STUB_RULES.designRules).canvas;
    assert.ok(canvas.startsWith(`# canvas.md\n\nIntro of canvas.md.\n\n${layout}\n## When\n`), 'the title and intro first, then §7 word for word, then the next heading');
    assert.ok(canvas.endsWith('## When\n\nbody of canvas.md\nno board line\n'), 'the rest of the guide follows, filtered');
    // A guide with no section of its own: its text, then §7.
    const bare = buildSkillReferenceDocs({ ...base, reference: { ...reference, 'canvas.md': '# canvas.md\n\nOnly an intro.\n' }, shipped: NOTHING }).find((doc) => doc.name === 'canvas.md')?.text ?? '';
    assert.equal(bare, `# canvas.md\n\nOnly an intro.\n\n${layout}`);
    assert.equal(docs.find((doc) => doc.name === 'see.md')?.text, '# see.md\n\nbody of see.md\nno board line\n');
    assert.ok(buildSkillReferenceDocs({ ...base, shipped: EVERYTHING }).find((doc) => doc.name === 'see.md')?.text.includes('\nboard line\n'));
    delete reference['page.md'];
    assert.throws(() => buildSkillReferenceDocs({ ...base, shipped: NOTHING }), sentence(/^rules\/reference\/page\.md is missing; the skill points at it\.$/));
  });

  test('canvas.md of the real rules has its title and intro, then §7, then the rest; SKILL.md holds the pointer, not the section', async () => {
    const input = await realInput();
    const { canvas, core } = splitDesignRules(input.designRules);
    const shipped = existingShipped(input.reference);
    const doc = buildSkillReferenceDocs({ ...input, shipped }).find((one) => one.name === 'canvas.md')?.text ?? '';
    assert.ok(doc.startsWith('# Canvas\n'), 'the guide\'s own title comes first');
    const layoutAt = doc.indexOf(filterTypeLines(canvas, shipped, 'c'));
    assert.ok(layoutAt > 0 && layoutAt < doc.indexOf('\n## When to use it'), '§7 comes after the intro and before the first section');
    const skill = buildBundledSkill(input);
    assert.ok(skill.includes('In reference/canvas.md next to this file, under "7. Canvas layout": rows, flows and directions, walls and notes, tweaks, decks, sizes and what the user arranges by hand.'));
    assert.ok(core.includes('## 7. Canvas layout'));
    assert.ok(!skill.includes(canvas.trim()), 'the section is not inline again');
  });
});
