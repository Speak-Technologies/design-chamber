// Visual scenario for Phase 4 WP-S-A (A3, A4, A8): the rail at 320 and 480 px and the page at 1400 px, light and dark.
// Brand files with a Logo / Reference choice on each picture (a screenshot starts as a Reference, an SVG as a Logo, and
// the choice can be flipped), the line that names themes other than light and dark after a project scan, and
// New design with this system (the page's primary button, the rail's More entry, a draft's disabled entry with its
// reason, and the Mark ready notice's button). `helpers`: openPage, check, checkSoon, listReady.

const FAKE = 'window.frames[0].__dcFake';
const noOverflow = (p) => p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth');
const text = (p, selector) => p.guest(`return (doc.querySelector(${JSON.stringify(selector)})?.textContent ?? '').replace(/\\s+/g, ' ').trim()`);
const surfaceName = (surface) => (surface === 'panel' ? 'rail' : 'page');
const CHECK = '.dc-newsys-head .oc-sdk-check';

const openList = async (p, surface) => {
  if (surface === 'panel') await p.click('.dc-rail-head .dc-iconbtn[aria-label="Design systems"]');
  else await p.click('.dc-library-bar .oc-sdk-btn', { text: 'Design systems' });
};

const openSheet = async (p) => {
  await p.click('.oc-sdk-btn', { text: 'New design system' });
  await p.waitFor('return !!doc.querySelector(".dc-newsys")', 'the New design system sheet');
  await p.settle(300);
};

/** Drop a real PNG (drawn on a canvas, so its header says its size) and an SVG, as a person dropping from a file manager does. */
const dropPictures = (p) =>
  p.guest(`return (async () => {
    const png = (width, height) => new Promise((resolve) => {
      const canvas = doc.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').fillRect(0, 0, width, height);
      canvas.toBlob(resolve, 'image/png');
    });
    const dt = new win.DataTransfer();
    dt.items.add(new win.File(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>'], 'Mark.svg', { type: 'image/svg+xml' }));
    dt.items.add(new win.File([await png(1440, 900)], 'Home screen.png', { type: 'image/png' }));
    dt.items.add(new win.File([await png(200, 200)], 'Badge.png', { type: 'image/png' }));
    dt.items.add(new win.File([new Uint8Array(2000)], 'Inter-Bold.woff2'));
    const zone = doc.querySelector('.dc-newsys-drop');
    if (!zone) return false;
    zone.dispatchEvent(new win.DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    return true;
    })()`);

const rolesOf = (p) =>
  p.guest(`return JSON.stringify([...doc.querySelectorAll('.dc-newsys-file')].map((li) => [li.querySelector('.dc-newsys-file-name').textContent, [...li.querySelectorAll('.dc-newsys-role-btn[aria-pressed=true]')].map((b) => b.textContent.trim()).join('')]))`);

const brandFlow = async (h, surface, width, theme) => {
  const tag = `brandfiles-${surfaceName(surface)}-${width}-${theme}`;
  const p = await h.openPage({ width, height: surface === 'panel' ? 900 : 1000, surface, theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await openList(p, surface);
  await h.checkSoon(() => p.guest('return doc.querySelectorAll(".dc-sys[data-id]").length >= 5'), `${tag}: the list is up`);
  await openSheet(p);
  await p.click(CHECK, { text: 'A description' });
  await p.click(CHECK, { text: 'Brand files' });
  await p.waitFor('return !!doc.querySelector(".dc-newsys-drop")', 'the drop zone');
  await dropPictures(p);
  await h.checkSoon(() => p.guest('return doc.querySelectorAll(".dc-newsys-file").length === 4'), `${tag}: four files are kept`);
  await p.settle(400);
  h.check((await rolesOf(p)) === '[["Mark.svg","Logo"],["Home screen.png","Reference"],["Badge.png","Logo"],["Inter-Bold.woff2",""]]', `${tag}: an SVG and a small square picture start as Logos, a screenshot as a Reference, a font has no choice (${await rolesOf(p)})`);
  h.check(await p.guest('return doc.querySelectorAll(".dc-newsys-file .dc-newsys-role").length === 3'), `${tag}: only pictures offer the choice`);
  h.check(await p.guest('return [...doc.querySelectorAll(".dc-newsys-role-btn")].every((b) => b.getBoundingClientRect().height >= 24)'), `${tag}: the choice buttons are easy to hit`);
  h.check(await noOverflow(p), `${tag}: no horizontal overflow`);
  await p.shot(`${tag}-1-roles`);

  // The choice flips, and a Reference says what happens to it.
  await p.click('.dc-newsys-file:nth-child(2) .dc-newsys-role-btn', { text: 'Logo' });
  await p.settle(200);
  h.check((await rolesOf(p)).includes('["Home screen.png","Logo"]'), `${tag}: a screenshot can be made a Logo`);
  await p.click('.dc-newsys-file:nth-child(3) .dc-newsys-role-btn', { text: 'Reference' });
  await p.settle(200);
  h.check((await rolesOf(p)).includes('["Badge.png","Reference"]'), `${tag}: a logo can be made a Reference`);
  h.check((await text(p, '.dc-newsys-source[data-source=brand]')).includes('References are kept for the agent'), `${tag}: a Reference is explained`);
  await p.shot(`${tag}-2-flipped`);
  await p.close();
};

const themesFlow = async (h, surface, width, theme) => {
  const tag = `otherthemes-${surfaceName(surface)}-${width}-${theme}`;
  const p = await h.openPage({ width, height: surface === 'panel' ? 900 : 1000, surface, theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await openList(p, surface);
  await h.checkSoon(() => p.guest('return doc.querySelectorAll(".dc-sys[data-id]").length >= 5'), `${tag}: the list is up`);
  await openSheet(p);
  await p.host(`${FAKE}.systems.setNextScan({ otherThemes: ['ocean', 'contrast'] })`);
  await p.click(CHECK, { text: 'Project code' });
  await h.checkSoon(() => p.guest('return !!doc.querySelector("[data-testid=other-themes]")'), `${tag}: the scan finishes`);
  await p.settle(300);
  const line = await text(p, '[data-testid="other-themes"]');
  h.check(line === 'Found 2 other themes (ocean, contrast). Design Chamber reads light and dark; tell the agent if they matter.', `${tag}: the scan names the other themes (${line})`);
  h.check(!(await text(p, '.dc-newsys-scan')).includes('themes in code'), `${tag}: the themes are not counted a second time as themes in code`);
  await p.guest('doc.querySelector(\'[data-testid="other-themes"]\')?.scrollIntoView({ block: "center" })');
  await p.settle(150);
  h.check(await noOverflow(p), `${tag}: no horizontal overflow`);
  await p.shot(`${tag}-1-themes`);
  await p.close();
};

const newDesignFlow = async (h, surface, width, theme) => {
  const tag = `newdesign-${surfaceName(surface)}-${width}-${theme}`;
  const p = await h.openPage({ width, height: 900, surface, theme, label: tag });
  console.log(tag);
  await h.listReady(p);
  await openList(p, surface);
  await h.checkSoon(() => p.guest('return doc.querySelectorAll(".dc-sys[data-id]").length >= 5'), `${tag}: the list is up`);

  // A draft: no button, the entry waits in More, off, with the reason.
  await p.click('.dc-sys[data-id="acme"] .dc-sys-main');
  await h.checkSoon(() => p.guest('return !!doc.querySelector(".dc-syspg[data-state=\\"ready\\"]")'), `${tag}: the draft's page loads`);
  await p.settle(400);
  h.check(!(await p.guest('return [...doc.querySelectorAll(".dc-syspg-tools .oc-sdk-btn")].some((b) => b.textContent.trim() === "New design")')), `${tag}: a draft has no New design button`);
  await p.click('.dc-syspg-head .dc-iconbtn[aria-label="More"], .dc-syspg-railactions .dc-iconbtn[aria-label="More"], .dc-syspg-tools .dc-iconbtn[aria-label="More"]');
  await p.waitFor('return [...doc.querySelectorAll("[role=menuitem]")].some((n) => n.textContent.includes("New design with this system"))', 'the New design entry');
  const entry = await p.guest('const n = [...doc.querySelectorAll("[role=menuitem]")].find((x) => x.textContent.includes("New design with this system")); return { off: n.getAttribute("aria-disabled") === "true" || n.disabled === true, said: n.textContent.replace(/\\s+/g, " ").trim() }');
  h.check(entry.off && entry.said.includes('Mark it ready first.'), `${tag}: a draft's entry is off and says why (${entry.said})`);
  await p.shot(`${tag}-1-draft-menu`);
  await p.key('Escape');
  await p.settle(150);

  // Mark ready: the notice does not repeat New design (the header's one primary, or the rail's More entry, is on now).
  await p.click('.oc-sdk-btn[data-emphasis="primary"]', { text: 'Mark ready' });
  await h.checkSoon(async () => /is ready/.test(await text(p, '.dc-notices')), `${tag}: the notice says it is ready`);
  h.check(!(await p.guest('return [...doc.querySelectorAll(".dc-notices .oc-sdk-btn")].some((b) => b.textContent.trim() === "New design")')), `${tag}: the notice does not repeat the New design button`);
  await p.shot(`${tag}-2-ready-notice`);
  await p.waitFor('return !!doc.querySelector(".dc-syspg-tools .oc-sdk-btn[data-emphasis=primary]") || !!doc.querySelector(".dc-iconbtn[aria-label=More]")', 'the page actions');
  if (surface === 'page') {
    h.check(await p.guest('return [...doc.querySelectorAll(".dc-syspg-tools .oc-sdk-btn")].filter((b) => b.textContent.trim() === "New design").length === 1'), `${tag}: one New design button on a ready system's page`);
    await p.click('.dc-syspg-tools .oc-sdk-btn', { text: 'New design' });
  } else {
    await p.click('.dc-syspg-head .dc-iconbtn[aria-label="More"], .dc-syspg-railactions .dc-iconbtn[aria-label="More"], .dc-syspg-tools .dc-iconbtn[aria-label="More"]');
    await p.waitFor('return [...doc.querySelectorAll("[role=menuitem]")].some((n) => n.textContent.includes("New design with this system") && n.getAttribute("aria-disabled") !== "true")', 'the New design entry, now on');
    await p.click('[role=menuitem]', { text: 'New design with this system' });
  }
  await p.waitFor('return !!doc.querySelector(".dc-sheet")', 'the New design dialog');
  await p.settle(400);
  const dialog = await text(p, '.dc-sheet');
  h.check(dialog.includes('Acme'), `${tag}: the dialog has the system picked (${dialog.slice(0, 160)})`);
  await p.shot(`${tag}-3-dialog`);
  await p.key('Escape');
  await p.settle(200);

  // A ready system on the page has its own primary button.
  if (surface === 'page') {
    h.check(await p.guest('return [...doc.querySelectorAll(".dc-syspg-tools .oc-sdk-btn[data-emphasis=primary]")].some((b) => b.textContent.trim() === "New design")'), `${tag}: a ready system's page has New design as its one primary`);
    await p.shot(`${tag}-4-ready-page`);
  }
  await p.close();
};

export const run = async (h) => {
  for (const theme of ['dark', 'light']) {
    for (const width of [320, 480]) {
      await brandFlow(h, 'panel', width, theme);
      await themesFlow(h, 'panel', width, theme);
      await newDesignFlow(h, 'panel', width, theme);
    }
    await brandFlow(h, 'page', 1400, theme);
    await themesFlow(h, 'page', 1400, theme);
    await newDesignFlow(h, 'page', 1400, theme);
  }
};
