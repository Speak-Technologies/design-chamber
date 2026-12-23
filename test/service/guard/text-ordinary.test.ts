// Everyday saves of the agent over one edit of the user's, on whole pages (QA of C5): each text, link and declaration is
// changed in turn, and the agent then saves its older copy with one ordinary change of its own. What goes back is the user's
// value in its own place and nothing else; how often it does has a floor for each kind of change.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cssAdapter, htmlAdapter, textEditOf } from '../../../src/service/guard/text-adapter.ts';
import { scanHtml } from '../../../src/shared/source-edit.ts';

const PRICING = `<!doctype html>
<html lang="en">
<head><title>Harbour</title><link rel="stylesheet" href="tokens.css"></head>
<body>
<header class="top"><a class="logo" href="index.html">Harbour</a>
  <nav><a href="menu.html">Menu</a><a href="pricing.html">Pricing</a><a href="about.html">About</a></nav>
</header>
<section class="hero">
  <h1>Fresh fish, every morning</h1>
  <p>Landed at six, on your table by noon.</p>
  <a class="btn" href="order.html">Order now</a>
</section>
<section class="plans">
  <h2>Pick a box</h2>
  <div class="grid">
    <article class="card"><h3>Small</h3><p class="price">£12</p><p>Feeds two people</p><a class="btn" href="order.html">Learn more</a></article>
    <article class="card"><h3>Medium</h3><p class="price">£20</p><p>Feeds four people</p><a class="btn" href="order.html">Learn more</a></article>
    <article class="card"><h3>Large</h3><p class="price">£28</p><p>Feeds six people</p><a class="btn" href="order.html">Learn more</a></article>
  </div>
</section>
<section class="faq">
  <h2>Questions</h2>
  <div class="qa"><h3>When do you deliver?</h3><p>Tuesday to Saturday.</p></div>
  <div class="qa"><h3>Can I skip a week?</h3><p>Yes, any time.</p></div>
</section>
<footer><p>Harbour Fish, Whitby</p><a href="mail.html">Write to us</a></footer>
</body>
</html>
`;
const SPARSE = PRICING.replace(/<p>Feeds \w+ people<\/p>/g, ''); // cards with a name, a price and a shared button
const DASH = `<!doctype html>
<html><body>
<main>
<div class="stats">
  <div class="stat"><span class="label">Visits</span><strong>1,204</strong></div>
  <div class="stat"><span class="label">Orders</span><strong>86</strong></div>
  <div class="stat"><span class="label">Refunds</span><strong>3</strong></div>
</div>
<table>
<tr><th>Name</th><th>Status</th><th>Total</th></tr>
<tr><td>Ana</td><td>Paid</td><td>£40</td></tr>
<tr><td>Ben</td><td>Paid</td><td>£12</td></tr>
<tr><td>Cat</td><td>Due</td><td>£40</td></tr>
</table>
<ul class="todo"><li>Call the baker</li><li>Order ice</li><li>Fix the van</li></ul>
</main>
</body></html>
`;
type Ed = { start: number; end: number; now: string; kind: string; n: number };
const splice = (t: string, s: number, e: number, w: string) => t.slice(0, s) + w + t.slice(e);
// ---- user edits ----
const leaves = (t: string) => { const tree = scanHtml(t); return tree.elements.map((e, i) => ({ ...e, i })).filter((e) => { const w = t.slice(...e.inner); return !['title', 'style', 'script', 'head'].includes(e.tag) && w.trim() !== '' && !w.includes('<'); }); };
const usersHtml = (t: string): Ed[] => leaves(t).flatMap((e, n) => {
  const [s, x] = e.inner; const out: Ed[] = [{ start: s, end: x, now: `Mine ${n} words`, kind: `text <${e.tag}>`, n: e.i }];
  const href = /href="([^"]*)"/.exec(t.slice(...e.startTag)); if (href) { const at = e.startTag[0] + href.index + 6; out.push({ start: at, end: at + href[1]!.length, now: `mine-${n}.html`, kind: 'link', n: e.i }); }
  return out;
});
type Rule = { s: number; o: number; e: number };
const rulesOf = (t: string): Rule[] => [...t.matchAll(/[^{};]+\{[^{}]*\}/g)].map((m) => ({ s: m.index + /^\s*/.exec(m[0])![0].length, o: m.index + m[0].indexOf('{'), e: m.index + m[0].length }));
const decls = (t: string, r: Rule) => [...t.slice(r.o + 1, r.e - 1).matchAll(/([\w-]+)\s*:\s*([^;]+)/g)].map((m) => { const s = r.o + 1 + m.index + m[0].length - m[2]!.length; return { p: m[1]!, s, e: s + m[2]!.trimEnd().length }; });
const usersCss = (t: string): Ed[] => rulesOf(t).flatMap((r, n) => decls(t, r).map((d) => ({ start: d.s, end: d.e, now: d.p.startsWith('--') || /color|background/.test(d.p) ? '#a1b2c3' : '37px', kind: d.p.startsWith('--') ? 'token' : `rule (${decls(t, r).length > 3 ? '4+' : decls(t, r).length} decl)`, n })));
// ---- agent changes, all from the OLD copy ----
type Ag = [string, (t: string, u: Ed) => string | null];
const treeAt = (t: string, u: Ed) => { const els = scanHtml(t).elements; const p: number[] = []; for (let i = u.n; i >= 0 && els[i]; i = els[i]!.parent) p.push(i); return { els, p }; };
type El = ReturnType<typeof scanHtml>['elements'][number];
const range = (e: El): [number, number] => [e.startTag[0], e.endTag?.[1] ?? e.inner[1]];
/** The repeated card (or block right in the page) the user's value is in, and its siblings. */
const cardOf = (t: string, u: Ed) => { const { els, p } = treeAt(t, u); for (const i of p.slice(1).concat(p[0]!)) { const e = els[i]!; const sib = els.filter((o) => o.parent === e.parent && o.tag === e.tag); if (sib.length > 1 && t.slice(...range(e)).replace(/<[^>]*>/g, '').trim() !== '') return { card: e, sib, at: sib.indexOf(e) }; } return null; };
const topOf = (t: string, u: Ed) => { const { els, p } = treeAt(t, u); return p.map((i) => els[i]!).filter((e) => !['html', 'body', 'main'].includes(e.tag)).at(-1) ?? null; };
const clone = (t: string, e: El, k: number) => { const c = t.slice(...range(e)).replace('\uE000', ''); let n = 0; const L = leaves(c); let out = c; for (const l of L.reverse()) { const w = c.slice(...l.inner); if (!/more|now|paid/i.test(w)) out = splice(out, ...l.inner as [number, number], /£|\d/.test(w) ? `£${50 + k}` : `New item ${k} part ${(n += 1)}`); } return out; };
const SECTION = '<section class="reviews">\n  <h2>What people say</h2>\n  <blockquote>Best cod I have had</blockquote>\n  <a class="btn" href="reviews.html">Read them all</a>\n</section>\n';
const H: Ag[] = [
  ['new section at the end', (t) => { const at = t.lastIndexOf('</footer>') === -1 ? t.lastIndexOf('</body>') : t.lastIndexOf('<footer'); return splice(t, at, at, SECTION); }],
  ['new section right after the one edited', (t, u) => { const e = topOf(t, u); return e && splice(t, range(e)[1], range(e)[1], '\n' + SECTION); }],
  ['new section at the start', (t) => { const m = /<body[^>]*>/.exec(t)!; const at = m.index + m[0].length; return splice(t, at, at, '\n' + SECTION); }],
  ['new card at the end of the row', (t, u) => { const c = cardOf(t, u); if (!c) return null; const l = c.sib.at(-1)!; return splice(t, range(l)[1], range(l)[1], '\n    ' + clone(t, l, 1)); }],
  ['new card at the start of the row', (t, u) => { const c = cardOf(t, u); if (!c) return null; const l = c.sib[0]!; return splice(t, range(l)[0], range(l)[0], clone(t, l, 1) + '\n    '); }],
  ['new card right after the one edited', (t, u) => { const c = cardOf(t, u); return c && splice(t, range(c.card)[1], range(c.card)[1], clone(t, c.card, 1)); }],
  ['removes another card', (t, u) => { const c = cardOf(t, u); if (!c) return null; const o = c.sib[c.at === 0 ? c.sib.length - 1 : 0]!; return splice(t, ...range(o), ''); }],
  ['rewrites a text in the next card', (t, u) => { const c = cardOf(t, u); if (!c) return null; const o = c.sib[c.at + 1] ?? c.sib[c.at - 1]!; const l = leaves(t).find((x) => x.inner[0] >= range(o)[0] && x.inner[1] <= range(o)[1]); return l ? splice(t, ...l.inner as [number, number], 'Agent words here') : null; }],
  ['rewrites a text in another block', (t, u) => { const top = topOf(t, u); const l = leaves(t).find((x) => top && (x.inner[1] < range(top)[0] || x.inner[0] > range(top)[1])); return l ? splice(t, ...l.inner as [number, number], 'Agent words here') : null; }],
  ['rewrites another text in the same card/block', (t, u) => { const c = cardOf(t, u)?.card ?? topOf(t, u); if (!c) return null; const l = leaves(t).find((x) => x.i !== u.n && x.inner[0] >= range(c)[0] && x.inner[1] <= range(c)[1]); return l ? splice(t, ...l.inner as [number, number], 'Agent words here') : null; }],
  ['adds a line to the same card/block', (t, u) => { const c = cardOf(t, u)?.card ?? topOf(t, u); return c && c.endTag ? splice(t, c.endTag[0], c.endTag[0], '<p class="note">Free delivery on this</p>') : null; }],
  ['adds a class to every card', (t, u) => { const c = cardOf(t, u); if (!c) return null; let o = t; for (const e of [...c.sib].reverse()) { const at = e.startTag[0] + 1 + e.tag.length; const m = /^[^>]*class="/.exec(t.slice(at)); o = m ? splice(o, at + m[0].length, at + m[0].length, 'lift ') : splice(o, at, at, ' class="lift"'); } return o; }],
  ['re-indents the file', (t) => t.replace(/\n +/g, (m) => m + m.slice(1)).replace(/\n</g, '\n  <')],
  ['adds a stylesheet and a section', (t) => { const s = t.replace(/<\/head>/, '<link rel="stylesheet" href="new.css"></head>'); const at = s.lastIndexOf('</body>'); return splice(s, at, at, SECTION); }],
  ['new section + new card + another text', (t, u) => { let o: string | null = H[8]![1](t, u); if (o === null) return null; const c = cardOf(o, u); if (c) { const l = c.sib.at(-1)!; o = splice(o, range(l)[1], range(l)[1], clone(o, l, 1)); } return H[0]![1](o, u); }],
];
const RULE = '.reviews {\n  padding: 24px;\n  display: grid;\n}\n';
const S: Ag[] = [
  ['new rule at the end', (t) => `${t.trimEnd()}\n\n${RULE}`],
  ['new rule at the start', (t) => RULE + t],
  ['new rule right after the one edited', (t, u) => { const r = rulesOf(t)[u.n]!; return splice(t, r.e, r.e, '\n' + RULE); }],
  ['new rule right before the one edited', (t, u) => { const r = rulesOf(t)[u.n]!; return splice(t, r.s, r.s, RULE); }],
  ['changes a value in another rule, far', (t, u) => { const rs = rulesOf(t); const r = rs[u.n < rs.length / 2 ? rs.length - 1 : 0]!; if (rs.indexOf(r) === u.n) return null; const d = decls(t, r)[0]; return d ? splice(t, d.s, d.e, '11px') : null; }],
  ['changes a value in the next rule', (t, u) => { const r = rulesOf(t)[u.n + 1]; const d = r && decls(t, r)[0]; return d ? splice(t, d.s, d.e, '11px') : null; }],
  ['changes the rules on both sides', (t, u) => { const rs = rulesOf(t); let o = t; for (const r of [rs[u.n + 1], rs[u.n - 1]]) { const d = r && decls(t, r)[0]; if (!d) return null; o = splice(o, d.s, d.e, '11px'); } return o; }],
  ['changes another value in the same rule', (t, u) => { const d = decls(t, rulesOf(t)[u.n]!).find((x) => x.s !== u.start); return d ? splice(t, d.s, d.e, d.p.startsWith('--') ? '#111' : '11px') : null; }],
  ['adds a declaration to the same rule', (t, u) => { const r = rulesOf(t)[u.n]!; return splice(t, r.e - 1, r.e - 1, `${/;\s*$/.test(t.slice(r.o, r.e - 1)) ? '' : ';'}  ${t.slice(u.start - 40, u.start).includes('--') ? '--new' : 'opacity'}: 1;\n`); }],
  ['adds a media block at the end', (t) => `${t.trimEnd()}\n\n@media (max-width: 600px) {\n  .card {\n    padding: 8px;\n  }\n}\n`],
  ['re-indents', (t) => t.replace(/\n {2}/g, '\n    ')],
];
const APP = `.top {\n  display: flex;\n  gap: 16px;\n}\n.btn {\n  background: #0a5;\n  color: white;\n  padding: 12px 20px;\n  border-radius: 8px;\n}\n.btn:hover {\n  background: #084;\n}\n.hero h1 {\n  font-size: 48px;\n  color: #111;\n}\n.card {\n  padding: 24px;\n  background: #fff;\n  border-radius: 12px;\n}\n.card .price {\n  font-size: 28px;\n}\n.faq {\n  padding: 40px;\n}\nfooter {\n  color: #666;\n}\n`;

type Tally = { back: number; listed: number };
/** Every edit against every change of the agent's: how often it goes back, by the agent's change. */
const tally = (text: string, css: boolean, sums: Map<string, Tally>): void => {
  const adapter = css ? cssAdapter : htmlAdapter;
  for (const edit of css ? usersCss(text) : usersHtml(text)) {
    const was = text.slice(edit.start, edit.end);
    const made = textEditOf('e_00000000000000000001', 1, [{ after: splice(text, edit.start, edit.end, edit.now), runs: [{ start: edit.start, end: edit.start + edit.now.length, was }] }], 'Home');
    if (made === null) continue;
    const held = adapter.fold([], made);
    for (const [what, change] of css ? S : H) {
      const theirs = change(text, edit);
      // The same change with a mark before the user's value: where that value went.
      const marked = change(splice(text, edit.start, edit.start, '\uE000'), { ...edit, end: edit.end + 1 });
      if (theirs === null || theirs === text || marked === null || marked.replace('\uE000', '') !== theirs) continue;
      const result = adapter.apply(theirs, held);
      const sum = sums.get(what) ?? { back: 0, listed: 0 };
      const at = `${what}: ${edit.kind} "${was}"`;
      if (result.text === null) assert.equal(result.lost.length, 1, `${at} is said`);
      else assert.equal(result.text.replace(/\s+/g, ' '), marked.replace(`\uE000${was}`, edit.now).replace(/\s+/g, ' '), `${at} stands in its own place`);
      sum[result.text === null ? 'listed' : 'back'] += 1;
      sums.set(what, sum);
    }
  }
};
const check = (sums: Map<string, Tally>, floors: Record<string, number>): void => {
  const rates = Object.fromEntries([...sums].map(([what, { back, listed }]) => [what, Math.round((100 * back) / (back + listed))]));
    assert.deepEqual(Object.keys(rates).sort(), Object.keys(floors).sort());
  for (const [what, floor] of Object.entries(floors)) assert.ok((rates[what] ?? 0) >= floor, `${what}: ${rates[what]}% goes back, at least ${floor}% did; all: ${JSON.stringify(rates)}`);
};

test("one edit on a page and the agent's next save: how often it goes back, always to its own place", () => {
  const sums = new Map<string, Tally>();
  for (const page of [PRICING, SPARSE, DASH]) tally(page, false, sums);
  check(sums, {
    'new section at the end': 100,
    'new section right after the one edited': 100,
    'new section at the start': 100,
    'new section + new card + another text': 98,
    'adds a stylesheet and a section': 100,
    're-indents the file': 100,
    'rewrites a text in another block': 100,
    'new card at the end of the row': 98,
    'new card at the start of the row': 90,
    'new card right after the one edited': 85,
    'rewrites a text in the next card': 96,
    'removes another card': 78,
    'adds a line to the same card/block': 72,
    'rewrites another text in the same card/block': 71,
    'adds a class to every card': 59,
  });
});

test("one declaration in a stylesheet and the agent's next save: it goes back whatever changed around it", () => {
  const sums = new Map<string, Tally>();
  tally(APP, true, sums);
  check(sums, Object.fromEntries(S.map(([what]) => [what, 100])));
});
