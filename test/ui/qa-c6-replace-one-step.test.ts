// QA round 2 of WP-C6 UI: pressing Replace one again and again, the way the bar does it (feature-find.ts `replaceOne` then
// `indexAfterReplace` on the re-searched list), with the service's own planner (`planReplace` with `only`). Each press is one
// write; this holds what the files end up as and that the step never lands on text it just wrote.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { planReplace } from '../../src/shared/find-text.ts';
import { indexAfterReplace, itemsOf, listRows, replaceOneRequest, searchFiles, type FindQuery, type FindSearch } from '../../src/ui/model/find-model.ts';

const FILE = { file: 'screens/home.html', screen: 'home', title: 'Home' };

/** The bar: search, press Replace one at `start`, re-search, step with indexAfterReplace; `presses` times. A step of -1 is the next press going to the first place (stepIndex), which does not write. */
const press = (html: string, query: FindQuery, presses: number, start = 0): { text: string; writes: number; steps: number[] } => {
  let text = html;
  let at = start;
  let writes = 0;
  const steps: number[] = [];
  for (let n = 0; n < presses; n += 1) {
    const s: FindSearch = { query, ...searchFiles([{ file: FILE, sha: 'x', text }], query, null), notes: [], layoutSha: null };
    const items = itemsOf(listRows(s));
    if (at < 0) {
      at = items.length > 0 ? 0 : -1;
      steps.push(at);
      continue;
    }
    const item = items[at];
    if (item === undefined || item.kind !== 'match') break;
    const request = replaceOneRequest(s, query, item);
    assert.ok(request !== null && request.at !== undefined);
    const plan = planReplace(text, request.find, request.replace, { matchCase: request.matchCase, wholeWord: request.wholeWord }, [], request.at.index);
    assert.equal(typeof plan, 'object');
    if (typeof plan !== 'object') break;
    text = plan.text;
    writes += 1;
    const again: FindSearch = { query, ...searchFiles([{ file: FILE, sha: 'y', text }], query, null), notes: [], layoutSha: null };
    at = indexAfterReplace(itemsOf(listRows(again)), { file: FILE.file, from: item.match.from, replace: query.replace }, [FILE.file]);
    steps.push(at);
  }
  return { text, writes, steps };
};

const q = (find: string, replace: string): FindQuery => ({ find, replace, matchCase: false, wholeWord: false });

describe('Replace one, pressed again and again', () => {
  test('"bag" to "bags": each place gets one s, the last press leaves the step off the list', () => {
    const out = press('<p>bag</p><p>bag</p><p>bag</p>', q('bag', 'bags'), 3);
    assert.equal(out.text, '<p>bags</p><p>bags</p><p>bags</p>');
    assert.equal(out.writes, 3);
    assert.equal(out.steps.at(-1), -1);
  });

  test('the last place at the very end of the file, then one more press goes back to the first place and writes nothing', () => {
    const out = press('<p>x bag</p><p>bag</p>', q('bag', 'bags'), 2, 1);
    assert.equal(out.text, '<p>x bag</p><p>bags</p>');
    assert.equal(out.writes, 1);
    assert.deepEqual(out.steps, [-1, 0]);
  });

  test('an overlapping replacement ("aa" to "aaa" in "aaaa"): no press writes inside text it just wrote', () => {
    const out = press('<p>aaaa</p>', q('aa', 'aaa'), 2);
    // Press 1 writes the first place; the second original place now reads "aaaaa" from 0, and the next match (2) starts inside what was written: skipped.
    assert.equal(out.text, '<p>aaaaa</p>');
    assert.equal(out.writes, 1);
  });

  test('a replacement that makes a new match before the step ("b" to "ab", find "ab"): the step still moves forward', () => {
    const out = press('<p>ab ab ab</p>', q('ab', 'aab'), 3);
    assert.equal(out.text, '<p>aab aab aab</p>');
    assert.equal(out.writes, 3);
  });

  test('entities: "&" in the replacement is written as &amp;, and the step still moves past it', () => {
    const out = press('<p>R and D</p><p>R and D</p>', q('and', 'and & more and'), 2);
    assert.equal(out.text, '<p>R and &amp; more and D</p><p>R and &amp; more and D</p>');
    assert.equal(out.writes, 2);
  });
});
