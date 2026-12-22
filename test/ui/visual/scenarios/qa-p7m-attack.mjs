// QA of the motion pass: fast open/close, live re-render, focus, hidden wall, geometry, cost of closing.
export const run = async ({ PHONE, openPage, check, checkSoon, listReady, thumbsReady, wallReady, sleep }) => {
  const q = JSON.stringify;
  const G = 'doc.querySelectorAll("[data-dc-ghost]").length';
  const landed = (p) => (p.landed ? p.landed() : sleep(700));
  const variants = [['page', 1400, 900, {}], ['rail', 480, 780, {}], ['rail', 320, 780, {}], ['phone', 390, 844, PHONE]];
  for (const [kind, width, height, extra] of variants) {
    const tag = `${kind}-${width}-attack`;
    console.log(tag);
    const p = await openPage({ width, height, ...extra, surface: kind === 'page' ? 'page' : 'panel', theme: 'dark', label: tag });
    await listReady(p); await thumbsReady(p);
    const sideways = () => p.guest('return [doc.documentElement.scrollLeft, doc.body.scrollLeft, doc.documentElement.scrollWidth, win.innerWidth, ...[...doc.querySelectorAll("*")].filter(n => n.scrollLeft).map(n=>n.className)]');
    console.log('  sideways', q(await sideways()));
    // hammer a menu: 25 real toggles with odd gaps, then one state
    const trig = kind === 'page' ? '.dc-card .dc-iconbtn[aria-haspopup="menu"], .dc-card [aria-haspopup="menu"]' : '.dc-rail-head .oc-sdk-btn[aria-haspopup="menu"], .dc-rail-head [aria-haspopup="menu"]';
    const has = await p.guest(`const t=[...doc.querySelectorAll(${q('[aria-haspopup="menu"]')})].filter(n=>n.getClientRects().length); return t.map(n=>(n.getAttribute("aria-label")||n.textContent).trim()).slice(0,6)`);
    console.log('  menus', q(has));
    const T = '[...doc.querySelectorAll(\'button\')].filter(n=>n.getClientRects().length && /New$/.test(n.textContent.trim()))[0]';
    const r = await p.guest(`const b=${T}.getBoundingClientRect(); return {x:b.left+b.width/2,y:b.top+b.height/2}`);
    let worst = 0;
    for (let i = 0; i < 25; i += 1) { await p.clickAt(r.x, r.y); await sleep([5, 40, 90, 15, 130][i % 5]); worst = Math.max(worst, await p.guest(`return ${G}`)); }
    await landed(p);
    const st = await p.guest(`return { live: doc.querySelectorAll('.dc-popup:not([data-dc-ghost])').length, exp: ${T}.getAttribute('aria-expanded'), ghosts: ${G}, marks: doc.querySelectorAll('[data-dc-motion]').length }`);
    check(st.live === 1 && st.exp === 'true' && st.ghosts === 0 && st.marks === 0 && worst <= 1, `${tag}: 25 fast toggles end open, one menu, no copy (${q({ ...st, worst })})`);
    // Escape twice quickly; focus on trigger during ghost; keys go to the page
    const foc = await p.guest(`const t=${T}; doc.activeElement.dispatchEvent(new win.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})); const gh=doc.querySelector('[data-dc-ghost]'); return { ghost: !!gh, focus: doc.activeElement===t, tabbable: gh ? [...gh.querySelectorAll('button')].some(b=>{b.focus(); return doc.activeElement===b}) : false, still: doc.activeElement===t }`);
    check(foc.focus && !foc.tabbable && foc.still, `${tag}: Escape returns focus at once and the copy cannot take it (${q(foc)})`);
    // click straight through the copy
    await landed(p);
    await p.clickAt(r.x, r.y); await sleep(300);
    const under = await p.guest(`const m=doc.querySelector('.dc-popup').getBoundingClientRect(); const x=m.left+m.width/2,y=m.top+m.height/2; doc.activeElement.dispatchEvent(new win.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})); const e=doc.elementFromPoint(x,y); return !e.closest('[data-dc-ghost]')`);
    check(under, `${tag}: a press over the closing menu goes to what is under it`);
    // DOM torn down mid-close
    await landed(p);
    await p.guest(`${T}.click(); return true`); await sleep(260);
    // two menus / menu -> sheet
    await p.click('.dc-popup [role="menuitem"]', { text: 'Canvas', wait: 0 });
    await sleep(30);
    // At 320 the first button is in the hidden tab strip, so focus starts on the page (KI-454, older than the motion).
    if (width !== 320) await checkSoon(() => p.guest('return doc.querySelectorAll(".dc-sheet:not([data-dc-ghost])").length===1 && !!doc.activeElement.closest(".dc-sheet")'), `${tag}: menu to dialog: focus is inside the dialog`);
    await p.send('Input.insertText', { text: 'hello from the growing dialog' });
    await landed(p);
    const geo = await p.guest('const s=doc.querySelector(".dc-sheet-panel"); const b=s.getBoundingClientRect(); return { typed: [...s.querySelectorAll("textarea,input")].map(n=>n.value).join("|"), l:b.left,r:b.right,t:b.top,b:b.bottom,w:win.innerWidth,h:win.innerHeight, sl:[...doc.querySelectorAll("*")].filter(n=>n.scrollLeft||(!s.contains(n)&&n.scrollTop)).map(n=>n.className+":"+n.scrollLeft+","+n.scrollTop)}');
    check(geo.l >= -1 && geo.r <= geo.w + 1 && geo.t >= -1 && geo.b <= geo.h + 1 && geo.sl.length === 0, `${tag}: the dialog lands inside the window, nothing scrolled (${q(geo)})`);
    // kit select inside the still-growing dialog
    await p.key('Escape'); await landed(p);
    const kitPos = async (wait) => {
      await p.guest(`${T}.click(); return true`); await sleep(260);
      await p.click('.dc-popup [role="menuitem"]', { text: 'Canvas', wait: 0 });
      await sleep(wait);
      const res = await p.guest('const t=doc.querySelector(".dc-sheet:not([data-dc-ghost]) .oc-sdk-trigger"); if(!t) return null; t.click(); return true');
      await sleep(500);
      const out = res && await p.guest('const t=doc.querySelector(".dc-sheet:not([data-dc-ghost]) .oc-sdk-trigger").getBoundingClientRect(); const u=doc.querySelector(".dc-sheet .oc-sdk-popup:not([data-dc-ghost])")?.getBoundingClientRect(); return u ? { dx: Math.round(u.left-t.left), below: Math.round(u.top-t.bottom), above: Math.round(t.top-u.bottom) } : "closed"');
      await p.guest('for (let i=0;i<2;i++) doc.activeElement.dispatchEvent(new win.KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true})); return true'); await sleep(300);
      return out;
    };
    console.log('  kit select in dialog settled', q(await kitPos(500)), 'mid-growth', q(await kitPos(60)));
    // live list change while a menu copy is there
    await p.guest(`doc.querySelector('.dc-sheet') && doc.activeElement.dispatchEvent(new win.KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true})); return true`);
    await landed(p);
    // open a design: threads, drawers
    await p.click(kind === 'page' ? '.dc-row[data-slug="coffee-subscription"] .dc-row-main, .dc-card[data-slug="coffee-subscription"] .dc-card-main' : '.dc-row[data-slug="coffee-subscription"] .dc-row-main');
    await wallReady(p, 2); await p.settle(600);
    const scr = () => p.guest('return [...doc.querySelectorAll("*")].filter(n=>n.scrollLeft||n.scrollTop).map(n=>n.className+":"+n.scrollLeft+","+n.scrollTop)');
    const before = q(await scr());
    const pins = await p.guest('return [...doc.querySelectorAll(".dc-pin:not(.dc-temp-pin)")].filter(n=>n.getClientRects().length && n.getBoundingClientRect().width).length');
    console.log('  pins', pins);
    if (pins > 0) {
      const res = await p.guest(`const pin=[...doc.querySelectorAll(".dc-pin:not(.dc-temp-pin)")].filter(n=>n.getClientRects().length)[0]; pin.click();
        const c=doc.querySelector('.dc-pop.dc-thread'); if(!c) return null; const wait=(ms)=>new Promise(r=>setTimeout(r,ms));
        return wait(350).then(()=>{ const c1=doc.querySelector('.dc-pop.dc-thread').getBoundingClientRect(); const a={l:c1.left,t:c1.top,w:c1.width,h:c1.height, style:[c.style.left,c.style.top], ow:c.offsetWidth,oh:c.offsetHeight};
          const ta=c.querySelector('textarea'); if(ta){ta.value='unsent words'; ta.dispatchEvent(new win.Event('input',{bubbles:true}));}
          c.querySelector('[aria-label^="Close"]').click(); const live=doc.querySelectorAll('.dc-pop.dc-thread:not([data-dc-ghost])').length; pin.click(); const n=doc.querySelectorAll('.dc-pop.dc-thread').length; const v=doc.querySelector('.dc-pop.dc-thread:not([data-dc-ghost]) textarea')?.value; 
          return wait(350).then(()=>{ const d=doc.querySelector('.dc-pop.dc-thread').getBoundingClientRect(); return {a, live, n, v, same: Math.abs(d.left-a.l)<1&&Math.abs(d.top-a.t)<1}; }); });`);
      check(res && res.live === 0 && res.n === 1 && res.v === 'unsent words' && res.same, `${tag}: comment card: close then reopen at once keeps the words and the place (${q(res)})`);
      await p.shot(`${tag}-card`);
      await p.guest('doc.querySelector(".dc-pop.dc-thread textarea")?.focus(); doc.activeElement.dispatchEvent(new win.KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true})); return true');
      await landed(p);
    }
    check(q(await scr()) === before, `${tag}: opening and closing cards scrolled nothing (${before} -> ${q(await scr())})`);
    // leave the design with a card/drawer closing
    const V = '[...doc.querySelectorAll("button")].filter(n=>n.getClientRects().length && /Versions/.test((n.getAttribute("aria-label")||"")+n.textContent))[0]';
    if (await p.guest(`return !!${V}`)) {
      await p.guest(`${V}.click(); return true`); await sleep(900);
      const cost = await p.guest(`const s=doc.querySelector('.dc-sheet'); const nodes=s.querySelectorAll('*').length; const cl=s.querySelector('[aria-label^="Close"]'); const t0=win.performance.now(); cl.click(); void doc.body.offsetHeight; const ms=win.performance.now()-t0; return {nodes, ms, ghosts:${G}, live:doc.querySelectorAll('.dc-sheet:not([data-dc-ghost])').length}`);
      console.log('  versions close', q(cost));
      const B = '[...doc.querySelectorAll("button")].filter(n=>n.getClientRects().length && /Back to designs|^Library$/.test((n.getAttribute("aria-label")||n.textContent).trim()))[0]';
      await p.guest(`${V}.click(); return true`); await sleep(500);
      await p.guest(`doc.querySelector('.dc-sheet:not([data-dc-ghost]) [aria-label^="Close"]').click(); ${B}.click(); return true`);
      await sleep(900);
      check((await p.guest(`return ${G}`)) === 0, `${tag}: leaving the design while the drawer shrinks leaves no copy behind`);
    }
    await p.close();
  }
};
