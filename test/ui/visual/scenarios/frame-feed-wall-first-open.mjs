// The FIRST open of a wall of slow designs on a healthy page (blob frames work): every frame is fed before any has answered,
// so each arms the 6 s no-load wait. Once one has answered as a blob, the rest are slow designs and must be left to finish,
// not restarted as srcdoc (QA round 2 of fix/frame-feed-srcdoc, issue #54: 11 of 12 were restarted, showed "Didn't load" at
// 12 s and started at 21 s instead of 11 s).
const PAGE = 'invoice-template';
const CANVAS = 'coffee-subscription';
const doc = (script) => `<!doctype html><html><head><title>qa</title><script>${script}</script></head><body><h1 id="o" style="font:40px sans-serif">body</h1><script>try { var n = Number(localStorage.getItem('runs') || 0) + 1; localStorage.setItem('runs', String(n)); document.getElementById('o').textContent = 'RUNS ' + n + ' ' + location.protocol; } catch (e) { document.getElementById('o').textContent = 'ERR ' + e.message; }</script></body></html>`;
const busy = (ms) => `var t = Date.now(); while (Date.now() - t < ${ms}) {}`;
const hold = (ms) => `if (location.protocol === 'blob:') { addEventListener('DOMContentLoaded', function (e) { if (e.isTrusted) { e.stopImmediatePropagation(); ${ms === null ? '' : `setTimeout(function () { document.dispatchEvent(new Event('DOMContentLoaded')); }, ${ms});`} } }, true); }`;
const routesFor = (html, key) => ({
  'GET /designs/:slug/render': { status: 200, body: { key, chunks: 1, bytes: html.length, title: 'qa', missing: [], blocked: [], external: [], warnings: [] } },
  'GET /designs/:slug/render/chunk': { status: 200, body: html },
});
const setRoutes = async (p, html, key) => { for (const [k, v] of Object.entries(routesFor(html, key))) await p.route(k, v); };
const WATCH = 'win.__seen = []; win.__t0 = performance.now(); const idx = (f) => [...doc.querySelectorAll(".dc-board")].indexOf(f.closest(".dc-board")); const T = () => Math.round(performance.now() - win.__t0); new MutationObserver((list) => { for (const m of list) { const f = m.target; if (f.matches?.("iframe.dc-frame")) win.__seen.push(T() + ":#" + idx(f) + ":" + m.attributeName + ":" + (f.getAttribute(m.attributeName) ?? "-").slice(0, 5)); if (f.matches?.(".dc-board")) win.__seen.push(T() + ":#" + idx(f) + ":" + f.dataset.state); } }).observe(doc.body, { subtree: true, attributes: true, attributeFilter: ["src", "srcdoc", "data-state"] }); doc.addEventListener("load", (e) => { if (e.target.matches?.("iframe.dc-frame")) win.__seen.push(T() + ":#" + idx(e.target) + ":LOAD"); }, true)';
const seenOf = (p) => p.guest('return win.__seen');
const boards = (p) => p.guest('return [...doc.querySelectorAll(".dc-board")].map((b) => { const f = b.querySelector("iframe.dc-frame"); return (b.dataset.state ?? "?") + "/" + (f ? (f.hasAttribute("srcdoc") ? "srcdoc" : (f.getAttribute("src") ?? "empty").slice(0, 5)) : "noframe"); })');
export const run = async ({ openPage, check, listReady, wallReady }) => {
  for (const [ms, screens] of [[900, 12], [900, 4]]) {
    const tag = `frame-feed-wall-first-open-${screens}x${ms}ms`;
    const p = await openPage({ width: 1400, height: 860, surface: 'page', theme: 'dark', label: tag, routes: routesFor(doc(busy(ms)), `${tag}:0`) });
    console.log(tag);
    await listReady(p);
    await p.guest(`win.__dcFake.padScreens(${JSON.stringify(CANVAS)}, ${screens})`);
    // The list draws again after the screens were added: wait, so the click lands on the card that stays.
    await p.settle(600);
    await p.guest(WATCH);
    await p.click(`.dc-card[data-slug="${CANVAS}"]`);
    await p.settle(ms * screens * 2 + 6000);
    const seen = await seenOf(p);
    const pick = (suffix) => seen.filter((x) => x.endsWith(suffix)).map((x) => x.split(':').slice(0, 2).join(''));
    console.log('  blob set ' + pick(':src:blob:').join(' '));
    console.log('  LOAD     ' + pick(':LOAD').join(' '));
    console.log('  srcdoc   ' + pick(':srcdoc:<!doc').join(' '));
    console.log('  ready    ' + pick(':ready').join(' '));
    console.log('  error    ' + pick(':error').join(' '));
    const b = await boards(p);
    console.log('  boards ' + b.join(' '));
    check(pick(':srcdoc:<!doc').length === 0, `${tag}: no frame is restarted as srcdoc on a healthy page`);
    check(!b.some((x) => x.startsWith('error')), `${tag}: no "Didn't load"`);
    check(b.filter((x) => x.startsWith('ready/blob')).length >= Math.min(screens, 12), `${tag}: the wall opened and its live screens are ready blob frames (${b.filter((x) => x.startsWith('ready/blob')).length})`);
    await p.close();
  }
};
