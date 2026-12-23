// serializeBoard (whiteboard technical design AD-4, AD-5): the canonical form is stable through a round trip, has one
// item per line, keeps unknown keys in their order after the known ones, and uses LF with a trailing newline.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { parseBoard } from '../../../src/shared/board/parse.ts';
import { serializeBoard, serializeItem } from '../../../src/shared/board/serialize.ts';
import { board, page, parsed, randomBoard, text } from './helpers.ts';

describe('serializeBoard', () => {
  test('serialize(parse(serialize(b))) === serialize(b) over 200 seeded boards', () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const once = serializeBoard(parsed(randomBoard(seed)));
      assert.equal(serializeBoard(parsed(once)), once, `seed ${seed}`);
    }
  });

  test('parse then serialize loses nothing: unknown keys and types read back equal', () => {
    for (let seed = 1; seed <= 100; seed += 1) {
      const original = randomBoard(seed);
      assert.deepEqual(parsed(serializeBoard(parsed(original))), original, `seed ${seed}`);
    }
  });

  test('one item per line, under its page', () => {
    const value = parsed(board([page('p1', [{ id: 'a', type: 'sticky', text: 'one\ntwo' }, { id: 'm', type: 'mindmap', root: { id: 't', text: 'x', children: [{ id: 't2', text: 'y' }] } }]), page('p2', [])]));
    const out = serializeBoard(value);
    const lines = out.split('\n');
    assert.equal(lines.filter((line) => line.includes('"id":"a"')).length, 1);
    assert.equal(lines.filter((line) => line.includes('"id":"m"') && line.includes('"id":"t2"')).length, 1, 'topics stay on their map line');
    assert.equal(
      out,
      [
        '{',
        '  "schema": "design-chamber/board@1",',
        '  "pages": [',
        '    {',
        '      "id": "p1",',
        '      "title": "Page p1",',
        '      "items": [',
        '        {"id":"a","type":"sticky","text":"one\\ntwo"},',
        '        {"id":"m","type":"mindmap","root":{"id":"t","text":"x","children":[{"id":"t2","text":"y"}]}}',
        '      ]',
        '    },',
        '    {',
        '      "id": "p2",',
        '      "title": "Page p2",',
        '      "items": []',
        '    }',
        '  ]',
        '}',
        '',
      ].join('\n'),
    );
  });

  test('known keys in the fixed order, then unknown keys in their own order', () => {
    assert.equal(serializeItem({ zeta: 1, text: 'x', alpha: 2, type: 'sticky', x: 5, id: 'a', lock: true }), '{"id":"a","type":"sticky","x":5,"text":"x","lock":true,"zeta":1,"alpha":2}');
    assert.equal(serializeItem({ beam: 1, id: 'h', type: 'hologram', x: 1, aardvark: 2 }), '{"id":"h","type":"hologram","x":1,"beam":1,"aardvark":2}');
    const value = parsed(text({ zz: 1, pages: [{ items: [], late: true, title: 'T', id: 'p' }], aa: 2, schema: 'design-chamber/board@1' }));
    const out = serializeBoard(value);
    assert.ok(out.indexOf('"schema"') < out.indexOf('"pages"'));
    assert.ok(out.indexOf('"zz"') < out.indexOf('"aa"'), 'unknown top-level keys keep their order');
    assert.ok(out.indexOf('"items"') < out.indexOf('"late"'));
  });

  test('LF only, a trailing newline, no BOM, and a file the parser reads', () => {
    const out = serializeBoard(parsed(`\ufeff${text(randomBoard(7))}`.replace(/\n/g, '\r\n')));
    assert.ok(!out.includes('\r'));
    assert.ok(out.endsWith('}\n'));
    assert.notEqual(out.charCodeAt(0), 0xfeff);
    assert.ok(parseBoard(out).ok);
  });
});
