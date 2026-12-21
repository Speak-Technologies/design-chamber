// Visual scenario for WP-D1g (documentation/specs/phase-4-data-technical.md AD-D24, §17): the check's picture of a
// data page is what the window draws. For each sample page at 1,400 and 400 px, dark and light:
//   1. the window: the real page app (`?ship=data`, the fake data pages of fake-data.ts) draws the page;
//   2. the check: the same page's definition and results, read from the same fake in Node, planned with
//      `planDataView` and drawn by `viewPlanHtml` with the chrome tokens the window had (read back from its root, as the
//      guest reports them), served to the same browser as its own document;
//   3. plan equality: the window's plan fingerprint (`data-plan` on its view) is the document's (`dc-plan`), and every
//      part's box in the window is the box the document drew;
//   4. pixels: each part's box is captured in both and compared colour by colour (`THRESHOLD` and `PATCH_MAX` below
//      say how and why).
//   5. the locale: each dark view is drawn again with the host in de-DE; the check side plans in the locale the window
//      reported in its view report (`PUT /view`), as `dc check` reads it from view.json (QA WP-D1g round 1). The window's controls the check does not draw by design (a part's ⋯
//      menu and a state's one action button) are hidden in the window first; that is the only thing taken away.
// Saved per view: `<page>-<width>-<scheme>-window.png` and `-check.png` (the whole screen), `-grid-window.png` and
// `-grid-check.png` (the parts only, cropped to the same place), and `-diff.png` (the window's grid dimmed, each
// differing pixel magenta), so the two can be looked at side by side; `data-check-parity.json` has every part's numbers.
// DC_PARITY_ONLY=<regex> draws only the views whose name matches; DC_PARITY_THRESHOLD changes the colour step.

import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { createFakeData } from '../fake-data.ts';
import { chromeTokensFromHost, resolveChromeTokens } from '../../../../src/shared/data/chrome-tokens.ts';
import { viewPlanHtml } from '../../../../src/shared/data/view-html.ts';
import { planDataView, planFingerprint } from '../../../../src/shared/data/view-plan.ts';
import { dataCheckLocale } from '../../../../src/service/data/check-adapter.ts';
import { blank, blit, decodePng, diffPng, encodePng } from '../png.mjs';

const DATA = 'window.frames[0].__dcFake.data';
const PAGES = ['store-performance', 'support-desk', 'category-counts'];
const WIDTHS = [
  { width: 1400, surface: 'page' },
  { width: 400, surface: 'panel' },
];
/**
 * How two drawings of a part are compared (`diffPng`): colour by colour, a pixel differing when one of its red, green
 * or blue is more than `THRESHOLD` (of 255) from that of every pixel within one of it in the other drawing (so a series
 * drawn in another colour of the same brightness differs). Chrome smooths text differently in the
 * window (some layers grey, some coloured) and snaps a card at a half pixel to either side, which leaves thin scattered
 * stems along glyph edges: on the sample pages, never a patch over 32 px, though up to 1.5% of a part full of text.
 * A real difference is a solid patch (one missing Stale chip is 113 px), so a part fails when its largest patch is over
 * `PATCH_MAX` px, an 8 by 8 block. The share of the part that differs is reported, not judged.
 * So it catches swapped series colours, shifts of 2 px, another font weight and a missing chip, but not a thin line a
 * few steps off: a chart's grid line removed (5 to 12 levels from the card) stays under 24, and a lower threshold shows
 * 300 px patches of title smoothing. Grid lines are held by the numbers: the plan check in step 3 and the scene's golden
 * drawings (test/shared/data/scene/scene-svg.test.ts). Keep the threshold where it is.
 */
const THRESHOLD = Number(process.env.DC_PARITY_THRESHOLD) || 24;
const PATCH_MAX = 64;

/** The host variables the SDK sets on the guest's root, and the host token each one is (`applyHostTheme`). */
const HOST_VARS = {
  '--oc-bg': 'background',
  '--oc-elevated': 'elevated',
  '--oc-elevated-fg': 'elevatedForeground',
  '--oc-fg': 'foreground',
  '--oc-muted': 'muted',
  '--oc-muted-surface': 'mutedSurface',
  '--oc-border': 'border',
  '--oc-hover': 'hover',
  '--oc-primary': 'primary',
  '--oc-info': 'info',
  '--oc-info-text': 'infoText',
  '--oc-success': 'success',
  '--oc-success-text': 'successText',
  '--oc-warning': 'warning',
  '--oc-warning-text': 'warningText',
  '--oc-error': 'error',
  '--oc-error-text': 'errorText',
  '--oc-radius': 'radius',
};

/** The fake's answers in Node: one fake per page, seeded, asked what the window asks (the page, then its query). */
const readPage = async (slug) => {
  const noop = () => undefined;
  const fake = createFakeData({ emitEvent: noop, addArtifact: noop, updateArtifact: noop, removeArtifact: noop });
  fake.hooks.seed();
  const page = await fake.handlers['GET /data/:slug']({ params: { slug }, query: {}, body: null });
  const answer = await fake.handlers['POST /data/:slug/query']({ params: { slug }, query: {}, body: { filters: {}, view: 'dashboard' } });
  return { page, results: answer.results };
};

const capture = async (p, clip) => {
  const { data } = await p.send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 1 }, captureBeyondViewport: true });
  return decodePng(Buffer.from(data, 'base64'));
};

export const run = async ({ openPage, check, sleep, outDir }) => {
  const report = [];
  for (const [theme, locale] of [['dark', 'en-US'], ['light', 'en-US'], ['dark', 'de-DE']]) {
    for (const { width, surface } of WIDTHS) {
      for (const slug of PAGES) {
        const tag = `${slug}-${width}-${theme}${locale === 'en-US' ? '' : `-${locale}`}`;
        if (process.env.DC_PARITY_ONLY && !new RegExp(process.env.DC_PARITY_ONLY).test(tag)) continue;
        console.log(`data-check-parity ${tag}`);
        const { page, results } = await readPage(slug);

        // ---- the window
        const draft = planDataView({ slug, title: page.title, definition: page.definition, results, width, locale, timeZone: 'UTC' });
        const height = Math.max(900, Math.ceil(draft.height) + 400);
        const p = await openPage({ width, height, surface, theme, label: `parity-${tag}`, query: `&ship=data&locale=${locale}`, storage: { 'library-view:page': 'tiles' } });
        await p.host(`${DATA}.seed(); true`);
        await p.waitFor(`return !!doc.querySelector('[data-slug="${slug}"] button')`, 'the data page in the library');
        await p.click(`[data-slug="${slug}"] button`);
        await p.waitFor('const v = doc.querySelector(".dc-data-view"); return !!v && v.dataset.phase === "ready" && !!v.dataset.plan && ![...doc.querySelectorAll(".dc-data-part")].some((n) => n.dataset.state === "loading")', 'the parts to load', 20000);
        await p.waitFor('return !doc.querySelector(".dc-data-part[aria-busy=true]")', 'every part to draw', 20000);
        // The controls a picture cannot have: a part's ⋯ menu and a state's action button.
        await p.guest('const s = doc.createElement("style"); s.textContent = ".dc-data-part-menu, .dc-data-part-message > .oc-sdk-btn { display: none !important; }"; doc.head.append(s); return true');
        await sleep(450);

        const seen = await p.guest(`
          const view = doc.querySelector('.dc-data-view');
          const scroll = doc.querySelector('.dc-data-scroll');
          const root = doc.documentElement;
          const vars = {};
          for (const name of ${JSON.stringify(Object.keys(HOST_VARS))}) vars[name] = root.style.getPropertyValue(name).trim();
          return {
            plan: view.dataset.plan,
            scrollWidth: scroll.clientWidth,
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            fontSize: root.style.getPropertyValue('font-size').trim(),
            vars,
            parts: [...doc.querySelectorAll('.dc-data-part')].map((n) => { const r = n.getBoundingClientRect(); return { id: n.dataset.part, x: r.left, y: r.top, w: r.width, h: r.height, left: parseFloat(n.style.left), top: parseFloat(n.style.top), width: parseFloat(n.style.width), height: parseFloat(n.style.height) }; }),
            grid: (() => { const r = doc.querySelector('.dc-data-grid').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })(),
          };`);
        // The locale the window reported, as the service keeps it in view.json for the check (the report is debounced).
        let reported = null;
        for (let i = 0; i < 40 && reported === null; i += 1) {
          reported = await p.host('window.frames[0].__dcFake.views().map((v) => v.locale).filter(Boolean).at(-1) ?? null');
          if (reported === null) await sleep(100);
        }
        check(reported === locale, `${tag}: the window reports the locale it plans with (${reported})`);
        const checkLocale = dataCheckLocale(reported).locale;
        // The window plans at its scroll area's width (the viewport less the guest's thin scrollbar); the check is given that width.
        check(Math.abs(seen.scrollWidth - width) <= 8, `${tag}: the window draws the page about ${width} px wide (${seen.scrollWidth})`);

        // ---- the check's document, from the same inputs
        const plan = planDataView({ slug, title: page.title, definition: page.definition, results, width: seen.scrollWidth, locale: checkLocale, timeZone: seen.timeZone });
        check(seen.plan === planFingerprint(plan), `${tag}: the window's plan is the document's plan (${seen.plan})`);
        const host = {};
        for (const [name, key] of Object.entries(HOST_VARS)) if (seen.vars[name]) host[key] = seen.vars[name];
        if (seen.fontSize) host.fontSize = seen.fontSize;
        const resolved = resolveChromeTokens(theme, chromeTokensFromHost(host));
        check(!resolved.standIn, `${tag}: the document is drawn with the window's own theme, not the stand-in`);
        const html = viewPlanHtml(plan, results, { scheme: theme, tokens: resolved.tokens, locale: checkLocale, timeZone: seen.timeZone });
        check(html.includes(`<meta name="dc-plan" content="${seen.plan}">`), `${tag}: the document carries the same plan`);
        const boxesMatch = plan.parts.length === seen.parts.length && plan.parts.every((part, i) => {
          const w = seen.parts[i];
          return w && w.id === part.id && w.left === part.box.x && w.top === part.box.y && w.width === part.box.width && w.height === part.box.height;
        });
        check(boxesMatch, `${tag}: every part is at the same box in both (${plan.parts.length} parts)`);

        const windowShot = await capture(p, { x: 0, y: 0, width, height });
        const windowParts = [];
        for (const part of seen.parts) windowParts.push(await capture(p, { x: Math.round(part.x), y: Math.round(part.y), width: Math.floor(part.w), height: Math.floor(part.h) }));

        // Same browser, same size: the document as its own page (a data: URL; its CSP blocks everything else).
        await p.send('Page.navigate', { url: `data:text/html;charset=utf-8;base64,${Buffer.from(html, 'utf8').toString('base64')}` });
        for (let i = 0; i < 100; i += 1) {
          if ((await p.host('document.readyState === "complete" && !!document.querySelector(".dc-data-view")')) === true) break;
          await sleep(50);
        }
        await sleep(300);
        const doc = await p.host(`JSON.stringify({
          parts: [...document.querySelectorAll('.dc-data-part')].map((n) => { const r = n.getBoundingClientRect(); return { id: n.dataset.dcPart, x: r.left, y: r.top, w: r.width, h: r.height }; }),
          grid: (() => { const r = document.querySelector('.dc-data-grid').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })(),
          scripts: document.scripts.length,
        })`).then((text) => JSON.parse(text));
        check(doc.scripts === 0, `${tag}: the document has no script`);
        const checkShot = await capture(p, { x: 0, y: 0, width, height });

        // ---- pixels, part by part
        let worst = { id: '', share: 0, largest: 0 };
        const rows = [];
        for (let i = 0; i < seen.parts.length; i += 1) {
          const w = seen.parts[i];
          const d = doc.parts[i];
          if (!d || d.id !== w.id) {
            check(false, `${tag}: part ${w.id} is in the document in the same place in the order`);
            continue;
          }
          const docPart = await capture(p, { x: Math.round(d.x), y: Math.round(d.y), width: Math.floor(w.w), height: Math.floor(w.h) });
          const diff = diffPng(windowParts[i], docPart, THRESHOLD);
          rows.push({ id: w.id, share: diff.share, differ: diff.differ, largest: diff.largest });
          if (diff.largest > worst.largest || (diff.largest === worst.largest && diff.share > worst.share)) worst = { id: w.id, share: diff.share, largest: diff.largest };
          check(diff.largest <= PATCH_MAX, `${tag}: ${w.id} looks the same (${(diff.share * 100).toFixed(3)}% of its pixels differ, largest patch ${diff.largest} px)`);
        }
        report.push({ tag, parts: rows.length, worst, rows });

        // ---- pictures to look at: the window, the check, and the grid's difference
        writeFileSync(path.join(outDir, `${tag}-window.png`), encodePng(windowShot));
        writeFileSync(path.join(outDir, `${tag}-check.png`), encodePng(checkShot));
        const gw = Math.floor(Math.min(seen.grid.w, doc.grid.w));
        const gh = Math.floor(Math.min(seen.grid.h, doc.grid.h));
        const crop = (shot, at) => {
          const out = blank(gw, gh);
          blit(out, shot, -Math.round(at.x), -Math.round(at.y));
          return out;
        };
        const windowGrid = crop(windowShot, seen.grid);
        const checkGrid = crop(checkShot, doc.grid);
        writeFileSync(path.join(outDir, `${tag}-grid-window.png`), encodePng(windowGrid));
        writeFileSync(path.join(outDir, `${tag}-grid-check.png`), encodePng(checkGrid));
        const gridDiff = diffPng(windowGrid, checkGrid, THRESHOLD);
        writeFileSync(path.join(outDir, `${tag}-diff.png`), encodePng(gridDiff.picture));
        console.log(`  saved ${tag}-window.png, -check.png, -diff.png (grid: ${(gridDiff.share * 100).toFixed(3)}% differ)`);
        await p.close();
      }
    }
  }
  console.log('\n  parity, worst part per view:');
  for (const entry of report) console.log(`    ${entry.tag}: ${entry.parts} parts, worst ${entry.worst.id || 'none'}: ${(entry.worst.share * 100).toFixed(3)}% differ, largest patch ${entry.worst.largest} px`);
  writeFileSync(path.join(outDir, 'data-check-parity.json'), `${JSON.stringify(report, null, 2)}\n`);
};
