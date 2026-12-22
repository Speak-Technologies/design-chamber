// The playbook's content, tested as the build ships it (documentation/specs/phase-4-agent-playbook.md
// B.5): every type doc follows the ten-heading outline, sizes and wording, every `Uses:` line names
// words that exist, a build with a type unshipped never names that type's docs or offers the type, the
// examples and reference docs a doc names are there, and at least 25 recipes carry all their fields.
// The files under test are rules/CHOOSER.md and rules/reference/*.md (the rules author's); the build
// logic is src/shared/agent/skill-doc.ts and type-filter.ts. Each test says the change that turns it red.

import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, test } from 'node:test';

import { ARTIFACT_TYPES } from '../../src/shared/artifact-types.ts';
import { buildAgentGuide, guideTypeLines, SKILL_DESCRIPTION } from '../../src/shared/agent/guide.ts';
import { buildInstructions } from '../../src/shared/agent/instructions.ts';
import { normalizeDesign } from '../../src/shared/design-json.ts';
import {
  buildBundledSkill,
  buildSkillReferenceDocs,
  namedReferenceDocs,
  SKILL_REFERENCE_DOC_MAX,
  SKILL_REFERENCE_TOTAL_MAX,
  skillReferenceDocs,
  TYPE_DOC_HEADINGS,
  TYPE_DOC_NAMES,
  typeDocOutlineProblem,
} from '../../src/shared/agent/skill-doc.ts';
import { filterTypeLines, type ShippedTypes } from '../../src/shared/agent/type-filter.ts';
import { GUIDE_TEXT_MAX, SKILL_DESCRIPTION_MAX } from '../../src/shared/limits.ts';
import { EVERYTHING, existingShipped, NOTHING, realSkillInput, RULES_DIR, typesWith } from './playbook-input.ts';

const input = await realSkillInput();

const EXISTING: ShippedTypes = existingShipped(input.reference);
const existingDocs = buildSkillReferenceDocs({ ...input, shipped: EXISTING });
const builds = [
  ['nothing shipped', NOTHING, buildSkillReferenceDocs({ ...input, shipped: NOTHING })],
  ['everything that exists shipped', EXISTING, existingDocs],
] as const;

/** Words a `Uses:` line may name: the type ids, and the ways out and helpers a recipe leans on (B.5). */
const USES_WORDS: ReadonlySet<string> = new Set([...ARTIFACT_TYPES.map((spec) => spec.id), 'zip', 'html', 'png', 'pdf', 'pptx', 'present', 'handoff', 'references', 'wall', 'video']);

const RECIPE_HEADING = /^\*\*R(\d+[a-z]?)\b/;
/** The fields every recipe holds (A.2). "Not" is for the recipes that have a wrong-use case, so it is not required. */
const RECIPE_FIELDS = ['They say:', 'Make:', 'Layout:', 'They can then:', 'Way out:', 'Ask first:', 'Uses:'] as const;

/** A doc's recipes: the heading's number and the text up to the next recipe or heading. */
const recipesOf = (text: string): Array<{ id: string; body: string }> => {
  const found: Array<{ id: string; body: string[] }> = [];
  for (const line of text.split('\n')) {
    const heading = RECIPE_HEADING.exec(line);
    if (heading?.[1] !== undefined) found.push({ id: heading[1], body: [line] });
    else if (/^#/.test(line)) found.push({ id: '', body: [] });
    else found.at(-1)?.body.push(line);
  }
  return found.filter((recipe) => recipe.id !== '').map((recipe) => ({ id: recipe.id, body: recipe.body.join('\n') }));
};

const usesOf = (body: string): string[] => (/^Uses: (.+)$/m.exec(body)?.[1] ?? '').split(',').map((word) => word.trim()).filter((word) => word !== '');

describe('the type docs (B.2, B.5)', () => {
  test('every type this build ships has its reference doc, and the three always-there types are all built', () => {
    for (const name of ['page.md', 'canvas.md', 'system.md']) assert.ok(existingDocs.some((doc) => doc.name === name), name);
    for (const [label, , docs] of builds) {
      assert.deepEqual(docs.map((doc) => doc.name), skillReferenceDocs(label === 'nothing shipped' ? NOTHING : EXISTING));
    }
  });

  test('each type doc has the ten outline headings in order (delete "## Common mistakes" from page.md and this goes red)', () => {
    for (const [label, , docs] of builds) {
      for (const doc of docs.filter((one) => TYPE_DOC_NAMES.includes(one.name))) {
        assert.equal(typeDocOutlineProblem(doc.name, doc.text), null, `${label}: ${doc.name}`);
      }
    }
    assert.equal(TYPE_DOC_HEADINGS.length, 10);
  });

  test('the outline checker names the heading that is missing or in the wrong place', () => {
    const full = TYPE_DOC_HEADINGS.map((heading, index) => (index === 0 ? '# Page' : heading)).join('\n\ntext\n\n');
    assert.equal(typeDocOutlineProblem('page.md', full), null);
    assert.equal(typeDocOutlineProblem('page.md', full.replace('## Common mistakes', '## Mistakes')), 'reference/page.md needs the heading "## Common mistakes" after "## Worked example".');
    assert.equal(typeDocOutlineProblem('page.md', full.replace('# Page\n', 'Page\n')), 'reference/page.md needs the heading "# <Type name>".');
    assert.equal(typeDocOutlineProblem('page.md', full.replace('## Layout', '## Layout\n').replace('## Files', '## Layout')), 'reference/page.md needs the heading "## Files" after "## When to use it".');
    // A heading inside a code block is not a heading.
    assert.equal(typeDocOutlineProblem('page.md', full.replace('## See it', '```\n## See it\n```\n## Before')), 'reference/page.md needs the heading "## See it" after "## Common mistakes".');
  });

  test('every doc is within 12 000 characters and all of them within 145 000, with no em dash (add one and this goes red)', () => {
    for (const [label, , docs] of builds) {
      let total = 0;
      for (const doc of docs) {
        assert.ok(doc.text.length <= SKILL_REFERENCE_DOC_MAX, `${label}: ${doc.name} is ${doc.text.length}`);
        assert.ok(!doc.text.includes('—'), `${label}: ${doc.name} has an em dash`);
        total += doc.text.length;
      }
      assert.ok(total <= SKILL_REFERENCE_TOTAL_MAX, `${label}: ${total} characters together`);
    }
    for (const [name, text] of [['CHOOSER.md', input.chooser], ...Object.entries(input.reference)] as const) assert.ok(!text.includes('—'), `rules/${name} has an em dash`);
  });
});

describe('recipes and the words they use (B.5)', () => {
  const recipeDocs = (docs: typeof existingDocs) => docs.filter((doc) => doc.name.startsWith('recipes-'));

  test('every recipe number is in one file only, and choose.md sends each to the file that holds it (drop R44 from choose.md and this goes red)', () => {
    for (const [label, , docs] of builds) {
      const home = new Map<string, string>();
      for (const doc of recipeDocs(docs)) {
        for (const { id } of recipesOf(doc.text)) {
          assert.ok(!home.has(id), `${label}: R${id} is in ${home.get(id)} and ${doc.name}`);
          home.set(id, doc.name);
        }
      }
      const lookup = (docs.find((doc) => doc.name === 'choose.md')?.text ?? '').split('## Find a recipe')[1] ?? '';
      const sent = new Map<string, string>();
      for (const part of lookup.split(/^\*\*`reference\//m).slice(1)) {
        const file = /^[a-z-]+\.md/.exec(part)?.[0] ?? '';
        for (const row of part.split('\n').filter((line) => line.startsWith('| '))) for (const match of row.matchAll(/\bR(\d+)\b/g)) sent.set(match[1] ?? '', file);
      }
      assert.deepEqual([...sent].sort(), [...home].sort(), label);
    }
  });

  test('a recipe number a doc cites is a recipe that ships (cite R99 and this goes red)', () => {
    for (const [label, , docs] of builds) {
      const ids = new Set(recipeDocs(docs).flatMap((doc) => recipesOf(doc.text).map((recipe) => recipe.id)));
      for (const doc of docs) {
        for (const match of doc.text.matchAll(/\bR(\d+)\b(?: to R(\d+)\b)?/g)) {
          for (let id = Number(match[1]); id <= Number(match[2] ?? match[1]); id += 1) assert.ok(ids.has(String(id)), `${label}: ${doc.name} cites R${id}`);
        }
      }
    }
  });

  test('every "Uses:" line names only known words (write "Uses: motion" and this goes red)', () => {
    for (const [label, , docs] of builds) {
      for (const doc of docs) {
        for (const [index, line] of doc.text.split('\n').entries()) {
          if (!line.startsWith('Uses:')) continue;
          for (const word of usesOf(line)) assert.ok(USES_WORDS.has(word), `${label}: ${doc.name} line ${index + 1} says "Uses: ${word}", which is not a type or a way out`);
        }
      }
    }
  });

  test('at least 25 recipes, each with every field (delete one "Ask first" and this goes red)', () => {
    const ids = new Set<string>();
    for (const [label, , docs] of builds) {
      for (const doc of recipeDocs(docs)) {
        for (const recipe of recipesOf(doc.text)) {
          ids.add(recipe.id);
          for (const field of RECIPE_FIELDS) assert.match(recipe.body, new RegExp(`^${field}`, 'm'), `${label}: R${recipe.id} in ${doc.name} has no "${field}" field`);
        }
      }
    }
    const everyRecipe = new Set(recipeDocs(existingDocs).flatMap((doc) => recipesOf(doc.text).map((recipe) => recipe.id)));
    assert.ok(everyRecipe.size >= 25, `${everyRecipe.size} recipes`);
    assert.ok(ids.size >= 25);
  });

  test('with a type unshipped, no recipe uses it, and a recipe that uses it has a fallback line (drop R16\'s "Until then" and this goes red)', () => {
    const withAll = new Map(recipeDocs(existingDocs).flatMap((doc) => recipesOf(doc.text)).map((recipe) => [recipe.id, recipe.body]));
    const without = new Map(recipeDocs(builds[0][2]).flatMap((doc) => recipesOf(doc.text)).map((recipe) => [recipe.id, recipe.body]));
    const unshipped = new Set(['whiteboard', 'data']);
    // recipes-flows.md ships only with the whiteboard, whole; choose.md has the one line that stands in for it.
    const own = new Set(existingDocs.filter((doc) => doc.name === 'recipes-flows.md').flatMap((doc) => recipesOf(doc.text).map((recipe) => recipe.id)));
    assert.ok(own.has('36') && builds[0][2].some((doc) => doc.name === 'choose.md' && doc.text.includes('- A diagram, an integration flow or a swimlane: a page with an inline SVG.')));
    for (const [id, body] of without) {
      for (const word of usesOf(body)) assert.ok(!unshipped.has(word), `R${id} says "Uses: ${word}" in a build without it`);
    }
    for (const [id, body] of withAll) {
      if (own.has(id) || !usesOf(body).some((word) => unshipped.has(word))) continue;
      assert.ok(without.has(id), `R${id} uses an unshipped type and has no [!type] line, so a build without it loses the recipe`);
    }
  });

  test('with the whiteboard unshipped no shipped doc and not SKILL.md offers it, except in "Until" lines and the chooser\'s fallbacks', () => {
    // The description (frontmatter) keeps the word on purpose: "whiteboard" is still a word users say (B.6).
    const skill = buildBundledSkill({ ...input, shipped: NOTHING }).replace(/^---\n[\s\S]*?\n---\n/, '');
    const texts: Array<[string, string]> = [['SKILL.md', skill], ...builds[0][2].map((doc): [string, string] => [doc.name, doc.text])];
    for (const [where, text] of texts) {
      for (const [index, line] of text.split('\n').entries()) {
        if (!/whiteboard/i.test(line)) continue;
        assert.match(line, /\buntil\b/i, `${where} line ${index + 1} names the whiteboard in a build without it: ${line.slice(0, 120)}`);
      }
    }
  });
});

describe('what ten test requests got wrong (2026-12-22)', () => {
  const doc = (name: string): string => existingDocs.find((one) => one.name === name)?.text ?? '';
  const design = (screens: unknown[]) =>
    normalizeDesign(
      { version: 1, kind: 'canvas', title: 'Ads', created: '2026-01-01T00:00:00Z', updated: '2026-01-01T00:00:00Z', viewports: [{ id: 'mpu', label: 'MPU', width: 300, height: 250 }, { id: 'lead', label: 'Leaderboard', width: 2184, height: 270 }], screens },
      { kind: 'canvas', fallbackTitle: 'x', fallbackTime: '2026-01-01T00:00:00Z' },
    );

  test('R8 gives ads no row, because one file cannot be two screens (allow that in design-json.ts and one row per size becomes possible)', () => {
    assert.ok(doc('recipes-social.md').includes('Give the screens no "row"'));
    const twice = design([{ id: 'a-mpu', title: 'A', file: 'screens/a.html', viewports: ['mpu'] }, { id: 'a-lead', title: 'A', file: 'screens/a.html', viewports: ['lead'] }]);
    assert.ok(twice.warnings.some((warning) => warning.field === 'screens[1].file'), JSON.stringify(twice.warnings));
  });

  test('the swipe stack in motion-surfaces.md is a script that parses, moves by transform and has a way in for buttons', () => {
    const script = [...doc('motion-surfaces.md').matchAll(/^```js\n([\s\S]*?)\n```$/gm)].map((match) => match[1] ?? '').find((one) => one.includes('.stack')) ?? '';
    assert.doesNotThrow(() => new Function(script));
    for (const word of ['const swipe', 'setPointerCapture', 'onpointercancel', 'style.transform']) assert.ok(script.includes(word), word);
  });

  test('each motion snippet that moves has its reduced-motion block, and no script declares a name the window owns', () => {
    for (const name of ['motion.md', 'motion-surfaces.md', 'motion-states.md']) {
      for (const match of doc(name).matchAll(/^```(css|js)\n([\s\S]*?)\n```$/gm)) {
        const code = match[2] ?? '';
        if (match[1] === 'css' && /\b(transition|animation)\b/.test(code)) assert.match(code, /prefers-reduced-motion: reduce/, name);
        // "const top" at the top of a script is a SyntaxError in a browser, which new Function does not see.
        if (match[1] === 'js') assert.doesNotMatch(code, /^(const|let) (top|window|document|location)\b/m, name);
      }
    }
  });

  test('nothing tells an agent to start a design system itself: the builder waits for the user to run /design-system', () => {
    assert.ok(doc('recipes-make.md').includes('ask them to run /design-system'));
    assert.ok(!doc('recipes-social.md').includes('a system first'));
  });
});

describe('what the docs point at is there (B.5)', () => {
  test('every examples/<name> a doc names is in rules/examples (rename canvas-carousel and this goes red)', async () => {
    const present = new Set(await readdir(path.join(RULES_DIR, 'examples')));
    const skill = buildBundledSkill({ ...input, shipped: EXISTING });
    for (const [where, text] of [['SKILL.md', skill], ...existingDocs.map((doc): [string, string] => [doc.name, doc.text])] as const) {
      for (const match of text.matchAll(/\bexamples\/([a-z0-9][a-z0-9-]*)/g)) assert.ok(present.has(match[1] ?? ''), `${where} names examples/${match[1]}, which is not in rules/examples`);
    }
  });

  test('every reference/<x>.md a doc or SKILL.md names is shipped, and with a type unshipped its doc is never named (point at reference/motion.md and this goes red)', () => {
    for (const [label, shipped, docs] of builds) {
      const shippedNames = new Set(docs.map((doc) => doc.name));
      const skill = buildBundledSkill({ ...input, shipped });
      for (const [where, text] of [['SKILL.md', skill], ...docs.map((doc): [string, string] => [doc.name, doc.text])] as const) {
        for (const name of namedReferenceDocs(text)) assert.ok(shippedNames.has(name), `${label}: ${where} names reference/${name}, which is not shipped`);
      }
    }
    assert.deepEqual(namedReferenceDocs('Read reference/page.md, then reference/page.md and reference/see.md.'), ['page.md', 'see.md']);
  });
});

describe('the chooser and the guide say the same (B.6)', () => {
  test('the AGENTS.md guide\'s type lines are the chooser\'s, without their "Read reference" tails, for the types that ship', () => {
    for (const shipped of [NOTHING, EVERYTHING]) {
      const types = typesWith(shipped === EVERYTHING);
      const chooser = filterTypeLines(input.chooser, shipped, 'rules/CHOOSER.md').split('\n');
      const typeLines = chooser.filter((line) => /^- (Page|Canvas|Design system|Whiteboard|Data page|PDF, pictures)/.test(line)).map((line) => line.replace(/ Read reference\/[a-z-]+\.md\.$/, ''));
      assert.deepEqual(guideTypeLines(types), typeLines);
      const guide = buildAgentGuide({ root: '/home/you/Documents/Designs', platform: 'linux', types });
      for (const line of typeLines) assert.ok(guide.includes(line), line);
    }
  });

  test('the description is the one the spec gives, within its cap', () => {
    assert.ok(SKILL_DESCRIPTION.length <= SKILL_DESCRIPTION_MAX, `${SKILL_DESCRIPTION.length}`);
    for (const word of ['website', 'carousel', 'deck', 'storyboard', 'mind map', 'whiteboard', 'roadmap', 'dashboard', 'design_look', 'which type to make']) assert.ok(SKILL_DESCRIPTION.includes(word), word);
  });

  test('the guide is about 7 600 characters before whiteboards and under 7 800 in this build, with every type shipped (B.6)', () => {
    const base = { root: '/home/you/Documents/Designs', platform: 'linux', checkCommand: '/home/you/Documents/Designs/.chamber/bin/dc check <slug>' } as const;
    const before = buildAgentGuide({ ...base, types: typesWith(false) });
    assert.ok(before.length <= 7_700, `${before.length}`);
    // Past 7 800 the spec moves the checks paragraph to the skill first. With whiteboards and data pages shipped the
    // guide measured 7 864, so what the check draws and where its PNGs go now lives only in the skill (the tool and
    // the launcher stay: the skill sends an agent without the tool to this file for it). The Types list also takes
    // over the "put a workshop board on a page" line.
    const today = buildAgentGuide(base);
    assert.ok(today.length <= 7_800, `${today.length}`);
    assert.ok(!today.includes('put it on a page') && before.includes('put it on a page'));
    assert.ok(!today.includes('saves PNGs') && today.includes('/home/you/Documents/Designs/.chamber/bin/dc check <slug>'));
    const all = buildAgentGuide({ ...base, types: typesWith(true) });
    assert.equal(all, today, 'this build ships every type');
    assert.ok(all.length <= GUIDE_TEXT_MAX - 25, `${all.length}`);
    assert.ok(all.includes("The design-chamber skill's reference/choose.md has worked examples."));
  });

  test('a root so long that the type list would not fit leaves the list out and keeps the rest', () => {
    const longWin = `C:\\Users\\you\\${'very-long-folder-name\\'.repeat(11)}Designs`;
    const guide = buildAgentGuide({ root: longWin, platform: 'win32', checkCommand: `"${longWin}\\.chamber\\bin\\dc.cmd" check <slug>`, types: typesWith(true) });
    assert.ok(guide.length <= GUIDE_TEXT_MAX && !guide.includes('## Types') && guide.includes('## Write order'), `${guide.length}`);
    // With no Types list, the workshop-board line itself says where a brainstorm goes: a whiteboard once they ship.
    assert.ok(guide.includes('- A brainstorm, retro, journey or architecture board is a plan, not screens: make it a whiteboard.'));
    const older = buildAgentGuide({ root: longWin, platform: 'win32', checkCommand: null, types: typesWith(false) });
    assert.ok(older.includes(': put it on a page.') && !older.includes('make it a whiteboard'));
  });

  test('the instructions note names the shipped types after the skill line (B.6, B.8)', () => {
    const base = { root: '/home/you/Documents/Designs', platform: 'linux', checkCommand: null } as const;
    assert.ok(buildInstructions({ ...base, types: typesWith(false) }).includes("- Pick the type before you write: a page, a canvas, a design system. The skill's chooser and reference/choose.md say which fits the job."));
    assert.ok(buildInstructions(base).includes('a page, a canvas, a design system, a whiteboard, a data page. '), 'this build');
    assert.ok(buildInstructions({ ...base, types: typesWith(true) }).includes('a page, a canvas, a design system, a whiteboard, a data page.'));
    const text = buildInstructions({ ...base, types: typesWith(true), referenceDir: '/opt/skills/design-chamber/reference' });
    assert.ok(text.indexOf('- Load the design-chamber skill first') < text.indexOf('- Pick the type before you write') && text.indexOf('- Pick the type before you write') < text.indexOf('- A new design for a project follows the project'));
  });
});
