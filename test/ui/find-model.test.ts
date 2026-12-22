// The Find and Replace bar's view-model (Phase 4 WP-C6 UI): the files a search covers, the search over sources, the list and its
// steps, the match in context, totals and sentences, and the two requests Replace one place and Replace all send.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { LAYOUT_FILE, parseLayoutText, type LayoutJson } from '../../src/shared/layout-json.ts';
import type { Screen, Viewport } from '../../src/shared/types.ts';
import {
  contextOf,
  countLine,
  FIND_COPY,
  FIND_FILES_MAX,
  indexAfterReplace,
  itemsOf,
  listRows,
  noteContextOf,
  noticeLines,
  queryProblem,
  refusalOf,
  replaceAllRequest,
  replaceAllView,
  replaceOff,
  replaceOneRequest,
  scopeFiles,
  scopeOptions,
  searchFiles,
  searchNotes,
  stepIndex,
  totalsOf,
  type FileRead,
  type FindFile,
  type FindQuery,
  type FindSearch,
} from '../../src/ui/model/find-model.ts';

const screen = (id: string, title: string, wall?: string): Screen => ({ id, title, file: `screens/${id}.html`, ...(wall === undefined ? {} : { wall }) }) as Screen;
const laptop: Viewport = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 } as Viewport;
const file = (id: string, title = id): FindFile => ({ file: `screens/${id}.html`, screen: id, title });
const q = (find: string, extra: Partial<FindQuery> = {}): FindQuery => ({ find, replace: '', matchCase: false, wholeWord: false, ...extra });
const layoutOf = (value: object): LayoutJson => {
  const parsed = parseLayoutText(JSON.stringify({ schema: 'design-chamber/layout@1', ...value }));
  assert.equal(parsed.state, 'ok');
  return parsed.state === 'ok' ? parsed.layout : (null as never);
};
const read = (id: string, html: string, sha = `sha-${id}`): FileRead => ({ file: file(id), sha, text: html });

const HOME = '<body><h1>Sign in</h1><p>Sign in to see your plan. Not signed out.</p><a href="x">Sign in</a><script>var s = "Sign in";</script></body>';
const PRICING = '<body><h2>Pricing</h2><p>Sign in &amp; save</p></body>';

describe('scope', () => {
  const design = { screens: [screen('home', 'Home', 'a'), screen('pricing', 'Pricing', 'b'), screen('about', 'About', 'a')], viewports: [laptop], walls: [{ id: 'a', name: 'Marketing' }, { id: 'b', name: 'App' }] };
  const base = { page: false, scope: 'wall' as const, design, layout: null, wall: 'a', screen: null, entry: 'index.html', title: 'Page' };

  test('this wall is the open wall only; all walls is every screen', () => {
    assert.deepEqual(scopeFiles(base).map((f) => f.screen), ['home', 'about']);
    assert.deepEqual(scopeFiles({ ...base, scope: 'all' }).map((f) => f.screen), ['home', 'pricing', 'about']);
    assert.deepEqual(scopeFiles({ ...base, wall: 'b' }).map((f) => f.screen), ['pricing']);
  });

  test('this screen is the picked one, else the wall first', () => {
    assert.deepEqual(scopeFiles({ ...base, scope: 'screen', screen: 'about' }).map((f) => f.screen), ['about']);
    assert.deepEqual(scopeFiles({ ...base, scope: 'screen' }).map((f) => f.screen), ['home']);
  });

  test('a page is index.html only, whatever the scope', () => {
    assert.deepEqual(scopeFiles({ ...base, page: true, scope: 'all' }), [{ file: 'index.html', screen: null, title: 'Page' }]);
  });

  test('a canvas without screens has nothing to search', () => {
    assert.deepEqual(scopeFiles({ ...base, design: { ...design, screens: [] }, scope: 'screen' }), []);
  });

  test('titles are cleaned: bidi controls go and the length is capped', () => {
    const files = scopeFiles({ ...base, design: { ...design, screens: [screen('home', `Ho‮me${'x'.repeat(100)}`)] }, scope: 'all' });
    assert.ok(!files[0]?.title.includes('‮'));
    assert.ok((files[0]?.title.length ?? 0) <= 60);
  });

  test('the scope picker: none on a page, All walls only with several walls', () => {
    assert.deepEqual(scopeOptions({ page: true, wallCount: 3 }), []);
    assert.deepEqual(scopeOptions({ page: false, wallCount: 1 }), ['screen', 'wall']);
    assert.deepEqual(scopeOptions({ page: false, wallCount: 2 }), ['screen', 'wall', 'all']);
  });
});

describe('the query', () => {
  test('blank is idle, a long or odd one says why, an empty replacement is fine', () => {
    assert.deepEqual(queryProblem(q('')), { kind: 'idle' });
    assert.deepEqual(queryProblem(q('   ')), { kind: 'idle' });
    assert.equal(queryProblem(q('x'.repeat(5001)))?.kind, 'find');
    assert.equal((queryProblem(q('x'.repeat(5001))) as { sentence: string }).sentence, FIND_COPY.tooLong);
    assert.equal((queryProblem(q('a\u0001b')) as { sentence: string }).sentence, FIND_COPY.characters);
    assert.equal(queryProblem(q('Sign', { replace: '' })), null);
    assert.equal(queryProblem(q('Sign', { replace: 'x‪y' }))?.kind, 'replace');
  });
});

describe('the search', () => {
  test('finds visible text only: not a script, an attribute or half a tag', () => {
    const { files } = searchFiles([read('home', HOME)], q('Sign in'), null);
    assert.equal(files.length, 1);
    assert.equal(files[0]?.result.matches.length, 3);
  });

  test('a match is decoded: & finds &amp;', () => {
    const { files } = searchFiles([read('pricing', PRICING)], q('& save'), null);
    assert.equal(files[0]?.result.matches.length, 1);
  });

  test('a locked part is listed, counted apart and never replaced', () => {
    const layout = layoutOf({ locks: { elements: [{ screen: 'home', anchor: { selector: 'body > h1:nth-of-type(1)', text: 'Sign in', html: '<h1>', rect: { x: 0, y: 0, w: 10, h: 10 }, point: { x: 0.5, y: 0.5 } } }] } });
    const { files } = searchFiles([read('home', HOME)], q('Sign in'), layout);
    const hit = files[0];
    assert.equal(hit?.result.matches.filter((m) => m.locked).length, 1);
    assert.equal(hit?.unlocked, 2);
  });

  test('a file that failed is listed, not skipped, and a file with no match is left out', () => {
    const { files, failed } = searchFiles([{ file: file('gone'), error: 'No such file' }, read('pricing', PRICING)], q('Sign in'), null);
    assert.equal(failed.length, 1);
    assert.equal(failed[0]?.file.screen, 'gone');
    assert.equal(files.length, 1);
    assert.equal(searchFiles([read('pricing', PRICING)], q('zebra'), null).files.length, 0);
  });

  test('match case and whole word are passed on', () => {
    assert.equal(searchFiles([read('home', HOME)], q('sign in', { matchCase: true }), null).files.length, 0);
    assert.equal(searchFiles([read('home', HOME)], q('sig', { wholeWord: true }), null).files.length, 0);
    assert.equal(searchFiles([read('home', HOME)], q('sign', { wholeWord: true }), null).files[0]?.result.matches.length, 3);
  });
});

const search = (reads: FileRead[], query: FindQuery, layout: LayoutJson | null = null, notes: FindSearch['notes'] = [], layoutSha: string | null = null): FindSearch => ({ query, ...searchFiles(reads, query, layout), notes, layoutSha });

describe('notes', () => {
  const layout = layoutOf({
    walls: { added: [{ id: 'b', name: 'App' }] },
    notes: [
      { id: 'n1', kind: 'note', wall: 'main', x: 0, y: 0, w: 200, h: 100, text: 'Sign in copy is ready' },
      { id: 'n2', kind: 'sticky', wall: 'b', x: 0, y: 0, w: 200, h: 100, text: 'Sign in later' },
    ],
  });
  const agentNotes = [{ id: 'a1', kind: 'note', text: 'Sign in sign in' }, { id: 'a2', kind: 'note', wall: 'gone', text: 'Sign in' }];

  test('this wall keeps a note on that wall, one with no wall, and one on a wall the design lacks', () => {
    const hits = searchNotes({ layout, agentNotes, query: q('Sign in'), scope: 'wall', wall: 'main', wallIds: ['main', 'b'] });
    assert.deepEqual(hits.map((h) => h.note.id).sort(), ['a1', 'a2', 'n1']);
    assert.equal(hits.find((h) => h.note.id === 'a1')?.count, 2);
  });

  test('all walls keeps every note; this screen keeps none', () => {
    assert.equal(searchNotes({ layout, agentNotes, query: q('Sign in'), scope: 'all', wall: 'main', wallIds: ['main', 'b'] }).length, 4);
    assert.equal(searchNotes({ layout, agentNotes, query: q('Sign in'), scope: 'screen', wall: 'main', wallIds: ['main', 'b'] }).length, 0);
  });

  test('a note with context reads around its first match', () => {
    const note = { id: 'n', owner: 'user' as const, wall: 'main', text: 'Please Sign in today', max: 2000 };
    assert.deepEqual(noteContextOf(note, q('sign in')), { before: 'Please ', match: 'Sign in', after: ' today' });
  });
});

describe('the list and its steps', () => {
  const s = search([read('home', HOME), read('pricing', PRICING)], q('Sign in'));

  test('a header per screen, then its matches, in order', () => {
    const rows = listRows(s);
    assert.deepEqual(rows.map((r) => r.kind), ['group', 'item', 'item', 'item', 'group', 'item']);
    assert.equal(itemsOf(rows).length, 4);
  });

  test('notes come last, under their own header', () => {
    const withNotes = search([read('home', HOME)], q('Sign in'), undefined, [{ note: { id: 'n1', owner: 'user', wall: 'main', text: 'Sign in', max: 2000 }, count: 1 }]);
    const rows = listRows(withNotes);
    assert.equal(rows[rows.length - 2]?.kind, 'group');
    assert.equal(itemsOf(rows).at(-1)?.kind, 'note');
  });

  test('Next and Previous wrap; nothing to step to is -1', () => {
    assert.equal(stepIndex(-1, 1, 4), 0);
    assert.equal(stepIndex(-1, -1, 4), 3);
    assert.equal(stepIndex(3, 1, 4), 0);
    assert.equal(stepIndex(0, -1, 4), 3);
    assert.equal(stepIndex(1, 1, 4), 2);
    assert.equal(stepIndex(0, 1, 0), -1);
    assert.equal(stepIndex(9, 1, 4), 0);
  });
});

describe('the match in context', () => {
  test('the words around the match, tags end the context and references are decoded', () => {
    const html = '<p>Tom &amp; Jerry say <b>hello</b> world, then Sign in again today<i>x</i></p>';
    const result = searchFiles([read('s', html)], q('Sign in'), null).files[0];
    assert.ok(result);
    const context = contextOf(result.text, result.result.matches[0]!);
    assert.equal(context.match, 'Sign in');
    assert.ok(context.before.endsWith(' world, then '));
    assert.equal(context.after, ' again today');
    assert.ok(!context.before.includes('<'));
  });

  test('long surroundings are capped with an ellipsis and never split a pair', () => {
    const long = `${'😀'.repeat(60)} Sign in ${'😀'.repeat(60)}`;
    const result = searchFiles([read('s', `<p>${long}</p>`)], q('Sign in'), null).files[0]!;
    const context = contextOf(result.text, result.result.matches[0]!);
    assert.ok(context.before.startsWith('…') && context.after.endsWith('…'));
    assert.ok(!/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(`${context.before}${context.after}`));
  });

  test('control and bidi characters are removed from what is shown', () => {
    const result = searchFiles([read('s', '<p>a‮b Sign in c‏d</p>')], q('Sign in'), null).files[0]!;
    const context = contextOf(result.text, result.result.matches[0]!);
    assert.ok(!/[‮‏]/.test(`${context.before}${context.match}${context.after}`));
  });

  test('a hostile page text is shown as text: tags in a reference stay text', () => {
    const result = searchFiles([read('s', '<p>&lt;img src=x onerror=alert(1)&gt; Sign in</p>')], q('Sign in'), null).files[0]!;
    assert.equal(contextOf(result.text, result.result.matches[0]!).before, '…<img src=x onerror=alert(1)> '.slice(-26).replace(/^/, '…'));
  });
});

describe('totals and sentences', () => {
  const layout = layoutOf({ locks: { elements: [{ screen: 'home', anchor: { selector: 'body > h1:nth-of-type(1)', text: 'Sign in', html: '<h1>', rect: { x: 0, y: 0, w: 10, h: 10 }, point: { x: 0.5, y: 0.5 } } }] } });
  const s = search([read('home', HOME), read('pricing', PRICING)], q('Sign in'), layout);

  test('places, replaceable, locked and screens', () => {
    const totals = totalsOf(s);
    assert.equal(totals.places, 4);
    assert.equal(totals.locked, 1);
    assert.equal(totals.replaceable, 3);
    assert.equal(totals.screens, 2);
    assert.equal(countLine(totals), '4 places on 2 screens');
  });

  test('singular words, notes and the locked, unreadable and failed lines', () => {
    const one = search([read('pricing', '<p>Sign in</p>')], q('Sign in'));
    assert.equal(countLine(totalsOf(one)), '1 place on 1 screen');
    const withNote = search([read('pricing', '<p>Sign in</p>')], q('Sign in'), null, [{ note: { id: 'n', owner: 'user', wall: 'main', text: 'Sign in', max: 2000 }, count: 2 }]);
    assert.equal(countLine(totalsOf(withNote)), '1 place on 1 screen, 2 places in notes');
    assert.deepEqual(noticeLines(totalsOf(s), []), ['1 place in locked parts will stay as it is.']);
    const lines = noticeLines({ ...totalsOf(s), locked: 3, unreadable: 2, capped: true }, ['Home', 'Pricing']);
    assert.ok(lines.includes(FIND_COPY.capped));
    assert.ok(lines.includes('3 places in locked parts will stay as they are.'));
    assert.ok(lines.includes('2 places couldn’t be read.'));
    assert.ok(lines.includes(`${FIND_COPY.failedRead} Home, Pricing.`));
  });

  test('Replace all says its count and is off when it cannot do anything', () => {
    assert.equal(replaceAllView(totalsOf(s), null).label, 'Replace all (3)');
    assert.equal(replaceAllView(totalsOf(s), null).off, null);
    assert.equal(replaceAllView(totalsOf(s), 'x').off, 'x');
    const none = totalsOf(search([], q('zzz')));
    assert.equal(replaceAllView(none, null).label, 'Replace all');
    assert.ok(replaceAllView(none, null).off !== null);
    assert.equal(replaceAllView({ ...totalsOf(s), capped: true }, null).off, FIND_COPY.capped);
    assert.match(replaceAllView({ ...totalsOf(s), replaceable: 0 }, null).off ?? '', /locked/);
  });
});

describe('the requests', () => {
  const layout = layoutOf({ locks: { elements: [{ screen: 'home', anchor: { selector: 'body > h1:nth-of-type(1)', text: 'Sign in', html: '<h1>', rect: { x: 0, y: 0, w: 10, h: 10 }, point: { x: 0.5, y: 0.5 } } }] } });
  const query = q('Sign in', { replace: 'Log in' });

  test('Replace all sends only files with an unlocked match, each with its sha, and the count it showed', () => {
    const s = search([read('home', HOME), read('pricing', PRICING), read('about', '<p>Nothing</p>')], query, layout);
    const request = replaceAllRequest(s, query);
    assert.deepEqual(request, { op: 'replace-text', files: [{ file: 'screens/home.html', base: 'sha-home' }, { file: 'screens/pricing.html', base: 'sha-pricing' }], find: 'Sign in', replace: 'Log in', matchCase: false, wholeWord: false, expectCount: 3, notes: [] });
  });

  test('a file whose matches are all locked is not sent', () => {
    const locked = layoutOf({ locks: { elements: [{ screen: 'x', anchor: { selector: 'body > p:nth-of-type(1)', text: 'Sign in', html: '<p>', rect: { x: 0, y: 0, w: 10, h: 10 }, point: { x: 0.5, y: 0.5 } } }] } });
    const s = search([read('x', '<body><p>Sign in</p></body>')], query, locked);
    assert.equal(replaceAllRequest(s, query), null);
  });

  test('notes join with layout.json and its hash; no layout.json yet leaves it out', () => {
    const note = { note: { id: 'n1', owner: 'user' as const, wall: 'main', text: 'Sign in', max: 2000 }, count: 1 };
    const withSha = replaceAllRequest(search([read('pricing', PRICING)], query, null, [note], 'lay-1'), query);
    assert.deepEqual(withSha?.files.map((f) => f.file), ['screens/pricing.html', LAYOUT_FILE]);
    assert.equal(withSha?.files[1]?.base, 'lay-1');
    assert.deepEqual(withSha?.notes, ['n1']);
    assert.equal(withSha?.expectCount, 2);
    const noFile = replaceAllRequest(search([read('pricing', PRICING)], query, null, [note], null), query);
    assert.deepEqual(noFile?.files.map((f) => f.file), ['screens/pricing.html']);
    const onlyNotes = replaceAllRequest(search([], query, null, [note], null), query);
    assert.deepEqual(onlyNotes?.files, []);
    assert.equal(onlyNotes?.expectCount, 1);
  });

  test('Replace all is refused when the list is capped or past the file limit', () => {
    const s = search([read('pricing', PRICING)], query);
    const capped = { ...s, files: s.files.map((hit) => ({ ...hit, result: { ...hit.result, capped: true } })) };
    assert.equal(replaceAllRequest(capped, query), null);
    const many = { ...s, files: Array.from({ length: FIND_FILES_MAX + 1 }, (_, i) => ({ ...s.files[0]!, file: file(`s${i}`) })) };
    assert.equal(replaceAllRequest(many, query), null);
  });

  test('Replace one sends that file, its sha, at its index (locked ones counted) and expectCount 1', () => {
    const s = search([read('home', HOME)], query, layout);
    const items = itemsOf(listRows(s));
    const second = items[1]!;
    const request = replaceOneRequest(s, query, second);
    assert.deepEqual(request, { op: 'replace-text', files: [{ file: 'screens/home.html', base: 'sha-home' }], find: 'Sign in', replace: 'Log in', matchCase: false, wholeWord: false, expectCount: 1, notes: [], at: { file: 'screens/home.html', index: 1 } });
    // The first match (the h1) is locked: it has no request.
    assert.equal(replaceOneRequest(s, query, items[0]!), null);
    const note = { kind: 'note' as const, key: 'n', note: { id: 'n', owner: 'user' as const, wall: null, text: 't', max: 1 }, count: 1 };
    assert.equal(replaceOneRequest(s, query, note), null);
  });

  test('both requests carry the words and options the list was found with; only the replacement is read from the field now', () => {
    const s = search([read('home', HOME)], query, layout);
    const items = itemsOf(listRows(s));
    const moved: FindQuery = { ...query, find: 'other', replace: 'Log on', matchCase: true, wholeWord: true };
    const one = replaceOneRequest(s, moved, items[1]!);
    assert.equal(one?.find, 'Sign in');
    assert.equal(one?.matchCase, false);
    assert.equal(one?.wholeWord, false);
    assert.equal(one?.replace, 'Log on');
    const all = replaceAllRequest(s, moved);
    assert.deepEqual([all?.find, all?.matchCase, all?.wholeWord, all?.replace], ['Sign in', false, false, 'Log on']);
  });

  test('after Replace one the step moves past the written text, so "bag" to "bags" adds one s per place', () => {
    const query2: FindQuery = { find: 'bag', replace: 'bags', matchCase: false, wholeWord: false };
    let text = '<p>one bag</p><p>two bag</p><p>bagel</p>';
    const order = ['screens/home.html'];
    const run = (): { items: ReturnType<typeof itemsOf>; s: FindSearch } => {
      const s = search([{ file: { file: 'screens/home.html', screen: 'home', title: 'Home' }, sha: 'x', text }], query2);
      return { s, items: itemsOf(listRows(s)) };
    };
    let { items } = run();
    assert.equal(items.length, 3);
    let at = 0;
    for (let step = 0; step < 3; step += 1) {
      const item = items[at]!;
      assert.equal(item.kind, 'match');
      if (item.kind !== 'match') return;
      // what the service writes: the matched run replaced by the escaped replacement
      text = text.slice(0, item.match.from) + query2.replace + text.slice(item.match.to);
      const next = run();
      items = next.items;
      at = indexAfterReplace(items, { file: 'screens/home.html', from: item.match.from, replace: query2.replace }, order);
      if (step < 2) assert.ok(at >= 0 && items[at]?.kind === 'match' && (items[at] as { match: { from: number } }).match.from >= item.match.from + query2.replace.length, `step ${step}`);
    }
    assert.equal(text, '<p>one bags</p><p>two bags</p><p>bagsel</p>');
  });

  test('indexAfterReplace: none left in that file goes to a later file; none at all is -1', () => {
    const a: FindFile = { file: 'a.html', screen: 'a', title: 'A' };
    const b: FindFile = { file: 'b.html', screen: 'b', title: 'B' };
    const q2: FindQuery = { find: 'x', replace: 'y', matchCase: false, wholeWord: false };
    const s = search([{ file: a, sha: '1', text: '<p>x</p>' }, { file: b, sha: '2', text: '<p>x</p>' }], q2);
    const items = itemsOf(listRows(s));
    assert.equal(indexAfterReplace(items, { file: 'a.html', from: 3, replace: 'y' }, ['a.html', 'b.html']), 1);
    assert.equal(indexAfterReplace(items, { file: 'b.html', from: 3, replace: 'y' }, ['a.html', 'b.html']), -1);
    assert.equal(indexAfterReplace([], { file: 'a.html', from: 3, replace: 'y' }, ['a.html']), -1);
  });

  test('Replace is off for an old version, a phone, and a refused query, in that order', () => {
    assert.equal(replaceOff({ viewing: true, phone: true, problem: { kind: 'find', sentence: 's' } }), FIND_COPY.viewing);
    assert.equal(replaceOff({ viewing: false, phone: true, problem: null }), FIND_COPY.phone);
    assert.equal(replaceOff({ viewing: false, phone: false, problem: { kind: 'replace', sentence: 'bad' } }), 'bad');
    assert.equal(replaceOff({ viewing: false, phone: false, problem: { kind: 'idle' } }), null);
    assert.equal(replaceOff({ viewing: false, phone: false, problem: null }), null);
  });
});

describe('refusals', () => {
  test('the service sentence is shown as it is; a 409 offers Search again', () => {
    const stale = refusalOf({ code: 'stale', message: 'A file changed since you searched. Search again; nothing was replaced.', status: 409 });
    assert.deepEqual(stale, { text: 'A file changed since you searched. Search again; nothing was replaced.', stale: true });
    const budget = refusalOf({ code: 'too-large', message: 'That’s too much text to undo in one step. Replace in fewer screens at a time, or replace one place at a time.', status: 413 });
    assert.equal(budget.stale, false);
    assert.match(budget.text, /fewer screens/);
    const gone = refusalOf({ code: 'invalid', message: 'That place isn’t there any more. Search again; nothing was replaced.', status: 422 });
    assert.equal(gone.stale, true);
    assert.equal(refusalOf({ code: 'invalid', message: 'This part is locked. Unlock it to change it.', status: 422 }).stale, false);
  });

  test('no answer from the service says so', () => {
    assert.equal(refusalOf({ code: 'REQUEST_FAILED', message: 'x', status: null }).text, FIND_COPY.serviceDown);
  });
});
