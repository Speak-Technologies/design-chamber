// The data page's chart colours (WP-D8 UI): a page that answers `systemTokensCss` (the copy of a design system's tokens
// in its folder) draws its charts in those colours; without one, the host theme as before. The colours are CSS variables,
// so a theme switch repaints the charts on screen without asking the service for any number again.
//
// page 1400: no copy, then a copy (the page is read again), a theme switch, a changed copy, and the copy gone; then the
// story view of a page with a copy, whose charts take the same colours.

const DATA = 'window.frames[0].__dcFake.data';
const tokens = (light, dark) => `:root { ${light.map((c, i) => `--chart-${i + 1}: ${c};`).join(' ')} }\n@media (prefers-color-scheme: dark) { :root { ${dark.map((c, i) => `--chart-${i + 1}: ${c};`).join(' ')} } }`;
const GREEN = tokens(['#0b6e4f', '#8f2d56', '#1d4e89', '#b5651d', '#5b5f97', '#2a9d8f', '#6a4c93', '#7a7a00'], ['#60d3a8', '#e68db0', '#7fb2ee', '#f0a868', '#a5a9e8', '#6fd6c9', '#b79ce0', '#d4d46a']);
const PINK = tokens(['#a3005c', '#0b6e4f', '#1d4e89', '#b5651d', '#5b5f97', '#2a9d8f', '#6a4c93', '#7a7a00'], ['#ff7ac0', '#60d3a8', '#7fb2ee', '#f0a868', '#a5a9e8', '#6fd6c9', '#b79ce0', '#d4d46a']);

export const run = async ({ openPage, check, checkSoon, sleep }) => {
  const tag = 'page-1400-data-palette';
  console.log(tag);
  const p = await openPage({ surface: 'page', width: 1400, height: 900, theme: 'dark', label: tag, query: '&ship=data', storage: { 'library-view:page': 'tiles' } });
  await p.host(`${DATA}.seed(); true`);
  await p.waitFor('return !!doc.querySelector("[data-slug=\\"store-performance\\"]")', 'the data pages');
  await p.click('[data-slug="store-performance"] button');
  await p.waitFor('const v = doc.querySelector(".dc-data-view"); return !!v && v.dataset.phase === "ready" && !doc.querySelector(".dc-data-part[aria-busy=true]")', 'the data view', 20000);
  await sleep(600);

  // The variable, and the colour a drawn mark really has (so the charts on screen changed, not only the variable).
  const paint = () =>
    p.guest(`const v = doc.querySelector(".dc-data-view");
      const mark = [...v.querySelectorAll(".dc-data-part svg *")].find((n) => /--dc-series-1\\)/.test((n.getAttribute("fill") || "") + (n.getAttribute("stroke") || "") + (n.getAttribute("style") || "")));
      const style = mark ? win.getComputedStyle(mark) : null;
      return { one: v.style.getPropertyValue("--dc-series-1"), source: v.dataset.palette, scheme: v.dataset.scheme, drawn: style ? [style.fill, style.stroke].join(" ") : null };`);
  const queries = () => p.host(`${DATA}.counts().query`);

  const before = await paint();
  console.log(`  no copy: ${before.source} ${before.one} drawn ${before.drawn}`);
  check(before.source !== 'system' && before.one !== '', `${tag}: a page with no copy uses the host theme or the built-in set (${before.source})`);
  check(before.drawn !== null, `${tag}: a drawn mark reads the series colour`);
  await p.shot(`${tag}-01-no-copy-dark`);

  await p.host(`${DATA}.setSystemTokens("store-performance", ${JSON.stringify(GREEN)}); true`);
  await checkSoon(async () => (await paint()).source === 'system', `${tag}: the agent copies the tokens in and the page takes them`);
  await sleep(600);
  const green = await paint();
  console.log(`  copy:    ${green.source} ${green.one} drawn ${green.drawn}`);
  check(green.one !== before.one && green.drawn !== before.drawn, `${tag}: the charts on screen change colour`);
  await p.shot(`${tag}-02-copy-dark`);

  const asked = await queries();
  await p.host('window.__host.setTheme("light")');
  await checkSoon(async () => (await paint()).scheme === 'light', `${tag}: the palette follows the switch to light`);
  await sleep(600);
  const light = await paint();
  console.log(`  light:   ${light.source} ${light.one} drawn ${light.drawn}`);
  check(light.source === 'system' && light.one !== green.one && light.drawn !== green.drawn, `${tag}: with the copy's light values`);
  check((await queries()) === asked, `${tag}: and no number was asked for again (${asked} then ${await queries()})`);
  await p.shot(`${tag}-03-copy-light`);

  await p.host(`${DATA}.setSystemTokens("store-performance", ${JSON.stringify(PINK)}); true`);
  await checkSoon(async () => (await paint()).one !== light.one, `${tag}: a changed copy repaints`);

  await p.host(`${DATA}.setSystemTokens("store-performance", null); true`);
  await checkSoon(async () => (await paint()).source !== 'system', `${tag}: the copy goes and the host theme is back`);
  await p.host('window.__host.setTheme("dark")');
  await checkSoon(async () => (await paint()).one === before.one, `${tag}: and dark is exactly as it was before (${before.one})`);
  await p.close();

  const storyTag = 'page-1400-data-palette-story';
  console.log(storyTag);
  const q = await openPage({ surface: 'page', width: 1400, height: 900, theme: 'dark', label: storyTag, query: '&ship=data', storage: { 'library-view:page': 'tiles' } });
  await q.host(`${DATA}.seedStory(); ${DATA}.setSystemTokens("launch-story", ${JSON.stringify(GREEN)}); true`);
  await q.waitFor('return !!doc.querySelector("[data-slug=\\"launch-story\\"]")', 'the data pages');
  await q.click('[data-slug="launch-story"] button');
  await q.waitFor('const v = doc.querySelector(".dc-data-view"); return !!v && v.dataset.phase === "ready"', 'the data view', 20000);
  await q.click('.dc-data-view button', { text: 'Story' });
  await sleep(1200);
  const story = await q.guest(`const v = doc.querySelector(".dc-data-view");
    const marks = [...v.querySelectorAll("svg *")].filter((n) => n.getClientRects().length > 0 && /--dc-series-1\\)/.test((n.getAttribute("fill") || "") + (n.getAttribute("stroke") || "") + (n.getAttribute("style") || "")));
    return { source: v.dataset.palette, one: v.style.getPropertyValue("--dc-series-1"), marks: marks.length, drawn: marks[0] ? [win.getComputedStyle(marks[0]).fill, win.getComputedStyle(marks[0]).stroke].join(" ") : null };`);
  console.log(`  story: ${story.source} ${story.one} drawn ${story.drawn} (${story.marks} marks)`);
  check(story.source === 'system' && story.marks > 0 && story.drawn.includes('rgb(96, 211, 168)'), `${storyTag}: the story's charts are drawn in the copy's first colour`);
  await q.shot(`${storyTag}-01`);
  await q.close();
};
