// Rail parity for the library (documentation/specs/rail-parity-and-canvas-tools.md, rows 21 and 29, task R4):
// whatever the full-screen page's list can do, the rail's list can do on a computer. The table below names every
// action of the page; a new callback on the page's library or sidebar fails here until the rail has it too.
// A phone keeps the list it had.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { artifactTypeOf } from '../../src/shared/artifact-types.ts';
import type { SystemSummary } from '../../src/shared/types.ts';
import {
  ALL_SCOPE,
  ALL_SYSTEMS,
  emptyStateOf,
  libraryItems,
  listedTypes,
  railListSurface,
  typeFromStored,
  typeOptions,
  type LibraryFilters,
  type LibraryItem,
} from '../../src/ui/model/list-model.ts';

const source = (path: string): string => readFileSync(new URL(`../../src/ui/${path}`, import.meta.url), 'utf8');
const PAGE = source('page/library-view.ts') + source('page/library-sidebar.ts');
const RAIL = source('rail/list-view.ts') + source('systems/system-row.ts');

/** The callbacks a type declaration offers (`onNew: (…) => void;`), which are the page library's actions. */
const callbacksOf = (file: string, type: string): string[] => {
  const body = new RegExp(`export type ${type} = \\{([\\s\\S]*?)\\n\\};`).exec(source(file))?.[1];
  assert.ok(body, `${type} not found in ${file}`);
  return [...body.matchAll(/^ {2}(on[A-Z]\w*|validate)\??:/gm)].map((match) => match[1] ?? '');
};

/** Each page action and what in the rail's source does the same. */
const ACTIONS: Readonly<Record<string, readonly RegExp[]>> = {
  // New ▾, the tiles, Settings, open an item, the design systems list
  onNew: [/newMenuEntries\(entriesNow\(\)\)/, /options\.onNew\(/],
  onSettings: [/options\.onSettings\(\)/],
  onSystems: [/options\.onSystems\(\)/],
  onOpen: [/onOpen: fromList/],
  // The sidebar: scopes, folders, the systems section
  onSelect: [/setScope\(scopeFromId\(id\)\)/],
  onDrop: [/mountDesignRow\(item\.design/], // the click way: Add to folder… in the row's menu
  onRetryFolders: [/folderStore\.load\(\)/],
  onCreate: [/openNewFolder\(/],
  onRename: [/openRenameFolder\(/],
  onDelete: [/deleteFolder\(/],
  validate: [/openRenameFolder\(/], // the dialogs check the name themselves
  onFilterSystem: [/showSystemOptions\(/, /systemFilterFromId\(id\)/],
  onNewSystem: [/newSystem\(\)/],
  onRetrySystems: [/retry-systems/],
  onRetryDesigns: [/Your designs didn’t load[\s\S]*refreshDesigns\(\)/],
};

test('every callback of the page library and its sidebar is named here and reachable from the rail', () => {
  const found = [...new Set([...callbacksOf('page/library-view.ts', 'LibraryOptions'), ...callbacksOf('page/library-sidebar.ts', 'SidebarOptions')])];
  assert.deepEqual(found.filter((name) => !Object.hasOwn(ACTIONS, name)), [], 'a new page action: give the rail the same and add it to the table');
  for (const [name, patterns] of Object.entries(ACTIONS)) for (const pattern of patterns) assert.match(RAIL, pattern, `${name}: ${pattern}`);
});

test('what the page does with a system row or tile, the rail does too', () => {
  // The tile and list row: open it, its ⋯ (Open, Preview living page, Show in folder), the living page, its designs.
  for (const [action, page, rail] of [
    ['the short menu', /mountSystemTile|mountSystemListRow/, /librarySystemMenu\(/],
    ['run a menu choice', /onPreview:/, /runLibrarySystemAction\(/],
    ['preview the living page', /onPreview:/, /open\(id, 'preview'\)/],
    ['show the designs that use it', /onShowDesigns:/, /onShowDesigns: /],
  ] as const) {
    assert.match(PAGE, page, `page: ${action}`);
    assert.match(RAIL, rail, `rail: ${action}`);
  }
});

const system = (id: string, over: Partial<SystemSummary> = {}): SystemSummary => ({
  id,
  name: id,
  home: 'internal',
  status: 'ready',
  revision: 1,
  usedBy: 0,
  created: '2026-09-01T00:00:00.000Z',
  updated: '2026-09-02T00:00:00.000Z',
  unreadable: null,
  livingPage: null,
  ...over,
} as SystemSummary);

const SYSTEMS = [system('acme'), system('harbor')];
const FILTERS: LibraryFilters = { query: '', tab: 'all', system: ALL_SYSTEMS };
const ids = (items: readonly LibraryItem[]): string[] => items.map((item) => (item.kind === 'system' ? item.system.id : 'other'));
const contents = (surface: 'rail' | 'page' | 'phone', filters: LibraryFilters = FILTERS): ReturnType<typeof libraryItems> =>
  libraryItems({ designs: [], systems: SYSTEMS, scope: ALL_SCOPE, folders: [], designsRoot: 'C:\\d', filters, sort: 'title', surface });

test('a computer and a tablet use the rail surface, a phone its own', () => {
  assert.equal(railListSurface('desktop'), 'rail');
  assert.equal(railListSurface('tablet'), 'rail');
  assert.equal(railListSurface('phone'), 'phone');
});

test('the rail lists the types the page lists, design systems included; a phone does not list systems', () => {
  const names = (surface: 'rail' | 'page' | 'phone'): string[] => listedTypes(surface).map((spec) => spec.id);
  assert.deepEqual(names('rail'), names('page'));
  assert.ok(names('rail').includes('system'));
  assert.deepEqual(names('phone'), ['canvas', 'page', 'data', 'whiteboard']);
  const counts = { all: 2, canvas: 0, page: 0, system: 2, data: 0, whiteboard: 0, other: 0 };
  assert.ok(typeOptions({ counts, surface: 'rail', current: 'all', systems: 'ready' }).some((option) => option.id === 'system'));
  assert.equal(typeFromStored('system', undefined, 'rail'), 'system', 'the choice is remembered');
  assert.equal(typeFromStored('system', undefined, 'phone'), 'all');
});

test('system rows: the rail shows the same items, counts and lead row as the page', () => {
  for (const filters of [FILTERS, { ...FILTERS, tab: 'system' as const }, { ...FILTERS, query: 'harb' }, { ...FILTERS, system: { kind: 'system' as const, id: 'harbor' } }]) {
    const rail = contents('rail', filters);
    const page = contents('page', filters);
    assert.deepEqual(ids(rail.items), ids(page.items), JSON.stringify(filters));
    assert.deepEqual(rail.counts, page.counts);
    assert.equal(rail.lead?.id, page.lead?.id);
  }
  assert.deepEqual(ids(contents('phone').items), []);
});

test('with systems and no designs the rail is not on its first run; a phone still is', () => {
  const base = { all: [], scoped: [], shown: [], scope: ALL_SCOPE, scopeLabel: null, folderName: null, filters: FILTERS, systems: SYSTEMS, draggable: false };
  assert.equal(emptyStateOf({ ...base, shownSystems: SYSTEMS, surface: 'rail' }), null);
  assert.equal(emptyStateOf({ ...base, surface: 'phone' })?.kind, 'no-designs');
});

test('the registry says the rail can edit a design system, and the phone still only views it', () => {
  assert.deepEqual(artifactTypeOf('system')?.capabilities.surfaces, { page: 'edit', rail: 'edit', phone: 'view' });
});
