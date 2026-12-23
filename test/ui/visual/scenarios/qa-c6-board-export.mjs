// QA round 1 of WP-C6 UI: the board's ⋯ menu gained other features' entries (Play from here, layout guides). Export picture and Export
// PDF on that menu must still start ONE export, on the full-screen page and on the rail.

const MENU = '.oc-sdk-popup';

export const run = async (helpers) => {
  const { openPage, check, checkSoon, listReady, thumbsReady, wallReady } = helpers;
  for (const [surface, width] of [['page', 1400], ['panel', 480]]) {
    const tag = `${surface}-${width}-qa-board-export`;
    const p = await openPage({ width, height: 900, surface, theme: 'dark', label: tag });
    await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
    await listReady(p);
    await thumbsReady(p);
    await p.click(surface === 'page' ? '.dc-card[data-slug="coffee-subscription"] .dc-card-main' : '.dc-row[data-slug="coffee-subscription"] .dc-row-main');
    await wallReady(p, surface === 'page' ? 6 : 2);
    await p.settle(700);
    const started = () => p.guest('return win.__dcFake.exports.started().length');
    for (const which of ['Export picture', 'Export PDF']) {
      const before = await started();
      const toastsBefore = JSON.parse(await p.host("JSON.stringify(window.__host.toasts.map((t) => t.message))")).length;
      await p.guest(`[...doc.querySelectorAll('[role=tab]')].find((n) => n.textContent.trim() === 'Edit')?.click()`);
      await p.click('.dc-label-menu[aria-label^="Actions for screen"]:not([hidden])');
      await p.waitFor(`return !!doc.querySelector('${MENU} [role=menuitem]')`, "the board's menu");
      await p.click(`${MENU} [role=menuitem]`, { text: which });
      await p.settle(2500);
      const after = await started();
      const notices = await p.guest(`return [...doc.querySelectorAll('.dc-notices *')].filter((n) => n.children.length === 0).map((n) => n.textContent.trim()).filter(Boolean).join(' | ')`);
      console.log(`  ${which}: ${after - before} export(s) started; notices: ${notices}`);
      const toasts = JSON.parse(await p.host("JSON.stringify(window.__host.toasts.map((t) => t.message))")).slice(toastsBefore);
      console.log(`  toasts: ${toasts.join(" | ")}`);
      check(!toasts.some((t) => /Couldn.t export/.test(t)), `${tag}: ${which} shows no export error (${toasts.join(" | ")})`);
      check(after - before === 1, `${tag}: ${which} on a board's ⋯ starts one export (${after - before})`);
      await p.shot(`${tag}-${which.replace(/\s+/g, '-')}`);
      await p.guest(`doc.querySelectorAll('.dc-export-notice .oc-sdk-btn, .dc-notices [aria-label="Dismiss"]').forEach((b) => b.click()); return true`);
      await p.settle(400);
    }
    await p.close();
  }
};
