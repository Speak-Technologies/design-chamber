// QA of the Mermaid import (owner's case: an integration flow with decisions, retry loops and error paths). The links
// must stay apart: two links that share neither their start nor their end may not be drawn along one line, or an error
// path reads as the loop next to it. And `dc check` must judge and picture the lines the editor draws.
// Mutations that must turn it red: no route given to buildScene in check-rules; no shared-line fault in flow-layout.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { boardFindings, boardModel, lineIndexOf } from '../../../src/shared/board/check-rules.ts';
import { importText } from '../../../src/shared/board/import/index.ts';
import { applyOps } from '../../../src/shared/board/ops.ts';
import { createRouter } from '../../../src/shared/board/route.ts';
import type { BoardFile, BoardPage } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { LOOKS } from './check-rules-fixtures.ts';
import { board, page } from './helpers.ts';
import { TEST_LOOK } from './scene-fixtures.ts';

const ORDER_SYNC = `flowchart TD
  A([Shopify webhook]) --> B[Verify signature] --> C{Signature valid?}
  C -->|No| C1[Return 401]
  C -->|Yes| D[Push to orders queue] --> E[Worker picks up the job] --> F{Already processed?}
  F -->|Yes, same payload| F1([Acknowledge and stop])
  F -->|Yes, payload changed| G2[Update the existing order]
  F -->|No| G[Map the order] --> H{Mapping result}
  H -->|All SKUs found| I[Create sales order]
  H -->|Unknown SKU| J[Create placeholder product]
  H -->|Missing address| K[Ask support for the address]
  H -->|Unsupported currency| L[Send to manual review]
  J --> I
  K --> G
  I --> M{ERP response}
  G2 --> M
  M -->|Created| N[(Store order id)]
  M -->|Conflict| G2
  M -->|Validation error| L
  M -->|Timeout| O[Wait with backoff] --> P{Tries left?}
  P -->|Yes| I
  P -->|No| Q[(Dead letter queue)]
`;

const STEP = (id: string, name: string): string => `  subgraph s_${id} [${name}]
    ${id}[${name} the next batch] --> ${id}q{${name} result}
    ${id}q -->|partial| ${id}p[Keep good rows] --> ${id}ok[${name} complete]
    ${id}q -->|temporary error| ${id}w[Wait and retry] --> ${id}c{Under 3 tries?}
    ${id}c -->|yes| ${id}
    ${id}q -->|ok| ${id}ok
  end
  ${id}c -->|no| fail[(Failure log)]
  ${id}q -->|permanent error| fail
`;
const NIGHTLY = `flowchart TD
  start([Nightly sync]) --> fetch
${STEP('fetch', 'Fetch')}${STEP('load', 'Load')}  fetchok --> load
  loadok --> more{More batches?}
  more -->|yes| fetch
  more -->|no| done([Finished])
  fail --> done
`;

const imported = (text: string): BoardFile => {
  const start = board([page('pg_1', [])]);
  const result = importText(text, { board: start, page: 'pg_1' });
  assert.ok(result.ok, result.ok ? '' : result.message);
  return applyOps(start, result.ops).board;
};

/** Units two axis-aligned lines run along each other (within 3 units). */
const along = (a: readonly { x: number; y: number }[], b: readonly { x: number; y: number }[]): number => {
  let sum = 0;
  for (let n = 1; n < a.length; n += 1) {
    for (let m = 1; m < b.length; m += 1) {
      const [p, q, r, s] = [a[n - 1], a[n], b[m - 1], b[m]] as { x: number; y: number }[] as [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }];
      for (const [u, v] of [['x', 'y'], ['y', 'x']] as const) {
        if (Math.abs(p[u] - q[u]) > 0.5 || Math.abs(r[u] - s[u]) > 0.5 || Math.abs(p[u] - r[u]) > 3) continue;
        sum += Math.max(0, Math.min(Math.max(p[v], q[v]), Math.max(r[v], s[v])) - Math.max(Math.min(p[v], q[v]), Math.min(r[v], s[v])));
      }
    }
  }
  return sum;
};

const sharedLines = (file: BoardFile): string[] => {
  const only = file.pages[0] as BoardPage;
  const route = createRouter(only);
  const zero = { x: 0, y: 0 };
  const links = only.items.filter((item) => item.type === 'connector').map((item) => {
    const ends = item as unknown as { from: { item: string }; to: { item: string }; label?: string };
    return { from: ends.from.item, to: ends.to.item, name: `${ends.from.item}>${ends.to.item} (${ends.label ?? ''})`, points: route(item, zero, zero).points };
  });
  return links.flatMap((a, n) => links.slice(n + 1).flatMap((b) => {
    if (a.from === b.from || a.to === b.to) return [];
    const shared = Math.round(along(a.points, b.points));
    return shared > 60 ? [`${a.name} and ${b.name}: ${shared}`] : [];
  }));
};

describe('an imported integration flow can be followed', () => {
  for (const [name, text] of [['order sync', ORDER_SYNC], ['nightly sync', NIGHTLY]] as const) {
    test(`${name}: links with different starts and ends are not drawn on one line`, () => {
      assert.equal(sharedLines(imported(text)).join('\n'), '');
    });

    test(`${name}: dc check judges the lines the editor draws, so it reports none through a shape`, () => {
      const file = imported(text);
      const crossing = boardFindings(boardModel(file, TEST_LOOK), LOOKS, lineIndexOf(serializeBoard(file))).filter((finding) => finding.code === 'board-connector-crosses');
      assert.equal(crossing.map((finding) => finding.board?.ids.join(' ')).join('; '), '');
    });
  }
});
