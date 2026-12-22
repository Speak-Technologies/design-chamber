// Visual scenario for the shared menu (`openMenu` in src/ui/components/kit.ts) on a short window, outside the whiteboard: the
// designs list's row menu takes the room on the roomier side of its button and scrolls, never covers that button or passes
// the window's edge, and every row is reached by keyboard. On a tall window it shows whole, with no height of its own.
export const run = async ({ openPage, check, sleep }) => {
  for (const [width, height] of [[480, 330], [320, 260], [480, 900]]) {
    const tag = `menu-${width}x${height}`;
    const p = await openPage({ width, height, surface: 'panel', theme: 'dark', label: tag });
    const button = 'doc.querySelectorAll(".dc-row .dc-iconbtn")[1]';
    await p.waitFor(`return !!${button}`, 'the list');
    await sleep(400);
    await p.guest(`${button}.scrollIntoView({ block: "center" }); return true`);
    await sleep(300);
    const at = await p.guest(`const b = ${button}.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }`);
    await p.clickAt(at.x, at.y);
    await p.waitFor('return !!doc.querySelector(".dc-popup")', 'the row menu');
    await sleep(200);
    const m = await p.guest(`const e = doc.querySelector('.dc-popup'); const r = e.getBoundingClientRect(); const b = ${button}.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), vh: win.innerHeight, scrolls: e.scrollHeight > e.clientHeight + 1, set: e.style.maxHeight, clear: r.bottom <= b.top + 1 || r.top >= b.bottom - 1, rows: e.querySelectorAll('[role=menuitem]').length }`);
    check(m.top >= 0 && m.bottom <= m.vh && m.clear, `${tag}: the menu is inside the window and clear of its button (${JSON.stringify(m)})`);
    check(height === 900 ? !m.scrolls && m.set === '' : m.scrolls, `${tag}: ${height === 900 ? 'it shows whole, at its own height' : 'it is cut to the room and scrolls'}`);
    for (let i = 1; i < m.rows; i += 1) await p.key('ArrowDown');
    await sleep(150);
    check(await p.guest('const e = doc.querySelector(".dc-popup"); const rows = [...e.querySelectorAll("[role=menuitem]")]; const last = rows[rows.length - 1]; const r = last.getBoundingClientRect(); const b = e.getBoundingClientRect(); return last.dataset.active === "true" && r.top >= b.top - 1 && r.bottom <= b.bottom + 1'), `${tag}: the last row is reached by keyboard and in view`);
    await p.shot(`${tag}-menu`);
    await p.key('Escape');
    await sleep(150);
    check(await p.guest(`return doc.activeElement === ${button} && !doc.querySelector(".dc-popup")`), `${tag}: Escape closes it and gives the button its focus back`);
    await p.close();
  }
};
