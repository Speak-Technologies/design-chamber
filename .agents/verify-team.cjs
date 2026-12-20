#!/usr/bin/env node
/**
 * verify-team.cjs — mechanical checks for a generated agent team.
 *
 * Run from the target project's root after generation (SKILL.md Step 6), and again whenever
 * the roster or a convention changes:
 *
 *   node .agents/verify-team.cjs            # after the skill copies it there
 *   node <skill-dir>/scripts/verify-team.cjs [target-root]
 *
 * Plain Node, no dependencies. Exit 1 on any FAIL. Warnings do not fail the run.
 * Version 2.0.1 (agent-team-generator).
 */
'use strict';

const VERSION = '2.0.1';
const fs = require('fs');
const path = require('path');

const root = path.resolve(process.argv[2] || process.cwd());
let failures = 0;
let warnings = 0;

const ok = (label) => console.log(`ok   - ${label}`);
const fail = (label) => { failures++; console.log(`FAIL - ${label}`); };
const warn = (label) => { warnings++; console.log(`warn - ${label}`); };
const check = (cond, label) => (cond ? ok(label) : fail(label));

const P = (...p) => path.join(root, ...p);
const exists = (p) => fs.existsSync(p);
const read = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const relOf = (p) => path.relative(root, p).split(path.sep).join('/');
const mdFiles = (dir) => (exists(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort() : []);
const stem = (f) => f.replace(/\.md$/, '');
console.log(`verify-team ${VERSION}\n`);

// Where accepted 🟣 Minors are logged: team.json docs.known_issues_path, else what the last
// render recorded in .agents/.rendered.json, else documentation/known-issues.md.
const readJsonQuiet = (p) => { try { return JSON.parse(read(p)); } catch (e) { return null; } };
const knownIssuesRel = (() => {
  const team = exists(P('.agents', 'team.json')) ? readJsonQuiet(P('.agents', 'team.json')) : null;
  const fromTeam = team && team.docs && team.docs.known_issues_path;
  const rendered = exists(P('.agents', '.rendered.json')) ? readJsonQuiet(P('.agents', '.rendered.json')) : null;
  const fromRender = rendered && rendered.known_issues_path;
  const v = [fromTeam, fromRender].find((x) => typeof x === 'string' && x.trim());
  return v ? v.replace(/\\/g, '/').replace(/^\.\//, '') : 'documentation/known-issues.md';
})();

// ---------------------------------------------------------------- 1. required files
const protocolPath = P('.agents', 'rules', 'claude-agent-protocol.md');
check(exists(P('AGENTS.md')), 'AGENTS.md exists');
if (exists(P('AGENTS.md'))) check(/^# /.test(read(P('AGENTS.md')).trimStart()), 'AGENTS.md starts with its heading (no template prose or CLAUDE.md snippet above it)');
check(exists(protocolPath), '.agents/rules/claude-agent-protocol.md exists');
const reviewPath = P('.agents', 'rules', 'review-standard.md');
check(exists(reviewPath), '.agents/rules/review-standard.md exists (the grading rubric the reviewing roles read)');
check(exists(P('documentation', 'README.md')), 'documentation/README.md exists');

const ccDir = P('.claude', 'agents');
const ocDir = P('.opencode', 'agents');
const ocLegacyDir = P('.opencode', 'agent');
const ocConfigPath = [P('opencode.json'), P('.opencode', 'opencode.json')].find((p) => fs.existsSync(p)) || P('opencode.json');
const neutralDir = P('.agents', 'agents');
const hasCC = exists(ccDir);
const hasOC = exists(ocDir);
const hasNeutral = exists(neutralDir);
check(hasCC || hasOC || hasNeutral, 'at least one agent directory exists (.claude/agents, .opencode/agents, .agents/agents)');
check(!exists(ocLegacyDir), 'no legacy OpenCode 1 directory (.opencode/agent/ — OpenCode 2 reads .opencode/agents/)');

if (hasCC) {
  check(exists(P('CLAUDE.md')), 'CLAUDE.md exists (Claude Code harness)');
  if (exists(P('CLAUDE.md'))) {
    const c = read(P('CLAUDE.md'));
    check(/@AGENTS\.md/.test(c) && /@\.agents\/rules\/claude-agent-protocol\.md/.test(c), 'CLAUDE.md imports AGENTS.md and the protocol');
  }
  check(exists(P('.claude', 'settings.json')), '.claude/settings.json exists (open permissions for Claude Code)');
}
if (hasOC) check(exists(ocConfigPath), 'opencode.json exists (open permissions for OpenCode 2)');
for (const d of [ccDir, ocDir, neutralDir]) {
  if (exists(d)) check(!exists(path.join(d, 'project-manager.md')), `no ${relOf(d)}/project-manager.md (the main agent leads; there is no PM file)`);
}

// ---------------------------------------------------------------- 2. placeholders
// Unfilled placeholders are ALL-CAPS tokens in braces (hand-written custom roles) or an
// unrendered {{#section}} tag. Fenced code blocks are skipped (roles copy output templates
// from them); {ROLE} is the protocol's generic token; lowercase {var} / {{var}} is i18n syntax.
const PLACEHOLDER = /\{[A-Z][A-Z0-9_]+(?:[\s,—–-][^}]*)?\}/g;
const ALLOWED = new Set(['{ROLE}']);

function findPlaceholders(text) {
  const hits = [];
  let inFence = false;
  text.split('\n').forEach((line, i) => {
    if (/^\s*```/.test(line)) { inFence = !inFence; return; }
    if (inFence) return;
    for (const m of line.match(PLACEHOLDER) || []) {
      if (!ALLOWED.has(m)) hits.push(`${i + 1}: ${m}`);
    }
  });
  return hits;
}

function walk(dir, out = []) {
  if (!exists(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(md|json|mdc)$/.test(e.name)) out.push(p);
  }
  return out;
}

// Only files the skill rendered: hand-written docs and specs legitimately contain braces.
// .agents/.rendered.json (written by render-team.cjs) is the list; without it, the generated
// set below, which leaves out documentation/ except the seeded files.
const manifestPath = P('.agents', '.rendered.json');
let manifest = null;
if (exists(manifestPath)) {
  try { manifest = JSON.parse(read(manifestPath)).files; } catch (e) { fail(`.agents/.rendered.json is valid JSON (${e.message})`); }
}
const generated = (Array.isArray(manifest)
  ? manifest.map((rel) => P(...rel.split('/'))).filter((p) => /\.(md|json|mdc)$/.test(p))
  : [
    P('AGENTS.md'), P('CLAUDE.md'), P('GEMINI.md'), protocolPath, P('.claude', 'settings.json'), ocConfigPath,
    ...walk(ccDir), ...walk(ocDir), ...walk(neutralDir),
    P('documentation', 'README.md'), P(...knownIssuesRel.split('/')),
  ]).filter(exists);

// In a file with a team block (AGENTS.md), only the block is the skill's.
const TEAM_BLOCK = /<!-- team:start[^>]*-->[\s\S]*?<!-- team:end -->/;
for (const f of generated) {
  const full = read(f);
  const text = (full.match(TEAM_BLOCK) || [full])[0];
  const hits = findPlaceholders(text);
  if (/\{\{[#^/>]/.test(text)) hits.push('unrendered {{#section}} tag');
  check(hits.length === 0, `${relOf(f)}: no unfilled placeholders${hits.length ? ` (${hits.slice(0, 3).join('; ')}${hits.length > 3 ? '; …' : ''})` : ''}`);
}

// ---------------------------------------------------------------- 3. frontmatter helpers
function frontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---/);
  return m ? m[1] : '';
}
function fmValue(fm, key) {
  const m = fm.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'));
  if (!m) return null;
  const v = m[1].trim();
  if (/^"(?:[^"\\]|\\.)*"$/.test(v)) { try { return JSON.parse(v); } catch (e) { return v.slice(1, -1); } }
  if (/^'(?:[^']|'')*'$/.test(v)) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}

// Harnesses parse frontmatter as YAML, and one bad line (an unquoted ": " in a description)
// stops the agent from loading. No YAML library here, so this is a strict subset check:
// key: value lines, plain or quoted scalars, nested maps and lists by indentation, block
// scalars. Anything it cannot read as valid is reported.
const YAML_DQ = /^"(?:[^"\\]|\\.)*"(?:\s+#.*)?\s*$/;
const YAML_SQ = /^'(?:[^']|'')*'(?:\s+#.*)?\s*$/;
// Plain values YAML reads as something other than text (true, no, null, 12, 0x1F, ~).
const YAML_NOT_TEXT = /^(?:true|false|yes|no|on|off|null|~|[-+]?(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?|[-+]?0x[0-9a-f_]+|[-+]?0o?[0-7_]+|[-+]?\.inf|\.nan|\d+(?::[0-5]?\d)+(?:\.\d*)?)$/i;
// Keys the harnesses read as text: a value that is empty, a comment or not text breaks the agent.
const TEXT_KEYS = new Set(['name', 'description', 'model', 'mode', 'color', 'agent']);
function yamlProblems(fm) {
  const problems = [];
  const lines = fm.split('\n');
  const topKeys = new Set();
  let cont = null; // indentation of a key whose plain value may continue on the next lines
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const at = `line ${i + 2}`;
    if (/^\s*(#.*)?$/.test(line)) continue;
    const indent = line.match(/^[ \t]*/)[0];
    if (/\t/.test(indent)) { problems.push(`${at}: tab in the indentation`); cont = null; continue; }
    if (cont !== null && indent.length > cont) {
      // More indented than a key with a plain value: YAML reads this line as more of that value.
      if (/: |:$/.test(line.trim())) problems.push(`${at}: ": " inside a value that runs over several lines; quote the value`);
      continue;
    }
    const m = line.match(/^( *)((?:- +)*)([A-Za-z0-9_$][\w$.\/-]*|"[^"]*"|'[^']*')[ \t]*:(?:[ \t]+(.*?))?[ \t]*$/);
    const item = !m && line.match(/^( *)- +(.*?)[ \t]*$/);
    if (!m && !item) {
      problems.push(`${at}: not a "key: value" line (${line.trim().slice(0, 40)})`);
      cont = null; continue;
    }
    const keyIndent = (m ? m[1] : item[1]).length + (m ? m[2].length : 2);
    if (m && m[1] === '' && m[2] === '') {
      if (topKeys.has(m[3])) problems.push(`${at}: duplicate key "${m[3]}"`);
      topKeys.add(m[3]);
    }
    const value = m ? (m[4] || '') : item[2];
    cont = null;
    const label = m ? `"${m[3]}"` : 'list item';
    const textKey = m && m[1] === '' && m[2] === '' && TEXT_KEYS.has(m[3]);
    if (value === '' || /^#/.test(value)) {
      if (textKey) problems.push(`${at}: ${label} is empty${value ? ' (a value starting with "#" is a comment)' : ''}`);
      continue;
    }
    if (textKey && YAML_NOT_TEXT.test(value.replace(/\s+#.*$/, ''))) problems.push(`${at}: ${label} is "${value}", which YAML reads as ${/^(?:null|~)$/i.test(value) ? 'empty' : /^\d|^[-+.]/.test(value) ? 'a number' : 'true or false'}; quote the value`);
    if (value[0] === '"' || value[0] === "'") {
      const re = value[0] === '"' ? YAML_DQ : YAML_SQ;
      if (re.test(value)) continue;
      // A quoted value may run over several lines; it must close before the next key.
      let joined = value; let j = i;
      while (!re.test(joined) && j + 1 < lines.length && /^\s/.test(lines[j + 1])) joined += ` ${lines[++j].trim()}`;
      if (re.test(joined)) { i = j; continue; }
      problems.push(`${at}: ${label} has a quoted value that is not closed properly (text after the closing quote, or an unescaped quote inside)`);
      continue;
    }
    if (/^[|>]/.test(value)) {
      if (!/^[|>][1-9+-]{0,2}(?:\s+#.*)?$/.test(value)) problems.push(`${at}: ${label} has a bad block scalar header (${value.slice(0, 20)})`);
      const start = i;
      while (i + 1 < lines.length && (/^\s*$/.test(lines[i + 1]) || lines[i + 1].match(/^ */)[0].length > keyIndent - (m ? m[2].length : 2))) i++;
      if (textKey && !lines.slice(start + 1, i + 1).some((l) => l.trim())) problems.push(`${at}: ${label} is empty (a block scalar with no lines under it)`);
      continue;
    }
    if (/^[[{]/.test(value)) {
      // A short list such as [read, grep] is fine; anything else in brackets or braces
      // (an unrendered {{tag}}, a colon, a nested collection) is reported.
      if (textKey || !/^\[[^[\]{}:#"'`]*\]$|^\{[^[\]{}#"'`]*\}$/.test(value)) problems.push(`${at}: ${label} starts with "${value[0]}", which YAML reads as a collection; quote the value`);
      continue;
    }
    if (/: |:$/.test(value)) problems.push(`${at}: ${label} has an unquoted ": " (YAML reads it as a nested mapping); quote the value`);
    else if (textKey && / #/.test(value)) problems.push(`${at}: ${label} has an unquoted " #" (YAML cuts the value there as a comment); quote the value`);
    else if (/^[,\]}#&*!%@`]/.test(value) || /^[-?:](\s|$)/.test(value)) problems.push(`${at}: ${label} starts with "${value[0]}", a YAML special character; quote the value`);
    else cont = m ? m[1].length + m[2].length : item[1].length;
  }
  return problems;
}
function checkFrontmatterYaml(file) {
  const text = read(file);
  const rel = relOf(file);
  if (!/^---\n/.test(text)) return;
  const m = text.match(/^---\n([\s\S]*?)\n---[ \t]*(\n|$)/);
  if (!m) { fail(`${rel}: frontmatter is closed with a --- line`); return; }
  const problems = yamlProblems(m[1]);
  check(problems.length === 0, `${rel}: frontmatter is valid YAML${problems.length ? ` (${problems.slice(0, 3).join('; ')}${problems.length > 3 ? '; …' : ''})` : ''}`);
}

// ---------------------------------------------------------------- 4. roster vs files
const agentsMd = exists(P('AGENTS.md')) ? read(P('AGENTS.md')) : '';
const rosterNames = new Set();
{
  // Only the Agent team section: later tables (roles, business rules) are not roster rows.
  const section = (agentsMd.split(/^## Agent team/m)[1] || '').split(/^## /m)[0];
  for (const line of section.split('\n')) {
    const m = line.match(/^\|\s*([a-z][a-z0-9-]*)(?:\s*\([^)]*\))?\s*\|/);
    if (m) rosterNames.add(m[1]);
  }
  check(rosterNames.size > 0, `AGENTS.md roster table parsed (${[...rosterNames].join(', ') || 'none'})`);
}

const cc = new Set(mdFiles(ccDir).map(stem));
const oc = new Set(mdFiles(ocDir).map(stem));
const neutral = new Set(mdFiles(neutralDir).map(stem));
const same = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
const diff = (a, b) => [...a].filter((x) => !b.has(x));
const rosterCheck = (set, label) => check(same(set, rosterNames), `${label} == AGENTS.md roster${same(set, rosterNames) ? '' : ` (extra: ${diff(set, rosterNames).join(',') || '-'}; missing: ${diff(rosterNames, set).join(',') || '-'})`}`);

check(!rosterNames.has('project-manager'), 'roster has no project-manager row (the main agent is not a file)');
if (hasCC) rosterCheck(cc, '.claude/agents');
if (hasOC) rosterCheck(oc, '.opencode/agents');
if (hasNeutral) rosterCheck(neutral, '.agents/agents');
if (hasCC && hasOC) check(same(cc, oc), 'CC roster == OC roster');

// ---------------------------------------------------------------- 5. per-agent file shape
function checkAgentFile(file, kind) {
  const text = read(file);
  const rel = relOf(file);
  const fm = frontmatter(text);
  if (kind !== 'neutral') check(fm.length > 0, `${rel}: has frontmatter`);
  if (kind === 'cc') {
    check(fmValue(fm, 'name') === stem(path.basename(file)), `${rel}: frontmatter name matches filename`);
    check(fmValue(fm, 'tools') === null, `${rel}: no tools: line (agents inherit every tool)`);
  }
  check(/^## Handoff/m.test(text), `${rel}: has a Handoff section`);
  check(/^## Scope/m.test(text), `${rel}: has a Scope & focus section`);
  check(!/→ project-manager/.test(text), `${rel}: hands off to the main agent, not a project-manager`);
  return { text, fm, rel };
}

for (const f of mdFiles(ccDir)) checkFrontmatterYaml(path.join(ccDir, f));
for (const f of mdFiles(ocDir)) checkFrontmatterYaml(path.join(ocDir, f));
for (const f of [P('.opencode', 'commands', 'security-review.md'), P('.cursor', 'rules', 'agent-protocol.mdc')]) if (exists(f)) checkFrontmatterYaml(f);
for (const f of mdFiles(ccDir)) checkAgentFile(path.join(ccDir, f), 'cc');
for (const f of mdFiles(neutralDir)) checkAgentFile(path.join(neutralDir, f), 'neutral');

const ocFiles = mdFiles(ocDir).map((f) => ({ name: stem(f), ...checkAgentFile(path.join(ocDir, f), 'oc') }));

// ---------------------------------------------------------------- 6. OpenCode 2 specifics
const readJson = (p) => { try { return JSON.parse(read(p)); } catch (e) { return null; } };
if (hasOC) {
  for (const a of ocFiles) {
    check(fmValue(a.fm, 'mode') === 'subagent', `${a.rel}: mode: subagent`);
    const model = fmValue(a.fm, 'model');
    if (model !== null) check(/^[\w.-]+\/[\w.:\/-]+(#[\w.-]+)?$/.test(model), `${a.rel}: model is provider/model with an optional #variant (${model})`);
    const v1 = ['permission', 'tools', 'temperature', 'name', 'maxSteps', 'options'].filter((k) => new RegExp(`^${k}:`, 'm').test(a.fm));
    check(v1.length === 0, `${a.rel}: no OpenCode 1 frontmatter keys${v1.length ? ` (found: ${v1.join(', ')})` : ''}`);
    check(!/^permissions:/m.test(a.fm), `${a.rel}: no per-agent permissions list (one policy, in opencode.json)`);
  }

  const config = exists(ocConfigPath) ? readJson(ocConfigPath) : null;
  const rules = config && Array.isArray(config.permissions) ? config.permissions : null;
  if (exists(ocConfigPath)) {
    check(config !== null, 'opencode.json is valid JSON (no comments)');
    check(!(config && config.permission), 'opencode.json has no OpenCode 1 "permission" map');
    check(rules !== null, 'opencode.json has a "permissions" rule list');
  }
  if (rules) {
    const wellFormed = rules.every((r) => r && typeof r.action === 'string' && typeof r.resource === 'string' && ['allow', 'ask', 'deny'].includes(r.effect));
    check(wellFormed, 'every permission rule is { action, resource, effect: allow|ask|deny }');
    const legacy = rules.filter((r) => r && ['bash', 'task'].includes(r.action)).map((r) => r.action);
    check(legacy.length === 0, `permission rules use OpenCode 2 action names (shell, subagent)${legacy.length ? ` — found ${[...new Set(legacy)].join(', ')}` : ''}`);
    const first = rules[0] || {};
    check(first.action === '*' && first.resource === '*' && first.effect === 'allow', 'first permission rule is the allow-all default (open permissions; protocol §6 is the guard)');
    check(!rules.some((r) => r.action === 'edit' && r.effect === 'deny'), 'no edit deny rule (edit access is open; lanes are held by each agent\'s Scope & focus)');
  }
}
if (hasCC && exists(P('.claude', 'settings.json'))) {
  const settings = readJson(P('.claude', 'settings.json'));
  check(settings && settings.permissions, '.claude/settings.json is valid JSON with a permissions key');
  if (settings && settings.permissions) {
    const allow = settings.permissions.allow || [];
    check(allow.includes('Edit') && allow.includes('Bash'), '.claude/settings.json allows Edit and Bash (open permissions; protocol §6 is the guard)');
  }
}

// ---------------------------------------------------------------- 6b. behavioural guard present
// With open permissions the user-gated list is the guard, so it must exist where agents read it.
if (exists(protocolPath)) {
  const proto = read(protocolPath);
  check(/^## 6\. Autonomy & user-gated actions/mi.test(proto), 'protocol has §6 Autonomy & user-gated actions');
  check(/senior ladder/i.test(proto), 'protocol embeds the senior ladder');
  check(/^### Task size decides the steps/m.test(proto) && /\*\*S\*\*[^\n]*\*\*M\*\*[^\n]*\*\*L\*\*/.test(proto), 'protocol §1 has the S / M / L size table');
}
check(/^## How we work/m.test(agentsMd) && /user-gated/i.test(agentsMd), 'AGENTS.md has "How we work" with the user-gated rule');
for (const a of [...mdFiles(ccDir).map((f) => path.join(ccDir, f)), ...mdFiles(ocDir).map((f) => path.join(ocDir, f)), ...mdFiles(neutralDir).map((f) => path.join(neutralDir, f))]) {
  check(/user-gated/i.test(read(a)), `${relOf(a)}: states the user-gated rule`);
}

// ---------------------------------------------------------------- 7. gate commands exist
const gateTexts = [agentsMd, exists(protocolPath) ? read(protocolPath) : '',
  ...[ccDir, ocDir, neutralDir].flatMap((d) => mdFiles(d).map((f) => read(path.join(d, f))))];
const quoted = (re) => { const out = new Set(); for (const t of gateTexts) for (const m of t.matchAll(re)) out.add(m[1]); return [...out]; };
const npmScripts = quoted(/npm run ([\w:.-]+)/g);
const makeTargets = quoted(/`make ([\w.-]+)`/g);
const marker = /verify\s+scripts\s+exist\s+after\s+first\s+scaffold/.test(agentsMd);
if (exists(P('package.json'))) {
  let scripts = {};
  try { scripts = JSON.parse(read(P('package.json'))).scripts || {}; } catch (e) { scripts = {}; }
  const missing = npmScripts.filter((x) => !scripts[x]);
  check(missing.length === 0, `every "npm run <script>" quoted as a gate exists in package.json${missing.length ? ` (missing: ${missing.join(', ')})` : ''}`);
  if (marker) warn('AGENTS.md still carries "verify scripts exist after first scaffold" although package.json exists — remove the marker');
} else if (npmScripts.length && !marker) {
  warn('no package.json — gate commands could not be verified; AGENTS.md should carry "⚠️ verify scripts exist after first scaffold"');
}
if (makeTargets.length) {
  if (exists(P('Makefile'))) {
    const mk = read(P('Makefile'));
    const missing = makeTargets.filter((t) => !new RegExp(`^${t.replace(/[.]/g, '\\.')}\\s*:`, 'm').test(mk));
    check(missing.length === 0, `every \`make <target>\` quoted as a gate exists in the Makefile${missing.length ? ` (missing: ${missing.join(', ')})` : ''}`);
  } else if (!marker) {
    warn('no Makefile — `make` gates could not be verified; AGENTS.md should carry "⚠️ verify scripts exist after first scaffold"');
  }
}

// ---------------------------------------------------------------- 8. docs seeded
if (rosterNames.has('code-reviewer')) check(exists(P(...knownIssuesRel.split('/'))), `${knownIssuesRel} exists (code-reviewer logs minor issues there)`);
for (const d of ['pages', 'features']) {
  const dir = P('documentation', d);
  check(exists(dir) && fs.readdirSync(dir).length > 0, `documentation/${d}/ exists and is tracked (.gitkeep or a doc)`);
}
if (exists(protocolPath)) check(/documentation\//.test(read(protocolPath)), 'protocol references documentation/');

// ---------------------------------------------------------------- 9. word budgets
// Instructions grow one "just in case" rule at a time. A warning, not a failure: the limits
// leave room for a project's own rules, and a file listed in team.json `keep` is the project's.
const words = (p) => read(p).split(/\s+/).filter(Boolean).length;
const budget = (p, max) => { if (!exists(p)) return; const n = words(p); if (n > max) warn(`${relOf(p)} is ${n} words (budget ${max}): cut a rule that repeats another file before adding more`); else ok(`${relOf(p)} is within its word budget (${n}/${max})`); };
budget(protocolPath, 2800);
budget(reviewPath, 1800);
for (const d of [ccDir, ocDir, neutralDir]) for (const f of mdFiles(d)) budget(path.join(d, f), 2000);

// ---------------------------------------------------------------- summary
console.log(`\n${failures === 0 ? 'verify-team: all checks passed' : `verify-team: ${failures} check(s) FAILED`}${warnings ? ` (${warnings} warning(s))` : ''}`);
process.exit(failures === 0 ? 0 : 1);
