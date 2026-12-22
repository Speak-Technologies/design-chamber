// Phase 4 S1 asset groups: the shared rules (src/shared/asset-groups.ts). Hostile names and paths included.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  ASSET_GROUP_NAME_SENTENCE,
  ASSET_GROUP_NAME_TAKEN,
  ASSET_GROUPS_FULL,
  ASSET_ITEM_GONE,
  ASSET_ITEM_TWICE,
  assetItemKindOf,
  checkAssetGroups,
  describeAssetGroupChanges,
  newAssetGroupId,
  OTHER_GROUP_ID,
  parseAssetGroupName,
  parseAssetGroupsInput,
  readAssetGroups,
  withAssetGroups,
  withGroupItem,
} from '../../src/shared/asset-groups.ts';
import { SYSTEM_ASSET_GROUPS_MAX } from '../../src/shared/limits.ts';
import { buildSystemDetail, parseSystemState, sectionFingerprints } from '../../src/shared/system-json.ts';
import type { AssetGroupInput } from '../../src/shared/api.ts';
import type { JsonObject } from '../../src/shared/types.ts';

const FILES = new Map<string, number>([
  ['assets/logos/mark.svg', 1200],
  ['assets/logos/word.png', 4000],
  ['assets/media/launch.mp4', 9_000_000],
  ['assets/media/guide.pdf', 500_000],
  ['assets/media/shot.webp', 70_000],
  ['assets/fonts/inter.woff2', 90_000],
]);
const LOGOS = [{ file: 'assets/logos/mark.svg' }, { file: 'assets/logos/word.png' }];

test('assetItemKindOf: pictures in logos and media, video and PDF only in media, nothing that climbs or hides', () => {
  assert.equal(assetItemKindOf('assets/logos/mark.svg'), 'picture');
  assert.equal(assetItemKindOf('assets/media/a.GIF'), 'picture');
  assert.equal(assetItemKindOf('assets/media/launch.mp4'), 'video');
  assert.equal(assetItemKindOf('assets/media/clip.webm'), 'video');
  assert.equal(assetItemKindOf('assets/media/guide.pdf'), 'pdf');
  for (const bad of [
    'assets/logos/launch.mp4',
    'assets/logos/guide.pdf',
    'assets/media/../logos/mark.svg',
    'assets/media/..mark.svg',
    'assets/media/a..b.png',
    'assets/media/sub/a.png',
    'assets/media/.hidden.png',
    'assets/media/a.png ',
    'assets/media\\a.png',
    'assets/fonts/inter.woff2',
    'sources/references/shot.png',
    '/assets/media/a.png',
    'assets/media/a.exe',
    'assets/media/a.svg.html',
    'assets/media/CON.png'.replace('CON', 'c\u0000n'),
    42,
    null,
  ]) {
    assert.equal(assetItemKindOf(bad), null, String(bad));
  }
});

test('names: the flow-name rules, 1 to 40, invisible and bidi characters refused, not cleaned', () => {
  assert.equal(parseAssetGroupName('  Product   shots '), 'Product shots');
  assert.equal(parseAssetGroupName('x'.repeat(40)), 'x'.repeat(40));
  assert.equal(parseAssetGroupName('x'.repeat(41)), null);
  assert.equal(parseAssetGroupName(''), null);
  assert.equal(parseAssetGroupName('   '), null);
  assert.equal(parseAssetGroupName('Logos‮evil'), null);
  assert.equal(parseAssetGroupName('Lo​gos'), null);
  assert.equal(parseAssetGroupName('Two\nlines'), null);
  assert.equal(parseAssetGroupName(7), null);
});

test('newAssetGroupId: ascii from the name, accents dropped, ß as ss, never a taken id', () => {
  assert.equal(newAssetGroupId('Product shots', new Set()), 'product-shots');
  assert.equal(newAssetGroupId('Straße Fotos', new Set()), 'strasse-fotos');
  assert.equal(newAssetGroupId('Café', new Set(['cafe'])), 'cafe-2');
  assert.equal(newAssetGroupId('!!!', new Set()), 'group');
  assert.equal(newAssetGroupId('日本', new Set(['group'])), 'group-2');
  assert.ok(newAssetGroupId('a'.repeat(90), new Set()).length <= 40);
});

test('no assetGroups key: the logos show as a virtual Logos group, the rest of the files as Other; nothing is written', () => {
  const raw: JsonObject = { version: 1, logos: [{ file: 'assets/logos/mark.svg' }, { file: 'assets/logos/word.png' }] };
  const before = JSON.stringify(raw);
  const { groups, problems } = readAssetGroups({ raw, files: FILES, logos: LOGOS, pdfPages: { 'assets/media/guide.pdf': 12 } });
  assert.deepEqual(problems, []);
  assert.equal(JSON.stringify(raw), before);
  assert.deepEqual(
    groups.map((group) => [group.id, group.name, group.virtual, group.items.map((item) => item.file)]),
    [
      ['logos', 'Logos', true, ['assets/logos/mark.svg', 'assets/logos/word.png']],
      [OTHER_GROUP_ID, 'Other', true, ['assets/media/guide.pdf', 'assets/media/launch.mp4', 'assets/media/shot.webp']],
    ],
  );
  const pdf = groups[1]?.items.find((item) => item.kind === 'pdf');
  assert.deepEqual(pdf, { file: 'assets/media/guide.pdf', kind: 'pdf', bytes: 500_000, pages: 12 });
});

test('no logos and no media: no groups at all (the panel shows its empty state)', () => {
  assert.deepEqual(readAssetGroups({ raw: { version: 1 }, files: new Map(), logos: [] }).groups, []);
});

test('assetGroups as written: order, tiles and items kept; a bad group or item is a problem, never a throw', () => {
  const raw: JsonObject = {
    assetGroups: [
      { id: 'shots', name: 'Product shots', tile: 'l', items: ['assets/media/shot.webp', 'assets/media/launch.mp4', 'assets/media/gone.png', '../../etc/passwd'] },
      { id: 'shots', name: 'Again', items: [] },
      { id: 'Bad Id', name: 'x', items: [] },
      { id: 'guides', name: 'product SHOTS', items: [] },
      { id: 'pdfs', name: 'PDFs', tile: 'xl', items: [] },
      'nope',
      { id: 'logos', name: 'Logos', items: ['assets/logos/mark.svg', 'assets/media/shot.webp'] },
    ],
  };
  const { groups, problems } = readAssetGroups({ raw, files: FILES, logos: LOGOS });
  assert.deepEqual(
    groups.map((group) => [group.id, group.tile, group.items.map((item) => item.file)]),
    [
      ['shots', 'l', ['assets/media/shot.webp', 'assets/media/launch.mp4']],
      ['logos', 'm', ['assets/logos/mark.svg']],
      [OTHER_GROUP_ID, 'm', ['assets/logos/word.png', 'assets/media/guide.pdf']],
    ],
  );
  assert.equal(problems.length, 8);
  assert.ok(problems.some((one) => one.message === 'assets/media/gone.png is missing.'));
  assert.ok(problems.some((one) => one.message === ASSET_GROUP_NAME_TAKEN));
  assert.ok(problems.some((one) => one.message === 'assets/media/shot.webp is already in another group.'));
});

test(`more than ${SYSTEM_ASSET_GROUPS_MAX} groups: the first ${SYSTEM_ASSET_GROUPS_MAX} read, one problem with the count`, () => {
  const raw: JsonObject = { assetGroups: Array.from({ length: 30 }, (_, n) => ({ id: `g${n}`, name: `Group ${n}`, items: [] })) };
  const { groups, problems } = readAssetGroups({ raw, files: new Map(), logos: [] });
  assert.equal(groups.length, SYSTEM_ASSET_GROUPS_MAX);
  assert.deepEqual(problems, [{ entry: 'assetGroups', message: `${ASSET_GROUPS_FULL} 6 more weren't read.` }]);
});

test('assetGroups not a list: a problem, and the logos still show in Other', () => {
  const { groups, problems } = readAssetGroups({ raw: { assetGroups: { a: 1 } }, files: FILES, logos: LOGOS });
  assert.equal(problems.length, 1);
  assert.deepEqual(groups.map((group) => group.id), [OTHER_GROUP_ID]);
});

const group = (over: Partial<AssetGroupInput> = {}): AssetGroupInput => ({ id: 'shots', name: 'Shots', tile: 'm', items: [], ...over });
const FILE_SET = new Set(FILES.keys());

test('parseAssetGroupsInput: strict keys and types', () => {
  assert.deepEqual(parseAssetGroupsInput([group()]), [group()]);
  assert.equal(parseAssetGroupsInput([{ ...group(), extra: 1 }]), null);
  assert.equal(parseAssetGroupsInput([{ ...group(), tile: 'xl' }]), null);
  assert.equal(parseAssetGroupsInput([{ ...group(), items: [1] }]), null);
  assert.equal(parseAssetGroupsInput([{ ...group(), items: 'assets/media/a.png' }]), null);
  assert.equal(parseAssetGroupsInput({}), null);
  assert.equal(parseAssetGroupsInput(Array.from({ length: SYSTEM_ASSET_GROUPS_MAX + 2 }, (_, n) => group({ id: `g${n}` }))), null);
  assert.equal(parseAssetGroupsInput([JSON.parse('{"id":"a","name":"A","tile":"m","items":[],"__proto__":{"x":1}}')]), null);
});

test('checkAssetGroups: the caps, names unique ignoring case and composition, items in one group and in the system', () => {
  assert.equal(checkAssetGroups([group({ items: ['assets/media/shot.webp'] }), group({ id: 'b', name: 'B', items: ['assets/logos/mark.svg'] })], FILE_SET), null);
  assert.deepEqual(checkAssetGroups(Array.from({ length: SYSTEM_ASSET_GROUPS_MAX + 1 }, (_, n) => group({ id: `g${n}`, name: `G${n}` })), FILE_SET), { code: 'invalid', sentence: ASSET_GROUPS_FULL });
  assert.equal(checkAssetGroups(Array.from({ length: SYSTEM_ASSET_GROUPS_MAX }, (_, n) => group({ id: `g${n}`, name: `G${n}` })), FILE_SET), null);
  assert.deepEqual(checkAssetGroups([group({ name: 'Café' }), group({ id: 'b', name: 'CAFÉ' })], FILE_SET), { code: 'invalid', sentence: ASSET_GROUP_NAME_TAKEN });
  assert.deepEqual(checkAssetGroups([group({ name: 'a‮b' })], FILE_SET), { code: 'invalid', sentence: ASSET_GROUP_NAME_SENTENCE });
  assert.deepEqual(checkAssetGroups([group({ items: ['assets/media/shot.webp'] }), group({ id: 'b', name: 'B', items: ['assets/media/shot.webp'] })], FILE_SET), { code: 'invalid', sentence: ASSET_ITEM_TWICE });
  assert.deepEqual(checkAssetGroups([group({ items: ['assets/media/gone.png'] })], FILE_SET), { code: 'stale', sentence: ASSET_ITEM_GONE });
  assert.equal(checkAssetGroups([group({ items: ['assets/media/../../../x.png'] })], FILE_SET)?.code, 'invalid');
  assert.equal(checkAssetGroups([group({ items: ['assets/fonts/inter.woff2'] })], FILE_SET)?.code, 'invalid');
  assert.equal(checkAssetGroups([group({ id: '_other' })], FILE_SET)?.code, 'invalid');
  assert.equal(checkAssetGroups([group(), group()], FILE_SET)?.code, 'invalid');
});

test('withAssetGroups: replaces the list in order, keeps a kept group\'s other keys and every other key of the file', () => {
  const raw: JsonObject = { version: 1, logos: [], assetGroups: [{ id: 'shots', name: 'Old', note: 'agent note', items: [] }, { id: 'gone', name: 'Gone', items: [] }] };
  const next = withAssetGroups(structuredClone(raw), [group({ name: '  New   name ', tile: 'l', items: ['assets/media/shot.webp'] }), group({ id: 'logos', name: 'Logos', items: ['assets/logos/mark.svg'] })]);
  assert.deepEqual(next, {
    version: 1,
    logos: [],
    assetGroups: [
      { id: 'shots', name: 'New name', note: 'agent note', tile: 'l', items: ['assets/media/shot.webp'] },
      { id: 'logos', name: 'Logos', tile: 'm', items: ['assets/logos/mark.svg'] },
    ],
  });
});

test('withGroupItem: the first filing in the virtual Logos group writes it with every logo; other groups append once', () => {
  const absent = withGroupItem({ version: 1 }, 'logos', 'assets/logos/new.svg', LOGOS);
  assert.deepEqual(absent?.assetGroups, [{ id: 'logos', name: 'Logos', tile: 'm', items: ['assets/logos/mark.svg', 'assets/logos/word.png', 'assets/logos/new.svg'] }]);
  assert.equal(withGroupItem({ version: 1 }, 'shots', 'assets/media/a.png', LOGOS), null);
  const raw: JsonObject = { assetGroups: [{ id: 'shots', name: 'Shots', items: ['assets/media/a.png'] }] };
  assert.deepEqual(withGroupItem(structuredClone(raw), 'shots', 'assets/media/b.png', LOGOS)?.assetGroups, [{ id: 'shots', name: 'Shots', items: ['assets/media/a.png', 'assets/media/b.png'] }]);
  assert.deepEqual(withGroupItem(structuredClone(raw), 'shots', 'assets/media/a.png', LOGOS)?.assetGroups, raw.assetGroups);
  assert.equal(withGroupItem(structuredClone(raw), 'gone', 'assets/media/b.png', LOGOS), null);
});

test('describeAssetGroupChanges: the agent is told what changed in plain words, names quoted', () => {
  const { groups } = readAssetGroups({ raw: { version: 1 }, files: FILES, logos: LOGOS });
  assert.equal(
    describeAssetGroupChanges(groups, [group({ id: 'logos', name: 'Brand marks', items: ['assets/logos/mark.svg', 'assets/logos/word.png'] }), group({ name: 'Shots' })]),
    'the asset groups (renamed "Logos" to "Brand marks"; added "Shots")',
  );
  const written = readAssetGroups({ raw: { assetGroups: [{ id: 'a', name: 'A', items: [] }, { id: 'b', name: 'B', items: [] }] }, files: FILES, logos: [] }).groups;
  assert.equal(describeAssetGroupChanges(written, [group({ id: 'b', name: 'B' }), group({ id: 'a', name: 'A', tile: 's' })]), 'the asset groups (set "A" tiles to small; reordered the groups)');
  assert.equal(describeAssetGroupChanges(written, [group({ id: 'a', name: 'A' })]), 'the asset groups (removed "B")');
});

const detailOf = (json: JsonObject, files: [string, number][], pdfPages?: Record<string, number | null>) =>
  buildSystemDetail({
    id: 'acme',
    dir: '/tmp/_systems/acme',
    state: parseSystemState({}, 'acme', '2026-11-19T10:00:00.000Z'),
    systemJson: JSON.stringify(json),
    tokensCss: ':root {\n  --brand: #c2410c;\n  --bg: #ffffff;\n  --fx: var(--brand);\n}\n',
    texts: { 'OVERVIEW.md': '# Acme\n\nA **calm** system for forms.\n' },
    files: files.map(([rel, bytes]) => ({ rel, bytes })),
    build: null,
    ...(pdfPages === undefined ? {} : { pdfPages }),
  });

test('buildSystemDetail: groups and cover from the files; Brand is the only fingerprint a written group moves', () => {
  const json: JsonObject = { version: 1, name: 'Acme', tokens: { '--brand': { group: 'brand' } }, logos: [{ file: 'assets/logos/mark.svg', variant: 'mark' }] };
  const files: [string, number][] = [['assets/logos/mark.svg', 100], ['assets/media/guide.pdf', 900], ['assets/media/a/deep.png', 5]];
  const plain = detailOf(json, files, { 'assets/media/guide.pdf': 4 });
  assert.deepEqual(plain.assetGroups?.map((group) => [group.id, group.items.map((item) => [item.file, item.pages])]), [
    ['logos', [['assets/logos/mark.svg', null]]],
    [OTHER_GROUP_ID, [['assets/media/guide.pdf', 4]]],
  ]);
  assert.deepEqual(plain.cover, { name: 'Acme', description: 'A calm system for forms.', plates: [{ name: '--brand', value: '#c2410c' }, { name: '--bg', value: '#ffffff' }], logo: 'assets/logos/mark.svg', updated: plain.updated });
  const grouped = detailOf({ ...json, assetGroups: [{ id: 'docs', name: 'Docs', tile: 's', items: ['assets/media/guide.pdf'] }] }, files);
  const before = sectionFingerprints(plain);
  const after = sectionFingerprints(grouped);
  const moved = Object.keys(before).filter((section) => before[section as keyof typeof before] !== after[section as keyof typeof after]);
  assert.deepEqual(moved, ['brand']);
  // Only logos and no groups: Brand is what it was before groups existed (media is what moved it above).
  const logosOnly = detailOf(json, [['assets/logos/mark.svg', 100]]);
  const withoutGroups = { ...logosOnly, assetGroups: undefined };
  assert.equal(sectionFingerprints(logosOnly).brand, sectionFingerprints(withoutGroups).brand);
});
