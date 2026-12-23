// The Story view and Present on a story as pure decisions (WP-D6, documentation/specs/phase-4-data-technical.md AD-D15).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { DATA_STORY_STEPS_MAX } from '../../../src/shared/limits.ts';
import { planDataView } from '../../../src/shared/data/view-plan.ts';
import {
  clampStep,
  currentStepAt,
  NO_STORY,
  stepAfter,
  stepAnnouncement,
  stepCounter,
  stepOwnFilters,
  stepWithoutValues,
  stepWords,
  storyKeyAction,
  storyStepsOf,
  viewNameOf,
  viewStateKey,
  viewStateWith,
} from '../../../src/ui/model/data-story-model.ts';
import { filterDefsOf } from '../../../src/ui/model/data-filters-model.ts';

const key = (k: string, over: Partial<{ ctrl: boolean; meta: boolean; alt: boolean }> = {}) => storyKeyAction({ key: k, ctrl: false, meta: false, alt: false, ...over });

describe('the steps of a story', () => {
  test('are the entries the plan counts: objects only, ids checked, `{{` marks a step whose words hold numbers', () => {
    const steps = storyStepsOf({ story: [{ id: 'one', text: 'Revenue grew.', parts: [] }, 'junk', null, { id: 'Bad Id', text: 'It was {{revenue}} in all.' }, { text: 7 }] });
    assert.deepEqual(steps, [
      { index: 0, id: 'one', hasValues: false, filters: {} },
      { index: 1, id: null, hasValues: true, filters: {} },
      { index: 2, id: null, hasValues: false, filters: {} },
    ]);
  });

  test('anything that is not a story is an empty story, and a long one stops at the cap', () => {
    for (const bad of [null, undefined, 3, 'story', [], {}, { story: 'x' }, { story: {} }]) assert.deepEqual(storyStepsOf(bad), []);
    const long = { story: Array.from({ length: DATA_STORY_STEPS_MAX + 20 }, (_, i) => ({ id: `s${i}`, text: 'x', parts: [] })) };
    assert.equal(storyStepsOf(long).length, DATA_STORY_STEPS_MAX);
  });

  test('count the same as the plan does, so "step 3" here is "step 3" there', () => {
    const definition = { schema: 'design-chamber/data@1', datasets: [], parts: [], story: [{ id: 'a', text: 'One', parts: [] }, 4, { id: 'b', text: 'Two', parts: [] }, { id: 'c', text: 'Three', parts: [] }] };
    const mine = storyStepsOf(definition);
    const plan = planDataView({ slug: 's', title: 'T', definition, results: [], width: 900, view: { kind: 'step', step: mine.length } });
    assert.equal(plan.header.story?.of, mine.length);
    assert.equal(plan.header.story?.step, mine.length);
    assert.equal(plan.header.story?.text, 'Three');
    const past = planDataView({ slug: 's', title: 'T', definition, results: [], width: 900, view: { kind: 'step', step: mine.length + 1 } });
    assert.equal(past.empty?.kind, 'no-step');
  });

  test('no story says its sentence', () => {
    assert.equal(NO_STORY, 'No story yet. Ask the agent to write one.');
    const plan = planDataView({ slug: 's', title: 'T', definition: { schema: 'design-chamber/data@1', datasets: [], parts: [] }, results: [], width: 900, view: { kind: 'step', step: 1 } });
    assert.equal(plan.empty?.message, NO_STORY);
  });
});

describe('moving between steps', () => {
  test('the counter reads "3 of 6" and never leaves the story', () => {
    assert.equal(stepCounter(2, 6), '3 of 6');
    assert.equal(stepCounter(-4, 6), '1 of 6');
    assert.equal(stepCounter(99, 6), '6 of 6');
  });

  test('a step is held at both ends (a move past either does nothing)', () => {
    assert.equal(clampStep(-1, 6), 0);
    assert.equal(clampStep(6, 6), 5);
    assert.equal(clampStep(2.9, 6), 2);
    assert.equal(clampStep(Number.NaN, 6), 0);
    assert.equal(clampStep(3, 0), 0);
    assert.equal(stepAfter(5, 6, 'next'), 5);
    assert.equal(stepAfter(0, 6, 'previous'), 0);
    assert.equal(stepAfter(2, 6, 'next'), 3);
    assert.equal(stepAfter(2, 6, 'previous'), 1);
    assert.equal(stepAfter(2, 6, 'first'), 0);
    assert.equal(stepAfter(2, 6, 'last'), 5);
    assert.equal(stepAfter(0, 0, 'next'), 0);
    assert.equal(stepAfter(0, 1, 'next'), 0);
  });

  test('arrow keys and Page Down step; Home and End jump; a key with Ctrl, Cmd or Alt is the browser’s', () => {
    for (const k of ['ArrowDown', 'ArrowRight', 'PageDown']) assert.equal(key(k), 'next', k);
    for (const k of ['ArrowUp', 'ArrowLeft', 'PageUp']) assert.equal(key(k), 'previous', k);
    assert.equal(key('Home'), 'first');
    assert.equal(key('End'), 'last');
    for (const k of [' ', 'Enter', 'Tab', 'a', 'Escape']) assert.equal(key(k), null, k);
    assert.equal(key('ArrowDown', { ctrl: true }), null);
    assert.equal(key('PageDown', { meta: true }), null);
    assert.equal(key('ArrowRight', { alt: true }), null);
  });

  test('the step on show is the last whose top is above the middle of the view', () => {
    const tops = [0, 600, 1200, 1800];
    assert.equal(currentStepAt(tops, 0, 600), 0);
    assert.equal(currentStepAt(tops, 299, 600), 0);
    assert.equal(currentStepAt(tops, 301, 600), 1);
    assert.equal(currentStepAt(tops, 1200, 600), 2);
    assert.equal(currentStepAt(tops, 99_999, 600), 3);
    assert.equal(currentStepAt([], 100, 600), 0);
    assert.equal(currentStepAt(tops, -50, 600), 0);
  });

  test('the screen reader hears the counter and the step’s name', () => {
    assert.equal(stepAnnouncement(1, 6, 'Where it grew'), 'Step 2 of 6: Where it grew.');
    assert.equal(stepAnnouncement(0, 3, null), 'Step 1 of 3.');
    assert.equal(stepAnnouncement(0, 3, ''), 'Step 1 of 3.');
  });
});

describe('a step’s words', () => {
  test('lose the title the step already draws, only when the words begin with it', () => {
    assert.equal(stepWords('Where it grew. Revenue reached €1.28M.', 'Where it grew'), 'Revenue reached €1.28M.');
    assert.equal(stepWords('Where it grew', 'Where it grew'), '');
    assert.equal(stepWords('Revenue reached €1.28M.', 'Where it grew'), 'Revenue reached €1.28M.');
    assert.equal(stepWords('  Just words.  ', null), 'Just words.');
  });

  test('without their numbers say n/a for each placeholder and keep the rest', () => {
    assert.equal(stepWithoutValues('We made {{revenue:money}} from {{orders}} orders.'), 'We made n/a from n/a orders.');
    assert.equal(stepWithoutValues('Nothing to fill.'), 'Nothing to fill.');
  });
});

describe('the view the user chose', () => {
  test('is kept per surface and page', () => {
    assert.equal(viewStateKey('page', 'store'), 'data-view:page:store');
    assert.equal(viewStateKey('panel', 'store'), 'data-view:panel:store');
  });

  test('reads as Story only when it says story; anything else is the dashboard', () => {
    assert.equal(viewNameOf({ view: 'story' }), 'story');
    for (const bad of [null, undefined, 'story', 7, [], {}, { view: 'Story' }, { view: 1 }, { view: 'dashboard' }]) assert.equal(viewNameOf(bad), 'dashboard');
  });

  test('is written beside the other keys already kept there', () => {
    assert.deepEqual(viewStateWith({ filters: { a: 1 }, panel: true }, 'story'), { filters: { a: 1 }, panel: true, view: 'story' });
    assert.deepEqual(viewStateWith(null, 'dashboard'), { view: 'dashboard' });
    assert.deepEqual(viewStateWith('junk', 'story'), { view: 'story' });
  });
});

describe('a step with filters of its own', () => {
  test('keeps the ones the page declares and can apply, never one that asks the source', () => {
    const defs = filterDefsOf({
      filters: [
        { id: 'region', label: 'Region', kind: 'select', target: [{ dataset: 'orders', column: 'region' }] },
        { id: 'since', label: 'Since', kind: 'search', target: [{ dataset: 'orders', column: 'day' }], asksSource: { dataset: 'orders', param: 'since' } },
      ],
    });
    const [step] = storyStepsOf({ story: [{ id: 'one', text: 'EU only', parts: ['a'], filters: { region: 'EU', since: 'x', gone: 'y' } }] });
    assert.deepEqual(stepOwnFilters(defs, step?.filters ?? {}), { region: 'EU' });
    assert.deepEqual(storyStepsOf({ story: [{ text: 'x', filters: 'EU' }] })[0]?.filters, {});
  });
});
