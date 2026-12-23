// Writes src/ui/whiteboard/emoji/emoji-data.generated.ts, the emoji picker's list: each emoji's character, English name,
// search words, group, and whether it takes a skin tone. Run it after updating the source:
//
//   npm install emojibase-data --prefix /tmp/emoji-src      (a scratch folder, never this repo)
//   node scripts/gen-emoji-data.mjs /tmp/emoji-src/node_modules/emojibase-data
//
// The source is the `emojibase-data` package (MIT, https://github.com/milesj/emojibase). Its English names come from the
// Unicode Consortium's emoji data files and its search words from the Unicode CLDR annotations, both under the Unicode
// licence (https://www.unicode.org/license.txt). The package is only read here, to make the committed file: it is not a
// dependency of the extension. The file is plain data, so the picker works offline and draws nothing of its own (the
// emoji itself is drawn by the computer's own emoji font).
//
// What is kept: every emoji of the nine picker groups in their Unicode order, without its skin tone variants (the picker
// puts the tone in itself: see `withTone` in src/ui/model/board/emoji-model.ts) and without the "component" characters
// (the tone swatches, hair pieces) that are not emoji on their own. A tone is flagged only when putting it after the
// first character gives exactly what the source lists for all five tones; the rest (a couple holding hands in two tones)
// stay as they are. Names are lower case, search words are the source's tags that the name does not already say, at
// most `WORDS_MAX` of them.

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WORDS_MAX = 5;
/** Emoji releases from this one on carry their release, so the picker can leave out what the computer cannot draw. */
const NEW_FROM = 13;
const TONES = ['\u{1F3FB}', '\u{1F3FC}', '\u{1F3FD}', '\u{1F3FE}', '\u{1F3FF}'];
const VS16 = '️';

/** The character with the tone after its first code point (a variation selector there goes: the tone replaces it). */
const toned = (char, tone) => {
  const chars = [...char];
  const first = chars[0];
  let rest = chars.slice(1);
  if (rest[0] === VS16) rest = rest.slice(1);
  return `${first}${tone}${rest.join('')}`;
};

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = process.argv[2];
if (dir === undefined) {
  process.stderr.write('Usage: node scripts/gen-emoji-data.mjs <path to emojibase-data>\n');
  process.exit(1);
}
const data = JSON.parse(await readFile(path.join(dir, 'en', 'data.json'), 'utf8'));
const messages = JSON.parse(await readFile(path.join(dir, 'en', 'messages.json'), 'utf8'));
const meta = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'));

const pickable = messages.groups.filter((group) => group.key !== 'component').sort((a, b) => a.order - b.order);
const groupIndex = new Map(pickable.map((group, index) => [group.order, index]));
const GROUP_NAMES = ['Smileys and emotion', 'People and body', 'Animals and nature', 'Food and drink', 'Travel and places', 'Activities', 'Objects', 'Symbols', 'Flags'];
if (pickable.length !== GROUP_NAMES.length) throw new Error(`expected ${GROUP_NAMES.length} groups, the source has ${pickable.length}`);

const clean = (text) => text.replace(/[\t\n\r|]/g, ' ').replace(/\s+/g, ' ').trim();
const rows = pickable.map(() => []);
let toneable = 0;
const seen = new Set();
for (const entry of [...data].sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9))) {
  if (typeof entry.group !== 'number' || !groupIndex.has(entry.group) || typeof entry.emoji !== 'string' || entry.emoji === '') continue;
  if (seen.has(entry.emoji)) continue;
  seen.add(entry.emoji);
  const name = clean(entry.label).toLowerCase();
  const said = new Set(name.split(/[^\p{L}\p{N}]+/u));
  const words = [];
  for (const tag of entry.tags ?? []) {
    const word = clean(String(tag)).toLowerCase();
    if (word.length < 3 || said.has(word) || words.includes(word) || /\d/.test(word)) continue;
    words.push(word);
    if (words.length >= WORDS_MAX) break;
  }
  let tone = false;
  if (Array.isArray(entry.skins) && entry.skins.length === 5) {
    const listed = [...entry.skins].sort((a, b) => a.tone - b.tone).map((skin) => skin.emoji);
    tone = TONES.every((t, i) => toned(entry.emoji, t) === listed[i]);
    if (tone) toneable += 1;
  }
  // The flags: "t" for a skin tone, and "v15.1" (the emoji release) for an emoji newer than most computers' emoji fonts.
  const flags = [tone ? 't' : '', entry.version >= NEW_FROM ? `v${entry.version}` : ''].filter(Boolean).join(' ');
  rows[groupIndex.get(entry.group)].push([entry.emoji, name, words.join(' '), flags].join('\t').replace(/\t+$/, ''));
}

const packed = rows.map((list) => list.join('\n'));
const count = rows.reduce((total, list) => total + list.length, 0);
const text = [
  '// Written by scripts/gen-emoji-data.mjs: do not edit by hand.',
  `// Source: emojibase-data ${meta.version} (MIT), English names from the Unicode emoji data files and search words from the Unicode CLDR`,
  '// annotations (Unicode licence, https://www.unicode.org/license.txt). The emoji picker reads it with `emojiList` in',
  '// src/ui/model/board/emoji-model.ts.',
  '',
  'export const EMOJI_SOURCE = ' + JSON.stringify(`emojibase-data ${meta.version}`) + ';',
  '',
  "/** The picker's groups, in order. */",
  'export const EMOJI_GROUP_NAMES: readonly string[] = ' + JSON.stringify(GROUP_NAMES) + ';',
  '',
  '/**',
  ' * One text per group, one emoji per line: the character, the name, the search words (spaces between) and the flags',
  ' * ("t": takes a skin tone; "v15.1": added in that emoji release, for releases from 13), separated by tabs.',
  ' */',
  'export const EMOJI_PACKED: readonly string[] = ' + JSON.stringify(packed, null, 2) + ';',
  '',
].join('\n');

const out = path.join(here, '..', 'src', 'ui', 'whiteboard', 'emoji', 'emoji-data.generated.ts');
await writeFile(out, text);
process.stdout.write(`Wrote ${path.relative(process.cwd(), out)}: ${count} emoji (${toneable} with a skin tone), ${Buffer.byteLength(text)} bytes\n`);
