// The asset groups the design system page manages (Phase 4 S1, S5): the name rules, every change as a whole new list,
// the cap, the fixed Logos and Other, the cover rule, the pick checks held to the service's own words, the board's
// video budget held to the service's own choice, the pictures read out of the board, and the cover card.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { AssetGroupInput } from '../../src/shared/api.ts';
import { checkAssetGroups } from '../../src/shared/asset-groups.ts';
import { SYSTEM_ASSET_GROUPS_MAX } from '../../src/shared/limits.ts';
import type { SystemAssetGroup, SystemDetail } from '../../src/shared/types.ts';
import { checkAssetMeta } from '../../src/service/systems/assets.ts';
import { boardVideosOf } from '../../src/service/systems/specimen-html.ts';
import { assetPictures } from '../../src/ui/model/asset-pictures-model.ts';
import {
  ASSET_GROUPS_FULL,
  addGroup,
  canAddGroup,
  coverBlock,
  deleteConsequence,
  deleteGroup,
  groupsCountText,
  inputsOf,
  itemLabel,
  itemName,
  kindOfName,
  moveGroup,
  moveItem,
  moveItemWithin,
  nameCheck,
  needsStaging,
  pickProblem,
  renameGroup,
  setTile,
  shownName,
  stagedTotal,
  savedSentence,
  useAsCover,
  videosOnBoard,
} from '../../src/ui/model/asset-groups-model.ts';
import { coverView } from '../../src/ui/model/cover-model.ts';
import { curlyApostrophes } from '../../src/ui/model/format.ts';

const MB = 1024 * 1024;
const g = (id: string, name: string, items: string[] = [], tile: 's' | 'm' | 'l' = 'm'): AssetGroupInput => ({ id, name, tile, items });
const LIST: AssetGroupInput[] = [g('logos', 'Logos', ['assets/logos/mark.svg']), g('photos', 'Photos', ['assets/media/a.png', 'assets/media/b.png']), g('film', 'Film', ['assets/media/c.mp4'])];
const ok = (change: { ok: boolean }): AssetGroupInput[] => {
  assert.equal(change.ok, true);
  return (change as { ok: true; groups: AssetGroupInput[] }).groups;
};
const sentence = (change: { ok: boolean }): string => {
  assert.equal(change.ok, false);
  return (change as { ok: false; sentence: string }).sentence;
};

// ---- names ----

test('a name is cleaned, and an empty, long, taken or reserved one says what is wrong', () => {
  assert.deepEqual(nameCheck('  Product   shots ', LIST), { name: 'Product shots' });
  assert.deepEqual(nameCheck('   ', LIST), { problem: 'Give the group a name.' });
  assert.equal('problem' in nameCheck('x'.repeat(61), LIST), true);
  assert.deepEqual(nameCheck('photos', LIST), { problem: 'Another group already has that name.' });
  assert.deepEqual(nameCheck('PHOTOS', LIST), { problem: 'Another group already has that name.' });
  assert.equal('problem' in nameCheck('Other', LIST), true);
  assert.equal('problem' in nameCheck('other', LIST), true);
});

test('renaming a group to its own name, in other letters, is allowed', () => {
  assert.deepEqual(nameCheck('PHOTOS', LIST, 'photos'), { name: 'PHOTOS' });
  assert.equal(ok(renameGroup(LIST, 'photos', 'PHOTOS')).find((group) => group.id === 'photos')?.name, 'PHOTOS');
});

test('every list a change makes passes the service rules', () => {
  for (const change of [addGroup(LIST, 'Campaign'), renameGroup(LIST, 'film', 'Videos'), deleteGroup(LIST, 'film'), setTile(LIST, 'photos', 'l'), moveGroup(LIST, 'film', -1), moveItem(LIST, 'assets/media/a.png', 'film'), moveItemWithin(LIST, 'assets/media/a.png', 1), useAsCover(LIST, 'assets/media/a.png')]) {
    const list = ok(change);
    const kept = new Set(['assets/logos/mark.svg', 'assets/media/a.png', 'assets/media/b.png', 'assets/media/c.mp4']);
    assert.equal(checkAssetGroups(list, kept), null);
  }
});

// ---- add, rename, delete ----

test('a new group is added before nothing else moves, empty, with a medium tile and an id of its own', () => {
  const change = addGroup(LIST, 'Campaign');
  const next = ok(change);
  assert.equal(next.length, 4);
  assert.deepEqual(next.slice(0, 3), LIST);
  const made = next[3];
  assert.equal(made?.name, 'Campaign');
  assert.equal(made?.tile, 'm');
  assert.deepEqual(made?.items, []);
  assert.equal(LIST.length, 3, 'the list it was given is untouched');
  assert.equal(new Set(next.map((group) => group.id)).size, 4);
});

test('the 25th group is refused with the cap sentence, never a dead end', () => {
  const full = Array.from({ length: SYSTEM_ASSET_GROUPS_MAX }, (_, i) => g(`g${i}`, `Group ${i}`));
  assert.equal(canAddGroup(full), false);
  assert.equal(sentence(addGroup(full, 'One more')), ASSET_GROUPS_FULL);
  assert.equal(canAddGroup(full.slice(1)), true);
  assert.equal(ok(addGroup(full.slice(1), 'One more')).length, SYSTEM_ASSET_GROUPS_MAX);
  assert.equal(ASSET_GROUPS_FULL, `A design system holds up to ${SYSTEM_ASSET_GROUPS_MAX} asset groups.`);
});

test('Logos and Other cannot be renamed or deleted', () => {
  assert.match(sentence(renameGroup(LIST, 'logos', 'Brand marks')), /fixed group/);
  assert.match(sentence(deleteGroup(LIST, 'logos')), /fixed group/);
  assert.match(sentence(deleteGroup(LIST, '_other')), /no longer in this design system/);
});

test('deleting a group drops its files out of every group, so the service files them under Other', () => {
  const next = ok(deleteGroup(LIST, 'photos'));
  assert.deepEqual(next.map((group) => group.id), ['logos', 'film']);
  const kept = new Set(next.flatMap((group) => group.items));
  assert.equal(kept.has('assets/media/a.png'), false);
  assert.equal(deleteConsequence(2), 'Its 2 files are now in Other.');
  assert.equal(deleteConsequence(1), 'Its 1 file is now in Other.');
  assert.equal(deleteConsequence(0), '');
});

// ---- moving ----

test('an asset moves to the end of another group and out of its old one', () => {
  const next = ok(moveItem(LIST, 'assets/media/a.png', 'film'));
  assert.deepEqual(next.find((group) => group.id === 'film')?.items, ['assets/media/c.mp4', 'assets/media/a.png']);
  assert.deepEqual(next.find((group) => group.id === 'photos')?.items, ['assets/media/b.png']);
});

test('"Move to Other" takes an asset out of every group', () => {
  const next = ok(moveItem(LIST, 'assets/media/a.png', '_other'));
  assert.equal(next.some((group) => group.items.includes('assets/media/a.png')), false);
});

test('a move to a group that is gone says to reload, and a file that is no asset is refused', () => {
  assert.match(sentence(moveItem(LIST, 'assets/media/a.png', 'ghost')), /Reload and try again/);
  assert.match(sentence(moveItem(LIST, 'notes.txt', 'film')), /can’t be put in a group/);
});

test('a group and an asset step earlier or later, and the ends stay put', () => {
  assert.deepEqual(ok(moveGroup(LIST, 'film', -1)).map((group) => group.id), ['logos', 'film', 'photos']);
  assert.deepEqual(ok(moveGroup(LIST, 'logos', -1)).map((group) => group.id), ['logos', 'photos', 'film']);
  assert.deepEqual(ok(moveItemWithin(LIST, 'assets/media/b.png', -1)).find((group) => group.id === 'photos')?.items, ['assets/media/b.png', 'assets/media/a.png']);
  assert.deepEqual(ok(moveItemWithin(LIST, 'assets/media/a.png', -1)).find((group) => group.id === 'photos')?.items, ['assets/media/a.png', 'assets/media/b.png']);
});

test('a tile size is kept per group', () => {
  const next = ok(setTile(LIST, 'photos', 'l'));
  assert.equal(next.find((group) => group.id === 'photos')?.tile, 'l');
  assert.equal(next.find((group) => group.id === 'film')?.tile, 'm');
});

// ---- the cover ----

test('"Use as cover" puts the picture first in Logos, which is what the service reads as the cover', () => {
  const next = ok(useAsCover(LIST, 'assets/media/a.png'));
  assert.deepEqual(next.find((group) => group.id === 'logos')?.items, ['assets/media/a.png', 'assets/logos/mark.svg']);
  assert.equal(next.find((group) => group.id === 'photos')?.items.includes('assets/media/a.png'), false);
});

test('the notice for a new cover says the picture moved to the front of Logos', () => {
  assert.equal(savedSentence('cover', 'hero.png'), 'Moved hero.png to the front of Logos. It\u2019s the cover now.');
});

test('with no Logos group the cover makes one; a group called Logos under another id blocks it, with a reason', () => {
  const none = [g('photos', 'Photos', ['assets/media/a.png'])];
  const made = ok(useAsCover(none, 'assets/media/a.png'));
  assert.equal(made[0]?.id, 'logos');
  assert.equal(made[0]?.name, 'Logos');
  const clash = [g('mine', 'logos', []), g('photos', 'Photos', ['assets/media/a.png'])];
  assert.match(coverBlock(clash) ?? '', /already there under another name/);
  assert.match(sentence(useAsCover(clash, 'assets/media/a.png')), /another name/);
  const full = Array.from({ length: SYSTEM_ASSET_GROUPS_MAX }, (_, i) => g(`g${i}`, `Group ${i}`, i === 0 ? ['assets/media/a.png'] : []));
  assert.equal(coverBlock(full), ASSET_GROUPS_FULL);
});

// ---- what goes to the service ----

test('the list sent to the service names every saved group and never Other', () => {
  const shown: SystemAssetGroup[] = [
    { id: 'logos', name: 'Logos', tile: 'm', virtual: true, items: [{ file: 'assets/logos/mark.svg', kind: 'picture', bytes: 10, pages: null }] },
    { id: '_other', name: 'Other', tile: 'm', virtual: true, items: [{ file: 'assets/media/x.png', kind: 'picture', bytes: 10, pages: null }] },
  ];
  assert.deepEqual(inputsOf(shown), [{ id: 'logos', name: 'Logos', tile: 'm', items: ['assets/logos/mark.svg'] }]);
});

test('the row counts groups that hold something', () => {
  const some = (items: number): SystemAssetGroup => ({ id: `g${items}`, name: 'G', tile: 'm', virtual: false, items: Array.from({ length: items }, (_, i) => ({ file: `assets/media/${i}.png`, kind: 'picture' as const, bytes: 1, pages: null })) });
  assert.equal(groupsCountText([some(0), some(2), some(3)]), '2 groups');
  assert.equal(groupsCountText([some(1)]), '1 group');
  assert.equal(groupsCountText([some(0)]), '');
  assert.equal(groupsCountText(undefined), '');
});

// ---- names are text ----

test('a name never carries bidi or control characters to the screen', () => {
  assert.equal(shownName('safe‮gnp.exe'), 'safegnp.exe');
  assert.equal(itemName('assets/media/a⁦b⁩.png'), 'ab.png');
  assert.equal(/[‪-‮⁦-⁩]/.test(itemLabel({ file: 'assets/media/‮png.exe', kind: 'picture', bytes: 1, pages: null }, 'en')), false);
});

// ---- picking a file: the same words as the service ----

const PICKS: Array<[string, number]> = [
  ['logo.png', 100],
  ['logo.png', 10 * MB + 1],
  ['photo.JPG', 10 * MB],
  ['clip.mp4', 32 * MB],
  ['clip.mp4', 32 * MB + 1],
  ['clip.webm', 1],
  ['guide.pdf', 32 * MB + 1],
  ['guide.pdf', 5 * MB],
  ['anim.gif', 2 * MB],
  ['Inter.woff2', 2000],
  ['notes.md', 20],
  ['notes.docx', 20],
  ['archive.zip', 20],
  ['noextension', 20],
  ['.hidden', 20],
  ['vector.svg', 3 * MB],
];

test('a pick is judged in the service words (type, then size) for every kind of file', () => {
  for (const [name, size] of PICKS) {
    const service = checkAssetMeta(name, 'media', size);
    const mine = pickProblem({ name, size }, { files: 0, bytes: 0 });
    assert.equal(mine, service.ok ? null : curlyApostrophes(service.reason), `${name} at ${size}`);
  }
});

test('the system limits come before a byte is sent: 1,000 files and 256 MB', () => {
  assert.equal(pickProblem({ name: 'a.png', size: 10 }, { files: 1000, bytes: 0 }), 'This design system already holds 1000 files.');
  assert.equal(pickProblem({ name: 'a.png', size: 10 }, { files: 999, bytes: 0 }), null);
  assert.equal(pickProblem({ name: 'a.png', size: 2 * MB }, { files: 0, bytes: 255 * MB }), 'a.png would take this design system over 256 MB of files.');
  assert.equal(pickProblem({ name: 'a.png', size: 1 * MB }, { files: 0, bytes: 255 * MB }), null);
});

test('video and PDF are staged on disk, a picture goes up in memory; the total is the base64 length', () => {
  assert.equal(needsStaging('a.mp4'), true);
  assert.equal(needsStaging('a.WEBM'), true);
  assert.equal(needsStaging('a.pdf'), true);
  assert.equal(needsStaging('a.png'), false);
  assert.equal(stagedTotal(3), 4);
  assert.equal(stagedTotal(4), 8);
  assert.equal(stagedTotal(Buffer.from('hello world').length), Buffer.from('hello world').toString('base64').length);
  assert.equal(kindOfName('x.SVG'), 'picture');
  assert.equal(kindOfName('x'), null);
});

// ---- the board's video budget: the same choice as the service ----

const video = (file: string, mb: number) => ({ file, kind: 'video' as const, bytes: mb * MB, pages: null });
const system = (groups: SystemAssetGroup[]): SystemDetail => ({ assetGroups: groups }) as unknown as SystemDetail;

test('the videos the board plays are the ones the service plays, in group order, up to 32 MB together', () => {
  const cases: SystemAssetGroup[][] = [
    [{ id: 'a', name: 'A', tile: 'm', virtual: false, items: [video('assets/media/1.mp4', 18), video('assets/media/2.mp4', 20), video('assets/media/3.webm', 10)] }],
    [{ id: 'a', name: 'A', tile: 'm', virtual: false, items: [video('assets/media/1.mp4', 33)] }, { id: 'b', name: 'B', tile: 'm', virtual: false, items: [video('assets/media/2.mp4', 32)] }],
    [{ id: 'a', name: 'A', tile: 'm', virtual: false, items: [video('assets/media/1.mp4', 16), video('assets/media/2.mp4', 16), video('assets/media/3.mp4', 1)] }],
    [],
  ];
  for (const groups of cases) assert.deepEqual([...videosOnBoard(groups)], [...boardVideosOf(system(groups))]);
  assert.equal(videosOnBoard(cases[0] ?? []).size, 2, '18 and 10 fit, 20 does not');
});

// ---- pictures out of the board ----

const IMG = (class_: string, data: string) => `<img class="${class_}" src="data:image/svg+xml;base64,${data}" alt="">`;

test('a picture is found by the file name the board prints under it, and only a picture data URL is kept', () => {
  const html = `<div class="dc-card">${IMG('dc-logo', 'QUJD')}<div class="dc-value">mark.svg</div></div>` + `<div class="dc-card">${IMG('dc-logo dc-asset-picture', 'REVG')}<div class="dc-value">hero &amp; co.png</div></div>` + `<div class="dc-card"><img class="dc-logo" src="https://example.com/x.png"><div class="dc-value">remote.png</div></div>` + `<div class="dc-card"><img class="dc-logo" src="data:text/html;base64,QUJD"><div class="dc-value">html.png</div></div>` + `<div class="dc-card"><img class="dc-icon" src="data:image/svg+xml;base64,QUJD"><div class="dc-value">icon.svg</div></div>`;
  const pictures = assetPictures(html);
  assert.equal(pictures.get('mark.svg'), 'data:image/svg+xml;base64,QUJD');
  assert.equal(pictures.get('hero & co.png'), 'data:image/svg+xml;base64,REVG');
  assert.equal(pictures.has('remote.png'), false, 'a remote address is never kept');
  assert.equal(pictures.has('html.png'), false, 'only picture types are kept');
  assert.equal(pictures.has('icon.svg'), false, 'icons have their own reader');
});

test('a picture is never matched to the next card\'s name', () => {
  const html = `${IMG('dc-logo', 'QUJD')}<p>${'x'.repeat(1300)}</p><div class="dc-value">far.png</div>`;
  assert.equal(assetPictures(html).size, 0);
});

// ---- the cover ----

test('the cover is drawn from system data only, with the logo from the board, a name for each plate, and "Updated"', () => {
  const pictures = new Map([['mark.svg', 'data:image/svg+xml;base64,QUJD']]);
  const now = Date.parse('2026-01-02T00:00:00Z');
  const view = coverView({ name: 'Harbor‮', description: 'Calm and warm.', plates: [{ name: '--brand', value: '#2f6f6a' }], logo: 'assets/logos/mark.svg', updated: '2026-01-01T23:00:00Z' }, pictures, now, 'en');
  assert.equal(view.name, 'Harbor');
  assert.equal(view.logo, 'data:image/svg+xml;base64,QUJD');
  assert.equal(view.logoName, 'mark.svg');
  assert.equal(view.updated.startsWith('Updated '), true);
  assert.match(view.ariaLabel, /^Harbor\. Calm and warm\. 1 colour\. Updated /);
});

test('a cover with no logo, or one the board could not draw, keeps its words and says nothing about a picture', () => {
  const now = Date.now();
  for (const logo of [null, 'assets/logos/gone.svg']) {
    const view = coverView({ name: 'Harbor', description: null, plates: [], logo, updated: new Date(now).toISOString() }, new Map(), now, 'en');
    assert.equal(view.logo, null);
    assert.equal(view.logoName, null);
    assert.equal(view.description, null);
  }
});
