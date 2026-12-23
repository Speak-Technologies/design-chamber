// Visual scenario for WP-D1e E2 (adding data): the New data page flow from the Data tile, the import preview, the
// upload with its progress and Stop, a failed add that keeps the file, the Sources panel with Remove and Undo, and a
// file dropped on an open data page. The type is turned on for this run (`?ship=data`); every route is the fake's
// (fake-data.ts: `POST /uploads` with `purpose: 'data-file'`, its chunks and delete, the source routes and
// `POST /artifacts`). Files are made in the guest (`new File`) and given to the file input or a drop event.
//   new        page 1400 and rail 320 and 480, dark and light: drop zone, preview, a delimiter change, the question,
//              Start; the new page opens with its source; the steps are three (a file, a question, Start)
//   refusals   an old Excel file, two files at once, a file whose header is uncertain (the question and its answers),
//              JSON, and hostile names and cells drawn as text
//   stop       Stop during the upload frees the staged file and keeps the file; a refused add says so and Try again
//              adds it
//   sources    the panel on the page, the rail and the phone: rows, a source that needs a look, Remove with Undo
//              (no confirm), Escape gives focus back, the empty panel's one action; Show in folder is not on the phone
//   drop       a file dragged over an open data page lights it up; dropped, it is added and the page offers the agent
//   motion     reduced motion: the drop layer and the skeleton do not move
//   perf       a 5 MB file: the preview redraws within 150 ms of a delimiter change at CPU x4
// DATA_IMPORT=<part> runs one part (development only).

const DATA = 'window.frames[0].__dcFake.data';

/** CSV text: a header and `n` rows of sales, with `sep` between fields. */
const salesCsv = (n, sep = ',') => {
  const lines = [['date', 'region', 'product', 'units', 'amount'].join(sep)];
  const regions = ['EU', 'UK', 'US', 'APAC', 'LATAM'];
  for (let i = 0; i < n; i += 1) {
    const day = String((i % 28) + 1).padStart(2, '0');
    lines.push([`2026-11-${day}`, regions[i % 5], `Item ${(i * 7) % 40}`, String((i * 13) % 90 + 1), ((i * 37.5) % 900 + 10).toFixed(2)].join(sep));
  }
  return `${lines.join('\n')}\n`;
};

export const run = async ({ PHONE, openPage, check, checkSoon, sleep, straight }) => {
  const only = process.env.DATA_IMPORT ?? '';
  const part = (name) => only === '' || only === name;

  const open = async ({ surface, width, height = 900, theme, label, device = null, storage = {} }) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=data', storage: { 'library-view:page': 'tiles', ...storage }, ...(device ? { device } : {}) });
    await p.host(`${DATA}.seed(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"store-performance\\"]")', 'the data pages in the library');
    return p;
  };
  /** Puts a file made in the guest into the file input inside `scope` and sends its change. */
  const choose = (p, scope, name, text, type = 'text/csv') =>
    p.guest(`
      const input = doc.querySelector(${JSON.stringify(`${scope} input[type=file]`)});
      const dt = new win.DataTransfer();
      for (const [n, t] of ${JSON.stringify(Array.isArray(name) ? name.map((n, i) => [n, text[i]]) : [[name, text]])}) dt.items.add(new win.File([t], n, { type: ${JSON.stringify(type)} }));
      input.files = dt.files;
      input.dispatchEvent(new win.Event('change', { bubbles: true }));
      return true`);
  /** A drag of one file over `target`: enter, over, then (when `drop`) the drop. */
  const drag = (p, target, name, text, { drop = true } = {}) =>
    p.guest(`
      const node = doc.querySelector(${JSON.stringify(target)});
      const dt = new win.DataTransfer();
      dt.items.add(new win.File([${JSON.stringify(text)}], ${JSON.stringify(name)}, { type: 'text/csv' }));
      const fire = (type) => { const e = new win.DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }); node.dispatchEvent(e); return e.defaultPrevented; };
      const took = fire('dragenter') && fire('dragover');
      if (${drop}) fire('drop');
      return took`);
  const openNew = async (p, surface) => {
    if (surface === 'page') await p.click('.dc-make-tile[data-type="data"]');
    else {
      await p.click('.oc-sdk-btn', { text: 'New' });
      await p.click('.dc-popup [role="menuitem"]', { text: 'Data' });
    }
    await p.waitFor('return !!doc.querySelector(".dc-data-new-sheet .dc-data-drop")', 'the New data page sheet');
    await sleep(250);
  };
  const previewReady = (p) => p.waitFor('return doc.querySelector(".dc-data-import")?.dataset.state === "ready" || doc.querySelector(".dc-data-import")?.dataset.state === "refused"', 'the preview');
  const pick = async (p, scope, label, option) => {
    await p.click(`${scope} .oc-sdk-trigger, ${scope} button`, { text: label });
    await p.waitFor('return !!doc.querySelector(".oc-sdk-popup [role=option]")', `the ${label} options`);
    await p.click('.oc-sdk-popup [role=option]', { text: option });
  };
  const noSideways = async (p, tag) => {
    check(await p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth + 1'), `${tag}: nothing scrolls sideways`);
    check(await p.guest('const b = doc.querySelector(".dc-sheet .dc-sheet-body"); return !b || b.scrollWidth <= b.clientWidth + 1'), `${tag}: the sheet does not scroll sideways (the table scrolls in its own box)`);
  };
  const back = async (p) => {
    await p.guest('doc.querySelector(".dc-data-bar button").click(); return true');
    await p.waitFor('return !doc.querySelector(".dc-data-view")', 'the library again');
    await sleep(200);
  };
  const openData = async (p, slug) => {
    await p.click(`[data-slug="${slug}"] button`);
    await p.waitFor('const v = doc.querySelector(".dc-data-view"); return !!v && v.dataset.phase !== "loading"', `the data view for ${slug}`);
    await sleep(300);
  };

  // ------------------------------------------------------------ new: the Data tile, the preview, the question, Start
  if (part('new')) {
    for (const theme of ['dark', 'light']) {
      for (const s of [
        { name: 'page-1400', surface: 'page', width: 1400 },
        { name: 'rail-320', surface: 'panel', width: 320 },
        { name: 'rail-480', surface: 'panel', width: 480 },
      ]) {
        const tag = `${s.name}-${theme}-data-new`;
        console.log(tag);
        const p = await open({ surface: s.surface, width: s.width, theme, label: tag });
        await openNew(p, s.surface);
        check(straight(await p.guest('return doc.querySelector(".dc-data-new-sheet .dc-sheet-title").textContent')) === 'New data page', `${tag}: the sheet is New data page`);
        check(await p.guest('return doc.activeElement?.textContent?.includes("Choose file")'), `${tag}: focus starts on Choose file`);
        check(await p.guest('const b = [...doc.querySelectorAll(".dc-data-new-sheet .dc-sheet-foot button")].find((n) => n.textContent.trim() === "Start"); return !!b && b.disabled && /Add a file first/.test(b.title)'), `${tag}: Start says what is missing`);
        check(straight(await p.guest('return doc.querySelector(".dc-data-drop-types").textContent')).includes('XLSX'), `${tag}: the drop zone says XLSX is not read yet`);
        await p.shot(`${tag}-01-empty`);

        // A drag lights the zone up; the drop takes the file.
        check(await drag(p, '.dc-data-new-sheet .dc-sheet-panel', 'sales.csv', salesCsv(240), { drop: false }), `${tag}: the sheet takes a dragged file`);
        check(await p.guest('return doc.querySelector(".dc-data-drop").dataset.over === "true"'), `${tag}: the drop zone lights up`);
        await p.shot(`${tag}-02-drag-over`);
        await drag(p, '.dc-data-new-sheet .dc-sheet-panel', 'sales.csv', salesCsv(240));
        await previewReady(p);
        check(await p.guest('return doc.querySelector(".dc-data-import").dataset.state === "ready"'), `${tag}: the preview read the file`);
        check(await p.guest('return doc.querySelectorAll(".dc-data-import-table tbody tr").length === 20'), `${tag}: the preview shows the first 20 rows`);
        check(straight(await p.guest('return doc.querySelector(".dc-data-file-name").textContent')) === 'sales.csv', `${tag}: the file row names the file`);
        const types = await p.guest('return [...doc.querySelectorAll(".dc-data-import-type .oc-sdk-trigger, .dc-data-import-type button")].map((n) => n.textContent.trim())');
        check(types.length >= 5 && types[0] === 'Date' && types[3] === 'Number', `${tag}: the columns read as their types (${types.join(', ')})`);
        await noSideways(p, tag);
        await p.shot(`${tag}-03-preview`);

        // A delimiter change redraws at once: the five columns become one.
        await pick(p, '.dc-data-import-controls', 'Comma', 'Semicolon');
        await checkSoon(() => p.guest('return doc.querySelectorAll(".dc-data-import-table thead th").length === 1'), `${tag}: Semicolon reads one column`);
        await pick(p, '.dc-data-import-controls', 'Semicolon', 'Comma');
        await checkSoon(() => p.guest('return doc.querySelectorAll(".dc-data-import-table thead th").length === 5'), `${tag}: Comma reads five again`);

        await p.type('.dc-data-question textarea', 'Which regions grew fastest?');
        await p.host(`${DATA}.slowUploads(${s.name === 'page-1400' ? 500 : 0}); true`);
        await p.click('.dc-data-new-sheet .dc-sheet-foot button', { text: 'Start' });
        if (s.name === 'page-1400') {
          await p.waitFor('const u = doc.querySelector(".dc-data-upload"); return !!u && !u.hidden', 'the progress line');
          check(straight(await p.guest('return doc.querySelector(".dc-data-upload-text").textContent')).startsWith('Adding sales.csv'), `${tag}: the progress line names the file`);
          await p.shot(`${tag}-04-adding`);
          await p.host(`${DATA}.slowUploads(0); true`);
        }
        await p.waitFor('return !!doc.querySelector(".dc-data-view[data-slug=sales]")', 'the new data page', 15000);
        await sleep(400);
        const log = await p.host(`${DATA}.log()`);
        const last = log.adds[log.adds.length - 1];
        check(log.creates.at(-1)?.title === 'Sales' && log.creates.at(-1)?.brief === 'Which regions grew fastest?', `${tag}: the page is made with the question as its brief`);
        check(last?.name === 'sales.csv' && last.columns.length === 5 && last.read?.delimiter === ',', `${tag}: the file is added with its columns and read options`);
        check(log.uploads.at(-1)?.used === true && log.uploads.at(-1)?.deleted === false, `${tag}: the staged upload went into the page`);
        check(await p.guest('const v = doc.querySelector(".dc-data-view"); return v.dataset.phase === "ready"'), `${tag}: the new page opens`);
        // It opens as a data page even before the list has it (browser pass item 2), and shows its file's first rows.
        check(await p.guest('return !/didn.t open|can.t do that/.test(doc.body.textContent)'), `${tag}: the new page opens as a data page, never as a canvas`);
        await checkSoon(() => p.guest('const c = doc.querySelector(".dc-data-first"); return !!c && c.querySelectorAll("tbody tr").length > 0 && [...c.querySelectorAll("button")].some((b) => /Ask the agent to build the page/.test(b.textContent))'), `${tag}: the new page shows the file's first rows with Ask the agent to build the page`);
        check(await p.guest('return doc.querySelectorAll(".dc-data-screen button").length === 1'), `${tag}: one way forward on the new page`);
        // The cells read as the file wrote them (round 3 P5): ISO dates and amounts with two decimals, no currency added.
        check(await p.guest('const cells = [...doc.querySelectorAll(".dc-data-first tbody tr:first-child td")].map((c) => c.textContent); return /^\\d{4}-\\d{2}-\\d{2}$/.test(cells[1]) && /^\\d+\\.\\d{2}$/.test(cells[4])'), `${tag}: the first rows show the file's own text`);
        await p.dismissToasts();
        await p.shot(`${tag}-05-made`);
        await p.close();
      }
    }
  }

  // ------------------------------------------------------------ refusals and things to check
  if (part('refusals')) {
    for (const [surface, width, theme] of [['page', 1400, 'dark'], ['panel', 320, 'light']]) {
      const tag = `${surface === 'page' ? 'page' : 'rail'}-${width}-${theme}-data-refusals`;
      console.log(tag);
      const p = await open({ surface, width, theme, label: tag });
      await openNew(p, surface);

      await choose(p, '.dc-data-new-sheet', 'budget.xls', 'old');
      await checkSoon(() => p.guest('const n = doc.querySelector(".dc-data-drop-problem"); return !n.hidden && /older, macro-enabled or binary Excel workbook/.test(n.textContent)'), `${tag}: an old Excel file is refused in plain words`);
      await choose(p, '.dc-data-new-sheet', ['a.csv', 'b.csv'], ['x\n1\n', 'y\n2\n']);
      await checkSoon(() => p.guest('const n = doc.querySelector(".dc-data-drop-problem"); return !n.hidden && /one file/i.test(n.textContent)'), `${tag}: two files at once ask for one`);
      await p.shot(`${tag}-01-refused`);

      // No evidence for or against a header row: the question and its two answers.
      await choose(p, '.dc-data-new-sheet', 'codes.csv', 'alpha,beta\ngamma,delta\nepsilon,zeta\n');
      await previewReady(p);
      check(await p.guest('const a = doc.querySelector(".dc-data-import-ask"); return !!a && !a.hidden && /Header looks uncertain/.test(a.textContent)'), `${tag}: an uncertain header asks`);
      await p.shot(`${tag}-02-header-question`);
      await p.click('.dc-data-import-ask button', { text: 'No, it is data' });
      await checkSoon(() => p.guest('return doc.querySelectorAll(".dc-data-import-table tbody tr").length === 3'), `${tag}: No reads the first row as data`);

      // Hostile names and cells: drawn as text, nothing runs, nothing spills.
      const hostile = 'name,"<img src=x onerror=alert(1)>","‮gnp.exe"\n"<script>win.__pwned=1</script>",=HYPERLINK("http://x"),' + 'A'.repeat(4000) + '\n';
      await choose(p, '.dc-data-new-sheet', '<b>evil</b>‮.csv', hostile);
      await previewReady(p);
      check(await p.guest('return !doc.querySelector(".dc-data-import img, .dc-data-import script, .dc-data-file b") && win.__pwned === undefined'), `${tag}: hostile names and cells stay text`);
      check(await p.guest('return [...doc.querySelectorAll(".dc-data-import-name")].some((n) => n.textContent.includes("<img"))'), `${tag}: the hostile column name shows as written`);
      await noSideways(p, tag);
      await p.shot(`${tag}-03-hostile`);

      await choose(p, '.dc-data-new-sheet', 'people.json', JSON.stringify([{ name: 'Ada', age: 36 }, { name: 'Grace', age: 45 }]), 'application/json');
      await previewReady(p);
      check(await p.guest('return doc.querySelector(".dc-data-import").dataset.state === "ready" && doc.querySelectorAll(".dc-data-import-table tbody tr").length === 2'), `${tag}: a JSON list of records reads as rows`);
      check(await p.guest('return [...doc.querySelectorAll(".dc-data-import-controls > .dc-data-import-control")][0].hidden === true'), `${tag}: JSON has no delimiter to choose`);
      await p.close();
    }
  }


  // ------------------------------------------------------------ an XLSX workbook: pick the sheet, then the same preview
  if (part('xlsx')) {
    const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    for (const s of [
      { name: 'page-1400', surface: 'page', width: 1400, height: 900, theme: 'dark' },
      { name: 'page-1400', surface: 'page', width: 1400, height: 900, theme: 'light' },
      { name: 'rail-320', surface: 'panel', width: 320, height: 900, theme: 'light' },
      { name: 'rail-480', surface: 'panel', width: 480, height: 900, theme: 'dark' },
      { name: 'phone-390', surface: 'panel', width: PHONE.width, height: PHONE.height, theme: 'dark', device: PHONE.device },
      { name: 'rail-320', surface: 'panel', width: 320, height: 900, theme: 'dark' },
      { name: 'phone-390', surface: 'panel', width: PHONE.width, height: PHONE.height, theme: 'light', device: PHONE.device },
    ]) {
      const tag = `${s.name}-${s.theme}-data-xlsx`;
      console.log(tag);
      const p = await open({ surface: s.surface, width: s.width, height: s.height, theme: s.theme, label: tag, device: s.device ?? null });
      await openNew(p, s.surface);
      await choose(p, '.dc-data-new-sheet', 'sales-2026.xlsx', 'PK fake workbook', XLSX_TYPE);
      await previewReady(p);
      await p.waitFor('return !!doc.querySelector(".dc-data-import [role=radio][data-sheet]")', 'the sheet choices');
      check(straight(await p.guest('return doc.querySelector(".dc-data-file-meta").textContent')).endsWith('3 sheets'), `${tag}: the file row names the workbook's sheets`);
      check(straight(await p.guest('return doc.querySelector(".dc-data-import .dc-pick").textContent')).includes('Which sheet?'), `${tag}: it asks Which sheet?`);
      const labels = await p.guest('return [...doc.querySelectorAll(".dc-data-import [role=radio][data-sheet]")].map((n) => n.dataset.sheet)');
      check(labels.join() === 'Orders,Targets,Notes', `${tag}: visible sheets come first, the hidden one last (${labels.join(', ')})`);
      check(await p.guest('return /Hidden/.test(doc.querySelector("[data-sheet=Notes]").textContent)'), `${tag}: a hidden sheet is marked in words`);
      check(await p.guest('const on = doc.querySelector(".dc-data-import [role=radio][aria-checked=true]"); return !!on && on.dataset.sheet === "Orders" && /Picked/.test(on.textContent)'), `${tag}: the picked sheet is marked`);
      check(straight(await p.guest('return doc.querySelector("[data-sheet=Orders]").textContent')).includes('12,400 rows · 3 columns'), `${tag}: each sheet names its rows and columns`);
      check(straight(await p.guest('return doc.querySelector("[data-sheet=Targets]").textContent')).includes('About 5 rows · about 3 columns'), `${tag}: a sheet not read yet says About`);
      check(await p.guest('const h = [...doc.querySelectorAll(".dc-data-import-table thead th .dc-data-import-name")].map((n) => n.textContent); return h.join() === "date,region,amount"'), `${tag}: the first rows preview like a CSV`);
      check(await p.guest('return doc.querySelectorAll(".dc-data-import-table tbody tr").length === 2'), `${tag}: the sheet's first rows show`);
      check(await p.guest('return [...doc.querySelectorAll(".dc-data-import-controls > .dc-data-import-control")].filter((n) => !n.hidden).map((n) => n.textContent.trim()).join() === "First row is the column names"'), `${tag}: a workbook's one reading choice is the header row`);
      await noSideways(p, tag);
      await p.shot(`${tag}-01-sheets`);

      // A column type picks locally; a sheet change keeps the file and resets the types.
      await p.click('.dc-data-import-table .oc-sdk-trigger', { text: 'Number' });
      await p.waitFor('return !!doc.querySelector(".oc-sdk-popup [role=option]")', 'the type options');
      await p.click('.oc-sdk-popup [role=option]', { text: 'Money' });
      await checkSoon(() => p.guest('return [...doc.querySelectorAll(".dc-data-import-table .oc-sdk-trigger")].some((n) => n.textContent.includes("Money"))'), `${tag}: a column type changes in the preview`);
      await p.guest('doc.querySelector("[data-sheet=Orders]").focus(); return true');
      await p.key('ArrowDown');
      await p.waitFor('return doc.querySelector("[data-sheet=Targets]").getAttribute("aria-checked") === "true" && doc.querySelector(".dc-data-import-table thead th .dc-data-import-name").textContent === "month"', 'the Targets preview');
      check(await p.guest('return doc.querySelector("[data-sheet=Targets]").textContent.includes("Picked") && doc.querySelector("[data-sheet=Orders]").getAttribute("aria-checked") === "false"'), `${tag}: the keyboard picks the next sheet`);
      check(await p.guest('return doc.querySelector(".dc-data-file-name").textContent === "sales-2026.xlsx"'), `${tag}: changing sheets keeps the file`);
      const mid = await p.host(`${DATA}.log()`);
      check(mid.uploads.length === 1 && mid.uploads[0].used === false && mid.uploads[0].deleted === false, `${tag}: the staged file stays while sheets change`);
      check(straight(await p.guest('return doc.querySelector("[data-sheet=Orders]").textContent')).includes('12,400 rows · 3 columns') && !/About/.test(await p.guest('return doc.querySelector("[data-sheet=Orders]").textContent + doc.querySelector("[data-sheet=Targets]").textContent')), `${tag}: a sheet once read keeps its counts`);
      await p.shot(`${tag}-02-targets`);
      if (s.name === 'page-1400' && s.theme === 'dark') {
        await p.guest('doc.querySelector("[data-sheet=Targets]").focus(); return true');
        await p.key('ArrowUp');
        await p.waitFor('return doc.querySelector("[data-sheet=Orders]").getAttribute("aria-checked") === "true" && doc.querySelector(".dc-data-import-table thead th .dc-data-import-name").textContent === "date"', 'Orders again');
        check(await p.guest('return [...doc.querySelectorAll(".dc-data-import-table .oc-sdk-trigger")].every((n) => !n.textContent.includes("Money"))'), `${tag}: changing sheets resets the column types`);
        await p.key('ArrowDown');
        await p.waitFor('return doc.querySelector("[data-sheet=Targets]").getAttribute("aria-checked") === "true"', 'Targets selected again');
      }
      const note = () => p.host(`JSON.stringify(window.__host.storageGet('data-preview-page:${s.surface}') ?? null)`).then(JSON.parse);
      check((await note())?.slug === 'sales-2026', `${tag}: the unstarted preview page is noted`);
      await p.type('.dc-data-question textarea', 'Which regions sold most?');
      await p.click('.dc-data-new-sheet .dc-sheet-foot button', { text: 'Start' });
      await p.waitFor('return !!doc.querySelector(".dc-data-view[data-slug=sales-2026]")', 'the workbook data page', 15000);
      await sleep(300);
      const log = await p.host(`${DATA}.log()`);
      const last = log.adds.at(-1);
      check(log.creates.length === 1 && log.creates[0].title === 'Sales 2026', `${tag}: the preview made one page, Start keeps it (${log.creates.length})`);
      check(last?.name === 'sales-2026.xlsx' && last.sheet === 'Targets' && last.columns.map((c) => c.name).join() === 'month,region,target', `${tag}: the picked sheet is added with its columns`);
      check(log.uploads.at(-1)?.used === true && log.uploads.length === 1, `${tag}: Start uses the staged workbook`);
      check((await note()) === null, `${tag}: Start drops the note`);
      await p.dismissToasts();
      await p.shot(`${tag}-03-added`);

      // Replace with a workbook that no longer has the stored sheet: ask which one, and send nothing until then.
      const openSources = async () => {
        if (s.width < 360) {
          await p.click('.dc-data-bar [aria-label="More actions"]');
          await p.click('.dc-popup [role="menuitem"]', { text: 'Sources' });
        } else await p.click('.dc-data-sources-btn');
        await p.waitFor('return !!doc.querySelector(".dc-data-source[data-source=sales_2026]")', 'the workbook source');
        await p.waitFor('return !doc.querySelector("[data-dc-motion]")', 'the sheet to land');
      };
      const replaceWith = async (name) => {
        await p.guest('[...doc.querySelectorAll(".dc-data-source[data-source=sales_2026] button")].find((b) => b.textContent.trim() === "Replace file…").click(); return true');
        await choose(p, '.dc-data-sources-sheet', name, 'PK fake workbook', XLSX_TYPE);
      };
      await openSources();
      await replaceWith('dec-only.xlsx');
      await checkSoon(() => p.guest('const q = doc.querySelector(".dc-data-replace-sheet"); return !!q && /Which sheet\?/.test(q.textContent) && /Targets/.test(q.textContent) && !!q.querySelector("[role=radio][data-sheet=Dec]")'), `${tag}: a renamed sheet asks Which sheet?`);
      check((await p.host(`${DATA}.log()`)).replaces.length === 0, `${tag}: nothing is replaced before the answer`);
      await noSideways(p, tag);
      await p.shot(`${tag}-04-which-sheet`);
      await p.click('.dc-data-replace-sheet button', { text: 'Cancel' });
      await checkSoon(async () => (await p.host(`${DATA}.log()`)).uploads.at(-1)?.deleted === true, `${tag}: Cancel frees the file and replaces nothing`);
      await replaceWith('dec-only.xlsx');
      await p.waitFor('return !!doc.querySelector(".dc-data-replace-sheet")', 'the question again');
      await p.click('.dc-data-replace-sheet button', { text: 'Use this sheet' });
      await checkSoon(async () => (await p.host(`${DATA}.log()`)).replaces.at(-1)?.sheet === 'Dec', `${tag}: the chosen sheet goes with the replace`);
      await p.close();
    }

    // A sheet that can't be read keeps the picker; an all-text sheet asks about its header; a type change recounts;
    // a second file chosen during an upload goes up once the first is freed.
    for (const s of [
      { name: 'page-1400', surface: 'page', width: 1400, theme: 'dark' },
      { name: 'rail-320', surface: 'panel', width: 320, theme: 'dark' },
      { name: 'phone-390', surface: 'panel', width: PHONE.width, height: PHONE.height, theme: 'light', device: PHONE.device },
    ]) {
      const tag = `${s.name}-${s.theme}-data-xlsx-states`;
      console.log(tag);
      const p = await open({ surface: s.surface, width: s.width, height: s.height ?? 900, theme: s.theme, label: tag, device: s.device ?? null });
      const startOff = () => p.guest('return [...doc.querySelectorAll(".dc-data-new-sheet .dc-sheet-foot button")].find((n) => n.textContent.trim() === "Start").disabled');
      const headers = () => p.guest('return [...doc.querySelectorAll(".dc-data-import-table thead th .dc-data-import-name")].map((n) => n.textContent).join()');
      await openNew(p, s.surface);

      await choose(p, '.dc-data-new-sheet', 'cover.xlsx', 'PK', XLSX_TYPE);
      await previewReady(p);
      check(await p.guest('const on = doc.querySelector(".dc-data-import [role=radio][aria-checked=true]"); const r = doc.querySelector(".dc-data-import-refusal"); return on?.dataset.sheet === "Cover" && !r.hidden && !!(on.compareDocumentPosition(r) & 4)'), `${tag}: an empty first sheet keeps the picker, with the reason under it`);
      check(await startOff(), `${tag}: Start is off for a sheet that can't be read`);
      await p.shot(`${tag}-01-empty-sheet`);
      await p.click('.dc-data-import [data-sheet="Data"]');
      await checkSoon(async () => (await headers()) === 'name' && !(await startOff()), `${tag}: the second sheet previews and Start is on`);
      await p.host(`${DATA}.failPreviews(1); true`);
      await p.click('.dc-data-import [data-sheet="Cover"]');
      await checkSoon(() => p.guest('return /Couldn.t read the workbook/.test(doc.querySelector(".dc-data-import-refusal").textContent) && doc.querySelectorAll(".dc-data-import [role=radio][data-sheet]").length === 2'), `${tag}: a failed request keeps the picker`);
      await p.click('.dc-data-import [data-sheet="Data"]');
      await checkSoon(async () => (await headers()) === 'name' && !(await startOff()), `${tag}: and picking again works`);

      await choose(p, '.dc-data-new-sheet', 'sales-2026.xlsx', 'PK', XLSX_TYPE);
      await checkSoon(async () => (await headers()) === 'date,region,amount', `${tag}: the next workbook previews`);
      await p.click('.dc-data-import-table .oc-sdk-trigger', { text: 'Text' });
      await p.waitFor('return !!doc.querySelector(".oc-sdk-popup [role=option]")', 'the type options');
      await p.click('.oc-sdk-popup [role=option]', { text: 'Number' });
      await checkSoon(() => p.guest('return doc.querySelector(".dc-data-import-bad")?.textContent === "2 blank"'), `${tag}: a type change recounts the values it can't read`);

      await choose(p, '.dc-data-new-sheet', 'people.xlsx', 'PK', XLSX_TYPE);
      await checkSoon(() => p.guest('const a = doc.querySelector(".dc-data-import-ask"); return !!a && !a.hidden && doc.querySelector(".dc-data-import").dataset.state === "ready"'), `${tag}: an all-text sheet asks about its header`);
      await p.shot(`${tag}-02-header-question`);
      await p.click('.dc-data-import-ask button', { text: 'No, it is data' });
      await checkSoon(() => p.guest('return doc.querySelectorAll(".dc-data-import-table tbody tr").length === 3 && doc.querySelector(".dc-data-import-ask").hidden'), `${tag}: "No, it is data" previews again with every row`);
      await p.shot(`${tag}-03-as-data`);
      await p.click('.dc-data-new-sheet .dc-sheet-foot button', { text: 'Start' });
      await p.waitFor('return !!doc.querySelector(".dc-data-view[data-slug=people]")', 'the people page', 15000);
      check((await p.host(`${DATA}.log()`)).adds.at(-1)?.read?.header === false, `${tag}: the file is added with no header row`);
      await back(p);

      await openNew(p, s.surface);
      await p.host(`${DATA}.slowUploads(600); true`);
      await choose(p, '.dc-data-new-sheet', 'first.xlsx', 'PK', XLSX_TYPE);
      await p.waitFor('const u = doc.querySelector(".dc-data-upload"); return !!u && !u.hidden', 'the progress line');
      await choose(p, '.dc-data-new-sheet', 'second.xlsx', 'PK', XLSX_TYPE);
      await sleep(100);
      check(await p.guest('return doc.querySelector(".dc-data-upload-failure").hidden'), `${tag}: choosing another file shows no failure`);
      await p.host(`${DATA}.slowUploads(0); true`);
      await checkSoon(() => p.guest('return doc.querySelector(".dc-data-import")?.dataset.state === "ready" && doc.querySelector(".dc-data-upload-failure").hidden'), `${tag}: the second file uploads once the first is freed`);
      await p.close();
    }

    // A refused Add, then another sheet while sending the file again fails: the progress line goes.
    {
      const tag = 'page-1400-dark-data-xlsx-resend';
      console.log(tag);
      // A note left by a window that reloaded is swept at start (its page is already gone here).
      const p = await open({ surface: 'page', width: 1400, theme: 'dark', label: tag, storage: { 'data-preview-page:page': { slug: 'gone-page', at: 0 } } });
      await checkSoon(async () => (await p.host("window.__host.storageGet('data-preview-page:page') === null")) === true, `${tag}: a stale preview note is swept at start`);
      await openData(p, 'churn-analysis');
      await drag(p, '.dc-data-view', 'sales-2026.xlsx', 'PK');
      await p.waitFor('return !!doc.querySelector(".dc-data-import-sheet .dc-data-import")', 'the import preview');
      await previewReady(p);
      await p.host(`${DATA}.failAdds(1, 'The file changed while it was read.'); true`);
      await p.click('.dc-data-import-sheet .dc-sheet-foot button', { text: 'Add' });
      await checkSoon(() => p.guest('return /Couldn.t add/.test(doc.querySelector(".dc-data-import-sheet .dc-data-upload-failure").textContent)'), `${tag}: the refused add says so`);
      await p.host(`${DATA}.failUploads(1); true`);
      await p.click('.dc-data-import [data-sheet="Targets"]');
      await checkSoon(() => p.guest('return /Couldn.t read the workbook/.test(doc.querySelector(".dc-data-import-refusal").textContent) && doc.querySelector(".dc-data-import-sheet .dc-data-upload").hidden'), `${tag}: a failed second send leaves no progress line`);
      await p.shot(`${tag}-01-failed`);
      await p.click('.dc-data-import [data-sheet="Targets"]');
      await previewReady(p);
      await checkSoon(() => p.guest('return doc.querySelector(".dc-data-import").dataset.state === "ready"'), `${tag}: picking again sends and reads it`);
      await p.close();
    }

    // One sheet: no question. A zip that isn't a workbook is refused in plain words.
    {
      const tag = 'page-1400-light-data-xlsx-one';
      console.log(tag);
      const p = await open({ surface: 'page', width: 1400, theme: 'light', label: tag });
      await openNew(p, 'page');
      await choose(p, '.dc-data-new-sheet', 'one-sheet.xlsx', 'PK fake workbook', XLSX_TYPE);
      await previewReady(p);
      await p.waitFor('return !!doc.querySelector(".dc-data-import-table thead th .dc-data-import-name")', 'the one-sheet preview');
      check(await p.guest('return !doc.querySelector(".dc-data-import [role=radio][data-sheet]") && doc.querySelectorAll(".dc-data-import-table thead th .dc-data-import-name").length === 2'), `${tag}: one sheet asks no question`);
      check(straight(await p.guest('return doc.querySelector(".dc-data-file-meta").textContent')).endsWith('1 sheet'), `${tag}: the file row names one sheet`);
      await p.shot(`${tag}-01-preview`);
      await p.close();

      const brokenTag = 'page-1400-dark-data-xlsx-broken';
      console.log(brokenTag);
      const q = await open({ surface: 'page', width: 1400, theme: 'dark', label: brokenTag });
      await openNew(q, 'page');
      await choose(q, '.dc-data-new-sheet', 'broken.xlsx', 'PK not a workbook', XLSX_TYPE);
      await previewReady(q);
      check(await q.guest('const n = doc.querySelector(".dc-data-import-refusal"); return !!n && !n.hidden && /isn.t an Excel workbook Design Chamber can read/.test(n.textContent)'), `${brokenTag}: a zip that is not a workbook is refused in plain words`);
      check(await q.guest('const s = [...doc.querySelectorAll(".dc-data-new-sheet .dc-sheet-foot button")].find((b) => b.textContent.trim() === "Start"); return !!s && s.disabled'), `${brokenTag}: Start is off while the workbook is refused`);
      await q.shot(`${brokenTag}-01-refused`);
      await q.close();
    }
  }

  // ------------------------------------------------------------ stop and a refused add
  if (part('stop')) {
    const tag = 'page-1400-dark-data-stop';
    console.log(tag);
    const p = await open({ surface: 'page', width: 1400, theme: 'dark', label: tag });
    await openNew(p, 'page');
    await choose(p, '.dc-data-new-sheet', 'orders.csv', salesCsv(6000));
    await previewReady(p);
    await p.host(`${DATA}.slowUploads(400); true`);
    await p.click('.dc-data-new-sheet .dc-sheet-foot button', { text: 'Start' });
    await p.waitFor('const u = doc.querySelector(".dc-data-upload"); return !!u && !u.hidden', 'the progress line');
    check(await p.guest('return !!doc.querySelector(".dc-data-upload [role=progressbar], .dc-data-upload .oc-sdk-progress")'), `${tag}: the upload shows its progress`);
    await p.click('.dc-data-upload button', { text: 'Stop' });
    await checkSoon(() => p.guest('const f = doc.querySelector(".dc-data-upload-failure"); return !f.hidden && f.textContent === "Stopped. Nothing was added."'), `${tag}: Stop says nothing was added`);
    const log = await p.host(`${DATA}.log()`);
    check(log.uploads.at(-1)?.deleted === true && log.adds.length === 0 && log.creates.length === 0, `${tag}: the staged file is deleted and no page is made`);
    check(await p.guest('return doc.querySelector(".dc-data-import").dataset.state === "ready" && doc.querySelector(".dc-data-file-name").textContent === "orders.csv"'), `${tag}: the file and its preview stay`);
    await p.shot(`${tag}-01-stopped`);

    // The add is refused: the page is made, the file stays, Try again adds it.
    await p.host(`${DATA}.slowUploads(0); ${DATA}.failAdds(1, 'The file changed while it was read.'); true`);
    await p.click('.dc-data-new-sheet .dc-sheet-foot button', { text: 'Start' });
    await checkSoon(() => p.guest('const f = doc.querySelector(".dc-data-upload-failure"); return !f.hidden && /wasn’t added yet/.test(f.textContent)'), `${tag}: a refused add says the page was made but the file not added`);
    check(await p.guest('return [...doc.querySelectorAll(".dc-data-new-sheet .dc-sheet-foot button")].some((b) => b.textContent.trim() === "Try again" && !b.disabled)'), `${tag}: Start becomes Try again`);
    await p.shot(`${tag}-02-refused`);
    await p.click('.dc-data-new-sheet .dc-sheet-foot button', { text: 'Try again' });
    await p.waitFor('return !!doc.querySelector(".dc-data-view[data-slug=orders]")', 'the page after Try again', 15000);
    const after = await p.host(`${DATA}.log()`);
    check(after.creates.length === 1, `${tag}: Try again does not make a second page (${after.creates.length})`);
    await p.close();

    // A refused add, then another file instead: it goes to the page already made, never a second one.
    const q = await open({ surface: 'page', width: 1400, theme: 'dark', label: `${tag}-other-file` });
    await openNew(q, 'page');
    await choose(q, '.dc-data-new-sheet', 'returns.csv', salesCsv(200));
    await previewReady(q);
    await q.host(`${DATA}.failAdds(1, 'The file changed while it was read.'); true`);
    await q.click('.dc-data-new-sheet .dc-sheet-foot button', { text: 'Start' });
    await checkSoon(() => q.guest('const f = doc.querySelector(".dc-data-upload-failure"); return !f.hidden && /wasn’t added yet/.test(f.textContent)'), `${tag}: the add is refused`);
    await choose(q, '.dc-data-new-sheet', 'returns-fixed.csv', salesCsv(300));
    await previewReady(q);
    await q.click('.dc-data-new-sheet .dc-sheet-foot button', { text: 'Start' });
    await q.waitFor('return !!doc.querySelector(".dc-data-view[data-slug=returns]")', 'the page after a new file', 15000);
    const other = await q.host(`${DATA}.log()`);
    check(other.creates.length === 1 && other.adds.at(-1)?.name === 'returns-fixed.csv' && other.adds.at(-1)?.slug === 'returns', `${tag}: a new file after a refused add goes to the page already made, not a second page (${other.creates.length} made)`);
    await q.close();
  }

  // ------------------------------------------------------------ closing a sheet stops what it started (review item 1, KI-124)
  if (part('close')) {
    for (const s of [{ name: 'page-1400', surface: 'page', width: 1400, theme: 'dark' }, { name: 'rail-320', surface: 'panel', width: 320, theme: 'light' }]) {
      const tag = `${s.name}-${s.theme}-data-close`;
      console.log(tag);
      const p = await open({ surface: s.surface, width: s.width, theme: s.theme, label: tag });
      const log = () => p.host(`${DATA}.log()`);
      const toasts = async () => JSON.parse(await p.host('JSON.stringify(window.__host.toasts.map((t) => t.message))'));
      const noPage = () => p.guest('return !doc.querySelector(".dc-data-view")');
      const startWith = async (name) => {
        await openNew(p, s.surface);
        await choose(p, '.dc-data-new-sheet', name, salesCsv(400));
        await previewReady(p);
        await p.click('.dc-data-new-sheet .dc-sheet-foot button', { text: 'Start' });
      };
      const sheetGone = (what) => checkSoon(() => p.guest('return !doc.querySelector(".dc-data-new-sheet")'), `${tag}: ${what} closes the sheet`);

      // Escape (twice) while the file goes up: nothing is made, and the staged file is freed.
      await p.host(`${DATA}.slowUploads(400); true`);
      await startWith('alpha.csv');
      await p.waitFor('const u = doc.querySelector(".dc-data-upload"); return !!u && !u.hidden', 'the progress line');
      await p.key('Escape');
      await p.key('Escape');
      await sheetGone('Escape during the upload');
      await p.host(`${DATA}.slowUploads(0); true`);
      await sleep(1000);
      let l = await log();
      check(l.creates.length === 0 && l.adds.length === 0 && l.prompts.length === 0 && l.uploads.at(-1)?.deleted === true && (await noPage()), `${tag}: Escape twice during the upload: no page, no source, no ask, the staged file freed (${JSON.stringify({ creates: l.creates.length, adds: l.adds.length, prompts: l.prompts.length, deleted: l.uploads.at(-1)?.deleted })})`);

      // Cancel once the file is in and the page is being made, then New again at once: the page is finished with its
      // file, but nothing opens, no chat starts, and the sheet opened again is left alone.
      await p.host(`${DATA}.slowCreates(900); true`);
      await startWith('bravo.csv');
      await checkSoon(async () => (await log()).creates.length === 1, `${tag}: the page is being made`);
      check(await p.guest('const b = [...doc.querySelectorAll(".dc-data-new-sheet .dc-data-upload button")].find((n) => n.textContent.trim() === "Stop"); return !b || b.hidden || b.getClientRects().length === 0'), `${tag}: once the file is in, Stop goes (it could stop nothing)`);
      await p.shot(`${tag}-01-making`);
      await p.click('.dc-data-new-sheet .dc-sheet-foot button', { text: 'Cancel' });
      await sheetGone('Cancel while the page is made');
      await openNew(p, s.surface);
      await sleep(1600);
      l = await log();
      check(l.adds.some((a) => a.name === 'bravo.csv') && l.prompts.length === 0 && (await noPage()), `${tag}: Cancel while the page was made: its file is still added, no page opens, no ask (${l.prompts.length} asks)`);
      check((await toasts()).includes('Made Bravo. Open it from the list to ask the agent.'), `${tag}: a quiet line says where the page went (${(await toasts()).slice(-1)})`);
      check(await p.guest('return !!doc.querySelector(".dc-data-new-sheet .dc-data-drop") && !doc.querySelector(".dc-data-new-sheet .dc-data-upload:not([hidden])")'), `${tag}: the sheet opened again stays open and untouched`);
      await p.dismissToasts();
      await p.shot(`${tag}-02-reopened`);
      await p.key('Escape');
      await sheetGone('Escape on the new sheet');
      await p.host(`${DATA}.slowCreates(0); true`);

      // The close button while the service reads the new page and adds its file: the same.
      await p.host(`${DATA}.holdQueries(1200); true`);
      await startWith('charlie.csv');
      await checkSoon(async () => (await log()).adds.some((a) => a.name === 'charlie.csv'), `${tag}: the file is being added`);
      await p.click('.dc-data-new-sheet [aria-label="Close new data page"]');
      await sheetGone('the close button during the add');
      await sleep(1800);
      await p.host(`${DATA}.holdQueries(0); true`);
      l = await log();
      check(l.prompts.length === 0 && (await noPage()) && (await toasts()).includes('Made Charlie. Open it from the list to ask the agent.'), `${tag}: closed during the add: no page opens, no ask, the line says where it went`);
      await p.dismissToasts();

      // Closed during the add, and the add is refused: no Try again to point at, so the line says where to add the file.
      await p.host(`${DATA}.holdQueries(1200); ${DATA}.failAdds(1, 'The file changed while it was read.'); true`);
      await startWith('foxtrot.csv');
      await checkSoon(async () => (await log()).adds.some((a) => a.name === 'foxtrot.csv'), `${tag}: foxtrot.csv is being added`);
      await p.key('Escape');
      await sheetGone('Escape during an add that will be refused');
      await sleep(1800);
      await p.host(`${DATA}.holdQueries(0); true`);
      l = await log();
      check(l.prompts.length === 0 && (await noPage()) && (await toasts()).includes('Made Foxtrot, but foxtrot.csv wasn’t added. Open it from the list and add the file there.'), `${tag}: closed and refused: the line says to add the file from the list (${(await toasts()).slice(-1)})`);
      await p.dismissToasts();

      // A failed make, then the sheet closed with Try again showing: the file sent for it is freed.
      await p.host(`${DATA}.failCreates(1); true`);
      await startWith('delta.csv');
      await checkSoon(() => p.guest('return [...doc.querySelectorAll(".dc-data-new-sheet .dc-sheet-foot button")].some((b) => b.textContent.trim() === "Try again")'), `${tag}: a failed make offers Try again`);
      const deltaUpload = (await log()).uploads.at(-1)?.id;
      await p.key('Escape');
      await sheetGone('Escape with Try again showing');
      await sleep(400);
      l = await log();
      check(l.uploads.find((u) => u.id === deltaUpload)?.deleted === true && !l.adds.some((a) => a.name === 'delta.csv') && l.prompts.length === 0, `${tag}: closed after a failed make: the staged file is freed, nothing added`);
      await p.dismissToasts();

      // Add file on an open page, closed while the file goes up: no source is added.
      await openData(p, 'churn-analysis');
      await drag(p, '.dc-data-view', 'echo.csv', salesCsv(400));
      await p.waitFor('return !!doc.querySelector(".dc-data-import-sheet .dc-data-import")', 'the import preview');
      await previewReady(p);
      await p.host(`${DATA}.slowUploads(500); true`);
      await p.click('.dc-data-import-sheet .dc-sheet-foot button', { text: 'Add' });
      await p.waitFor('const u = doc.querySelector(".dc-data-import-sheet .dc-data-upload"); return !!u && !u.hidden', 'the progress line');
      await p.key('Escape');
      await checkSoon(() => p.guest('return !doc.querySelector(".dc-data-import-sheet")'), `${tag}: Escape closes Add file`);
      await p.host(`${DATA}.slowUploads(0); true`);
      await sleep(1000);
      l = await log();
      check(!l.adds.some((a) => a.name === 'echo.csv') && l.uploads.at(-1)?.deleted === true && l.prompts.length === 0, `${tag}: Add file closed during the upload: no source, the staged file freed`);
      await back(p);

      // One replace at a time (KI-124): while a file goes up for one source, no card can Replace or Remove, nor Add file.
      await openData(p, 'store-performance');
      if (s.width < 360) {
        await p.click('.dc-data-bar [aria-label="More actions"]');
        await p.click('.dc-popup [role="menuitem"]', { text: 'Sources' });
      } else await p.click('.dc-data-sources-btn');
      await p.waitFor('return doc.querySelectorAll(".dc-data-source").length === 3', 'the three sources');
      await p.host(`${DATA}.slowUploads(700); true`);
      await p.guest('[...doc.querySelectorAll(".dc-data-source[data-source=orders] button")].find((b) => b.textContent.trim() === "Replace file…").click(); return true');
      await choose(p, '.dc-data-sources-sheet', 'orders-new.csv', salesCsv(400));
      await p.waitFor('const u = doc.querySelector(".dc-data-sources-sheet .dc-data-upload"); return !!u && !u.hidden', 'the replace progress');
      const during = await p.guest(`
        const buttons = (id) => [...doc.querySelectorAll('.dc-data-source[data-source="' + id + '"] button')];
        const off = (b) => b.disabled || b.getAttribute('aria-disabled') === 'true';
        const others = ['targets', 'by-region'].flatMap(buttons).filter((b) => /Replace file|Remove source/.test(b.textContent));
        const add = [...doc.querySelectorAll('.dc-data-sources-sheet .dc-data-sources-top button')].find((b) => /Add file/.test(b.textContent));
        const reveal = buttons('targets').find((b) => /Show in folder/.test(b.textContent));
        return { others: others.length, allOff: others.every(off), why: others.every((b) => /Wait for the file/.test(b.title)), add: !add || off(add), reveal: !reveal || !off(reveal), lines: doc.querySelectorAll('.dc-data-sources-sheet .dc-data-upload').length };`);
      check(during.others >= 3 && during.allOff && during.why && during.add && during.reveal && during.lines === 1, `${tag}: while one replace runs, the other cards' Replace and Remove and Add file are off and say why, Show in folder stays (${JSON.stringify(during)})`);
      await p.shot(`${tag}-03-replacing`);
      await p.host(`${DATA}.slowUploads(0); true`);
      await checkSoon(async () => (await log()).replaces.length === 1, `${tag}: the replace finishes`);
      await checkSoon(() => p.guest('return [...doc.querySelectorAll(".dc-data-source button")].filter((b) => /Replace file|Remove source/.test(b.textContent)).every((b) => !b.disabled)'), `${tag}: then every card's actions are back`);
      await p.close();
    }
  }

  // ------------------------------------------------------------ the Sources panel
  if (part('sources')) {
    for (const s of [
      { name: 'page-1400', surface: 'page', width: 1400, theme: 'dark' },
      { name: 'page-1400', surface: 'page', width: 1400, theme: 'light' },
      { name: 'rail-480', surface: 'panel', width: 480, theme: 'dark' },
      { name: 'rail-320', surface: 'panel', width: 320, theme: 'light' },
      { name: 'phone-390', surface: 'panel', width: PHONE.width, height: PHONE.height, theme: 'dark', device: PHONE.device },
    ]) {
      const tag = `${s.name}-${s.theme}-data-sources`;
      console.log(tag);
      const p = await open({ surface: s.surface, width: s.width, height: s.height ?? 900, theme: s.theme, label: tag, device: s.device ?? null });
      await openData(p, 'store-performance');
      const inMenu = s.name === 'rail-320';
      const sourcesVisible = await p.guest('const b = doc.querySelector(".dc-data-sources-btn"); return !!b && b.getClientRects().length > 0');
      check(sourcesVisible === !inMenu, `${tag}: the Sources button is ${inMenu ? 'in the ⋯ menu' : 'in the bar'}`);
      if (inMenu) {
        await p.click('.dc-data-bar [aria-label="More actions"]');
        await p.click('.dc-popup [role="menuitem"]', { text: 'Sources' });
      } else await p.click('.dc-data-sources-btn');
      await p.waitFor('return doc.querySelectorAll(".dc-data-source").length === 3', 'the three sources');
      // Sizes are measured below: the sheet has to have finished growing in.
      await p.waitFor('return !doc.querySelector("[data-dc-motion]")', 'the sheet to land');
      const order = await p.guest('return [...doc.querySelectorAll(".dc-data-source")].map((n) => n.dataset.source)');
      check(order.join() === 'targets,orders,by-region', `${tag}: a source that needs a look comes first (${order.join(', ')})`);
      check(await p.guest('return /changed on disk/.test(doc.querySelector(".dc-data-source[data-source=targets] .dc-data-source-problem").textContent)'), `${tag}: the problem is a plain sentence on its row`);
      const actions = await p.guest('return [...doc.querySelectorAll(".dc-data-source[data-source=orders] .dc-data-source-actions button")].map((b) => b.textContent.trim())');
      check(actions.includes('Replace file…') && actions.includes('Remove source') && actions.includes('Show in folder') === !s.device, `${tag}: a file source offers ${actions.join(', ')}`);
      if (s.device) check(await p.guest('return [...doc.querySelectorAll(".dc-data-source button")].every((b) => b.getBoundingClientRect().height >= 44)'), `${tag}: a finger gets 44 px on every row action`);
      await noSideways(p, tag);
      await p.shot(`${tag}-01-panel`);

      // Remove, no confirm; the notice offers Undo; Undo brings it back and focus goes to its row.
      await p.click('.dc-data-source[data-source="targets"] button', { text: 'Remove source' });
      await checkSoon(() => p.guest('return !doc.querySelector(".dc-data-source[data-source=targets]") && !doc.querySelector(".dc-dialog, [role=alertdialog]")'), `${tag}: Remove takes it off with no confirm`);
      check(straight(await p.guest('return doc.querySelector(".dc-data-sources-sheet").textContent')).includes('Removed Targets. Its file went to the trash.'), `${tag}: the notice says what happened`);
      await p.shot(`${tag}-02-removed`);
      await p.click('.dc-data-sources-sheet button', { text: 'Undo' });
      await checkSoon(() => p.guest('return !!doc.querySelector(".dc-data-source[data-source=targets]")'), `${tag}: Undo puts it back`);
      await checkSoon(() => p.guest('return doc.activeElement?.dataset?.source === "targets"'), `${tag}: focus goes to the source that came back`);

      // Escape closes the panel and gives focus back.
      await p.key('Escape', { focus: '.dc-data-source[data-source="targets"]' });
      await checkSoon(() => p.guest('return !doc.querySelector(".dc-data-sources-sheet")'), `${tag}: Escape closes the panel`);
      if (!inMenu) await checkSoon(() => p.guest('return doc.activeElement?.classList.contains("dc-data-sources-btn")'), `${tag}: focus is back on Sources`);
      await back(p);

      if (s.name !== 'phone-390') {
        await openData(p, 'quarterly-review');
        check(await p.guest('return [...doc.querySelectorAll(".dc-data-screen button")].map((b) => b.textContent.trim()).join() === "Add file…"'), `${tag}: a page with no sources offers Add file…`);
        if (inMenu) {
          await p.click('.dc-data-bar [aria-label="More actions"]');
          await p.click('.dc-popup [role="menuitem"]', { text: 'Sources' });
        } else await p.click('.dc-data-sources-btn');
        await p.waitFor('return !!doc.querySelector(".dc-data-sources-empty:not([hidden])")', 'the empty panel');
        check(await p.guest('return [...doc.querySelectorAll(".dc-data-sources-sheet .dc-sheet-body button")].filter((b) => !b.hidden && b.offsetParent !== null).length === 1'), `${tag}: the empty panel has one action`);
        await p.shot(`${tag}-03-empty`);
      }
      await p.close();
    }
  }

  // ------------------------------------------------------------ a file dropped on an open data page
  if (part('drop')) {
    for (const [surface, width, theme] of [['page', 1400, 'light'], ['panel', 480, 'dark']]) {
      const tag = `${surface === 'page' ? 'page' : 'rail'}-${width}-${theme}-data-drop`;
      console.log(tag);
      const p = await open({ surface, width, theme, label: tag });
      await openData(p, 'churn-analysis');
      await drag(p, '.dc-data-view', 'renewals.csv', salesCsv(80), { drop: false });
      check(await p.guest('return !doc.querySelector(".dc-data-dropcover").hidden'), `${tag}: the page says it will take the file`);
      await p.shot(`${tag}-01-over`);
      await drag(p, '.dc-data-view', 'renewals.csv', salesCsv(80));
      await p.waitFor('return !!doc.querySelector(".dc-data-import-sheet .dc-data-import")', 'the import preview');
      check(await p.guest('return doc.querySelector(".dc-data-dropcover").hidden'), `${tag}: the drop layer goes`);
      await previewReady(p);
      await p.shot(`${tag}-02-preview`);
      await p.click('.dc-data-import-sheet .dc-sheet-foot button', { text: 'Add' });
      await checkSoon(() => p.guest('return !doc.querySelector(".dc-data-import-sheet") && /Added renewals.csv. Ask the agent to use it./.test(doc.querySelector(".dc-data-notice")?.textContent ?? "")'), `${tag}: the page says the file was added and offers the agent`);
      check(await p.guest('return [...doc.querySelectorAll(".dc-data-notice button")].some((b) => b.textContent.trim() === "Ask the agent")'), `${tag}: the notice's action is Ask the agent`);
      await p.dismissToasts();
      await p.shot(`${tag}-03-added`);
      await p.close();
    }
  }

  // ------------------------------------------------------------ reduced motion
  if (part('motion')) {
    const tag = 'page-1400-dark-data-import-reduced-motion';
    console.log(tag);
    const p = await open({ surface: 'page', width: 1400, theme: 'dark', label: tag });
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await openData(p, 'churn-analysis');
    await drag(p, '.dc-data-view', 'renewals.csv', salesCsv(10), { drop: false });
    check(await p.guest('return getComputedStyle(doc.querySelector(".dc-data-dropcover")).animationName === "none"'), `${tag}: the drop layer does not fade`);
    await p.close();
  }

  // ------------------------------------------------------------ perf: a 5 MB file's preview at CPU x4
  if (part('perf')) {
    const tag = 'page-1400-dark-data-import-perf';
    console.log(tag);
    const p = await open({ surface: 'page', width: 1400, theme: 'dark', label: tag });
    await openNew(p, 'page');
    // About 5 MB: built in the guest so the text never crosses the DevTools pipe.
    await p.guest(`
      const head = 'date,region,product,units,amount,customer,channel,notes\\n';
      const row = (i) => '2026-11-' + String(i % 28 + 1).padStart(2, '0') + ',EU,Item ' + (i % 40) + ',' + (i % 90 + 1) + ',' + (i * 37.5 % 900 + 10).toFixed(2) + ',Customer ' + (i % 500) + ',Online,"A note, with a comma"\\n';
      const parts = [head];
      let size = head.length;
      for (let i = 0; size < 5 * 1024 * 1024; i += 1) { const r = row(i); parts.push(r); size += r.length; }
      const input = doc.querySelector('.dc-data-new-sheet input[type=file]');
      const dt = new win.DataTransfer();
      dt.items.add(new win.File(parts, 'big.csv', { type: 'text/csv' }));
      input.files = dt.files;
      input.dispatchEvent(new win.Event('change', { bubbles: true }));
      return true`);
    await previewReady(p);
    const times = [];
    for (const [from, to] of [['Comma', 'Semicolon'], ['Semicolon', 'Comma'], ['Comma', 'Tab'], ['Tab', 'Comma']]) {
      await p.guest('win.performance.clearMarks(); return true');
      await p.click('.dc-data-import-controls .oc-sdk-trigger, .dc-data-import-controls button', { text: from });
      await p.waitFor('return !!doc.querySelector(".oc-sdk-popup [role=option]")', 'the delimiter options');
      await p.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      await p.click('.oc-sdk-popup [role=option]', { text: to });
      await p.waitFor('return win.performance.getEntriesByName("dc-import-drawn").length > 0', 'the redraw');
      await p.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      const ms = await p.guest('const a = win.performance.getEntriesByName("dc-import-change")[0]; const b = win.performance.getEntriesByName("dc-import-drawn")[0]; return a && b ? b.startTime - a.startTime : null');
      if (typeof ms === 'number') times.push(ms);
    }
    console.log(`  preview redraw at CPU x4: ${times.map((t) => Math.round(t)).join(', ')} ms`);
    const best = Math.min(...times);
    const median = [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)];
    check(times.length === 4 && median <= 150, `${tag}: a delimiter change redraws within 150 ms at CPU x4 (median ${Math.round(median)} ms, best ${Math.round(best)} ms)`);
    await p.close();
  }
};
