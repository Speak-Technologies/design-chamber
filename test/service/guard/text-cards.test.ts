// Random turns on repeated cards and rules that follow each one by a key of its own (QA of C5): a value of the user's is
// never put into another card or rule, one that was set back is always listed, and nothing the agent wrote is written over.
// A rule is its selector and a part with a class of its own is that class: gone and written again, it is the same one, as long
// as no copy has two. `pool`: both sides also write from the same few words. More seeds: `DC_GUARD_SEEDS=40000`.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cssAdapter, htmlAdapter, textEditOf, type TextEdit } from '../../../src/service/guard/text-adapter.ts';
import { randomOf } from './history-rig.ts';
type M = { key: string; v: Record<string, string> };
const F = ['color', 'title', 'body', 'href'];
const html = (ms: M[], pad: string) => `<!doctype html>\n<html>\n<body>\n${ms.map((m) => `${pad}<section class="card" style="color: ${m.v.color}; margin: 0">\n${pad}  <h2>${m.v.title}</h2>\n${pad}  <p>${m.v.body}</p>\n${pad}  <a href="${m.v.href}">More</a>\n${pad}</section>\n`).join('')}</body>\n</html>\n`;
const HRE = /style="color: ([^;"]*); margin: 0">\s*<h2>([^<]*)<\/h2>\s*<p>([^<]*)<\/p>\s*<a href="([^"]*)"/gd;
// Parts with a class of their own (three in ten share one), and two paragraphs that are told apart by nothing but their place.
const N = ['title', 'body', 'note', 'href'];
const parts = (ms: M[], pad: string) => `<!doctype html>\n<html>\n<body>\n${ms.map((m) => `${pad}<section class="${m.v.sel}">\n${pad}  <h2>${m.v.title}</h2>\n${pad}  <p>${m.v.body}</p>\n${pad}  <p>${m.v.note}</p>\n${pad}  <a href="${m.v.href}">More</a>\n${pad}</section>\n`).join('')}</body>\n</html>\n`;
const NRE = /<h2>([^<]*)<\/h2>\s*<p>([^<]*)<\/p>\s*<p>([^<]*)<\/p>\s*<a href="([^"]*)"/gd;
const C = ['a', 'b', 'c'];
const css = (ms: M[], pad: string) => ms.map((m) => `.${m.v.sel} {\n${pad}color: ${m.v.a};\n${pad}background: ${m.v.b};\n${pad}padding: ${m.v.c};\n}\n`).join('');
const CRE = /\{\s*color: ([^;]*);\s*background: ([^;]*);\s*padding: ([^;]*);/gd;
const cells = (text: string, re: RegExp) => [...text.matchAll(re)].map((m) => (m.indices ?? []).slice(1).map(([s, e]) => ({ s, e, value: text.slice(s, e) })));
const POOL = ['pricing.html', 'var(--brand)', 'Free shipping', 'red', '#', 'Same words here.'];
// Names and prices, several of them the same: rows of a table, and a flat list where nothing holds a pair together.
const P = ['title', 'body'];
const table = (ms: M[], pad: string) => `<!doctype html>\n<html>\n<body>\n<h1>Prices</h1>\n<table class="t">\n${ms.map((m) => `${pad}<tr><td>${m.v.title}</td><td>${m.v.body}</td><td>In stock</td></tr>\n`).join('')}</table>\n<p>With tax.</p>\n</body>\n</html>\n`;
const TRE = /<tr><td>([^<]*)<\/td><td>([^<]*)<\/td>/gd;
const pairs = (ms: M[], pad: string) => `<!doctype html>\n<html>\n<body>\n<h1>Prices</h1>\n<dl class="t">\n${ms.map((m) => `${pad}<dt>${m.v.title}</dt><dd>${m.v.body}</dd>\n`).join('')}</dl>\n<p>With tax.</p>\n</body>\n</html>\n`;
const DRE = /<dt>([^<]*)<\/dt><dd>([^<]*)<\/dd>/gd;
type Kind = 'cards' | 'lists' | 'parts' | 'table' | 'pairs' | 'rules';
const play = (seed: number, kind: Kind, usePool: boolean) => {
  const r = randomOf(seed); const below = (n: number) => Math.floor(r() * n); let n = 0;
  const ad = kind === 'rules' ? cssAdapter : htmlAdapter; const [fields, re, draw] = { cards: [F, HRE, html] as const, lists: [F, HRE, html] as const, parts: [N, NRE, parts] as const, table: [P, TRE, table] as const, pairs: [P, DRE, pairs] as const, rules: [C, CRE, css] as const }[kind];
  const word = (w: string) => (usePool && r() < 0.4 ? POOL[below(POOL.length)]! : `${w}${(n += 1)} text`);
  let keyN = 0; const mk = (): M => ({ key: `k${(keyN += 1)}`, v: kind === 'rules' ? { sel: r() < 0.3 ? 'card' : `c${keyN}`, a: 'red', b: '#fff', c: '0' } : kind === 'parts' ? { sel: r() < 0.3 ? 'card' : `c${keyN}`, title: `Plan ${keyN}`, body: `About ${keyN}.`, note: r() < 0.5 ? 'Same words here.' : `Note ${keyN}.`, href: '#' } : kind === 'table' || kind === 'pairs' ? { title: `Fish ${keyN}`, body: r() < 0.4 ? '£12' : `£${10 + 2 * below(12)}` } : { color: 'red', title: `Plan ${keyN}`, body: 'Same words here.', href: '#' } });
  let ms = Array.from({ length: kind === 'lists' ? 20 : kind === 'table' || kind === 'pairs' ? 6 : 4 }, mk); let pad = '  '; let text = draw(ms, pad); let held: TextEdit[] = [];
  const copies: { ms: M[]; pad: string }[] = [{ ms: structuredClone(ms), pad }];
  const wants = new Map<string, { mine: string; past: Set<string>; at: number }>();
  /** Each file as the user left it, and the values of theirs that stood in it. */
  const left: { file: string; has: Set<string> }[] = []; /** What the user typed in the very element, whatever took its name since. */
  const typed = new Map<string, { mine: string; past: Set<string> }>();
  const looks = new Map<string, { sel: string; seen: Set<string> }>();
  const look = (): void => ms.forEach((m) => { const own = looks.get(m.key) ?? { sel: m.v.sel ?? '', seen: new Set<string>() }; own.seen.add(JSON.stringify(m.v)); looks.set(m.key, own); });
  /** Names two had in one copy since the user's first edit: they name nothing. */
  const twice = new Set<string>();
  /** One with the only name is the one that had it: what the user wanted there is wanted here. */
  const adopt = (list: readonly M[]): void => list.forEach((m) => {
    if (held.length > 0 && m.v.sel !== undefined && list.filter((one) => one.v.sel === m.v.sel).length > 1) twice.add(m.v.sel);
    if (held.length === 0 || m.v.sel === undefined || twice.has(m.v.sel)) return;
    for (const [key, own] of looks) for (const field of fields) {
      const was = wants.get(`${key}.${field}`); const id = `${m.key}.${field}`; const now = wants.get(id);
      if (key === m.key || own.sel !== m.v.sel || was === undefined) continue;
      wants.delete(`${key}.${field}`);
      const [last, first] = now !== undefined && now.at > was.at ? [now, was] : [was, now];
      const past = new Set([...last.past, ...(first?.past ?? []), ...(first === undefined ? [] : [first.mine])]); past.delete(last.mine);
      wants.set(id, { ...last, past });
    }
  }); const story: string[] = [];
  const out = { silent: 0, wrong: 0, agentLost: 0, put: 0, lost: 0, eg: '' };
  const note = (k: 'silent' | 'wrong' | 'agentLost', what: string) => { out[k] += 1; if (out.eg === '') out.eg = `${k} ${what} seed ${seed}\n${story.join('\n')}`; };
  for (let step = 0; step < 14; step += 1) {
    look();
    adopt(ms);
    if (r() < 0.5 && ms.length) {
      const i = below(ms.length), f = below(fields.length); const cell = cells(text, re)[i]![f]!; const field = fields[f]!; const now = word('U'); if (now === cell.value) continue;
      const after = text.slice(0, cell.s) + now + text.slice(cell.e);
      const made = textEditOf(`e_${String(seed * 100 + step).padStart(12, '0')}`, step, [{ after, runs: [{ start: cell.s, end: cell.s + now.length, was: cell.value }] }], 'x'); if (made === null) continue; held = ad.fold(held, made);
      const id = `${ms[i]!.key}.${field}`; const w = wants.get(id) ?? { mine: '', past: new Set<string>(), at: 0 }; w.at = step; if (w.mine && w.mine === cell.value) w.past.add(w.mine); w.past.add(cell.value); w.past.delete(now); w.mine = now; wants.set(id, w); typed.set(id, { mine: now, past: new Set([...(typed.get(id)?.past ?? []), ...w.past]) });
      adopt(ms); ms = structuredClone(ms); ms[i]!.v[field] = now; text = after; left.push({ file: after, has: new Set(ms.flatMap((m) => fields.flatMap((one) => (wants.get(`${m.key}.${one}`)?.mine === m.v[one] ? [`${m.key}.${one}`] : [])))) }); story.push(`user ${id} ${cell.value} -> ${now}`);
      if (r() < 0.5) copies.push({ ms: structuredClone(ms), pad });
    } else {
      const from = structuredClone(r() < 0.4 ? { ms, pad } : copies[below(copies.length)]!); const a = from.ms; let p = from.pad;
      for (let k = below(kind === 'lists' ? 2 : 4); k >= 0; k -= 1) {
        // A value one row had goes to another: every row takes the next one's (all prices up by one), two rows swap, one
        // gives its own away for a new one, or another row stands in its place with the same price.
        if (a.length > 1 && r() < 0.3) {
          // Not its name: a name and a price that move together are the same row.
          const free = fields.filter((one) => one !== 'title'); const field = free[below(free.length)]!; const i = below(a.length), j = (i + 1 + below(a.length - 1)) % a.length; const [from, to] = [a[i]!, a[j]!]; const how = below(4); const was = from.v[field]!;
          if (how === 0) { const all = a.map((m) => m.v[field]!); a.forEach((m, n) => { m.v[field] = all[(n + (i % 2 === 0 ? 1 : all.length - 1)) % all.length]!; }); }
          else if (how === 1) [from.v[field], to.v[field]] = [to.v[field]!, was];
          else if (how === 2) { to.v[field] = was; from.v[field] = word('A'); }
          else { const m = mk(); m.v[field] = was; a.splice(i, 1, m); }
          continue;
        }
        // In a long list: another row where one stood, which is gone or at the end now.
        if (kind === 'lists' && a.length > 0 && r() < 0.3) { const m = mk(); if (r() < 0.7) m.v[fields[below(fields.length)]!] = word('A'); const [gone] = a.splice(below(a.length), 1, m); if (gone !== undefined && r() < 0.5) a.push(gone); continue; }
        const roll = below(7), at = below(a.length || 1);
        if (roll < 2 || !a.length) { const m = mk(); m.v[fields[below(fields.length)]!] = word('A'); a.splice(below(a.length + 1), 0, m); }
        else if (roll === 2) a.splice(at, 1); else if (roll === 3) a.push(...a.splice(at, 1)); else if (roll === 4) p = p === '  ' ? '\t' : '  ';
        else a[at]!.v[fields[below(fields.length)]!] = word('A');
      }
      const theirs = draw(a, p); const res = ad.apply(theirs, held); held = res.held as TextEdit[];
      const result = res.text ?? theirs; const rc = cells(result, re); const lost = res.lost.map((d) => d.what.words); out.put += res.kept.length; out.lost += lost.length;
      story.push(`agent ${a.map((m) => `${m.key}:${fields.map((f) => m.v[f]).join('|')}`).join('  ')} => lost ${lost}`);
      const before = a.map((m) => JSON.stringify(m.v)); adopt(a);
      a.forEach((m, i) => fields.forEach((field, f) => {
        const was = m.v[field]!, is = rc[i]![f]!.value; const w = wants.get(`${m.key}.${field}`);
        // The user's own is gone and this one took its place looking the same in every byte: nothing in the file tells them apart.
        const same = [...looks].some(([key, own]) => { const other = wants.get(`${key}.${field}`); return !a.some((one) => one.key === key) && own.seen.has(before[i] ?? '') && other?.mine === is && other.past.has(was); });
        const its = typed.get(`${m.key}.${field}`);
        // A copy that is byte for byte a file as the user left it, with this value in it, has it now.
        if (is !== was && (same || (its?.mine === is && its.past.has(was)))) { /* the same rule */ }
        else if (is !== was) { if (!w || is !== w.mine) note('wrong', `${m.key}.${field} ${was} -> ${is}`); else if (!w.past.has(was)) note('agentLost', `${m.key}.${field} ${was} -> ${is}`); }
        else if (w && was !== w.mine && w.past.has(was) && !lost.includes(w.mine) && !left.some(({ file, has }) => file === theirs && has.has(`${m.key}.${field}`))) note('silent', `${m.key}.${field} wanted ${w.mine} has ${was}`);
        m.v[field] = is;
      }));
      ms = a; pad = p; text = result; if (r() < 0.5) copies.push({ ms: structuredClone(ms), pad });
    }
  }
  return out;
};
const SEEDS = Number(process.env.DC_GUARD_SEEDS ?? 1500);
const FROM = Number(process.env.DC_GUARD_FROM ?? 1);
const NAMES = { cards: 'cards', lists: 'twenty cards', parts: 'parts with a class of their own', table: 'rows of a table', pairs: 'names and prices in a flat list', rules: 'rules' } as const;
for (const kind of ['cards', 'lists', 'parts', 'table', 'pairs', 'rules'] as const)
  for (const pool of [false, true])
    test(`${NAMES[kind]}${pool ? ', the same few words on both sides' : ''}: never the wrong one, never unsaid`, { timeout: 900_000 }, () => {
      const sum = { silent: 0, wrong: 0, agentLost: 0, put: 0, lost: 0 };
      const faults: string[] = [];
      for (let seed = FROM; seed <= SEEDS; seed += 1) {
        const one = play(seed, kind, pool);
        for (const key of Object.keys(sum) as (keyof typeof sum)[]) sum[key] += one[key];
        if (one.eg !== '') faults.push(one.eg);
      }
      faults.sort((a, b) => a.length - b.length);
      assert.equal(faults.length, 0, `${JSON.stringify(sum)}\n${faults[0]}`);
      // Rows, cards and parts are only sure by a name the user didn't type: 0.2 to 1.7 a history. Rules: 3.7.
      assert.ok(sum.put > ((SEEDS - FROM) * (kind === 'rules' ? 12 : kind === 'pairs' ? 0.5 : 1)) / 4, `it still puts values back: ${JSON.stringify(sum)}`);
      if (process.env.DC_GUARD_SEEDS !== undefined) console.error(JSON.stringify(sum));
    });
