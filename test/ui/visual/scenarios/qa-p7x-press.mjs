// QA of the tap that closes a menu, popover, dropdown or dialog (components/tap-away.ts): nothing but that one press is
// swallowed, and no blocker stays on the window. Real touch, pen, mouse and key events, rail 320 and 480, phone, tablet, desktop.
const MENU = '.dc-popup:not([data-dc-ghost])';
const DROP = '.oc-sdk-popup:not(.dc-popup):not([data-dc-ghost])';
const DIALOG = '.dc-sheet[data-variant="dialog"]:not([data-dc-ghost])';
export const run = async ({ PHONE, openPage, check, listReady, thumbsReady, sleep }) => {
  const q = JSON.stringify;
  const SIZES = [['rail-320', { ...PHONE, width: 320, surface: 'panel' }], ['rail-480', { ...PHONE, width: 480, surface: 'panel' }], ['phone', { ...PHONE, surface: 'page' }],
    ['tablet', { width: 1180, height: 820, surface: 'page', device: { formFactor: 'tablet', pointer: 'coarse', insets: { top: 0, right: 0, bottom: 0, left: 0 }, keyboard: 0 } }]];
  const tools = (p) => {
    const touch = (type, pts) => p.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((t, i) => ({ x: t.x, y: t.y, radiusX: 4, radiusY: 4, force: 1, id: t.id ?? i + 1 })) });
    const has = (s) => p.guest(`return !!doc.querySelector(${q(s)})`);
    const left = () => p.guest('return [...win.__live].map((e) => e.t).join()');
    const heard = () => p.guest('const v = win.__probe.join(); win.__probe.length = 0; return v');
    const mid = async (s, n = 0, text = null) => { const r = await p.rect(s, n, text); return r && { x: r.x + r.w / 2, y: r.y + r.h / 2 }; };
    const arm = () => p.guest(`if (win.__live) return true; win.__live = new Set(); win.__probe = [];
      const add = win.addEventListener, rem = win.removeEventListener;
      win.addEventListener = function (t, f, o) { if (o === true && ['click', 'pointerup', 'pointercancel', 'pointerdown'].includes(t)) win.__live.add({ t, f }); return add.call(win, t, f, o); };
      win.removeEventListener = function (t, f, o) { for (const e of win.__live) if (e.t === t && e.f === f) win.__live.delete(e); return rem.call(win, t, f, o); };
      win.addEventListener('message', (e) => { if (e.data && e.data.qa) win.__probe.push('frame-' + e.data.qa); }); return true`);
    /** A probe beside every open box: a button, or a sandboxed frame like a design's. */
    const plant = async (kind = 'button') => { const at = await p.guest(`doc.querySelector('.qa-probe')?.remove(); const rects = [...doc.querySelectorAll('${MENU}, ${DROP}')].map((n) => n.getBoundingClientRect());
      let at = null; for (let y = win.innerHeight - 70; y > 40 && !at; y -= 12) for (let x = 45; x < win.innerWidth - 40; x += 12) if (rects.every((r) => x < r.left - 46 || x > r.right + 46 || y < r.top - 36 || y > r.bottom + 36)) { at = { x, y }; break; }
      if (!at) return null; const b = doc.createElement(${q(kind === 'frame' ? 'iframe' : 'button')}); b.className = 'qa-probe';
      b.style.cssText = 'position:fixed;left:' + (at.x - 40) + 'px;top:' + (at.y - 30) + 'px;width:80px;height:60px;min-width:0;padding:0;border:0;background:red;z-index:15';
      if (${kind === 'frame'}) { b.setAttribute('sandbox', 'allow-scripts'); b.srcdoc = '<body style="height:100vh;margin:0"><script>for (const t of ["pointerdown","pointerup","click"]) addEventListener(t, () => parent.postMessage({ qa: t }, "*"), true)<\\/script>'; }
      else for (const t of ['pointerdown', 'mousedown', 'click', 'focus', 'contextmenu']) b.addEventListener(t, () => win.__probe.push(t));
      doc.querySelector('.dc-app').append(b); win.__probe.length = 0; return at`); await sleep(kind === 'frame' ? 350 : 30); return at; };
    return { touch, has, left, heard, mid, arm, plant };
  };
  const btns = '[data-slug] .dc-iconbtn[aria-haspopup="menu"], [data-slug] .dc-iconbtn';
  for (const [name, size] of SIZES) {
    const tag = `press-${name}`; console.log(tag);
    const p = await openPage({ ...size, theme: 'dark', label: tag }); await listReady(p); await thumbsReady(p);
    const { touch, has, left, heard, mid, arm, plant } = tools(p); await arm();
    const open = async () => { const a = await mid(btns); await p.tap(a.x, a.y); await sleep(350); check(await has(MENU), `${tag}: a finger's tap opens the menu`); };
    const clean = async (what) => check((await left()) === '' && !(await has(`${MENU}, ${DROP}`)), `${tag}: ${what}: closed, no blocker left (${await left()})`);
    let at;
    await open(); at = await plant(); check(!!at, `${tag}: room for a probe`);
    await p.tap(at.x, at.y); await sleep(60); check((await heard()) === '', `${tag}: tap: nothing under it`); await clean('tap');
    await p.tap(at.x, at.y); await sleep(60); check((await heard()).endsWith('click'), `${tag}: the very next tap presses`);
    await open(); at = await plant(); await p.tap(at.x, at.y); await p.tap(at.x, at.y); await sleep(80); { const h = await heard(); check(h === 'pointerdown,mousedown,focus,click' || h.split('click').length === 2, `${tag}: double tap: only the second is heard (${h})`); } await clean('double tap');
    await open(); at = await plant(); await touch('touchStart', [at]); await sleep(900); check(!(await has(MENU)), `${tag}: long press closes on the press`); await touch('touchEnd', []); await sleep(30); await p.tap(at.x, at.y); await sleep(60); { const h = await heard(); check(h.endsWith('click') && !h.includes('contextmenu'), `${tag}: long press, then a tap at once presses (${h})`); }
    await sleep(450); await clean('long press');
    // keys right after the closing tap, and right after a slow drag that gives no click
    await open(); at = await plant(); await p.tap(at.x, at.y); await p.guest('doc.querySelector(".qa-probe").focus(); return true');
    for (const type of ['keyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
    await sleep(60); check((await heard()).includes('click'), `${tag}: Enter right after the closing tap presses`);
    // a scroll that starts outside
    await open(); at = await plant(); const top = () => p.guest('return Math.max(0, ...[...doc.querySelectorAll("*")].map((n) => n.scrollTop))');
    await p.guest('doc.querySelector(".qa-probe").remove(); return true'); const free = await p.guest(`const rects=[...doc.querySelectorAll('${MENU}')].map(n=>n.getBoundingClientRect()); for (let y = win.innerHeight - 120; y > 200; y -= 10) for (let x = 30; x < win.innerWidth - 30; x += 20) { const n = doc.elementFromPoint(x, y); if (n && n.closest('[data-slug]') && rects.every((r) => x < r.left || x > r.right || y < r.top || y > r.bottom)) return { x, y }; } return null`);
    if (free) { const t0 = await top(); await touch('touchStart', [free]); for (let i = 1; i <= 10; i++) { await touch('touchMove', [{ x: free.x, y: free.y - i * 14 }]); await sleep(16); } const during = await top(); await touch('touchEnd', []); await sleep(30); console.log('  scroll', t0, '->', during); check(!(await has(MENU)) , `${tag}: scroll from outside closes the menu`); await sleep(450); await clean('scroll'); await p.guest('for (const n of doc.querySelectorAll("*")) if (n.scrollTop) n.scrollTop = 0; return true'); await sleep(200); }
    // the button that opened it, and another menu button
    await open(); const a = await mid(btns); await p.tap(a.x, a.y); await sleep(350); await clean('its own button closes it'); await open();
    const two = await p.guest(`const rects=[...doc.querySelectorAll('${MENU}')].map(n=>n.getBoundingClientRect()); const l=[...doc.querySelectorAll('[data-slug] .dc-iconbtn')].filter(n=>n.getClientRects().length&&n.getAttribute('aria-expanded')!=='true').map(n=>n.getBoundingClientRect()).find(b=>b.bottom<win.innerHeight-40&&b.top>60&&rects.every(r=>b.right<r.left||b.left>r.right||b.bottom<r.top||b.top>r.bottom)); return l?{x:l.left+l.width/2,y:l.top+l.height/2}:null`);
    if (two) { await p.tap(two.x, two.y); await sleep(350); console.log('  other menu button, first tap opens:', await has(MENU)); if (!(await has(MENU))) await p.tap(two.x, two.y); await sleep(350); check(await has(MENU), `${tag}: another menu button opens by its next tap at the latest`); }
    if (await has(MENU)) { at = await plant(); await p.tap(at.x, at.y); await sleep(100); }
    // two fingers; the second lifts first
    await open(); at = await plant(); await touch('touchStart', [at]); await touch('touchStart', [{ ...at, id: 1 }, { x: at.x + 20, y: at.y + 8, id: 2 }]); await touch('touchEnd', [{ ...at, id: 1 }]); await touch('touchEnd', []); await sleep(500); await clean('two fingers'); await heard(); await p.tap(at.x, at.y); await sleep(60); check((await heard()).endsWith('click'), `${tag}: a tap after two fingers presses`);
    // cancelled touch; the thing under the finger goes away mid press
    await open(); at = await plant(); await touch('touchStart', [at]); await touch('touchCancel', []); await sleep(30); await clean('cancelled touch');
    await open(); at = await plant(); await touch('touchStart', [at]); await p.guest('doc.querySelector(".qa-probe").remove(); return true'); await touch('touchEnd', []); await sleep(500); console.log('  target removed mid press, left:', await left());
    // a design frame under the finger
    await p.guest('for (const e of [...win.__live]) win.removeEventListener(e.t, e.f, true); return true');
    await open(); at = await plant('frame'); await p.tap(at.x, at.y); await sleep(500); check((await heard()) === '', `${tag}: frame: the design hears nothing`); await clean('frame');
    await p.tap(at.x, at.y); await sleep(200); { const h = await heard(); check(h.includes('frame-click'), `${tag}: frame: the next tap reaches the design (${h})`); }
    await open(); at = await plant('frame'); await touch('touchStart', [at]); await p.guest('return doc.body.offsetWidth'); await sleep(700); await touch('touchMove', [{ x: at.x + 14, y: at.y + 6 }]); await touch('touchEnd', []); await sleep(500); { const h = await heard(); check(h === '', `${tag}: frame: held and slid: nothing in the design (${h})`); } await clean('frame held and slid');
    // outside, the start beside the frame, the lift over it
    await open(); at = await plant('frame'); await touch('touchStart', [{ x: at.x - 42, y: at.y - 34 }]); await sleep(120); await touch('touchMove', [{ x: at.x, y: at.y }]); await sleep(30); await touch('touchEnd', []); await sleep(500); console.log('  lift over a frame, heard:', await heard()); await clean('lift over a frame');
    // dialogs
    await p.guest('doc.querySelector(".qa-probe")?.remove(); return true');
    const rename = async () => { await open(); const r = await mid(`${MENU} [role=menuitem]`, 0, 'Rename'); await p.tap(r.x, r.y); await sleep(450); check(await has(`${DIALOG} input`), `${tag}: a tap on a menu row opens Rename`); };
    const scrim = () => p.guest(`const s = doc.querySelector('${DIALOG} .dc-sheet-scrim'); for (let y = 30; y < win.innerHeight; y += 6) for (let x = 6; x < win.innerWidth; x += 6) if (doc.elementFromPoint(x, y) === s) return { x, y }; return null`);
    await rename(); at = await scrim(); await p.tap(at.x, at.y); await sleep(300); check(!(await has(DIALOG)), `${tag}: a tap on the dimmed area closes Rename`); await clean('dialog');
    await rename(); await p.send('Input.insertText', { text: 'Typed' }); at = await scrim(); await p.tap(at.x, at.y); await sleep(300); check((await p.guest(`return doc.querySelector('${DIALOG} input')?.value + '|' + doc.activeElement.tagName`)) === 'Typed|INPUT', `${tag}: an edited Rename stays, text and focus kept`);
    { const c = await mid(`${DIALOG} button`, 0, 'Cancel'); await p.tap(c.x, c.y); await sleep(350); check(!(await has(DIALOG)), `${tag}: and Cancel still closes it by one tap`); }
    await p.close();
  }
  { const tag = 'press-desktop'; console.log(tag);
    const p = await openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label: tag }); await listReady(p); await thumbsReady(p);
    const { has, left, heard, mid, arm, plant } = tools(p); await arm();
    const N = '[data-slug] .dc-iconbtn'; const spots = await p.guest(`return [...doc.querySelectorAll('${N}')].filter(n=>n.getClientRects().length).slice(0, 12).map(n=>{const r=n.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2,l:n.closest('[data-slug]').dataset.slug}})`);
    const owner = () => p.guest(`return doc.querySelector('[data-slug] [aria-expanded="true"]')?.closest('[data-slug]').dataset.slug ?? null`);
    await p.clickAt(spots[0].x, spots[0].y); await sleep(300); const first = await owner();
    const clear = await p.guest(`const r=doc.querySelector('${MENU}').getBoundingClientRect(); return ${q(spots)}.find(s=>s.l!==${q(first)}&&(s.x<r.left-4||s.x>r.right+4||s.y<r.top-4||s.y>r.bottom+4))`);
    await p.clickAt(clear.x, clear.y); await sleep(300); check((await owner()) === clear.l, `${tag}: one click switches from one menu to another (${first} -> ${await owner()})`);
    let at = await plant(); await p.clickAt(at.x, at.y); await sleep(100); { const h = await heard(); check(h.includes('mousedown') && h.includes('click') && h.includes('focus'), `${tag}: a mouse click beside a menu presses what it lands on (${h})`); } check((await left()) === '', `${tag}: mouse leaves no blocker`);
    const pen = async (x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1, pointerType: 'pen' }); };
    await pen(spots[0].x, spots[0].y); await sleep(300); check(await has(MENU), `${tag}: a pen opens a menu`); at = await plant(); await pen(at.x, at.y); await sleep(100); { const h = await heard(); check(h === '' && !(await has(MENU)), `${tag}: pen: closes, presses nothing (${h})`); } check((await left()) === '', `${tag}: pen leaves no blocker`);
    await pen(at.x, at.y); await sleep(80); check((await heard()).includes('click'), `${tag}: the pen's next tap presses`);
    // pen that slides off and lifts over a design frame, then a mouse click
    await pen(spots[0].x, spots[0].y); await sleep(300); at = await plant('frame'); await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x - 44, y: at.y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'pen' }); await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y, button: 'left', buttons: 1, pointerType: 'pen' }); await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', buttons: 0, clickCount: 1, pointerType: 'pen' }); await sleep(500); console.log('  pen lifted over a frame, left:', await left(), 'menu', await has(MENU), await heard());
    await plant(); { const m = await mid('.qa-probe'); await p.clickAt(m.x, m.y); await sleep(80); check((await heard()).includes('click'), `${tag}: a mouse click after it presses`); } check((await left()) === '', `${tag}: nothing left`);
    await p.close(); }
};
