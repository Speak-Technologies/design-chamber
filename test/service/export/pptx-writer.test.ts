// WP-D, AD-6, B15-3 (phase-3-technical §17): the PPTX package is closed (every part has a content type,
// every relationship target exists), slide ids are unique from 256, the slide size follows the viewport
// within the format's bounds, each slide's title sits under its picture, the alt text is set, notes
// exist only when asked for, slide links jump to slides that exist, every text is cleaned and escaped,
// the properties hold only the title, and pictures are read one at a time while the ZIP is written.

import assert from 'node:assert/strict';
import os from 'node:os';
import { describe, test } from 'node:test';

import { PPTX_NOTES_MAX, PPTX_SLIDE_EMU_MIN, PPTX_SLIDE_LONG_EMU, PPTX_SLIDES_MAX, PPTX_TITLE_MAX } from '../../../src/shared/limits.ts';
import { buildPptxEntries, FIRST_SLIDE_ID, notesLines, pictureRect, PptxError, slideSize, xmlText } from '../../../src/service/export/pptx-writer.ts';
import { closureProblems, deck, pack, relsOf, slide, solidPng, text, wellFormed } from './pptx-fixtures.ts';

describe('package structure', () => {
  test('closed: every part has a content type, every relationship target exists, nothing is orphaned', async () => {
    for (const notes of [true, false]) {
      const { parts, cleanup } = await pack(deck({ notes }));
      try {
        assert.deepEqual(closureProblems(parts), [], `notes ${notes}`);
        for (const [name, data] of parts) if (name.endsWith('.xml') || name.endsWith('.rels')) assert.ok(wellFormed(data.toString('utf8')), `${name} is well formed`);
        const names = [...parts.keys()];
        assert.equal(names[0], '[Content_Types].xml', 'content types come first');
        for (const name of names) assert.ok(!name.startsWith('/') && !name.split('/').includes('..') && !name.includes('\\'), `a plain part name: ${name}`);
      } finally {
        await cleanup();
      }
    }
  });

  test('the closure check sees a missing Override and a dangling target', async () => {
    const { parts, cleanup } = await pack(deck());
    try {
      const broken = new Map(parts);
      broken.set('[Content_Types].xml', Buffer.from(text(parts, '[Content_Types].xml').replace(/<Override PartName="\/ppt\/slides\/slide2\.xml"[^>]*\/>/, '')));
      assert.ok(closureProblems(broken).some((problem) => problem.includes('ppt/slides/slide2.xml')));
      const dangling = new Map(parts);
      dangling.delete('ppt/media/image1.png');
      assert.ok(closureProblems(dangling).some((problem) => problem.includes('ppt/media/image1.png')));
    } finally {
      await cleanup();
    }
  });

  test('slide ids are unique from 256 and each names a slide relationship', async () => {
    const { parts, cleanup } = await pack(deck());
    try {
      const presentation = text(parts, 'ppt/presentation.xml');
      const ids = [...presentation.matchAll(/<p:sldId id="(\d+)" r:id="(rId\d+)"\/>/g)];
      assert.deepEqual(ids.map((match) => Number(match[1])), [FIRST_SLIDE_ID, FIRST_SLIDE_ID + 1, FIRST_SLIDE_ID + 2]);
      const rels = relsOf(text(parts, 'ppt/_rels/presentation.xml.rels'));
      assert.deepEqual(ids.map((match) => rels.find((rel) => rel.id === match[2])?.target), ['slides/slide1.xml', 'slides/slide2.xml', 'slides/slide3.xml'], 'in deck order');
      assert.match(presentation, /<p:sldMasterId id="2147483648" r:id="rId1"\/>/);
    } finally {
      await cleanup();
    }
  });

  test('properties hold the design title only: no path, no user, our name as the application', async () => {
    const { parts, cleanup } = await pack(deck({ title: 'Shop & <Friends> "2"' }));
    try {
      const core = text(parts, 'docProps/core.xml');
      assert.match(core, /<dc:title>Shop &amp; &lt;Friends&gt; &quot;2&quot;<\/dc:title>/);
      assert.match(core, /<dcterms:created xsi:type="dcterms:W3CDTF">2026-12-19T10:00:00Z<\/dcterms:created>/);
      assert.doesNotMatch(core, /creator|lastModifiedBy|keywords|description/);
      const app = text(parts, 'docProps/app.xml');
      assert.match(app, /<Application>Design Chamber<\/Application>/);
      assert.match(app, /<Slides>3<\/Slides>/);
      const all = [...parts.entries()].filter(([name]) => !name.endsWith('.png')).map(([, data]) => data.toString('utf8')).join('\n');
      assert.ok(!all.includes(os.homedir()), 'no home path anywhere');
    } finally {
      await cleanup();
    }
  });
});

describe('slide size', () => {
  test('16:9 and 16:10 landscape, a tall phone, and an extreme strip clamped and letterboxed', () => {
    assert.deepEqual(slideSize(1280, 720), { cx: 12_192_000, cy: 6_858_000, letterboxed: false });
    assert.deepEqual(slideSize(1920, 1080), { cx: 12_192_000, cy: 6_858_000, letterboxed: false });
    assert.deepEqual(slideSize(1280, 800), { cx: 12_192_000, cy: 7_620_000, letterboxed: false });
    assert.deepEqual(slideSize(390, 844), { cx: Math.round((12_192_000 * 390) / 844), cy: 12_192_000, letterboxed: false });
    assert.deepEqual(slideSize(100, 4000), { cx: PPTX_SLIDE_EMU_MIN, cy: PPTX_SLIDE_LONG_EMU, letterboxed: true });
    assert.deepEqual(slideSize(4000, 100), { cx: PPTX_SLIDE_LONG_EMU, cy: PPTX_SLIDE_EMU_MIN, letterboxed: true });
    for (const [w, h] of [[1, 1], [1, 20_000], [20_000, 1], [390, 844]] as const) {
      const size = slideSize(w, h);
      for (const side of [size.cx, size.cy]) assert.ok(Number.isInteger(side) && side >= PPTX_SLIDE_EMU_MIN && side <= 51_206_400, `${w}x${h}`);
    }
  });

  test('the picture fills the slide unless letterboxed, then it is centred with its own aspect', () => {
    assert.deepEqual(pictureRect(slideSize(1280, 720), 1280, 720), { x: 0, y: 0, cx: 12_192_000, cy: 6_858_000 });
    const tall = pictureRect(slideSize(100, 4000), 100, 4000);
    assert.equal(tall.cy, PPTX_SLIDE_LONG_EMU);
    assert.equal(tall.cx, Math.round((100 * PPTX_SLIDE_LONG_EMU) / 4000));
    assert.equal(tall.x, Math.round((PPTX_SLIDE_EMU_MIN - tall.cx) / 2));
  });

  test('sldSz in the file is the viewport aspect', async () => {
    const { parts, cleanup } = await pack(deck({ cssWidth: 390, cssHeight: 844 }));
    try {
      assert.match(text(parts, 'ppt/presentation.xml'), new RegExp(`<p:sldSz cx="${Math.round((12_192_000 * 390) / 844)}" cy="12192000"/>`));
    } finally {
      await cleanup();
    }
  });
});

describe('slides', () => {
  test('the title placeholder comes first and the full-bleed picture after it, with the alt text', async () => {
    const { parts, cleanup } = await pack(deck({ title: 'Shop' }));
    try {
      const xml = text(parts, 'ppt/slides/slide1.xml');
      const title = xml.indexOf('<p:ph type="title"/>');
      const picture = xml.indexOf('<p:pic>');
      assert.ok(title > 0 && picture > title, 'the picture is drawn over the title');
      assert.match(xml, /<a:t>Cart<\/a:t>/);
      assert.match(xml, /descr="Shop, Cart"/);
      assert.match(xml, /<p:pic>.*<a:xfrm><a:off x="0" y="0"\/><a:ext cx="12192000" cy="6858000"\/><\/a:xfrm>/, 'full bleed');
      assert.match(xml, /<a:blip r:embed="rId2"\/>/);
      assert.equal(relsOf(text(parts, 'ppt/slides/_rels/slide1.xml.rels')).find((rel) => rel.id === 'rId2')?.target, '../media/image1.png');
      // The title's band is inside the picture, so nothing of it shows.
      const off = /<p:sp><p:nvSpPr><p:cNvPr id="2"[^]*?<a:off x="(\d+)" y="(\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"\/>/.exec(xml);
      assert.ok(off);
      const [x, y, cx, cy] = off.slice(1).map(Number) as [number, number, number, number];
      assert.ok(x >= 0 && y >= 0 && x + cx <= 12_192_000 && y + cy <= 6_858_000);
    } finally {
      await cleanup();
    }
  });

  test('a slide whose picture failed says so, keeps its title, and has no image', async () => {
    const { parts, cleanup } = await pack(deck({ slides: [slide('Cart'), slide('Payment', { picture: null })] }));
    try {
      const xml = text(parts, 'ppt/slides/slide2.xml');
      assert.doesNotMatch(xml, /<p:pic>/);
      assert.match(xml, /<a:t>Couldn&apos;t render Payment at Laptop<\/a:t>/);
      assert.match(xml, /<a:t>Payment<\/a:t>/);
      assert.ok(!parts.has('ppt/media/image2.png'));
      assert.ok(relsOf(text(parts, 'ppt/slides/_rels/slide2.xml.rels')).every((rel) => !rel.type.endsWith('/image')));
      assert.deepEqual(closureProblems(parts), []);
    } finally {
      await cleanup();
    }
  });

  test('notes: title, a blank line, the description; none of it when notes are off', async () => {
    const on = await pack(deck({ notes: true }));
    try {
      const notes = text(on.parts, 'ppt/notesSlides/notesSlide1.xml');
      assert.match(notes, /<a:p><a:r><a:rPr lang="en-US" dirty="0"\/><a:t>Cart<\/a:t><\/a:r><\/a:p><a:p><a:endParaRPr lang="en-US" dirty="0"\/><\/a:p><a:p><a:r><a:rPr lang="en-US" dirty="0"\/><a:t>What is in the bag\.<\/a:t>/);
      assert.equal(relsOf(text(on.parts, 'ppt/slides/_rels/slide1.xml.rels')).find((rel) => rel.type.endsWith('/notesSlide'))?.target, '../notesSlides/notesSlide1.xml');
      assert.match(text(on.parts, 'ppt/presentation.xml'), /<p:notesMasterIdLst>/);
      assert.match(text(on.parts, 'docProps/app.xml'), /<Notes>3<\/Notes>/);
    } finally {
      await on.cleanup();
    }
    const off = await pack(deck({ notes: false }));
    try {
      assert.deepEqual([...off.parts.keys()].filter((name) => /notes/i.test(name)), []);
      assert.doesNotMatch(text(off.parts, 'ppt/presentation.xml'), /notesMaster/);
      assert.doesNotMatch(text(off.parts, '[Content_Types].xml'), /notes/i);
      assert.ok(relsOf(text(off.parts, 'ppt/slides/_rels/slide1.xml.rels')).every((rel) => !rel.type.endsWith('/notesSlide')));
      assert.doesNotMatch(text(off.parts, 'ppt/slides/slide1.xml'), /What is in the bag/, 'the description is only ever in the notes');
    } finally {
      await off.cleanup();
    }
  });

  test('notesLines: lines kept, runs of blank lines folded, the whole within the notes cap', () => {
    assert.deepEqual(notesLines('Cart', ''), ['Cart']);
    assert.deepEqual(notesLines('Cart', 'One\r\n\r\n\r\n  Two  \tthree'), ['Cart', '', 'One', '', 'Two three']);
    const long = notesLines('Cart', 'x'.repeat(10_000));
    assert.ok(long.join('\n').length <= PPTX_NOTES_MAX);
  });
});

describe('slide links (B15-3)', () => {
  test('a link becomes a clickable transparent hotspot that jumps to an existing slide', async () => {
    const { parts, cleanup } = await pack(deck());
    try {
      const xml = text(parts, 'ppt/slides/slide1.xml');
      const hotspot = /<p:cNvPr id="(\d+)" name="Link \d+"><a:hlinkClick r:id="(rId\d+)" action="ppaction:\/\/hlinksldjump"\/><\/p:cNvPr>[^]*?<\/p:sp>/.exec(xml);
      assert.ok(hotspot, 'a hotspot with a slide jump');
      assert.match(hotspot[0], /<a:alpha val="0"\/>/, 'filled at full transparency, so the click lands');
      assert.match(hotspot[0], /<a:ln><a:noFill\/><\/a:ln>/);
      // 1280 css px → 12 192 000 EMU: 9525 EMU a px.
      assert.match(hotspot[0], /<a:off x="952500" y="952500"\/><a:ext cx="1905000" cy="381000"\/>/);
      assert.ok(xml.indexOf('<p:pic>') < xml.indexOf('name="Link'), 'over the picture');
      const rel = relsOf(text(parts, 'ppt/slides/_rels/slide1.xml.rels')).find((entry) => entry.id === hotspot[2]);
      assert.equal(rel?.target, 'slide2.xml');
      assert.ok(rel?.type.endsWith('/slide'));
      assert.ok(parts.has('ppt/slides/slide2.xml'));
      const back = relsOf(text(parts, 'ppt/slides/_rels/slide2.xml.rels')).find((entry) => entry.type.endsWith('/slide'));
      assert.equal(back?.target, 'slide1.xml');
    } finally {
      await cleanup();
    }
  });

  test('a link to its own slide or outside the picture is dropped; two links to one slide share one relationship', async () => {
    const { parts, cleanup } = await pack(
      deck({
        slides: [
          slide('Cart', {
            links: [
              { rect: { x: 0, y: 0, width: 10, height: 10 }, slide: 0 },
              { rect: { x: 2000, y: 0, width: 10, height: 10 }, slide: 1 },
              { rect: { x: 10, y: 10, width: 10, height: 10 }, slide: 1 },
              { rect: { x: 30, y: 30, width: 10, height: 10 }, slide: 1 },
            ],
          }),
          slide('Payment'),
        ],
      }),
    );
    try {
      const xml = text(parts, 'ppt/slides/slide1.xml');
      assert.equal((xml.match(/hlinkClick/g) ?? []).length, 2);
      assert.equal(relsOf(text(parts, 'ppt/slides/_rels/slide1.xml.rels')).filter((rel) => rel.type.endsWith('/slide')).length, 1);
      assert.deepEqual(closureProblems(parts), []);
    } finally {
      await cleanup();
    }
  });

  test('shape ids are unique on every slide', async () => {
    const { parts, cleanup } = await pack(deck());
    try {
      for (const [name, data] of parts) {
        if (!/^ppt\/slides\/slide\d+\.xml$/.test(name)) continue;
        const ids = [...data.toString('utf8').matchAll(/<p:cNvPr id="(\d+)"/g)].map((match) => match[1]);
        assert.equal(new Set(ids).size, ids.length, name);
      }
    } finally {
      await cleanup();
    }
  });
});

describe('text', () => {
  test('xmlText escapes, strips what XML 1.0 forbids and bidi controls, collapses space, caps without splitting a pair', () => {
    assert.equal(xmlText('a & b < c > "d" \'e\''), 'a &amp; b &lt; c &gt; &quot;d&quot; &apos;e&apos;');
    assert.equal(xmlText('a\u0000\u0001\u0008b'), 'ab');
    assert.equal(xmlText('a\u000b\u000c\u001fb'), 'ab');
    assert.equal(xmlText('a￾￿b'), 'ab');
    assert.equal(xmlText('a‮b⁦c⁩d‏e؜f'), 'abcdef');
    assert.equal(xmlText('a\ud800b\udc00c'), 'abc', 'lone surrogates');
    assert.equal(xmlText('  two\n\tlines  '), 'two lines');
    assert.equal(xmlText('x'.repeat(500)).length, PPTX_TITLE_MAX);
    const emoji = `${'x'.repeat(PPTX_TITLE_MAX - 1)}😀`;
    assert.equal(xmlText(emoji), 'x'.repeat(PPTX_TITLE_MAX - 1), 'never half an emoji');
    assert.equal(xmlText('日本語の画面'), '日本語の画面');
  });

  test('hostile titles stay text in every part', async () => {
    const hostile = '</a:t></a:r><a:r><a:t>pwn"/><x y="';
    const { parts, cleanup } = await pack(deck({ title: hostile, slides: [slide(hostile, { alt: hostile, description: hostile })] }));
    try {
      for (const [name, data] of parts) if (name.endsWith('.xml')) assert.ok(wellFormed(data.toString('utf8')), name);
      assert.doesNotMatch(text(parts, 'ppt/slides/slide1.xml'), /<x y=/);
    } finally {
      await cleanup();
    }
  });
});

describe('limits and reading', () => {
  test('no slides, too many slides, or a link to a slide not in the deck is refused', () => {
    assert.throws(() => buildPptxEntries(deck({ slides: [] })), PptxError);
    assert.throws(() => buildPptxEntries(deck({ slides: Array.from({ length: PPTX_SLIDES_MAX + 1 }, (_, n) => slide(`S${n}`)) })), PptxError);
    assert.doesNotThrow(() => buildPptxEntries(deck({ slides: Array.from({ length: PPTX_SLIDES_MAX }, (_, n) => slide(`S${n}`)) })));
    assert.throws(() => buildPptxEntries(deck({ slides: [slide('Cart', { links: [{ rect: { x: 0, y: 0, width: 1, height: 1 }, slide: 1 }] })] })), PptxError);
  });

  test('pictures are read when the ZIP writer reaches them, one at a time, never up front', async () => {
    let reading = 0;
    let most = 0;
    const reads: string[] = [];
    const lazy = (name: string) => ({
      read: async () => {
        reading += 1;
        most = Math.max(most, reading);
        reads.push(name);
        await new Promise((resolve) => setImmediate(resolve));
        reading -= 1;
        return solidPng(8, 8, [0, 0, 255]);
      },
    });
    const value = deck({ slides: [slide('A', { picture: lazy('A') }), slide('B', { picture: lazy('B') }), slide('C', { picture: lazy('C') })] });
    const entries = buildPptxEntries(value);
    assert.deepEqual(reads, [], 'building the entries reads no picture');
    assert.deepEqual(entries.filter((entry) => entry.name.startsWith('ppt/media/')).map((entry) => entry.name), ['ppt/media/image1.png', 'ppt/media/image2.png', 'ppt/media/image3.png']);
    const { parts, cleanup } = await pack(value);
    try {
      assert.deepEqual(reads, ['A', 'B', 'C']);
      assert.equal(most, 1);
      assert.deepEqual(parts.get('ppt/media/image2.png'), solidPng(8, 8, [0, 0, 255]));
    } finally {
      await cleanup();
    }
  });
});
