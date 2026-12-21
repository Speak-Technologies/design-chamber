// A slow design (1.5 s before it answers) that the agent rewrites on a healthy page, where blob frames work, must stay a blob
// frame: the frame it replaces fires a stale `load` right after the new document is set, which must not start the 0.6 s wait
// (QA round 1 of fix/frame-feed-srcdoc, issue #54: it did, and the design was restarted as srcdoc and the page kept srcdoc).
const PAGE = 'invoice-template';
const html = `<!doctype html><html><head><title>qa</title><script>var t = Date.now(); while (Date.now() - t < 1500) {}</script></head><body><h1>slow</h1></body></html>`;
const routesFor = (key) => ({
  'GET /designs/:slug/render': { status: 200, body: { key, chunks: 1, bytes: html.length, title: 'qa', missing: [], blocked: [], external: [], warnings: [] } },
  'GET /designs/:slug/render/chunk': { status: 200, body: html },
});
const WATCH = 'win.__seen = []; win.__t0 = performance.now(); new MutationObserver((list) => { for (const m of list) { const f = m.target; if (f.matches?.("iframe.dc-frame")) win.__seen.push(Math.round(performance.now() - win.__t0) + ":" + m.attributeName + ":" + (f.getAttribute(m.attributeName) ?? "-").slice(0, 5)); if (f.matches?.(".dc-board")) win.__seen.push(Math.round(performance.now() - win.__t0) + ":state:" + f.dataset.state); } }).observe(doc.body, { subtree: true, attributes: true, attributeFilter: ["src", "srcdoc", "data-state"] }); doc.addEventListener("load", (e) => { if (e.target.matches?.("iframe.dc-frame")) win.__seen.push(Math.round(performance.now() - win.__t0) + ":LOAD"); }, true)';
export const run = async ({ openPage, check, listReady }) => {
  const tag = 'frame-feed-reload-slow';
  const p = await openPage({ width: 1400, height: 860, surface: 'page', theme: 'dark', label: tag, routes: routesFor('qa:a') });
  console.log(tag);
  await listReady(p);
  await p.guest(WATCH);
  await p.click(`.dc-card[data-slug="${PAGE}"]`);
  await p.settle(3500);
  for (const round of ['b', 'c', 'd']) {
    for (const [k, v] of Object.entries(routesFor(`qa:${round}`))) await p.route(k, v);
    await p.guest(`win.__dcFake.writeFile(${JSON.stringify(PAGE)}, 'index.html')`);
    await p.settle(3500);
  }
  const seen = await p.guest('return win.__seen');
  console.log('  seen ' + seen.join(' | '));
  check(!seen.some((x) => x.includes(':srcdoc:')), `${tag}: no srcdoc document on a healthy page`);
  check((await p.guest('return doc.querySelector(".dc-board")?.dataset.state')) === 'ready', `${tag}: ready`);
  await p.close();
};
