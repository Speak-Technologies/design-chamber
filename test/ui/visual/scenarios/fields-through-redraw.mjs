// Visual scenario: half typed fields outside the board editor while the agent changes things: a wall's name, the
// "needs work" note, a new component group and asset group, a comment on a system's board and a folder's name. Each
// keeps its text, caret and focus. A wall the agent renames while it is being renamed closes its field.
export const run = async ({ openPage, listReady, thumbsReady, wallReady, check, sleep }) => {
  const SLUG = 'coffee-subscription';
  const open = async (label) => {
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label });
    await listReady(p);
    await thumbsReady(p);
    return p;
  };
  const onWall = async (label) => {
    const p = await open(label);
    await p.click(`.dc-card[data-slug="${SLUG}"] .dc-card-main`);
    await wallReady(p, 6);
    await sleep(900);
    return p;
  };
  const onSystem = async (label, id) => {
    const p = await open(label);
    await p.click('.dc-library-bar .oc-sdk-btn', { text: 'Design systems' });
    await p.waitFor('return doc.querySelectorAll(".dc-sys[data-id]").length >= 5', 'systems');
    await p.click(`.dc-sys[data-id="${id}"] .dc-sys-main`);
    await p.waitFor('return !!doc.querySelector(".dc-syspg[data-state=\\"ready\\"]")', 'system page');
    await sleep(1500);
    return p;
  };
  const section = async (p, area, id) => {
    if (!(await p.guest(`return doc.querySelector('.dc-syspg-area[data-area="${area}"] .dc-syspg-area-head')?.getAttribute('aria-expanded') === 'true'`))) {
      await p.click(`.dc-syspg-area[data-area="${area}"] .dc-syspg-area-head`);
    }
    await p.click(`.dc-syspg-row[data-focus-key="row:${id}"]`);
    await sleep(600);
  };
  const state = (p, field) => p.guest(`const e = doc.querySelector(${JSON.stringify(field)}); return e ? { value: e.value, caret: e.selectionStart, focus: doc.activeElement === e } : null`);
  /** Type into the field, put the caret after the second letter, let the agent change something, and look again. */
  const kept = async (p, name, field, change) => {
    await p.waitFor(`return !!doc.querySelector(${JSON.stringify(field)})`, `${name}: the field opens`);
    await p.guest(`const e = doc.querySelector(${JSON.stringify(field)}); e.focus(); e.select(); return true`);
    await p.send('Input.insertText', { text: 'Half typed' });
    await p.guest(`doc.querySelector(${JSON.stringify(field)}).setSelectionRange(2, 2); return true`);
    await sleep(300);
    await change(p);
    await sleep(1600);
    const now = await state(p, field);
    check(now?.value === 'Half typed' && now.caret === 2 && now.focus === true, `${name}: keeps its text, caret and focus through the agent's change (${JSON.stringify(now)})`);
  };

  const designChange = (p) => p.guest(`win.__dcFake.writeFile('${SLUG}', 'screens/home.html'); win.__dcFake.writeFile('${SLUG}', 'design.json'); return true`);
  const systemChange = (id) => (p) => p.host(`window.frames[0].__dcFake.systems.redrawScreens('${id}')`);

  // ---- wall names
  let p = await onWall('redraw wall new');
  await p.click('.dc-wall-add');
  await sleep(300);
  await kept(p, 'new wall name', '.dc-wall-input', designChange);
  await p.close();
  p = await onWall('redraw wall rename');
  await p.click('.dc-wall-strip [aria-label^="Actions for"]');
  await sleep(300);
  await p.click('.dc-popup [role=menuitem]', { text: 'Rename' });
  await sleep(400);
  await kept(p, 'wall name', '.dc-wall-input', designChange);
  await p.guest(`win.__dcFake.walls.seed('${SLUG}', [{ id: 'main', name: 'Agent wall', screens: ['home'] }]); win.__dcFake.writeFile('${SLUG}', 'notes.md', 'renamed by the agent'); return true`);
  await p.waitFor('return !doc.querySelector(".dc-wall-input")', 'the field closes when the agent renames the wall');
  await sleep(800);
  check((await p.guest('return doc.querySelector(".dc-wall-strip [role=tab]")?.textContent')).includes('Agent wall'), 'wall name: the agent’s name stays');
  await p.close();

  // ---- the design system page
  p = await onSystem('redraw needs work', 'tidepool');
  await section(p, 'foundations', 'typography');
  await p.click('.dc-syspg-review .oc-sdk-btn', { text: 'Needs work' });
  await kept(p, 'needs work note', '.dc-syspg-note', systemChange('tidepool'));
  await p.close();
  for (const [name, area, id, button, field] of [
    ['new component group', 'components', 'components', '[data-focus-key="cg:new"]', '.dc-cg-input'],
    ['new asset group', 'brand', 'assets', '[data-focus-key="ag:new"]', '.dc-ag-input'],
  ]) {
    p = await onSystem(`redraw ${name}`, 'tidepool');
    await section(p, area, id);
    await p.click(button);
    await kept(p, name, field, systemChange('tidepool'));
    await p.close();
  }
  p = await onSystem('redraw board comment', 'harbor');
  await p.guest('doc.querySelector(".dc-bc-headbtn[aria-expanded=false]")?.click(); return true');
  await sleep(400);
  await p.guest('doc.querySelector(".dc-bc .dc-comment-main, .dc-bc-row button, .dc-bc-body li button")?.click(); return true');
  await sleep(700);
  await kept(p, 'comment on a system’s board', '.dc-bc-card textarea', systemChange('harbor'));
  await p.shot('fields-redraw-board-comment');
  await p.close();

  // ---- folder names in the library
  p = await open('redraw folder rename');
  await p.click('.dc-side-heading .oc-sdk-btn', { text: 'New folder' });
  await p.type('.dc-side-create input', 'Launch');
  await p.key('Enter', { focus: '.dc-side-create input' });
  await sleep(900);
  await p.click('[aria-label="Actions for folder Launch"]');
  await sleep(300);
  await p.click('.dc-popup [role=menuitem]', { text: 'Rename' });
  await sleep(400);
  await kept(p, 'folder name', '.dc-side-row-edit input', designChange);
  await p.close();
};
