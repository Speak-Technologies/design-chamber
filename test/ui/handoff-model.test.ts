import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import type { ExportJobView } from '../../src/shared/api.ts';
import { buildHandoffPrompt } from '../../src/shared/agent/handoff-prompt.ts';
import { HANDOFF_MESSAGES } from '../../src/guest/handoff-chat.ts';
import { BUSY_LINE, type TrackedState } from '../../src/ui/model/export-sheet-model.ts';
import { curlyApostrophes } from '../../src/ui/model/format.ts';
import { viewerMenuEntries } from '../../src/ui/model/viewer-menu.ts';
import {
  afterPoll,
  changedSentenceOf,
  defaultProject,
  HANDOFF_COPY,
  handoffEntry,
  handoffLineOf,
  phaseAfterStart,
  onlyChangedOffer,
  plainLine,
  projectName,
  projectOptions,
  projectTriggerName,
  promptCount,
  runToast,
  runViewOf,
  startBlocker,
  warningRows,
  withOnlyChanged,
  withTokenMap,
  type RunState,
} from '../../src/ui/model/handoff-model.ts';

const PROJECTS = [
  { directory: 'C:\\Users\\you\\Documents\\GitHub\\ember-oak', name: 'ember-oak' },
  { directory: '/home/you/code/shop', name: 'Shop' },
];
const VIEWPORTS = [
  { label: 'Laptop', width: 1280, height: 800 },
  { label: 'Phone', width: 390, height: 844 },
];
const prompt = (input: { changed?: string[] | null; tokenMap?: boolean }) =>
  buildHandoffPrompt({ title: 'Coffee', bundlePath: 'C:\\Designs\\coffee\\handoff', viewports: VIEWPORTS, changedScreens: input.changed ?? null, tokenMap: input.tokenMap ?? false, pictures: true, copy: true, openComments: 0 });

const job = (over: Partial<ExportJobView>): ExportJobView => ({
  id: 'j_1',
  kind: 'handoff',
  slug: 'coffee',
  title: 'Coffee',
  state: 'running',
  progress: { done: 2, total: 8, label: 'Preparing handoff: picture 3 of 7' },
  result: null,
  error: null,
  started: '2026-12-19T10:00:00.000Z',
  finished: null,
  ...over,
});
const tracked = (over: Partial<ExportJobView>, extra: Partial<TrackedState> = {}): TrackedState => ({ job: job(over), lost: false, silent: false, cancelling: false, ...extra });
const run = (over: Partial<RunState> = {}): RunState => ({
  mode: 'chat',
  phase: 'preparing',
  jobId: 'j_1',
  tracked: null,
  projectDirectory: PROJECTS[0]?.directory ?? null,
  projectName: 'ember-oak',
  prompt: 'Build it',
  sessionId: null,
  recorded: true,
  error: null,
  path: null,
  notes: [],
  hadPrevious: false,
  ...over,
});

describe('plain lines', () => {
  test('control, bidi and newline characters never reach the screen', () => {
    assert.equal(plainLine('ember\u202Eoak\n\u0007 ses_1'), 'emberoak ses_1');
    assert.equal(plainLine('x'.repeat(30), 10), `${'x'.repeat(9)}…`);
  });
});

describe('entry', () => {
  test('off with the reason when nothing is written', () => {
    assert.deepEqual(handoffEntry({ isPage: false, written: false }), { id: 'handoff', label: 'Hand off…', disabled: true, reason: 'Nothing to hand off yet.' });
    assert.deepEqual(handoffEntry({ isPage: true, written: true }), { id: 'handoff', label: 'Hand off…' });
  });
});

describe('the rail menu', () => {
  const ids = (phone: boolean) =>
    viewerMenuEntries({ compact: true, isPage: false, copyHtmlTooLarge: false, phone, pictures: [{ id: 'png', label: 'Export pictures…' }, { id: 'pdf', label: 'Export PDF…' }], handoff: handoffEntry({ isPage: false, written: true }) }).map((entry) => ('id' in entry ? entry.id : '-'));
  test('Hand off… follows the exports, and a phone keeps it', () => {
    const rail = ids(false);
    assert.equal(rail.indexOf('handoff'), rail.indexOf('pdf') + 1);
    assert.ok(ids(true).includes('handoff'));
    assert.ok(!ids(true).includes('pdf'));
  });
  test('the full-screen page menu does not carry it (toolbar and Export menu do)', () => {
    const page = viewerMenuEntries({ compact: false, isPage: false, copyHtmlTooLarge: false, handoff: handoffEntry({ isPage: false, written: true }) });
    assert.ok(!page.some((entry) => 'id' in entry && entry.id === 'handoff'));
  });
});

describe('the project', () => {
  test('the last handoff wins, then the design, then the window', () => {
    const base = { projects: PROJECTS, currentDirectory: '/home/you/code/shop' };
    assert.equal(defaultProject({ ...base, lastDirectory: '/home/you/code/shop/', designDirectory: PROJECTS[0]?.directory ?? null }).directory, '/home/you/code/shop');
    assert.equal(defaultProject({ ...base, lastDirectory: null, designDirectory: 'c:/users/you/documents/github/ember-oak' }).directory, PROJECTS[0]?.directory);
    assert.equal(defaultProject({ ...base, lastDirectory: null, designDirectory: null }).directory, '/home/you/code/shop');
  });
  test('a project that is gone: none chosen, and the line names it', () => {
    const answer = defaultProject({ projects: PROJECTS, lastDirectory: null, designDirectory: '/old/place\u202E', currentDirectory: null });
    assert.deepEqual(answer, { directory: null, note: "/old/place isn’t an OpenChamber project any more." });
  });
  test('no projects at all', () => {
    assert.deepEqual(defaultProject({ projects: [], lastDirectory: null, designDirectory: '/x', currentDirectory: '/x' }), { directory: null, note: HANDOFF_COPY.noProjects });
  });
  test('names are plain, and a nameless project shows its folder', () => {
    assert.deepEqual(projectOptions([{ directory: '/a/b/site', name: '\u202E' }]), [{ id: '/a/b/site', label: 'site', hint: '/a/b/site' }]);
    assert.equal(projectName('/home/you/code/shop', PROJECTS), 'Shop');
    assert.equal(projectName('/elsewhere/thing', PROJECTS), 'thing');
  });
});

describe('Before you hand off', () => {
  test('each warning has its sentence and its fix', () => {
    const rows = warningRows([
      { kind: 'directions', screen: 'Payment', count: 3 },
      { kind: 'open-comments', count: 4 },
      { kind: 'unwritten', screens: ['A', 'B'] },
      { kind: 'checks', count: 5 },
      { kind: 'agent-working' },
      { kind: 'folder-edited' },
      { kind: 'system-damaged', system: 'its design system' },
    ]);
    assert.deepEqual(
      rows.map((row) => row.text),
      [
        'Payment still has 3 directions. Only Current goes in the handoff.',
        '4 comments are still open. They go in as notes.',
        '2 screens aren’t written yet. They are left out.',
        'Checks found 5 issues.',
        'The agent is still working on this design.',
        'Files in the handoff folder were changed. Hand off replaces the whole folder.',
        "The design’s copy of its design system can’t be read, so the tokens come from tokens.css.",
      ],
    );
    assert.deepEqual(rows[0]?.action, { kind: 'keep-one', screen: 'Payment' });
    assert.deepEqual(rows[3]?.action, { kind: 'ask-fix' });
    assert.equal(rows[1]?.action, null);
    assert.equal(warningRows([{ kind: 'open-comments', count: 1 }, { kind: 'unwritten', screens: ['A'] }]).map((row) => row.text).join(' | '), '1 comment is still open. They go in as notes. | 1 screen isn’t written yet. It is left out.');
  });
});

describe('the prompt', () => {
  test('Only what changed off gives exactly the full prompt, and on brings the sentence back', () => {
    const only = prompt({ changed: ['Shipping'] });
    const full = prompt({});
    const sentence = changedSentenceOf(only);
    assert.ok(sentence?.includes('Shipping'));
    assert.equal(withOnlyChanged(only, sentence, false), full);
    assert.equal(withOnlyChanged(full, sentence, true), only);
    assert.equal(withOnlyChanged(only, sentence, true), only);
    assert.equal(changedSentenceOf(full), null);
  });
  test('an edited prompt keeps the user words', () => {
    const only = prompt({ changed: ['Shipping'] });
    const sentence = changedSentenceOf(only);
    const edited = `${only}\nAlso use the new button.`;
    assert.equal(withOnlyChanged(edited, sentence, false), `${prompt({})}\nAlso use the new button.`);
    assert.equal(withOnlyChanged('My own words.', sentence, true), 'My own words.');
  });
  test('the token map line follows the project, as the service writes it', () => {
    assert.equal(withTokenMap(prompt({}), true), prompt({ tokenMap: true }));
    assert.equal(withTokenMap(prompt({ tokenMap: true }), false), prompt({}));
  });
  test('the counter counts what is sent', () => {
    assert.deepEqual(promptCount('  abc \n', 'en-US'), { label: '3 of 16,000', over: false });
    assert.equal(promptCount('x'.repeat(16_001), 'en-US').over, true);
  });
  test('Only what changed is offered only when something changed', () => {
    assert.deepEqual(onlyChangedOffer({ prompt: prompt({ changed: ['Shipping'] }), changes: [{ screen: 'Shipping', state: 'changed' }, { screen: 'Cart', state: 'unchanged' }, { screen: 'Done', state: 'new' }] }), { offered: true, summary: '1 changed, 1 new since the last handoff' });
    assert.deepEqual(onlyChangedOffer({ prompt: prompt({}), changes: [{ screen: 'Cart', state: 'unchanged' }] }), { offered: false, summary: null });
    assert.deepEqual(onlyChangedOffer({ prompt: prompt({}), changes: null }), { offered: false, summary: null });
  });
});

describe('Start coding chat', () => {
  test('off with the reason, in order', () => {
    assert.equal(startBlocker({ projectDirectory: null, prompt: '', busy: true }), BUSY_LINE);
    assert.equal(startBlocker({ projectDirectory: null, prompt: 'x', busy: false }), HANDOFF_MESSAGES.noProject);
    assert.equal(startBlocker({ projectDirectory: '/p', prompt: '   ', busy: false }), HANDOFF_MESSAGES.emptyPrompt);
    assert.equal(startBlocker({ projectDirectory: '/p', prompt: 'x'.repeat(16_001), busy: false }), 'The prompt is too long to send (16,001 of 16,000).');
    assert.equal(startBlocker({ projectDirectory: '/p', prompt: 'x', busy: false }), null);
  });
});

describe('a run', () => {
  test('a failure line does not repeat the title', () => {
    const failed = runViewOf(run({ phase: 'failed', error: "Couldn’t prepare the handoff: the disk is full." }), false);
    assert.equal(failed.lines[0], 'The disk is full.');
    const other = runViewOf(run({ phase: 'failed', error: 'This design was deleted while exporting.' }), false);
    assert.equal(other.lines[0], 'This design was deleted while exporting.');
  });
  test('preparing shows the progress with Cancel', () => {
    const view = runViewOf(run({ tracked: tracked({}) }), false);
    assert.equal(view.title, 'Preparing handoff…');
    assert.equal(view.progress, 0.25);
    assert.deepEqual(view.actions, ['cancel']);
    assert.deepEqual(view.lines, [HANDOFF_COPY.keepOpen]);
    assert.equal(view.step, 'Picture 3 of 7');
    assert.equal(runViewOf(run({ mode: 'zip', tracked: tracked({}) }), false).lines.includes(HANDOFF_COPY.keepOpen), false);
    assert.deepEqual(runViewOf(run({ tracked: tracked({}, { silent: true }) }), false).actions, ['recheck', 'cancel']);
  });
  test('a done job goes on to start the chat, or ends saved for a ZIP', () => {
    const done = tracked({ state: 'done', result: { path: 'C:\\D\\coffee\\handoff', bytes: 0, failed: [], notes: ['Pictures and copy need Chrome, Edge or Chromium.'] } });
    const next = afterPoll(run(), done);
    assert.equal(next.phase, 'starting');
    assert.equal(next.path, 'C:\\D\\coffee\\handoff');
    assert.deepEqual(next.notes, ['Pictures and copy need Chrome, Edge or Chromium.']);
    assert.equal(afterPoll(run({ mode: 'zip' }), done).phase, 'zipped');
  });
  test('failed, cancelled and lost', () => {
    const failed = afterPoll(run({ hadPrevious: true }), tracked({ state: 'failed', error: "Couldn’t prepare the handoff: the disk is full." }));
    assert.equal(failed.phase, 'failed');
    assert.deepEqual(runViewOf(failed, false).lines, ['The disk is full.', HANDOFF_COPY.previousKept]);
    const failedFresh = afterPoll(run({ hadPrevious: false }), tracked({ state: 'failed', error: 'x.' }));
    assert.deepEqual(runViewOf(failedFresh, false).lines, ['x.']);
    // The service already says the previous folder is unchanged: not twice.
    const said = afterPoll(run({ hadPrevious: true }), tracked({ state: 'failed', error: "Couldn’t prepare the handoff because something went wrong. The previous handoff folder is unchanged. Try again." }));
    assert.equal(runViewOf(said, false).lines.length, 1);
    assert.equal(afterPoll(run(), tracked({ state: 'cancelled' })).phase, 'cancelled');
    const lost = afterPoll(run(), tracked({}, { lost: true }));
    assert.equal(lost.error, HANDOFF_COPY.lost);
  });
  test('a prompt that was not sent never says Started', () => {
    const view = runViewOf(run({ phase: 'not-sent', sessionId: 'ses_1' }), false);
    assert.equal(view.title, "The prompt wasn’t sent");
    assert.ok(!view.title.startsWith('Started'));
    assert.deepEqual(view.lines, [curlyApostrophes(HANDOFF_MESSAGES.promptNotSent)]);
    assert.deepEqual(view.actions, ['copy-prompt', 'open-chat', 'dismiss']);
  });
  test('started, with and without the record; a phone has no folder to show', () => {
    assert.deepEqual(runViewOf(run({ phase: 'started', sessionId: 'ses_1' }), false).actions, ['open-chat', 'show-folder', 'dismiss']);
    assert.deepEqual(runViewOf(run({ phase: 'started', sessionId: 'ses_1' }), true).actions, ['open-chat', 'dismiss']);
    assert.deepEqual(runViewOf(run({ phase: 'started', recorded: false }), false).lines, [curlyApostrophes(HANDOFF_MESSAGES.recordFailed)]);
    assert.equal(runViewOf(run({ phase: 'started' }), false).title, 'Started a coding chat in ember-oak.');
  });
  test('start failed keeps the bundle and offers the prompt', () => {
    const view = runViewOf(run({ phase: 'start-failed', error: HANDOFF_MESSAGES.startFailed('OpenChamber did not answer.') }), false);
    assert.deepEqual(view.actions, ['retry-start', 'copy-prompt', 'dismiss']);
    assert.equal(view.lines[0], "Couldn’t start the chat: OpenChamber did not answer.");
  });
  test('toasts when nobody is looking', () => {
    assert.equal(runToast(run({ phase: 'started' }), 'Coffee')?.kind, 'success');
    assert.equal(runToast(run({ phase: 'not-sent', prompt: 'P' }), 'Coffee')?.copy, 'P');
    assert.equal(runToast(run({ phase: 'preparing' }), 'Coffee'), null);
  });
});

describe('the viewer line', () => {
  const last = { at: '2026-12-19T10:00:00.000Z', projectDirectory: '/home/you/code/shop', sessionId: 'ses_1', changedSince: false };
  test('handed off, then changed since', () => {
    assert.deepEqual(handoffLineOf(last, PROJECTS), { text: 'Handed off to Shop', detail: '/home/you/code/shop', action: 'open-chat' });
    assert.deepEqual(handoffLineOf({ ...last, changedSince: true }, PROJECTS), { text: 'Changed since handoff', detail: '/home/you/code/shop', action: 'hand-off-again' });
    assert.deepEqual(handoffLineOf({ ...last, sessionId: null, projectDirectory: null }, PROJECTS), { text: 'Handoff bundle saved', detail: null, action: null });
    assert.equal(handoffLineOf(null, PROJECTS), null);
  });
  test('a chat the host made but left empty does not say "Handed off"', () => {
    const empty = handoffLineOf({ ...last, promptSent: false }, PROJECTS);
    assert.deepEqual(empty, { text: 'Prompt not sent', detail: '/home/you/code/shop', action: 'open-chat-copy' });
    assert.equal(/handed off/i.test(empty?.text ?? ''), false);
    // true, null (a ZIP export or an old record) and absent keep today's line.
    for (const promptSent of [true, null, undefined]) assert.equal(handoffLineOf({ ...last, promptSent }, PROJECTS)?.action, 'open-chat');
    // A change since the handoff still wins: the next handoff sends the prompt anew. No chat at all is the bundle line.
    assert.equal(handoffLineOf({ ...last, promptSent: false, changedSince: true }, PROJECTS)?.action, 'hand-off-again');
    assert.equal(handoffLineOf({ ...last, promptSent: false, sessionId: null }, PROJECTS)?.text, 'Handoff bundle saved for Shop');
    assert.equal(/—/.test(empty?.text ?? ''), false);
  });
  test('a hostile project path is one plain line', () => {
    assert.equal(handoffLineOf({ ...last, projectDirectory: '/x/\u202Eevil\nname' }, [])?.text, 'Handed off to evil name');
  });
});

describe('after the chat starts', () => {
  test('only a sent prompt is "started"; a made but empty chat is "not-sent", never started', () => {
    assert.equal(phaseAfterStart('sent'), 'started');
    // What startHandoffChat reports when the host made the chat but not the message (StartSessionSent).
    for (const sent of ['no-model', 'failed', '']) assert.equal(phaseAfterStart(sent), 'not-sent');
  });
});

test('the project control is named with what it holds', () => {
  assert.equal(projectTriggerName('shop-web'), 'Project: shop-web');
  assert.equal(projectTriggerName('  shop-web  '), 'Project: shop-web');
  assert.equal(projectTriggerName(''), 'Project');
});
