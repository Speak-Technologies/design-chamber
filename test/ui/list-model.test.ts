import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { DesignSummary, SystemSummary } from '../../src/shared/types.ts';
import { fileSize, relativeTime, plural, folderName, middlePath, zoomPercent } from '../../src/ui/model/format.ts';
import {
  ALL_SCOPE,
  ALL_SYSTEMS,
  listedTypes,
  typeLabel,
  type LibraryFilters,
  systemsEntryLabel,
  cardProjectLine,
  emptyStateOf,
  filterDesigns,
  folderEmptyBody,
  folderNameProblem,
  foldersOfDesign,
  kindLabel,
  kindSummary,
  libraryDesigns,
  libraryItems,
  matchesSystem,
  noMatchesSentenceFor,
  projectGroups,
  projectOf,
  projectsOf,
  resolveScope,
  resolveSystemFilter,
  rowAriaLabel,
  sameScope,
  scopeCounts,
  heldItems,
  scopeDesigns,
  scopeFromId,
  scopeLabel,
  scopeOptions,
  scopeStorageKey,
  scopeSystems,
  scopeToId,
  sortDesigns,
  sortFromStored,
  sortItems,
  sortStorageKey,
  systemFilterFromId,
  systemFilterToId,
  systemOptions,
  systemProjectOf,
  tabCounts,
  viewFromStored,
  viewStorageKey,
  type FolderLite,
  type ListScope,
  type SystemFilter,
} from '../../src/ui/model/list-model.ts';
import { briefHelper, briefPlaceholder, kindHint, newDialogTitle, blankBoardTitle, newEntries, newKinds, newMenuEntries, sendsDesignFields, startLabel, validateBriefFor } from '../../src/ui/model/new-model.ts';
import { ARTIFACT_TYPES } from '../../src/shared/artifact-types.ts';
import { OPENED_MAX } from '../../src/shared/limits.ts';
import type { KnownArtifactSummary, UnknownArtifactSummary } from '../../src/shared/api.ts';
import {
  countLineOf,
  itemFolderPath,
  openedFromStored,
  openedToStored,
  railFilterState,
  recordOpened,
  timeLineOf,
  typeFromStored,
  typeOptions,
  typeStorageKey,
  unknownAriaLabel,
  unknownSentence,
  unknownTypeName,
} from '../../src/ui/model/list-model.ts';

const design = (over: Partial<DesignSummary> & Pick<DesignSummary, 'slug'>): DesignSummary => ({
  kind: 'canvas',
  title: over.slug,
  created: '2026-10-01T10:00:00.000Z',
  updated: '2026-10-01T10:00:00.000Z',
  pending: false,
  screenCount: 3,
  viewports: [],
  sessionId: null,
  projectDirectory: null,
  openComments: 0,
  thumb: { state: 'ready', key: null },
  warnings: [],
  ...over,
});

const set = [
  design({ slug: 'coffee', title: 'Coffee subscription', updated: '2026-10-26T10:00:00.000Z', created: '2026-10-20T10:00:00.000Z' }),
  design({ slug: 'invoice', title: 'Invoice template', kind: 'page', screenCount: 0, updated: '2026-10-25T10:00:00.000Z', created: '2026-10-25T09:00:00.000Z' }),
  design({ slug: 'onboarding', title: 'Onboarding', pending: true, updated: '2026-10-27T10:00:00.000Z', created: '2026-10-10T10:00:00.000Z' }),
];

test('filterDesigns narrows by tab and by a case-insensitive title or slug match', () => {
  assert.deepEqual(filterDesigns(set, '', 'page').map((d) => d.slug), ['invoice']);
  assert.deepEqual(filterDesigns(set, 'COFFEE', 'all').map((d) => d.slug), ['coffee']);
  assert.deepEqual(filterDesigns(set, 'on', 'canvas').map((d) => d.slug), ['coffee', 'onboarding']);
  assert.deepEqual(filterDesigns(set, '  ', 'all'), set);
});

test('tabCounts follow the search so a tab never counts rows the search hides', () => {
  assert.deepEqual(tabCounts(set, ''), { all: 3, canvas: 2, page: 1 });
  assert.deepEqual(tabCounts(set, 'invoice'), { all: 1, canvas: 0, page: 1 });
});

test('sortDesigns orders by updated/created newest first and by title A–Z, without mutating the input', () => {
  const before = set.map((d) => d.slug);
  assert.deepEqual(sortDesigns(set, 'updated').map((d) => d.slug), ['onboarding', 'coffee', 'invoice']);
  assert.deepEqual(sortDesigns(set, 'created').map((d) => d.slug), ['invoice', 'coffee', 'onboarding']);
  assert.deepEqual(sortDesigns(set, 'title').map((d) => d.slug), ['coffee', 'invoice', 'onboarding']);
  assert.deepEqual(set.map((d) => d.slug), before);
});

test('kindSummary and rowAriaLabel use the glossary words and singular/plural correctly', () => {
  assert.equal(kindSummary(design({ slug: 'a', screenCount: 1 })), 'Canvas · 1 screen');
  assert.equal(kindSummary(design({ slug: 'a', screenCount: 3 })), 'Canvas · 3 screens');
  assert.equal(kindSummary(design({ slug: 'a', kind: 'page' })), 'Page');
  assert.equal(rowAriaLabel(design({ slug: 'a', title: 'A', pending: true, openComments: 2 })), 'A, canvas, 3 screens, waiting for the agent, 2 open comments');
  assert.equal(rowAriaLabel(design({ slug: 'a', title: 'A', system: { id: 'speak', name: 'Speak UI', revision: 1, state: 'ok', updateAvailable: false } })), 'A, canvas, 3 screens, uses Speak UI', 'the system a design uses is part of its name');
  assert.equal(rowAriaLabel(design({ slug: 'a', title: 'A', system: { id: 'gone', name: 'Acme', revision: 1, state: 'deleted', updateAvailable: false } })), 'A, canvas, 3 screens, uses Acme, deleted');
  // The type name and the sort's time, as V1 words it: "Checkout, canvas, updated 2 hr. ago".
  assert.equal(rowAriaLabel(design({ slug: 'c', title: 'Checkout', kind: 'page' }), 'updated 2 hr. ago'), 'Checkout, page, updated 2 hr. ago');
});

test('the user sees "Page", never "artifact", in the Type filter, labels and the New dialog', () => {
  assert.deepEqual(['all' as const, ...listedTypes('page').map((t) => t.id)].map((id) => typeLabel(id)), ['All types', 'Canvases', 'Pages', 'Design systems', 'Data pages', 'Whiteboards'], 'the page lists every shipped type');
  assert.deepEqual(listedTypes('rail').map((t) => t.name.many), ['Canvases', 'Pages', 'Data pages', 'Whiteboards'], 'the rail lists no systems: they are reached from the entry under its list');
  assert.equal(kindLabel('page'), 'Page');
  assert.equal(kindLabel('canvas'), 'Canvas');
  assert.equal(startLabel('page'), 'Start page');
  assert.equal(startLabel('canvas'), 'Start canvas');
  for (const text of [...listedTypes('page').map((t) => t.name.many), kindLabel('page'), startLabel('page'), kindHint('page'), kindHint('canvas')]) {
    assert.doesNotMatch(text, /artifact/i, text);
    assert.doesNotMatch(text, /\u2014/, text);
  }
});

test('relativeTime is plain, locale-aware and tolerant of bad input', () => {
  const now = Date.parse('2026-10-26T12:00:00.000Z');
  assert.equal(relativeTime('2026-10-26T11:59:40.000Z', now, 'en'), 'just now');
  assert.match(relativeTime('2026-10-26T11:56:00.000Z', now, 'en'), /4 min/);
  assert.match(relativeTime('2026-10-26T09:00:00.000Z', now, 'en'), /3 hr/);
  assert.equal(relativeTime('2026-10-25T12:00:00.000Z', now, 'en'), 'yesterday');
  assert.equal(relativeTime('not a date', now, 'en'), '');
});

test('small format helpers', () => {
  assert.equal(plural(1, 'comment'), '1 comment');
  assert.equal(plural(0, 'comment'), '0 comments');
  assert.equal(folderName('C:\\Users\\you\\Documents\\Designs\\'), 'Designs');
  assert.equal(zoomPercent(0.254), '25%');
  assert.equal(fileSize(820, 'en'), '820 bytes');
  assert.equal(fileSize(14_200, 'en'), '14 kB');
  assert.equal(fileSize(1_420_000, 'en'), '1.4 MB');
  assert.equal(fileSize(Number.NaN, 'en'), '0 bytes');
});

test('middlePath shortens a long folder path in the middle and keeps the last folder whole', () => {
  const long = 'C:\\Users\\you\\AppData\\Local\\Temp\\dc-smoke-designs';
  assert.equal(middlePath('C:\\Users\\you\\Documents\\Designs'), 'C:\\Users\\you\\Documents\\Designs', 'short paths stay');
  assert.equal(middlePath(long, 30), 'C:\\…\\Temp\\dc-smoke-designs');
  assert.equal(middlePath('/home/someone/projects/client-work/designs/archive', 26), '/…/designs/archive');
  assert.equal(middlePath('C:\\Users\\you\\Documents\\Designs\\', 20), 'C:\\…\\Designs');
  // The last folder alone is longer than the budget: only then is it cut, at its end.
  const short = middlePath(`C:\\Users\\you\\${'a-very-long-folder-name-'.repeat(3)}end`, 24);
  assert.ok(short.length <= 24, short);
  assert.ok(short.endsWith('…'), short);
});

// ---- Projects and folders (G1) ----

const ROOT = 'C:\\Users\\you\\Documents\\Designs';
const SHOP = 'C:\\Users\\you\\work\\shop';
const grouped = [
  design({ slug: 'cart', title: 'Cart', projectDirectory: SHOP, updated: '2026-10-27T10:00:00.000Z' }),
  design({ slug: 'hero', title: 'Hero', kind: 'page', projectDirectory: 'c:/users/you/work/shop/', updated: '2026-10-26T10:00:00.000Z' }),
  design({ slug: 'docs', title: 'Docs site', projectDirectory: 'C:\\Users\\you\\personal\\docs', updated: '2026-10-25T10:00:00.000Z' }),
  design({ slug: 'loose-idea', title: 'Loose idea', projectDirectory: null }),
  design({ slug: 'from-designs-chat', title: 'From a chat in Designs', projectDirectory: `${ROOT}\\scratch` }),
];
const folders: FolderLite[] = [
  { id: 'f_aaaaaaaaaa', name: 'Q4 launch', slugs: ['cart', 'docs', 'gone-slug'] },
  { id: 'f_bbbbbbbbbb', name: 'Explorations', slugs: ['cart'] },
  { id: 'f_cccccccccc', name: 'Empty one', slugs: [] },
];

test('projectOf: no project, the designs folder itself and anything inside it all read as No project', () => {
  assert.equal(projectOf(design({ slug: 'a', projectDirectory: null }), ROOT), null);
  assert.equal(projectOf(design({ slug: 'a', projectDirectory: ROOT }), ROOT), null);
  assert.equal(projectOf(design({ slug: 'a', projectDirectory: ROOT.toLowerCase().replace(/\\/g, '/') + '/' }), ROOT), null, 'case, slash and trailing slash');
  assert.equal(projectOf(design({ slug: 'a', projectDirectory: `${ROOT}\\sub\\deeper` }), ROOT), null);
  assert.equal(projectOf(design({ slug: 'a', projectDirectory: `${ROOT}-old` }), ROOT), `${ROOT}-old`, 'a sibling that only shares the prefix is a project');
  assert.equal(projectOf(design({ slug: 'a', projectDirectory: SHOP }), ROOT), SHOP);
  assert.equal(projectOf(design({ slug: 'a', projectDirectory: '/home/me/app' }), '/home/me/Designs'), '/home/me/app');
  assert.equal(projectOf(design({ slug: 'a', projectDirectory: '/home/me/Designs/x' }), '/home/me/Designs'), null);
  assert.equal(projectOf(design({ slug: 'a', projectDirectory: '/home/me/designs/x' }), '/home/me/Designs'), '/home/me/designs/x', 'POSIX paths are case-sensitive');
  assert.equal(projectOf(design({ slug: 'a', projectDirectory: SHOP }), ''), SHOP, 'an unknown designs folder hides nothing');
});

test('projectGroups groups by sameDirectory, names them from the host list, and counts', () => {
  const groups = projectGroups(grouped, [{ directory: SHOP, name: 'Shop app' }], ROOT, undefined);
  assert.deepEqual(groups.map((g) => [g.label, g.count]), [['docs', 1], ['Shop app', 2]]);
  assert.equal(groups.find((g) => g.label === 'Shop app')?.title, SHOP, 'the full path is the tooltip');
  assert.equal(groups.every((g) => !g.missing), true);
});

test('two projects with the same name show their parent folder too', () => {
  const two = [
    design({ slug: 'a', projectDirectory: 'C:\\work\\app' }),
    design({ slug: 'b', projectDirectory: 'C:\\personal\\app' }),
    design({ slug: 'c', projectDirectory: 'C:\\personal\\other' }),
  ];
  assert.deepEqual(projectGroups(two, [], ROOT, undefined).map((g) => g.label), ['app · personal', 'app · work', 'other']);
});

test('a project folder that no longer exists still groups its designs and says so in the tooltip', () => {
  const groups = projectGroups(grouped, [], ROOT, [{ directory: SHOP, exists: false }, { directory: 'C:\\Users\\you\\personal\\docs', exists: true }]);
  const shop = groups.find((g) => g.count === 2);
  assert.equal(shop?.missing, true);
  assert.equal(groups.find((g) => g.count === 1)?.missing, false);
  assert.match(cardProjectLine(grouped[0] as DesignSummary, ALL_SCOPE, groups, ROOT)?.title ?? '', /Folder not found/);
});

test('scopeDesigns: all, one project, No project, and a folder (multi-membership)', () => {
  const slugs = (scope: ListScope): string[] => scopeDesigns(grouped, scope, folders, ROOT).map((d) => d.slug);
  assert.deepEqual(slugs(ALL_SCOPE), ['cart', 'hero', 'docs', 'loose-idea', 'from-designs-chat']);
  assert.deepEqual(slugs({ kind: 'project', directory: 'C:/Users/you/work/shop' }), ['cart', 'hero'], 'matched by sameDirectory, not by spelling');
  assert.deepEqual(slugs({ kind: 'no-project' }), ['loose-idea', 'from-designs-chat']);
  assert.deepEqual(slugs({ kind: 'folder', id: 'f_aaaaaaaaaa' }), ['cart', 'docs'], 'a name the list does not have never shows');
  assert.deepEqual(slugs({ kind: 'folder', id: 'f_bbbbbbbbbb' }), ['cart'], 'cart sits in two folders');
  assert.deepEqual(slugs({ kind: 'folder', id: 'f_cccccccccc' }), []);
  assert.deepEqual(slugs({ kind: 'folder', id: 'f_zzzzzzzzzz' }), [], 'an unknown folder is empty, not everything');
});

test('search, tab and sort work inside a scope, and tab counts follow it', () => {
  const inShop = scopeDesigns(grouped, { kind: 'project', directory: SHOP }, folders, ROOT);
  assert.deepEqual(tabCounts(inShop, ''), { all: 2, canvas: 1, page: 1 });
  assert.deepEqual(tabCounts(inShop, 'hero'), { all: 1, canvas: 0, page: 1 });
  assert.deepEqual(sortDesigns(filterDesigns(inShop, '', 'all'), 'title').map((d) => d.slug), ['cart', 'hero']);
  assert.deepEqual(sortDesigns(filterDesigns(inShop, '', 'page'), 'updated').map((d) => d.slug), ['hero']);
  const hidden = emptyStateOf({ all: grouped, scoped: inShop, shown: filterDesigns(inShop, 'zzz', 'all'), scope: { kind: 'project', directory: SHOP }, scopeLabel: 'shop', folderName: null, filters: { query: 'zzz', tab: 'all', system: ALL_SYSTEMS }, systems: [], draggable: false });
  assert.equal(hidden?.kind, 'no-matches');
});

test('scopeCounts counts only designs that are in the list, per folder, and No project', () => {
  assert.deepEqual(scopeCounts(grouped, folders, ROOT), { all: 5, noProject: 2, folders: { f_aaaaaaaaaa: 2, f_bbbbbbbbbb: 1, f_cccccccccc: 0 } });
  assert.deepEqual(scopeCounts([], [], ROOT), { all: 0, noProject: 0, folders: {} });
  // Items of other types count too: "All designs" agrees with the cards under it.
  const data = { slug: 'sales', type: 'data', projectDirectory: null } as unknown as KnownArtifactSummary;
  assert.deepEqual(scopeCounts(heldItems(grouped, [data]), folders, ROOT), { all: 6, noProject: 3, folders: { f_aaaaaaaaaa: 2, f_bbbbbbbbbb: 1, f_cccccccccc: 0 } });
});

test('a design in several folders is found by each, and foldersOfDesign lists them', () => {
  assert.deepEqual(foldersOfDesign('cart', folders).map((f) => f.name), ['Q4 launch', 'Explorations']);
  assert.deepEqual(foldersOfDesign('hero', folders), []);
});

test('noMatchesSentenceFor names the scope, the search and the system (the approved canvas sentence)', () => {
  const systems = [{ id: 'speak', name: 'Speak UI' }];
  assert.equal(noMatchesSentenceFor({ scopeLabel: 'Q4 launch', query: 'hero', system: { kind: 'system', id: 'speak' }, systems }), 'No designs in Q4 launch match “hero” with the Speak UI system.');
  assert.equal(noMatchesSentenceFor({ scopeLabel: 'shop', query: '  hero ', system: ALL_SYSTEMS, systems }), 'No designs in shop match “hero”.');
  assert.equal(noMatchesSentenceFor({ scopeLabel: null, query: 'hero', system: ALL_SYSTEMS, systems }), 'No designs match “hero”.');
  assert.equal(noMatchesSentenceFor({ scopeLabel: 'shop', query: '', system: { kind: 'none' }, systems }), 'No designs in shop with no system.');
  assert.equal(noMatchesSentenceFor({ scopeLabel: null, query: '', system: { kind: 'system', id: 'gone' }, systems }), 'Nothing here yet', 'a gone system drops its clause; the plain fallback reads');
  assert.equal(noMatchesSentenceFor({ scopeLabel: 'shop', query: '', system: ALL_SYSTEMS, systems }), 'Nothing in shop yet');
  assert.equal(noMatchesSentenceFor({ scopeLabel: 'shop', query: '', system: ALL_SYSTEMS, systems, tab: 'canvas' }), 'No canvases in shop yet', 'a type names itself');
});

test('the empty folder says what to do, with or without drag', () => {
  assert.match(folderEmptyBody(true), /Drag designs here/);
  assert.doesNotMatch(folderEmptyBody(false), /Drag/);
  for (const text of [folderEmptyBody(true), folderEmptyBody(false)]) assert.doesNotMatch(text, /\u2014/);
});

test('cardProjectLine shows the project under the title unless the list is that project', () => {
  const groups = projectGroups(grouped, [], ROOT, undefined);
  const cart = grouped[0] as DesignSummary;
  assert.equal(cardProjectLine(cart, ALL_SCOPE, groups, ROOT)?.label, 'shop');
  assert.equal(cardProjectLine(cart, { kind: 'folder', id: 'f_aaaaaaaaaa' }, groups, ROOT)?.label, 'shop');
  assert.equal(cardProjectLine(cart, { kind: 'project', directory: 'c:/users/you/work/shop' }, groups, ROOT), null);
  assert.equal(cardProjectLine(grouped[3] as DesignSummary, ALL_SCOPE, groups, ROOT), null, 'no project, no line');
});

// ---- Manual project members (Phase 2.6 QA-L1): the library reads the registry's projects with the derived ones ----

const MYCHAMBA = 'C:\\Users\\you\\work\\mychamba';
/** loose-idea has no project of its own and the user filed it under mychamba; cart is made for shop and also filed under mychamba. */
const manual = [{ directory: MYCHAMBA, slugs: ['loose-idea', 'cart', 'gone-slug'] }];

test('projectsOf: the derived project first, then the manual ones, each once; none means No project', () => {
  const cart = grouped[0] as DesignSummary;
  const idea = grouped[3] as DesignSummary;
  assert.deepEqual(projectsOf(cart, ROOT, manual), [SHOP, MYCHAMBA]);
  assert.deepEqual(projectsOf(idea, ROOT, manual), [MYCHAMBA]);
  assert.deepEqual(projectsOf(idea, ROOT), [], 'no registry, no project');
  assert.deepEqual(projectsOf(cart, ROOT, [{ directory: 'c:/users/you/work/shop/', slugs: ['cart'] }]), [SHOP], 'a manual entry for the derived project adds nothing');
  assert.deepEqual(projectsOf(idea, ROOT, [{ directory: `${ROOT}\\scratch`, slugs: ['loose-idea'] }]), [], 'a manual project inside the designs folder is still No project');
});

test('a project with only manual members gets a group, and manual members join the derived count', () => {
  const groups = projectGroups(grouped, [], ROOT, undefined, manual);
  assert.deepEqual(groups.map((g) => [g.label, g.count]), [['docs', 1], ['mychamba', 2], ['shop', 2]], 'gone-slug is not in the list, so it never counts');
  assert.deepEqual(projectGroups(grouped, [], ROOT, undefined).map((g) => g.label), ['docs', 'shop'], 'without the registry the project is not there');
  const onlyManual = projectGroups([grouped[3] as DesignSummary], [{ directory: MYCHAMBA, name: 'My Chamba' }], ROOT, undefined, manual);
  assert.deepEqual(onlyManual.map((g) => [g.label, g.count, g.directory]), [['My Chamba', 1, MYCHAMBA]]);
});

test('a design filed under project B lists in B’s scope and counts, and leaves No project', () => {
  const slugs = (scope: ListScope): string[] => scopeDesigns(grouped, scope, folders, ROOT, manual).map((d) => d.slug);
  assert.deepEqual(slugs({ kind: 'project', directory: MYCHAMBA }), ['cart', 'loose-idea']);
  assert.deepEqual(slugs({ kind: 'project', directory: 'c:/users/you/work/MyChamba/' }), ['cart', 'loose-idea'], 'matched by sameDirectory, not by spelling')
  assert.deepEqual(slugs({ kind: 'project', directory: SHOP }), ['cart', 'hero'], 'still in the project it was made for');
  assert.deepEqual(slugs({ kind: 'no-project' }), ['from-designs-chat'], 'the filed design is no longer No project (§19.1)');
  assert.deepEqual(scopeCounts(grouped, folders, ROOT, manual), { all: 5, noProject: 1, folders: { f_aaaaaaaaaa: 2, f_bbbbbbbbbb: 1, f_cccccccccc: 0 } });
  const groups = projectGroups(grouped, [], ROOT, undefined, manual);
  const options = scopeOptions(groups, scopeCounts(grouped, folders, ROOT, manual), folders);
  assert.deepEqual(options.find((o) => o.label === 'mychamba'), { id: `project:${MYCHAMBA}`, label: 'mychamba', hint: '2' });
  assert.equal(options.find((o) => o.id === 'no-project')?.hint, '1');
});

test('libraryItems and libraryDesigns take the manual members into the project scope and the search inside it', () => {
  const input = { designs: grouped, systems: [], scope: { kind: 'project', directory: MYCHAMBA } as ListScope, folders, designsRoot: ROOT, filters: { query: '', tab: 'all' as const, system: ALL_SYSTEMS }, sort: 'title' as const, manual };
  assert.deepEqual(libraryItems(input).shownDesigns.map((d) => d.slug), ['Cart', 'Loose idea'].map((t) => (grouped.find((d) => d.title === t) as DesignSummary).slug));
  assert.equal(libraryItems(input).counts.all, 2);
  assert.deepEqual(libraryItems({ ...input, filters: { ...input.filters, query: 'idea' } }).shownDesigns.map((d) => d.slug), ['loose-idea']);
  assert.equal(libraryItems({ ...input, manual: [] }).counts.all, 0, 'without the registry the project is empty');
  assert.deepEqual(libraryDesigns(grouped, { kind: 'project', directory: MYCHAMBA }, folders, ROOT, input.filters, 'title', manual).shown.map((d) => d.slug), ['cart', 'loose-idea']);
});

test('cardProjectLine: the made-for project wins, a design filed by hand reads "Filed here by you", more projects count', () => {
  const groups = projectGroups(grouped, [], ROOT, undefined, manual);
  const cart = grouped[0] as DesignSummary;
  const idea = grouped[3] as DesignSummary;
  const madeFor = cardProjectLine(cart, ALL_SCOPE, groups, ROOT, manual);
  assert.equal(madeFor?.label, 'shop');
  assert.equal(madeFor?.manual, false);
  assert.doesNotMatch(madeFor?.title ?? '', /Filed here/);
  const filed = cardProjectLine(idea, ALL_SCOPE, groups, ROOT, manual);
  assert.equal(filed?.label, 'mychamba');
  assert.equal(filed?.manual, true);
  assert.equal(filed?.title, `${MYCHAMBA}\nFiled here by you`);
  assert.equal(cardProjectLine(idea, { kind: 'project', directory: MYCHAMBA }, groups, ROOT, manual), null, 'the list is already that project');
  assert.equal(cardProjectLine(cart, { kind: 'project', directory: SHOP }, groups, ROOT, manual)?.label, 'mychamba', 'inside its made-for project the line names the other one');
  const two = [...manual, { directory: 'C:\\Users\\you\\work\\blog', slugs: ['loose-idea'] }];
  const twoGroups = projectGroups(grouped, [], ROOT, undefined, two);
  assert.equal(cardProjectLine(idea, ALL_SCOPE, twoGroups, ROOT, two)?.label, 'mychamba and 1 more');
  assert.equal(cardProjectLine(idea, ALL_SCOPE, groups, ROOT), null, 'no registry, no project, no line');
});

test('resolveScope falls back to All designs when the project or folder is gone', () => {
  const groups = projectGroups(grouped, [], ROOT, undefined);
  assert.deepEqual(resolveScope({ kind: 'project', directory: SHOP }, groups, folders), { kind: 'project', directory: SHOP });
  assert.deepEqual(resolveScope({ kind: 'project', directory: 'C:\\gone' }, groups, folders), ALL_SCOPE);
  assert.deepEqual(resolveScope({ kind: 'folder', id: 'f_zzzzzzzzzz' }, groups, folders), ALL_SCOPE);
  assert.deepEqual(resolveScope({ kind: 'folder', id: 'f_aaaaaaaaaa' }, groups, []), ALL_SCOPE, 'folders that did not load never keep a folder view');
  assert.deepEqual(resolveScope({ kind: 'no-project' }, groups, folders), { kind: 'no-project' });
});

test('the remembered scope round-trips and unknown or hostile values read as All designs', () => {
  const samples: ListScope[] = [ALL_SCOPE, { kind: 'no-project' }, { kind: 'project', directory: SHOP }, { kind: 'folder', id: 'f_aaaaaaaaaa' }];
  for (const scope of samples) assert.ok(sameScope(scopeFromId(scopeToId(scope)), scope), scopeToId(scope));
  for (const bad of [undefined, null, 5, {}, '', 'folder:', 'folder:nope', 'folder:f_AAAAAAAAAA', 'project:', 'something', 'x'.repeat(2000)]) {
    assert.deepEqual(scopeFromId(bad), ALL_SCOPE, String(bad).slice(0, 20));
  }
  assert.equal(scopeStorageKey('panel'), 'list-scope:panel');
  assert.equal(scopeStorageKey('page'), 'list-scope:page');
});

test('scopeOptions lists All designs, projects, No project (only when there are some) and folders, with counts', () => {
  const groups = projectGroups(grouped, [], ROOT, undefined);
  const options = scopeOptions(groups, scopeCounts(grouped, folders, ROOT), folders);
  assert.deepEqual(options.map((o) => [o.label, o.hint]), [['All designs', '5'], ['docs', '1'], ['shop', '2'], ['No project', '2'], ['Folder · Q4 launch', '2'], ['Folder · Explorations', '1'], ['Folder · Empty one', '0']]);
  const none = scopeOptions([], scopeCounts([design({ slug: 'x', projectDirectory: SHOP })], [], ROOT), []);
  assert.deepEqual(none.map((o) => o.id), ['all'], 'no groups passed, no rows, and No project is hidden when there are none');
  for (const option of options) assert.deepEqual(scopeToId(scopeFromId(option.id)), option.id);
});

test('scopeLabel names the scope for a sentence', () => {
  const groups = projectGroups(grouped, [], ROOT, undefined);
  assert.equal(scopeLabel(ALL_SCOPE, groups, folders), null);
  assert.equal(scopeLabel({ kind: 'no-project' }, groups, folders), 'No project');
  assert.equal(scopeLabel({ kind: 'project', directory: SHOP }, groups, folders), 'shop');
  assert.equal(scopeLabel({ kind: 'folder', id: 'f_aaaaaaaaaa' }, groups, folders), 'Q4 launch');
  assert.equal(scopeLabel({ kind: 'folder', id: 'f_zzzzzzzzzz' }, groups, folders), null);
});

test('folderNameProblem: the same rules and sentences as the service, before the request', () => {
  assert.equal(folderNameProblem('Launch', folders), null);
  assert.equal(folderNameProblem('   ', folders), 'Give the folder a name.');
  assert.equal(folderNameProblem('a\tb', folders), "A folder name can’t contain line breaks or tabs.");
  assert.equal(folderNameProblem('a\nb', folders), "A folder name can’t contain line breaks or tabs.");
  assert.equal(folderNameProblem('x'.repeat(40), folders), null);
  assert.equal(folderNameProblem('x'.repeat(41), folders), 'Keep the folder name to 40 characters or fewer.');
  assert.equal(folderNameProblem('q4 LAUNCH', folders), 'You already have a folder called Q4 launch.');
  assert.equal(folderNameProblem('q4 LAUNCH', folders, 'f_aaaaaaaaaa'), null, 'renaming a folder to its own name in another case is fine');
  assert.equal(folderNameProblem('Explorations', folders, 'f_aaaaaaaaaa'), 'You already have a folder called Explorations.');
  const full = Array.from({ length: 50 }, (_, n) => ({ id: `f_${String(n).padStart(10, '0')}`, name: `F${n}` }));
  assert.equal(folderNameProblem('One more', full), 'You can have up to 50 folders.');
  assert.equal(folderNameProblem('F3 renamed', full, 'f_0000000003'), null, 'a rename is not a new folder');
});

// ---- Library views, sort and the System filter (Phase 2.6 L1a) ----

const TIDEPOOL = 'C:\\Users\\you\\work\\tidepool-web';
const system = (over: Partial<SystemSummary> & Pick<SystemSummary, 'id' | 'name'>): SystemSummary => ({
  status: 'ready',
  changesToReview: false,
  sources: { code: null, brand: 0, description: false },
  created: '2026-01-01T00:00:00Z',
  swatches: [],
  usedBy: 0,
  isDefault: false,
  pinnedFor: [],
  updated: '2026-10-01T10:00:00.000Z',
  revision: 1,
  empty: false,
  unreadable: null,
  home: 'internal',
  building: false,
  sharedRepoWith: null,
  livingPage: null,
  proposalWaiting: false,
  depth: null,
  ...over,
});
const link = (id: string, state: 'ok' | 'draft' | 'deleted' = 'ok'): NonNullable<DesignSummary['system']> => ({ id, name: id, revision: 1, state, updateAvailable: false });

test('the remembered view and sort fall back to Tiles and Updated on anything unknown', () => {
  assert.equal(viewStorageKey, 'library-view:page');
  assert.equal(sortStorageKey('panel'), 'list-sort:panel');
  assert.equal(sortStorageKey('page'), 'list-sort:page');
  assert.equal(viewFromStored('list'), 'list');
  assert.equal(viewFromStored('tiles'), 'tiles');
  for (const bad of [undefined, null, 5, {}, '', 'grid', 'LIST', 'list ']) assert.equal(viewFromStored(bad), 'tiles', String(bad));
  assert.equal(sortFromStored('updated'), 'updated');
  assert.equal(sortFromStored('created'), 'created');
  assert.equal(sortFromStored('title'), 'title');
  for (const bad of [undefined, null, 5, {}, '', 'name', 'TITLE', 'updated ']) assert.equal(sortFromStored(bad), 'updated', String(bad));
});

test('the System filter round-trips through its select id; unknown or hostile ids read as All systems', () => {
  const samples: SystemFilter[] = [ALL_SYSTEMS, { kind: 'none' }, { kind: 'system', id: 'tidepool' }];
  for (const filter of samples) assert.deepEqual(systemFilterFromId(systemFilterToId(filter)), filter);
  for (const bad of [undefined, null, 5, {}, '', 'system:', 'system:UPPER', 'system:bad id', 'system:' + 'x'.repeat(64), 'all ', 'nope']) {
    assert.deepEqual(systemFilterFromId(bad), ALL_SYSTEMS, String(bad).slice(0, 20));
  }
});

test('a System filter naming a gone system resolves to All systems; none and all stay', () => {
  const systems = [system({ id: 'tidepool', name: 'Tidepool' })];
  assert.deepEqual(resolveSystemFilter({ kind: 'system', id: 'tidepool' }, systems), { kind: 'system', id: 'tidepool' });
  assert.deepEqual(resolveSystemFilter({ kind: 'system', id: 'gone' }, systems), ALL_SYSTEMS);
  assert.deepEqual(resolveSystemFilter({ kind: 'system', id: 'tidepool' }, []), ALL_SYSTEMS);
  assert.deepEqual(resolveSystemFilter({ kind: 'none' }, systems), { kind: 'none' });
  assert.deepEqual(resolveSystemFilter(ALL_SYSTEMS, systems), ALL_SYSTEMS);
});

test('matchesSystem: a deleted system counts as no system, never as itself', () => {
  const ok = design({ slug: 'a', system: link('tidepool', 'ok') });
  const draft = design({ slug: 'b', system: link('acme', 'draft') });
  const deleted = design({ slug: 'c', system: link('tidepool', 'deleted') });
  const none = design({ slug: 'd', system: null });
  const absent = design({ slug: 'e' });
  assert.equal(matchesSystem(ok, { kind: 'system', id: 'tidepool' }), true);
  assert.equal(matchesSystem(draft, { kind: 'system', id: 'acme' }), true, 'a Draft system still matches its own designs');
  assert.equal(matchesSystem(deleted, { kind: 'system', id: 'tidepool' }), false, 'deleted never matches its own id');
  assert.equal(matchesSystem(deleted, { kind: 'none' }), true);
  assert.equal(matchesSystem(none, { kind: 'none' }), true);
  assert.equal(matchesSystem(absent, { kind: 'none' }), true, 'an absent link reads as none');
  assert.equal(matchesSystem(ok, { kind: 'none' }), false);
  assert.equal(matchesSystem(ok, { kind: 'system', id: 'acme' }), false);
  for (const d of [ok, draft, deleted, none, absent]) assert.equal(matchesSystem(d, ALL_SYSTEMS), true);
});

test('systemOptions lists All systems, each system by name with Draft or its count, then No system', () => {
  const systems = [
    system({ id: 'tidepool', name: 'Tidepool', usedBy: 4 }),
    system({ id: 'acme', name: 'Acme', status: 'draft', usedBy: 0 }),
    system({ id: 'harbor', name: 'Harbor', usedBy: 2 }),
  ];
  assert.deepEqual(systemOptions(systems).map((o) => [o.id, o.label, o.hint]), [
    ['all', 'All systems', undefined],
    ['system:acme', 'Acme', 'Draft'],
    ['system:harbor', 'Harbor', '2'],
    ['system:tidepool', 'Tidepool', '4'],
    ['none', 'No system', undefined],
  ]);
  assert.deepEqual(systemOptions([]).map((o) => o.id), ['all', 'none'], 'no systems: All systems and No system only');
});

test('systemProjectOf reads the repo home, else the code source project or folder', () => {
  assert.equal(systemProjectOf(system({ id: 'a', name: 'A', home: { repo: 'tidepool-web', directory: TIDEPOOL } })), TIDEPOOL);
  assert.equal(systemProjectOf(system({ id: 'b', name: 'B', sources: { code: { directory: SHOP, lastScan: '2026-10-01T10:00:00.000Z', partial: false, project: 'C:\\work\\other' }, brand: 0, description: false } })), 'C:\\work\\other');
  assert.equal(systemProjectOf(system({ id: 'c', name: 'C', sources: { code: { directory: SHOP, lastScan: '2026-10-01T10:00:00.000Z', partial: false }, brand: 0, description: false } })), SHOP);
  assert.equal(systemProjectOf(system({ id: 'd', name: 'D' })), null);
});

test('scopeSystems: all, one project, No project, and a folder (folders hold designs, not systems)', () => {
  const repo = system({ id: 'tidepool', name: 'Tidepool', home: { repo: 'tidepool-web', directory: TIDEPOOL } });
  const code = system({ id: 'shop-sys', name: 'Shop', sources: { code: { directory: SHOP, lastScan: '2026-10-01T10:00:00.000Z', partial: false }, brand: 0, description: false } });
  const loose = system({ id: 'harbor', name: 'Harbor' });
  const systems = [repo, code, loose];
  assert.deepEqual(scopeSystems(systems, ALL_SCOPE).map((s) => s.id), ['tidepool', 'shop-sys', 'harbor']);
  assert.deepEqual(scopeSystems(systems, { kind: 'project', directory: 'c:/users/you/work/shop' }).map((s) => s.id), ['shop-sys'], 'matched by sameDirectory');
  assert.deepEqual(scopeSystems(systems, { kind: 'no-project' }).map((s) => s.id), ['harbor']);
  assert.deepEqual(scopeSystems(systems, { kind: 'folder', id: 'f_aaaaaaaaaa' }), []);
});

test('libraryDesigns composes scope, then system, then search, then tab counts, then tab, then sort', () => {
  const designs = [
    design({ slug: 'alpha', title: 'Alpha', kind: 'canvas', projectDirectory: SHOP, system: link('harbor'), updated: '2026-10-27T10:00:00.000Z' }),
    design({ slug: 'beta', title: 'Beta', kind: 'page', projectDirectory: SHOP, system: link('harbor'), updated: '2026-10-26T10:00:00.000Z' }),
    design({ slug: 'gamma', title: 'Gamma', kind: 'canvas', projectDirectory: SHOP, system: link('tidepool'), updated: '2026-10-25T10:00:00.000Z' }),
    design({ slug: 'delta', title: 'Delta', kind: 'canvas', projectDirectory: null, system: link('harbor'), updated: '2026-10-24T10:00:00.000Z' }),
  ];
  const scope: ListScope = { kind: 'project', directory: SHOP };
  const filters = { query: '', tab: 'all' as const, system: { kind: 'system' as const, id: 'harbor' } };
  const r = libraryDesigns(designs, scope, folders, ROOT, filters, 'updated');
  assert.deepEqual(r.scoped.map((d) => d.slug), ['alpha', 'beta', 'gamma'], 'scope first');
  assert.deepEqual(r.shown.map((d) => d.slug), ['alpha', 'beta'], 'the system filter hides gamma; delta is out of scope');
  assert.deepEqual(r.counts, { all: 2, canvas: 1, page: 1 }, 'counts follow the system filter');
  const searched = libraryDesigns(designs, scope, folders, ROOT, { ...filters, query: 'alph' }, 'updated');
  assert.deepEqual(searched.counts, { all: 1, canvas: 1, page: 0 }, 'counts follow the search too');
  const paged = libraryDesigns(designs, scope, folders, ROOT, { ...filters, query: 'alph', tab: 'page' }, 'updated');
  assert.deepEqual(paged.shown, [], 'the tab hides the last row');
  assert.deepEqual(paged.counts, { all: 1, canvas: 1, page: 0 }, 'the tab never changes the counts');
  const byTitle = libraryDesigns(designs, scope, folders, ROOT, { query: '', tab: 'all', system: ALL_SYSTEMS }, 'title');
  assert.deepEqual(byTitle.shown.map((d) => d.slug), ['alpha', 'beta', 'gamma'], 'sort last, A–Z');
});

test('emptyStateOf: nothing written, an empty folder, and no matches with every filter named', () => {
  const one = design({ slug: 'coffee', title: 'Coffee subscription' });
  const filters = { query: 'hero', tab: 'page' as const, system: { kind: 'system' as const, id: 'speak' } };
  const systems = [system({ id: 'speak', name: 'Speak UI' })];
  const base = { all: [one], scoped: [one], shown: [], scope: { kind: 'folder' as const, id: 'f_aaaaaaaaaa' }, scopeLabel: 'Q4 launch', folderName: 'Q4 launch', filters, systems, draggable: true };
  assert.equal(emptyStateOf({ ...base, shown: [one] }), null, 'rows show: no empty state');

  // First run is nothing at all: no designs, no systems, no other items.
  const first = emptyStateOf({ ...base, all: [], scoped: [], shown: [], systems: [] });
  assert.equal(first?.kind, 'no-designs');
  assert.equal(first?.title, 'Nothing here yet');
  assert.match(first?.body ?? '', /^Start something new, or type \/design in any chat/);
  assert.equal(first?.action, 'new');
  assert.deepEqual(first?.chips, []);
  assert.match(first?.body ?? '', /the moment they are saved/, 'the page copy');
  assert.doesNotMatch(emptyStateOf({ ...base, all: [], scoped: [], shown: [], systems: [], draggable: false })?.body ?? '', /the moment they are saved/, 'the rail copy is shorter');

  const emptyFolder = emptyStateOf({ ...base, scoped: [], shown: [], filters: { query: '', tab: 'all', system: ALL_SYSTEMS } });
  assert.equal(emptyFolder?.kind, 'folder-empty');
  assert.equal(emptyFolder?.title, 'No designs in Q4 launch yet');
  assert.equal(emptyFolder?.action, 'show-all');
  assert.match(emptyFolder?.body ?? '', /Drag designs here/);

  const noMatches = emptyStateOf(base);
  assert.equal(noMatches?.kind, 'no-matches');
  assert.equal(noMatches?.title, 'No designs in Q4 launch match “hero” with the Speak UI system.');
  assert.equal(noMatches?.body, 'Try another word, or clear the filters. Q4 launch stays selected.');
  assert.equal(noMatches?.action, 'clear-filters');
  assert.deepEqual(noMatches?.chips, [
    { id: 'scope', label: 'Folder: Q4 launch', fixed: true, icon: 'folder' },
    { id: 'search', label: 'Search: hero', fixed: false },
    { id: 'tab', label: 'Pages', fixed: false },
    { id: 'system', label: 'System: Speak UI', fixed: false },
  ], 'every active filter is named; the scope chip is the fixed one');
});

test('emptyStateOf: the tab-only and system-only sentences, and No project naming', () => {
  const one = design({ slug: 'coffee', title: 'Coffee subscription' });
  const base = { all: [one], scoped: [one], shown: [], scope: ALL_SCOPE, scopeLabel: null, folderName: null, systems: [], draggable: false };
  const tabOnly = emptyStateOf({ ...base, filters: { query: '', tab: 'canvas', system: ALL_SYSTEMS } });
  assert.equal(tabOnly?.title, 'No canvases yet');
  assert.equal(tabOnly?.body, 'Clear the filters to see what is here.');
  assert.deepEqual(tabOnly?.chips, [{ id: 'tab', label: 'Canvases', fixed: false }]);
  const noneSys = emptyStateOf({ ...base, scope: { kind: 'no-project' }, scopeLabel: 'No project', filters: { query: '', tab: 'all', system: { kind: 'none' } } });
  assert.equal(noneSys?.title, 'No designs in No project with no system.');
  assert.deepEqual(noneSys?.chips, [
    { id: 'scope', label: 'No project', fixed: true, icon: 'page' },
    { id: 'system', label: 'No system', fixed: false },
  ]);
  const projectScope = emptyStateOf({ ...base, scope: { kind: 'project', directory: SHOP }, scopeLabel: 'shop', filters: { query: '', tab: 'all', system: ALL_SYSTEMS } });
  assert.deepEqual(projectScope?.chips, [{ id: 'scope', label: 'Project: shop', fixed: true, icon: 'layers' }]);
});

test('the rail list title keeps its 120 px budget at 320 (L1a: the controls never squeeze it)', () => {
  const css = readFileSync(fileURLToPath(new URL('../../src/ui/styles.css', import.meta.url)), 'utf8');
  const rule = css.lastIndexOf('.dc-rail-title {');
  assert.ok(rule > -1, 'the rail title rule exists');
  const block = css.slice(rule, css.indexOf('}', rule));
  assert.match(block, /min-width:\s*120px/, 'the title keeps 120px; the head controls take the rest');
});


// ---- Phase 2.6 L1b: systems as library items ----

const sysAt = (id: string, name: string, over: Partial<SystemSummary> = {}): SystemSummary => system({ id, name, ...over });

const L1B_SYSTEMS = [
  sysAt('tidepool', 'Tidepool', { updated: '2026-10-26T12:00:00.000Z', created: '2026-09-01T00:00:00.000Z', usedBy: 2, home: { repo: 'tidepool-web', directory: TIDEPOOL } }),
  sysAt('harbor', 'Harbor', { updated: '2026-10-24T12:00:00.000Z', created: '2026-10-22T00:00:00.000Z', status: 'draft' }),
  sysAt('acme', 'Acme', { updated: '2026-10-28T12:00:00.000Z', created: '2026-10-01T00:00:00.000Z' }),
];
const L1B_DESIGNS = [
  design({ slug: 'cart', title: 'Cart', kind: 'canvas', system: link('tidepool'), updated: '2026-10-27T10:00:00.000Z', created: '2026-10-05T10:00:00.000Z' }),
  design({ slug: 'hero', title: 'Hero', kind: 'page', system: link('tidepool'), updated: '2026-10-25T10:00:00.000Z', created: '2026-10-06T10:00:00.000Z' }),
  design({ slug: 'loose', title: 'Loose', kind: 'canvas', updated: '2026-10-23T10:00:00.000Z', created: '2026-10-07T10:00:00.000Z' }),
];
const L1B_FILTERS = { query: '', tab: 'all' as const, system: ALL_SYSTEMS };
const itemsOf = (r: ReturnType<typeof libraryItems>): string[] => r.items.map((i) => (i.kind === 'design' ? i.design.slug : i.kind === 'system' ? `sys:${i.system.id}` : `art:${i.artifact.slug}`));

test('libraryItems: the All tab mixes systems and designs by the sort; counts include the systems (owner sign-off)', () => {
  const r = libraryItems({ designs: L1B_DESIGNS, systems: L1B_SYSTEMS, scope: ALL_SCOPE, folders, designsRoot: ROOT, filters: L1B_FILTERS, sort: 'updated' });
  assert.deepEqual(itemsOf(r), ['sys:acme', 'cart', 'sys:tidepool', 'hero', 'sys:harbor', 'loose'], 'newest first across both kinds');
  assert.deepEqual(r.counts, { all: 6, canvas: 2, page: 1, system: 3, data: 0, whiteboard: 0, other: 0 }, 'All counts designs and systems; Systems counts systems alone');
  assert.equal(r.lead, null);
  const byCreated = libraryItems({ designs: L1B_DESIGNS, systems: L1B_SYSTEMS, scope: ALL_SCOPE, folders, designsRoot: ROOT, filters: L1B_FILTERS, sort: 'created' });
  assert.deepEqual(itemsOf(byCreated), ['sys:harbor', 'loose', 'hero', 'cart', 'sys:acme', 'sys:tidepool'], 'by created, each kind on its own created date');
  const byTitle = libraryItems({ designs: L1B_DESIGNS, systems: L1B_SYSTEMS, scope: ALL_SCOPE, folders, designsRoot: ROOT, filters: L1B_FILTERS, sort: 'title' });
  assert.deepEqual(itemsOf(byTitle), ['sys:acme', 'cart', 'sys:harbor', 'hero', 'loose', 'sys:tidepool'], 'A to Z, a system by its name');
});

test('libraryItems on the rail: designs only, All counts designs only, no system rows however the filters read', () => {
  const rail = (extra: { filters?: LibraryFilters; sort?: 'updated' | 'title' } = {}): ReturnType<typeof libraryItems> =>
    libraryItems({ designs: L1B_DESIGNS, systems: L1B_SYSTEMS, scope: ALL_SCOPE, folders, designsRoot: ROOT, filters: extra.filters ?? L1B_FILTERS, sort: extra.sort ?? 'updated', surface: 'rail' });
  const all = rail();
  assert.deepEqual(itemsOf(all), ['cart', 'hero', 'loose'], 'no system rows among the designs');
  assert.deepEqual(all.counts, { all: 3, canvas: 2, page: 1, system: 0, data: 0, whiteboard: 0, other: 0 }, 'All is the three designs, not the six items the page counts; the rail counts no systems');
  assert.equal(all.shownSystems.length, 0);
  assert.equal(all.lead, null);
  const page = libraryItems({ designs: L1B_DESIGNS, systems: L1B_SYSTEMS, scope: ALL_SCOPE, folders, designsRoot: ROOT, filters: L1B_FILTERS, sort: 'updated' });
  assert.equal(page.counts.all, 6, 'the page is unchanged: inclusive count, systems mixed in');
  const filtered = rail({ filters: { ...L1B_FILTERS, system: { kind: 'system', id: 'tidepool' } }, sort: 'title' });
  assert.deepEqual(itemsOf(filtered), ['cart', 'hero'], 'a System filter shows that system’s designs, with no lead system row');
  assert.deepEqual(filtered.counts.all, 2);
  assert.deepEqual(itemsOf(rail({ filters: { ...L1B_FILTERS, tab: 'system' } })), ['cart', 'hero', 'loose'], 'a stale Systems tab reads as All');
  assert.deepEqual(rail({ filters: { ...L1B_FILTERS, query: 'har' } }).counts.all, 0, 'a search never counts a system on the rail');
});

test('emptyStateOf on the rail: designs only, so systems never turn "no designs" into "no matches"', () => {
  const base = { all: [] as DesignSummary[], scoped: [] as DesignSummary[], shown: [] as DesignSummary[], scope: ALL_SCOPE, scopeLabel: null, folderName: null, filters: L1B_FILTERS, systems: L1B_SYSTEMS, draggable: false };
  assert.equal(emptyStateOf(base)?.kind, 'no-matches', 'the page, with systems to show, treats an empty All as filtered');
  assert.equal(emptyStateOf({ ...base, surface: 'rail' })?.kind, 'no-designs', 'the rail has nothing to show without designs');
});

test('systemsEntryLabel says the count and the action, and drops the number while it is unknown', () => {
  assert.equal(systemsEntryLabel(4), 'Design systems, 4. Show them');
  assert.equal(systemsEntryLabel(0), 'Design systems, 0. Show them');
  assert.equal(systemsEntryLabel(null), 'Design systems. Show them');
});

test('libraryItems: the Systems tab shows systems only, the kind tabs designs only; the counts do not move with the tab', () => {
  const systemsTab = libraryItems({ designs: L1B_DESIGNS, systems: L1B_SYSTEMS, scope: ALL_SCOPE, folders, designsRoot: ROOT, filters: { ...L1B_FILTERS, tab: 'system' }, sort: 'updated' });
  assert.deepEqual(itemsOf(systemsTab), ['sys:acme', 'sys:tidepool', 'sys:harbor']);
  assert.equal(systemsTab.shownDesigns.length, 0);
  const pages = libraryItems({ designs: L1B_DESIGNS, systems: L1B_SYSTEMS, scope: ALL_SCOPE, folders, designsRoot: ROOT, filters: { ...L1B_FILTERS, tab: 'page' }, sort: 'updated' });
  assert.deepEqual(itemsOf(pages), ['hero']);
  assert.deepEqual(pages.counts, systemsTab.counts, 'the tab never changes the counts');
});

test('libraryItems: a System filter keeps that system, which leads the All tab; None keeps no system', () => {
  const filtered = libraryItems({ designs: L1B_DESIGNS, systems: L1B_SYSTEMS, scope: ALL_SCOPE, folders, designsRoot: ROOT, filters: { ...L1B_FILTERS, system: { kind: 'system', id: 'tidepool' } }, sort: 'title' });
  assert.deepEqual(itemsOf(filtered), ['sys:tidepool', 'cart', 'hero'], 'the system first, then its designs in the sort');
  assert.equal(filtered.lead?.id, 'tidepool');
  assert.deepEqual(filtered.counts, { all: 3, canvas: 1, page: 1, system: 1, data: 0, whiteboard: 0, other: 0 }, 'the All count is the lead plus its designs');
  const kinds = libraryItems({ designs: L1B_DESIGNS, systems: L1B_SYSTEMS, scope: ALL_SCOPE, folders, designsRoot: ROOT, filters: { ...L1B_FILTERS, tab: 'canvas', system: { kind: 'system', id: 'tidepool' } }, sort: 'title' });
  assert.equal(kinds.lead, null, 'only the All tab has a lead');
  const none = libraryItems({ designs: L1B_DESIGNS, systems: L1B_SYSTEMS, scope: ALL_SCOPE, folders, designsRoot: ROOT, filters: { ...L1B_FILTERS, system: { kind: 'none' } }, sort: 'title' });
  assert.deepEqual(itemsOf(none), ['loose'], 'No system: designs with none, and no system tile');
  assert.deepEqual(none.counts, { all: 1, canvas: 1, page: 0, system: 0, data: 0, whiteboard: 0, other: 0 });
});

test('libraryItems: search matches a system by name or id; scope narrows systems (a project) and empties them (a folder)', () => {
  const found = libraryItems({ designs: L1B_DESIGNS, systems: L1B_SYSTEMS, scope: ALL_SCOPE, folders, designsRoot: ROOT, filters: { ...L1B_FILTERS, query: 'HAR' }, sort: 'updated' });
  assert.deepEqual(itemsOf(found), ['sys:harbor']);
  assert.deepEqual(found.counts, { all: 1, canvas: 0, page: 0, system: 1, data: 0, whiteboard: 0, other: 0 });
  const project = libraryItems({ designs: L1B_DESIGNS, systems: L1B_SYSTEMS, scope: { kind: 'project', directory: TIDEPOOL }, folders, designsRoot: ROOT, filters: L1B_FILTERS, sort: 'updated' });
  assert.deepEqual(project.scopedSystems.map((x) => x.id), ['tidepool'], 'a repo-backed system belongs to its project');
  const folder = libraryItems({ designs: L1B_DESIGNS, systems: L1B_SYSTEMS, scope: { kind: 'folder', id: 'f_aaaaaaaaaa' }, folders, designsRoot: ROOT, filters: L1B_FILTERS, sort: 'updated' });
  assert.equal(folder.shownSystems.length, 0, 'folders hold designs, not systems');
});

test('sortItems keeps designs ahead of a system that ties, and tolerates a bad date', () => {
  const a = design({ slug: 'a', title: 'Same', updated: '2026-10-01T10:00:00.000Z' });
  const sys = sysAt('s', 'Same', { updated: '2026-10-01T10:00:00.000Z' });
  assert.deepEqual(sortItems([{ kind: 'system', system: sys }, { kind: 'design', design: a }], 'updated').map((i) => i.kind), ['system', 'design'], 'a stable sort keeps the given order on a tie');
  const odd = sysAt('o', 'Odd', { updated: 'not a date' });
  assert.equal(sortItems([{ kind: 'system', system: odd }, { kind: 'design', design: a }], 'updated')[0]?.kind, 'design', 'an unreadable date sorts last, never throws');
});

test('emptyStateOf on the Systems tab: none yet, a folder, a failed load, and no matches with the systems noun', () => {
  const base = { all: [design({ slug: 'a' })], scoped: [design({ slug: 'a' })], shown: [], scope: ALL_SCOPE, scopeLabel: null, folderName: null, filters: { ...L1B_FILTERS, tab: 'system' as const }, systems: [] as SystemSummary[], draggable: true };
  const none = emptyStateOf(base);
  assert.equal(none?.kind, 'no-systems');
  assert.equal(none?.title, 'No design systems yet');
  assert.equal(none?.action, 'new-system');
  assert.equal(none?.actionLabel, 'New design system…');
  const inFolder = emptyStateOf({ ...base, scope: { kind: 'folder', id: 'f_aaaaaaaaaa' }, scopeLabel: 'Q4 launch', folderName: 'Q4 launch', systems: L1B_SYSTEMS });
  assert.equal(inFolder?.kind, 'folder-no-systems');
  assert.equal(inFolder?.title, 'Folders hold designs, not systems.');
  assert.equal(inFolder?.action, 'show-all');
  assert.equal(inFolder?.actionLabel, 'Show all systems');
  const failed = emptyStateOf({ ...base, systemsFailed: true });
  assert.equal(failed?.kind, 'systems-failed');
  assert.equal(failed?.action, 'retry-systems');
  assert.doesNotMatch(`${failed?.title} ${failed?.body}`, /—|\u2014/, 'no em dashes');
  const nothing = emptyStateOf({ ...base, systems: L1B_SYSTEMS, filters: { query: 'zzz', tab: 'system', system: ALL_SYSTEMS } });
  assert.equal(nothing?.kind, 'no-matches');
  assert.equal(nothing?.title, 'No systems match “zzz”.');
  assert.equal(emptyStateOf({ ...base, shownSystems: [L1B_SYSTEMS[0]] }), null, 'a shown system is not empty');
});

test('emptyStateOf: no designs at all still shows the systems, and a search that hides them says so', () => {
  const base = { all: [] as DesignSummary[], scoped: [] as DesignSummary[], shown: [] as DesignSummary[], scope: ALL_SCOPE, scopeLabel: null, folderName: null, filters: L1B_FILTERS, systems: L1B_SYSTEMS, draggable: true };
  assert.equal(emptyStateOf({ ...base, shownSystems: L1B_SYSTEMS })?.kind ?? null, null, 'systems fill the All tab');
  assert.equal(emptyStateOf({ ...base, filters: { ...L1B_FILTERS, query: 'zzz' } })?.kind, 'no-matches', 'systems exist, the search found nothing');
  assert.equal(emptyStateOf({ ...base, systems: [] })?.kind, 'no-designs', 'no designs and no systems is the first-run state');
  const noCanvases = emptyStateOf({ ...base, filters: { ...L1B_FILTERS, tab: 'canvas' } });
  assert.equal(noCanvases?.kind, 'type-none', 'a type with nothing of it says so');
  assert.equal(noCanvases?.title, 'No canvases yet.');
  assert.equal(noCanvases?.action, 'new-type');
  assert.equal(noCanvases?.type, 'canvas');
  assert.equal(noCanvases?.actionLabel, 'New canvas');
});

test('noMatchesSentenceFor keeps "designs" for canvases and pages and names any other type', () => {
  const systems = [sysAt('speak', 'Speak UI')];
  assert.equal(noMatchesSentenceFor({ scopeLabel: 'shop', query: 'x', system: ALL_SYSTEMS, systems, tab: 'system' }), 'No systems in shop match “x”.');
  assert.equal(noMatchesSentenceFor({ scopeLabel: 'shop', query: 'x', system: ALL_SYSTEMS, systems, tab: 'page' }), 'No designs in shop match “x”.', 'pages are designs: the approved sentence stands');
  assert.equal(noMatchesSentenceFor({ scopeLabel: 'shop', query: 'x', system: ALL_SYSTEMS, systems, tab: 'whiteboard' }), 'No whiteboards in shop match “x”.');
  assert.equal(noMatchesSentenceFor({ scopeLabel: 'shop', query: 'x', system: ALL_SYSTEMS, systems, tab: 'all' }), 'No designs in shop match “x”.');
});

// ---------------------------------------------------------------- Phase 4 V1: library types

/** This build's registry: the Whiteboard ships. */
const WITH_WHITEBOARD = ARTIFACT_TYPES;
/** The registry of a build before the whiteboard's release: the whiteboard and data named, neither shipped. */
const BEFORE_BOARD = ARTIFACT_TYPES.map((spec) => (spec.id === 'whiteboard' || spec.id === 'data' ? { ...spec, shipped: false } : spec));
/** The registry of a build before data pages' release: the whiteboard shipped, data named but not shipped. */
const BEFORE_DATA = ARTIFACT_TYPES.map((spec) => (spec.id === 'data' ? { ...spec, shipped: false } : spec));

const board = (over: Partial<KnownArtifactSummary> & Pick<KnownArtifactSummary, 'slug'>): KnownArtifactSummary => ({
  type: 'whiteboard',
  title: over.slug,
  created: '2026-10-01T10:00:00.000Z',
  updated: '2026-10-01T10:00:00.000Z',
  pending: false,
  sessionId: null,
  projectDirectory: null,
  openComments: 0,
  thumb: { state: 'unavailable', key: null },
  facts: { pending: false, counts: [], warnings: [] },
  warnings: [],
  ...over,
});
const stranger = (over: Partial<UnknownArtifactSummary> & Pick<UnknownArtifactSummary, 'slug'>): UnknownArtifactSummary => ({
  type: 'unknown',
  declared: 'storyboard',
  title: null,
  reason: 'newer',
  updated: '2026-10-02T10:00:00.000Z',
  ...over,
});

test('the Type is remembered under list-type, read from the old kind tab once, and a type this build lacks reads as All types', () => {
  assert.equal(typeStorageKey('page'), 'list-type:page');
  assert.equal(typeStorageKey('panel'), 'list-type:panel');
  // The new key wins over the old one.
  assert.equal(typeFromStored('page', 'canvas', 'page'), 'page');
  // The old kind tab maps (build plan C5): all, canvas, page, system and the plural names.
  for (const [legacy, type] of [['all', 'all'], ['canvas', 'canvas'], ['page', 'page'], ['system', 'system'], ['canvases', 'canvas'], ['pages', 'page'], ['systems', 'system']] as const) {
    assert.equal(typeFromStored(undefined, legacy, 'page'), type, legacy);
  }
  // The rail lists no systems: a remembered Systems tab or type reads as All types there.
  assert.equal(typeFromStored(undefined, 'system', 'rail'), 'all');
  assert.equal(typeFromStored('system', undefined, 'rail'), 'all');
  // A downgrade: Whiteboard remembered, not shipped in this build.
  assert.equal(typeFromStored('whiteboard', undefined, 'page', BEFORE_BOARD), 'all');
  assert.equal(typeFromStored('whiteboard', undefined, 'page'), 'whiteboard', 'once it ships it is kept');
  for (const junk of [null, 42, {}, 'Canvas', '__proto__', 'constructor']) assert.equal(typeFromStored(junk, junk, 'page'), 'all', String(junk));
  assert.equal(typeFromStored('other', undefined, 'page'), 'other');
});

test('Sort reads Opened back; anything else is Updated', () => {
  assert.equal(sortFromStored('opened'), 'opened');
  assert.equal(sortFromStored('Opened'), 'updated');
});

test('opened times: well-formed entries only, capped at OPENED_MAX with the least recent dropped, merged by latest', () => {
  assert.deepEqual([...openedFromStored({ cart: 100, 'system:tidepool': 50, 'bad key!': 10, hero: 'soon', zero: 0, neg: -5 })], [['cart', 100], ['system:tidepool', 50]]);
  assert.equal(openedFromStored(null).size, 0);
  assert.equal(openedFromStored([1, 2]).size, 0);
  const full = new Map(Array.from({ length: OPENED_MAX }, (_, index) => [`d${index}`, index + 1] as [string, number]));
  const next = recordOpened(full, 'new-one', 5_000);
  assert.equal(next.size, OPENED_MAX, 'never more than the cap');
  assert.equal(next.get('new-one'), 5_000);
  assert.equal(next.has('d0'), false, 'the least recent one is the one dropped');
  // Two frames: each key keeps its latest time; an older time never moves a newer one back.
  const merged = recordOpened(new Map([['a', 10], ['b', 30]]), '', 0, new Map([['a', 20], ['b', 5]]));
  assert.deepEqual(openedToStored(merged), { b: 30, a: 20 });
  assert.equal(recordOpened(new Map([['a', 50]]), 'a', 40).get('a'), 50, 'a clock that went back keeps the later time');
});

test('Sort Opened: the opened ones newest first, then the rest by Updated, each saying so', () => {
  const designs = [
    design({ slug: 'old-open', updated: '2026-10-01T10:00:00.000Z' }),
    design({ slug: 'never-new', updated: '2026-10-28T10:00:00.000Z' }),
    design({ slug: 'never-old', updated: '2026-10-02T10:00:00.000Z' }),
    design({ slug: 'just-open', updated: '2026-10-03T10:00:00.000Z' }),
  ];
  const opened = new Map([['old-open', 1_000], ['just-open', 2_000]]);
  assert.deepEqual(sortDesigns(designs, 'opened', opened).map((d) => d.slug), ['just-open', 'old-open', 'never-new', 'never-old']);
  const relative = (iso: string): string => `at ${iso.slice(0, 10)}`;
  assert.deepEqual(timeLineOf({ sort: 'opened', updated: '2026-10-01T00:00:00.000Z', openedAt: undefined }, relative), { text: 'Not opened yet', aria: 'not opened yet' });
  assert.deepEqual(timeLineOf({ sort: 'opened', updated: '2026-10-01T00:00:00.000Z', openedAt: Date.parse('2026-10-05T00:00:00.000Z') / 1000 }, relative), { text: 'Opened at 2026-10-05', aria: 'opened at 2026-10-05' });
  assert.deepEqual(timeLineOf({ sort: 'updated', updated: '2026-10-01T00:00:00.000Z', openedAt: 5 }, relative), { text: 'Updated at 2026-10-01', aria: 'updated at 2026-10-01' });
});

test('the Type select: All types, each shipped type with its count, Other only while it holds something', () => {
  const counts = { all: 9, canvas: 4, page: 2, system: 2, data: 0, whiteboard: 0, other: 1 };
  assert.deepEqual(typeOptions({ counts, surface: 'page', current: 'all', systems: 'ready', types: BEFORE_BOARD }), [
    { id: 'all', label: 'All types', hint: '9' },
    { id: 'canvas', label: 'Canvases', hint: '4' },
    { id: 'page', label: 'Pages', hint: '2' },
    { id: 'system', label: 'Design systems', hint: '2' },
    { id: 'other', label: 'Other', hint: '1' },
  ]);
  assert.deepEqual(typeOptions({ counts: { ...counts, other: 0 }, surface: 'page', current: 'all', systems: 'ready', types: BEFORE_BOARD }).map((o) => o.id), ['all', 'canvas', 'page', 'system'], 'no Other with nothing in it');
  assert.deepEqual(typeOptions({ counts: null, surface: 'page', current: 'all', systems: 'loading', types: BEFORE_BOARD }).map((o) => o.hint), ['…', '…', '…', '…'], 'counts read … while the list loads');
  assert.equal(typeOptions({ counts, surface: 'page', current: 'all', systems: 'failed' }).find((o) => o.id === 'system')?.hint, '?', 'a failed systems list counts ?');
  assert.deepEqual(typeOptions({ counts, surface: 'rail', current: 'all', systems: 'ready', types: BEFORE_BOARD }).map((o) => o.id), ['all', 'canvas', 'page', 'other'], 'the rail offers no systems');
  assert.deepEqual(typeOptions({ counts, surface: 'page', current: 'all', systems: 'ready', types: BEFORE_DATA }).map((o) => o.label), ['All types', 'Canvases', 'Pages', 'Design systems', 'Whiteboards', 'Other'], 'a shipped type takes its place in library order');
  assert.deepEqual(typeOptions({ counts, surface: 'page', current: 'all', systems: 'ready', types: WITH_WHITEBOARD }).map((o) => o.label), ['All types', 'Canvases', 'Pages', 'Design systems', 'Data pages', 'Whiteboards', 'Other'], 'this build: data before whiteboards');
});

test('the count line follows V1: "31 items: 24 designs, 4 systems, 3 whiteboards", one kind alone, systems once loaded', () => {
  const boards = [board({ slug: 'a' }), board({ slug: 'b' }), board({ slug: 'c' })];
  assert.equal(countLineOf({ designs: 24, systems: 4, artifacts: boards, types: WITH_WHITEBOARD }), '31 items: 24 designs, 4 systems, 3 whiteboards');
  assert.equal(countLineOf({ designs: 6, systems: 0, artifacts: [] }), '6 designs');
  assert.equal(countLineOf({ designs: 1, systems: null, artifacts: [] }), '1 design', 'systems still loading are left out');
  assert.equal(countLineOf({ designs: 2, systems: 1, artifacts: [stranger({ slug: 'x' })] }), '4 items: 2 designs, 1 system, 1 other');
  assert.equal(countLineOf({ designs: 0, systems: 0, artifacts: [] }), '0 designs');
});

test('libraryItems with other types: an unknown folder lists under Other; a shipped type counts and filters; a type with no systems hides under a System filter', () => {
  const designs = [design({ slug: 'cart', system: link('tidepool'), updated: '2026-10-05T10:00:00.000Z' })];
  const artifacts = [board({ slug: 'plan', updated: '2026-10-06T10:00:00.000Z' }), stranger({ slug: 'later', updated: '2026-10-04T10:00:00.000Z' })];
  const base = { designs, systems: [] as SystemSummary[], artifacts, scope: ALL_SCOPE, folders, designsRoot: ROOT, sort: 'updated' as const };
  // Whiteboard not shipped (a build before its release): its item reads as Other, next to the unknown one.
  const now = libraryItems({ ...base, filters: L1B_FILTERS, types: BEFORE_BOARD });
  assert.deepEqual(itemsOf(now), ['art:plan', 'cart', 'art:later']);
  assert.deepEqual([now.counts.all, now.counts.other, now.counts.whiteboard], [3, 2, 0]);
  assert.deepEqual(itemsOf(libraryItems({ ...base, filters: { ...L1B_FILTERS, tab: 'other' }, types: BEFORE_BOARD })), ['art:plan', 'art:later']);
  // Shipped: its own type.
  const later = libraryItems({ ...base, filters: L1B_FILTERS, types: WITH_WHITEBOARD });
  assert.deepEqual([later.counts.whiteboard, later.counts.other], [1, 1]);
  assert.deepEqual(itemsOf(libraryItems({ ...base, filters: { ...L1B_FILTERS, tab: 'whiteboard' }, types: WITH_WHITEBOARD })), ['art:plan']);
  // Any System value but All hides the whiteboard and the unknown item (neither uses a design system).
  const tidepool = libraryItems({ ...base, filters: { ...L1B_FILTERS, system: { kind: 'system', id: 'tidepool' } }, types: WITH_WHITEBOARD });
  assert.deepEqual(itemsOf(tidepool), ['cart']);
  assert.deepEqual(itemsOf(libraryItems({ ...base, filters: { ...L1B_FILTERS, system: { kind: 'none' } }, types: WITH_WHITEBOARD })), [], 'No system is a System value too');
  // A remembered type this build no longer lists reads as All types.
  assert.equal(libraryItems({ ...base, filters: { ...L1B_FILTERS, tab: 'whiteboard' }, types: BEFORE_BOARD }).tab, 'all');
});

test('emptyStateOf per type: none anywhere, none in this folder, and a type that uses no design system', () => {
  const one = design({ slug: 'coffee' });
  const base = { all: [one], scoped: [] as DesignSummary[], shown: [] as DesignSummary[], scope: { kind: 'folder' as const, id: 'f_aaaaaaaaaa' }, scopeLabel: 'Q4 launch', folderName: 'Q4 launch', systems: [] as SystemSummary[], draggable: true, types: WITH_WHITEBOARD };
  const none = emptyStateOf({ ...base, filters: { query: '', tab: 'whiteboard', system: ALL_SYSTEMS } });
  assert.deepEqual([none?.kind, none?.title, none?.action, none?.actionLabel, none?.type], ['type-none', 'No whiteboards yet.', 'new-type', 'New whiteboard', 'blank-whiteboard'], 'the empty Whiteboards list starts a blank one');
  assert.equal(none?.body, 'Start one and draw on it yourself, or ask your agent to fill it in.');
  const elsewhere = emptyStateOf({ ...base, scoped: [one], artifacts: [board({ slug: 'plan' })], scopedArtifacts: [], filters: { query: '', tab: 'whiteboard', system: ALL_SYSTEMS } });
  assert.deepEqual([elsewhere?.kind, elsewhere?.title, elsewhere?.action, elsewhere?.actionLabel], ['type-none-here', 'No whiteboards in Q4 launch.', 'show-all', 'Show all whiteboards']);
  const noSystems = emptyStateOf({ ...base, scoped: [one], artifacts: [board({ slug: 'plan' })], scopedArtifacts: [board({ slug: 'plan' })], filters: { query: '', tab: 'whiteboard', system: { kind: 'none' } } });
  assert.equal(noSystems?.title, 'Whiteboards don’t use design systems.');
  assert.equal(noSystems?.action, 'clear-filters');
  for (const text of [none?.title, none?.body, elsewhere?.body, noSystems?.body]) assert.doesNotMatch(text ?? '', /\u2014/);
});

test('the unknown-type card says what happened and the way out, and its path keeps the root’s separators', () => {
  assert.equal(unknownSentence('newer'), 'Made with a newer Design Chamber. Update to open it.');
  assert.equal(unknownSentence('conflict'), 'Made with a newer Design Chamber. Update to open it.');
  assert.match(unknownSentence('unreadable'), /can’t be read/);
  assert.equal(unknownTypeName({ declared: 'storyboard', reason: 'newer' }), 'Storyboard');
  assert.equal(unknownTypeName({ declared: null, reason: 'newer' }), 'Unknown');
  assert.equal(unknownTypeName({ declared: 'storyboard', reason: 'unreadable' }), 'Unknown', 'an unreadable type file reads Unknown');
  assert.equal(unknownAriaLabel({ slug: 'q4-board', title: 'Q4 board', declared: 'storyboard', reason: 'newer' }), 'Q4 board, type storyboard. Made with a newer Design Chamber. Update to open it.');
  assert.equal(unknownAriaLabel({ slug: 'q4-board', title: null, declared: null, reason: 'unreadable' }).startsWith('q4-board, unknown type.'), true, 'no title: the folder name');
  assert.equal(itemFolderPath('C:\\Users\\you\\Documents\\Designs\\', 'q4-board'), 'C:\\Users\\you\\Documents\\Designs\\q4-board');
  assert.equal(itemFolderPath('/home/you/Documents/Designs', 'q4-board'), '/home/you/Documents/Designs/q4-board');
});

test('New ▾ and the tile row: every shipped type in library order, then Something else; a phone lists a type it can’t make as off', () => {
  const entries = newEntries({ phone: false, types: BEFORE_BOARD });
  assert.deepEqual(entries.map((e) => e.id), ['canvas', 'page', 'system', 'any']);
  assert.deepEqual(entries.map((e) => e.aria), ['New canvas, several screens', 'New page, one HTML page', 'New design system, colours, type and components', 'Something else, describe it and the agent picks the type']);
  assert.deepEqual(newMenuEntries(entries).map((e) => [e.label, e.hint]), [['Canvas…', 'several screens'], ['Page…', 'one HTML page'], ['Design system…', 'colours, type and components'], ['Something else…', 'describe it, the agent picks the type']]);
  const noPhone = ARTIFACT_TYPES.map((spec) => (spec.id === 'system' ? { ...spec, capabilities: { ...spec.capabilities, create: { ...spec.capabilities.create, phone: 'Make it on a computer.' } } } : spec));
  const phone = newEntries({ phone: true, types: noPhone }).find((e) => e.id === 'system');
  assert.deepEqual([phone?.disabled, phone?.reason], [true, 'Make it on a computer.']);
  assert.equal(newEntries({ phone: false, types: noPhone }).find((e) => e.id === 'system')?.disabled, undefined, 'on a computer it is on');
  assert.deepEqual(newEntries({ phone: false }).map((e) => e.id), ['canvas', 'page', 'system', 'data', 'whiteboard', 'blank-whiteboard', 'any'], 'this build');
  const board = newEntries({ phone: true }).find((e) => e.id === 'whiteboard');
  assert.equal(board?.disabled, undefined, 'a phone can start a whiteboard');
  const data = newEntries({ phone: true }).find((e) => e.id === 'data');
  assert.equal(data?.disabled, undefined, 'a phone can start a data page (Choose a file opens its file picker)');
});

test('Blank whiteboard sits after Whiteboard, acts at once (no …), and only where a whiteboard can be made', () => {
  const blank = newEntries({ phone: false }).find((e) => e.id === 'blank-whiteboard');
  assert.deepEqual([blank?.name, blank?.hint, blank?.mark, blank?.aria], ['Blank whiteboard', 'opens ready to draw, no chat', 'whiteboard', 'New blank whiteboard, opens ready to draw, no chat']);
  assert.deepEqual(newMenuEntries(newEntries({ phone: false })).filter((e) => /whiteboard/i.test(e.label)).map((e) => e.label), ['Whiteboard…', 'Blank whiteboard']);
  assert.equal(newEntries({ phone: false, types: BEFORE_BOARD }).some((e) => e.id === 'blank-whiteboard'), false);
  const noPhone = ARTIFACT_TYPES.map((spec) => (spec.id === 'whiteboard' ? { ...spec, capabilities: { ...spec.capabilities, create: { ...spec.capabilities.create, phone: 'Make it on a computer.' } } } : spec));
  const off = newEntries({ phone: true, types: noPhone }).find((e) => e.id === 'blank-whiteboard');
  assert.deepEqual([off?.disabled, off?.reason], [true, 'Make it on a computer.']);
});

test('a blank whiteboard takes the first free name, whatever the letter case, and skips items with no title', () => {
  assert.equal(blankBoardTitle([]), 'New whiteboard');
  assert.equal(blankBoardTitle(['Sprint retro', null]), 'New whiteboard');
  assert.equal(blankBoardTitle(['new whiteboard ']), 'New whiteboard 2');
  assert.equal(blankBoardTitle(['New whiteboard', 'New whiteboard 2', 'New whiteboard 4']), 'New whiteboard 3');
});

test('Something else needs words; the design kinds keep their optional brief', () => {
  assert.match(validateBriefFor('any', '   ') ?? '', /so the agent can pick the type/);
  assert.equal(validateBriefFor('any', 'A board for the launch'), null);
  assert.equal(validateBriefFor('canvas', ''), null);
  assert.equal(startLabel('any'), 'Ask the agent');
  for (const text of [kindHint('any'), startLabel('any')]) assert.doesNotMatch(text, /\u2014|artifact/i);
});

test('the New dialog has a Whiteboard type once this build ships whiteboards, with its own words', () => {
  assert.deepEqual(newKinds(BEFORE_BOARD).map((k) => k.id), ['canvas', 'page', 'any'], 'not shipped: as before');
  assert.deepEqual(newKinds(WITH_WHITEBOARD).map((k) => [k.id, k.label]), [['canvas', 'Canvas'], ['page', 'Page'], ['whiteboard', 'Whiteboard'], ['any', 'Something else']]);
  assert.equal(startLabel('whiteboard'), 'Start whiteboard');
  assert.equal(newDialogTitle('whiteboard'), 'New whiteboard');
  assert.equal(newDialogTitle('canvas'), 'New design');
  assert.equal(newDialogTitle('any'), 'Something new');
  assert.equal(kindHint('whiteboard'), 'A board for thinking: sticky notes, shapes, mind maps and flows. Your agent fills it in and you can edit it too.');
  assert.equal(briefPlaceholder('whiteboard'), 'e.g. A retro board for our last sprint, or a mind map of the launch');
  assert.equal(briefHelper('whiteboard'), 'Optional. Leave it empty and the agent will ask.');
  assert.equal(validateBriefFor('whiteboard', ''), null, 'the brief is optional');
  // The style preset, the design system and the folder belong to designs; a board does not take them.
  assert.deepEqual(['canvas', 'page', 'whiteboard', 'any'].map((k) => sendsDesignFields(k as 'canvas')), [true, true, false, false]);
  for (const text of [kindHint('whiteboard'), startLabel('whiteboard'), briefPlaceholder('whiteboard'), briefHelper('whiteboard')]) assert.doesNotMatch(text, /\u2014|artifact|board\.json/i);
});

test('the rail chip and the Filters dot count the Type like the System filter', () => {
  const state = railFilterState({ system: ALL_SYSTEMS, sort: 'updated', view: 'list', systems: [], type: 'page' });
  assert.equal(state.filtering, true);
  assert.equal(state.changed, 1);
  assert.equal(state.summary, 'Showing pages');
  assert.deepEqual(state.chip, { label: 'Pages', removeLabel: 'Remove the Pages filter' });
  const both = railFilterState({ system: { kind: 'system', id: 'speak' }, sort: 'updated', view: 'list', systems: [{ id: 'speak', name: 'Speak UI' }], type: 'canvas' });
  assert.equal(both.summary, 'Showing canvases that use Speak UI');
  assert.equal(both.chip?.label, 'Canvases · Speak UI');
  assert.equal(both.chip?.removeLabel, 'Remove the type and system filters');
});

test('a chat OpenChamber keeps outside every project is No project, on either kind of path', () => {
  for (const directory of ['/home/ada/.config/openchamber/chats/2026-12-22/session-b0a6f2fc', 'C:\\Users\\ada\\.config\\openchamber\\chats\\2026-12-22\\session-b0a6f2fc', '/srv/data/chats/2026-01-03/session-1/']) {
    assert.equal(projectOf({ projectDirectory: directory }, '/home/ada/Documents/Designs'), null, directory);
  }
  // A project that only looks a little like one is still a project.
  for (const directory of ['/home/ada/work/chats', '/home/ada/work/chats/2026-12-22/notes', '/home/ada/session-viewer']) {
    assert.equal(projectOf({ projectDirectory: directory }, '/home/ada/Documents/Designs'), directory, directory);
  }
});
