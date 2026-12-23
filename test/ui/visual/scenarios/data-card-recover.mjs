// Visual scenario for the DataCard's recovery (documentation/specs/phase-4-data.md BD-4): OpenChamber starts with a chat
// open, the card mounts before the local service is up and says it is not responding, then the service comes up. The
// card must recover by itself (the change feed's first answer after an outage is a reset that asks for one read), and
// afterwards a flood of changes is still one read, and an idle card asks for nothing.

const CARD = (slug, part) => ({ name: 'DataCard', args: { slug, part } });
const DATA = 'window.frames[0].__dcFake.data';
const PICTURE = 'GET /data/:slug/parts/:part/picture';
const QUERY = 'POST /data/:slug/query';
const PAGE = 'GET /data/:slug';
const CHANGES = 'GET /changes';
const DOWN = { status: 500, body: { error: 'internal', message: 'The local service didn’t answer.' } };
const READY = '.dcb-data[data-state=ready] .dcb-data-pic[data-state=ready] img';

const text = (p, sel) => p.guest(`return doc.querySelector(${JSON.stringify(sel)})?.textContent ?? null`);

export const run = async (helpers) => {
  const { check, checkSoon, openPage } = helpers;
  const base = 'datacard-recover-480-dark';
  console.log(base);
  const routes = { [PICTURE]: DOWN, [PAGE]: DOWN, [QUERY]: DOWN, [CHANGES]: DOWN };
  const p = await openPage({ surface: 'block', width: 480, height: 700, theme: 'dark', label: base, routes });
  await p.waitFor('return !!doc.documentElement.dataset.dcForm', 'the block frame to start');
  await p.host(`${DATA}.seed()`);
  await p.setBlock(CARD('store-performance', 'revenue'));
  await checkSoon(async () => /isn’t responding/.test((await text(p, '.dcb-notice-text')) ?? ''), `${base}: the service down at mount says so`);
  await p.shot(`${base}-1-down`);

  // The service comes up: the feed reconnects and its first answer asks for one read.
  for (const key of [PICTURE, PAGE, QUERY, CHANGES]) await p.route(key, null);
  await checkSoon(async () => !!(await p.guest(`return !!doc.querySelector(${JSON.stringify(READY)})`)), `${base}: the card recovers by itself once the service is up`, 20000);
  await p.shot(`${base}-2-recovered`);
  await p.settle(1200);
  const drawn = await p.host(`${DATA}.pictureCount()`);
  check(drawn === 1, `${base}: recovering took one picture (${drawn})`);

  // Still one read for a flood of changes.
  for (let i = 1; i <= 8; i += 1) await p.host(`${DATA}.agentWrite('store-performance', 'Store performance', { nudge: ${i * 10} })`);
  await p.settle(1500);
  const after = await p.host(`${DATA}.pictureCount()`);
  check(after === drawn + 1, `${base}: eight changes in a burst drew one more picture, not eight (${after - drawn})`);

  // Idle: nothing asks but the feed.
  const [p0, q0] = [await p.routeHits(PICTURE), await p.routeHits(QUERY)];
  await p.settle(8000);
  const idle = [(await p.routeHits(PICTURE)) - p0, (await p.routeHits(QUERY)) - q0];
  check(idle[0] === 0 && idle[1] === 0, `${base}: idle for 8 s asks for no picture and no query (${idle.join(', ')})`);
  await p.close();
};
