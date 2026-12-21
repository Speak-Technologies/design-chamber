// Visual scenario for the shared anchored popover near the bottom edge of the window (PR 6b fix): the Link editor
// hangs from a button in the bottom formatting row, opens above it, and its list gets shorter with every keystroke.
// The box must stay on one side and its top edge (the search field) must not move while typing, at 1400x900 and
// 1400x760, light and dark. The Colour popup in the same row still opens above with its swatches in full (its content
// arrives after the empty box opened), and the emoji picker in the corner opens below at the top toolbar.
const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';

export const run = async ({ openPage, check, sleep }) => {
  for (const theme of ['dark', 'light']) {
    for (const [w, h] of [[1400, 900], [1400, 760]]) {
      const tag = `page-${w}x${h}-${theme}-wb-popover`;
      console.log(tag);
      const p = await openPage({ width: w, height: h, surface: 'page', theme, label: tag, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' } });
      await p.host(`${ITEM}.seed(); ${ITEM}.seedOrganise(); true`);
      await p.waitFor('return !!doc.querySelector("[data-slug=\\"links-board\\"]")', 'the boards in the library');
      await p.click('[data-slug="links-board"] button');
      await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', 'the links board to load');
      await sleep(300);
      await p.guest(`${ED}.view.setSelection(["ln_plain"]); return true`);
      await sleep(300);
      await p.waitFor('return !!doc.querySelector(".dc-wb-format:not([hidden]) [data-key=link]")', 'the Link button');
      await p.click('.dc-wb-format [data-key=link]');
      await p.waitFor('return !!doc.querySelector(".dc-pop .dc-wb-link-input")', 'the link dialog');
      await sleep(200);
      const where = () =>
        p.guest(`const pop = doc.querySelector('.dc-pop'); const r = pop.getBoundingClientRect(); const i = pop.querySelector('.dc-wb-link-input').getBoundingClientRect(); const a = doc.querySelector('.dc-wb-format [data-key=link]').getBoundingClientRect();
          return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), field: Math.round(i.top), anchorTop: Math.round(a.top), anchorBottom: Math.round(a.bottom), rows: pop.querySelectorAll('[role=option]').length, value: pop.querySelector('.dc-wb-link-input').value, vw: innerWidth, vh: innerHeight };`);
      const seen = [];
      seen.push(await where());
      await p.shot(`${tag}-00-empty`);
      for (const text of ['q', '1', 'zz']) {
        await p.type('.dc-wb-link-input', text);
        await sleep(200);
        seen.push(await where());
        await p.shot(`${tag}-${text}`);
      }
      const sides = seen.map((s) => (s.bottom <= s.anchorTop + 1 ? 'above' : 'below'));
      const tops = seen.map((s) => s.top);
      const fields = seen.map((s) => s.field);
      check(new Set(sides).size === 1, `${tag}: the Link box stays on one side of its button while typing (${sides.join(', ')})`);
      check(Math.max(...tops) - Math.min(...tops) <= 1 && Math.max(...fields) - Math.min(...fields) <= 1, `${tag}: its top edge and the field do not move while typing (top ${tops.join(', ')}; field ${fields.join(', ')})`);
      check(seen.every((s) => s.left >= 0 && s.right <= s.vw && s.top >= 0 && s.bottom <= s.vh), `${tag}: the Link box stays inside the window (${JSON.stringify(seen.map((s) => [s.left, s.top, s.right, s.bottom]))})`);
      await p.key('Escape');
      await sleep(150);

      // The Colour popup in the same bottom row opens above with its swatch grid in full (not clipped to the empty shell).
      await p.click('.dc-wb-format [data-key="color"]');
      await p.waitFor('return !!doc.querySelector(".dc-pop .dc-wb-swatches")', 'the colour popup');
      await sleep(200);
      const colour = await p.guest(`const pop = doc.querySelector('.dc-pop'); const r = pop.getBoundingClientRect(); const grid = pop.querySelector('.dc-wb-swatches').getBoundingClientRect(); const a = doc.querySelector('.dc-wb-format [data-key="color"]').getBoundingClientRect();
        return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), gridTop: Math.round(grid.top), gridBottom: Math.round(grid.bottom), swatches: pop.querySelectorAll('.dc-wb-swatch-btn').length, anchorTop: Math.round(a.top), vw: innerWidth, vh: innerHeight };`);
      check(colour.left >= 0 && colour.right <= colour.vw && colour.top >= 0 && colour.bottom <= colour.vh, `${tag}: the colour popup is inside the window`);
      check(colour.swatches > 4 && colour.gridTop >= colour.top && colour.gridBottom <= colour.bottom, `${tag}: the colour swatches show in full (${colour.swatches} in ${colour.gridTop} to ${colour.gridBottom} of ${colour.top} to ${colour.bottom})`);
      await p.shot(`${tag}-colour`);
      await p.key('Escape');
      await sleep(150);

      // The emoji picker under the top Insert toolbar opens below the button, inside the window.
      await p.click('.dc-wb-tool[data-tool="insert"]');
      await p.waitFor('return !!doc.querySelector(".dc-popup [role=menuitem]")', 'the Insert menu');
      await p.click('.dc-popup [role="menuitem"], .oc-sdk-popup [role="menuitem"]', { text: 'Emoji' });
      await p.waitFor('return !!doc.querySelector(".dc-wb-emoji-pop") && doc.querySelectorAll(".dc-wb-emoji-cell").length > 0', 'the emoji picker');
      await sleep(200);
      const emoji = await p.guest(`const pop = doc.querySelector('.dc-wb-emoji-pop'); const r = pop.getBoundingClientRect(); const t = doc.querySelector('.dc-wb-tool[data-tool="insert"]').getBoundingClientRect(); const s = doc.querySelector('.dc-wb-emoji-scroll');
        return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), anchorTop: Math.round(t.top), scrollH: s.clientHeight, vw: innerWidth, vh: innerHeight };`);
      check(emoji.left >= 0 && emoji.right <= emoji.vw && emoji.top >= 0 && emoji.bottom <= emoji.vh, `${tag}: the emoji picker is inside the window`);
      check(emoji.bottom <= emoji.anchorTop + 1 && emoji.scrollH >= 144, `${tag}: the emoji picker opens above Insert with its grid showing (bottom ${emoji.bottom} against anchor top ${emoji.anchorTop}, grid ${emoji.scrollH})`);
      await p.shot(`${tag}-emoji`);
      await p.close();
    }
  }
};
